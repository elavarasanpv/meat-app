import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import * as bcrypt from "bcryptjs";
import {
  RIDER_MAX_ACTIVE_ORDERS,
  RIDER_OFFER_RADIUS_KM,
  TRIP_BUFFER_MIN,
  haversineKm,
  sequenceStops,
  slotSendAt,
  type RiderCashSubmitInput,
  type RiderDeliverInput,
  type RiderFailInput,
  type RiderLocationBatchInput,
  type RiderPickupInput,
} from "@thanjozmart/shared";
import { OrdersService } from "../orders/orders.service";
import { SupabaseService } from "../supabase.service";
import { SupportService } from "../support/support.service";
import { withProductShapes, type MasterLite } from "../orders/item-shape";
import { dueAtDoor } from "../orders/due";
import { groupsOf } from "../orders/group";
import { inRegion, riderRegions } from "./region";

/** A bakery order shows under a rider's "coming up" from this long before riders are called for it. */
const BAKERY_COMING_MIN = 60;
const iso = (ms: number) => (ms > 0 ? new Date(ms).toISOString() : null);

/** Orders a rider is still responsible for. */
const RIDER_ACTIVE = ["RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERY_FAILED"];

const ORDER_SELECT =
  "id, display_id, status, vertical_type, is_quick, batch_id, group_id, dealer_id, est_amount, final_amount, advance_paid, payment_mode, rider_fee, created_at, pickup_lat, pickup_lng, arrived_at, rider_rung_at, " +
  "dealers(shop_name, lat, lng), addresses(label, address_text, landmark, lat, lng, receiver_name, pincode), " +
  "delivery_slots(starts_at, ends_at), order_items(id, requested_kg, size, notes, unavailable, products(name, name_ta, unit), master_products(name, name_ta, unit))";

/** Grocery lines carry master_products; present them as products for the app. */
const normaliseItems = (o: unknown): Record<string, unknown> => {
  const row = o as { order_items?: { products?: unknown; master_products?: MasterLite }[]; est_amount?: unknown; final_amount?: unknown; advance_paid?: unknown } & Record<string, unknown>;
  // The rider app shows the order amount as what to collect: for a custom cake that is the amount minus the advance.
  const due = Number(row.advance_paid ?? 0) > 0 ? { est_amount: dueAtDoor(row), final_amount: row.final_amount == null ? null : dueAtDoor(row) } : {};
  return { ...row, ...due, order_items: withProductShapes(row.order_items) };
};

@Injectable()
export class RiderService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly support: SupportService,
    private readonly orders: OrdersService,
  ) {}

  async resolveRider(profileId: string) {
    const db = this.supabase.admin;
    const { data } = await db
      .from("delivery_partners")
      .select("id, profile_id, vehicle, is_online, cash_balance, is_active, profiles(full_name, phone)")
      .eq("profile_id", profileId)
      .eq("is_active", true)
      .maybeSingle();
    if (!data) throw new ForbiddenException("Not a rider");
    return data;
  }

  async me(profileId: string) {
    const rider = await this.resolveRider(profileId);
    const p = rider.profiles as unknown as { full_name: string | null; phone: string | null } | null;
    // The photo the admin put up (read on its own: before the 0080 database update there is no such column).
    const { data: ph } = await this.supabase.admin.from("delivery_partners").select("photo_path").eq("id", rider.id).maybeSingle();
    return {
      photoPath: (ph as { photo_path?: string | null } | null)?.photo_path ?? null,
      id: rider.id,
      name: p?.full_name ?? null,
      phone: p?.phone ? `+${p.phone}` : null,
      vehicle: rider.vehicle,
      isOnline: rider.is_online,
      cashBalance: Number(rider.cash_balance),
    };
  }

  /**
   * The phone's location is switched off or not allowed: forget the last
   * position, so offers go by the rider's region (pincodes) instead of a stale
   * spot on the map. The next fix brings the position back.
   */
  async locationOff(profileId: string) {
    const rider = await this.resolveRider(profileId);
    await this.supabase.admin.from("rider_locations").delete().eq("rider_id", rider.id);
    const region = (await riderRegions(this.supabase.admin, [rider.id])).get(rider.id);
    return { region: region ? [...region].sort() : [] };
  }

  /** Go online (starts a shift) or offline (ends it). */
  async setOnline(profileId: string, online: boolean) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    if (online === rider.is_online) return { isOnline: online };
    await db.from("delivery_partners").update({ is_online: online }).eq("id", rider.id);
    if (online) {
      await db.from("rider_shifts").insert({ rider_id: rider.id });
    } else {
      const { data: shift } = await db
        .from("rider_shifts")
        .select("id")
        .eq("rider_id", rider.id)
        .is("ended_at", null)
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (shift) await db.from("rider_shifts").update({ ended_at: new Date().toISOString() }).eq("id", shift.id);
    }
    return { isOnline: online };
  }

  /**
   * Store a batch of GPS fixes: every point goes to the trail (tagged with the
   * open trip), the newest becomes the live position the customer's map shows.
   * Ignored when the rider is offline with nothing to deliver.
   */
  async locations(profileId: string, input: RiderLocationBatchInput) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    if (!rider.is_online) {
      const { count } = await db.from("orders").select("id", { count: "exact", head: true }).eq("rider_id", rider.id).in("status", RIDER_ACTIVE);
      if (!count) return { stored: 0 };
    }
    const { data: trip } = await db.from("trips").select("id").eq("rider_id", rider.id).is("ended_at", null).maybeSingle();
    const points = [...input.points].sort((a, b) => a.at.localeCompare(b.at));

    const { error } = await db.from("rider_location_points").insert(
      points.map((p) => ({ rider_id: rider.id, trip_id: trip?.id ?? null, lat: p.lat, lng: p.lng, speed_kmh: p.speedKmh ?? null, recorded_at: p.at })),
    );
    // The trail is a log; never fail live tracking because of it (e.g. before 0018 is applied).
    if (error) console.error("[rider] trail insert", error.message);

    const last = points[points.length - 1];
    await db.from("rider_locations").upsert({
      rider_id: rider.id,
      lat: last.lat,
      lng: last.lng,
      heading: last.heading ?? null,
      speed_kmh: last.speedKmh ?? null,
      updated_at: new Date().toISOString(),
    });
    return { stored: points.length };
  }

  /**
   * Packed, unclaimed orders near this rider. Broadcast, not reserved:
   * every nearby online rider sees the same list until someone accepts.
   */
  async offers(profileId: string) {
    return (await this.nearby(profileId)).open;
  }

  /** Orders this rider skipped that still need a rider, so a mistaken skip can be taken back. */
  async skippedOffers(profileId: string) {
    return (await this.nearby(profileId)).skipped;
  }

  /**
   * Coming up: orders a nearby shop has accepted and is still packing, and
   * packed slot orders kept back so one rider takes the whole trip. Counted
   * per shop and slot, so the rider knows work is on the way and stays near.
   * Nothing to accept here: they ring as offers when they are ready.
   */
  async coming(profileId: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    if (!rider.is_online) return [];
    const { data } = await db
      .from("orders")
      .select("id, status, vertical_type, is_quick, batch_id, group_id, ready_by, dealer_id, dealers(shop_name, lat, lng), addresses(pincode), delivery_slots(starts_at, ends_at)")
      .in("status", ["ACCEPTED", "PACKING", "PACKED"])
      .is("rider_id", null);
    const rows = data ?? [];
    // A packed order counts only while its trip is kept back; otherwise it is an offer already.
    const batchIds = [...new Set(rows.map((o) => o.batch_id as string | null).filter(Boolean))] as string[];
    const { data: batches } = batchIds.length ? await db.from("delivery_batches").select("id").in("id", batchIds).eq("status", "open") : { data: [] as { id: string }[] };
    const held = new Set((batches ?? []).map((b) => b.id as string));
    // A ready part of a two-bakery order waits for the other bakery: still "coming".
    const groupMap = await groupsOf(db, rows.map((o) => o.group_id as string | null).filter(Boolean) as string[]);
    const waitingGroups = new Set([...groupMap].filter(([, g]) => !g.ready).map(([id]) => id));
    const soon = Date.now() + BAKERY_COMING_MIN * 60_000;
    const waiting = rows
      .filter((o) => o.status !== "PACKED" || (o.batch_id && held.has(o.batch_id as string)) || (!!o.group_id && waitingGroups.has(o.group_id as string)))
      // A bakery order is accepted days ahead: it counts as "coming" only close to its delivery time.
      .filter((o) => {
        if (o.vertical_type !== "bakery") return true;
        const slot = (Array.isArray(o.delivery_slots) ? o.delivery_slots[0] : o.delivery_slots) as { starts_at: string } | null;
        return !slot || slotSendAt(slot.starts_at).getTime() <= soon;
      });
    if (!waiting.length) return [];

    const packedIds = waiting.filter((o) => o.status === "PACKED").map((o) => o.id as string);
    const { data: hist } = packedIds.length ? await db.from("order_status_history").select("order_id, created_at").in("order_id", packedIds).eq("to_status", "PACKED") : { data: [] as { order_id: string; created_at: string }[] };
    const packedAt = new Map<string, number>();
    for (const h of hist ?? []) packedAt.set(h.order_id as string, Math.max(packedAt.get(h.order_id as string) ?? 0, new Date(h.created_at as string).getTime()));

    const { data: loc } = await db.from("rider_locations").select("lat, lng").eq("rider_id", rider.id).maybeSingle();
    // Location off: the rider's region (pincodes) stands in for "near the shop".
    const region = loc ? undefined : (await riderRegions(db, [rider.id])).get(rider.id);
    type Group = { key: string; shopName: string; vertical: string; slot: { startsAt: string; endsAt: string } | null; orders: number; packed: number; by: number; lastPacked: number; callAt: number };
    const groups = new Map<string, Group>();
    for (const o of waiting) {
      const dealer = (Array.isArray(o.dealers) ? o.dealers[0] : o.dealers) as { shop_name: string; lat: number | null; lng: number | null } | null;
      // Same reach as offers: nearby shops, or with location off the rider's region.
      if (loc && dealer?.lat != null && haversineKm(loc, { lat: dealer.lat, lng: dealer.lng! }) > RIDER_OFFER_RADIUS_KM) continue;
      if (!loc && !inRegion(region, [((Array.isArray(o.addresses) ? o.addresses[0] : o.addresses) as { pincode: string | null } | null)?.pincode])) continue;
      const slot = (Array.isArray(o.delivery_slots) ? o.delivery_slots[0] : o.delivery_slots) as { starts_at: string; ends_at: string } | null;
      const inSlot = slot && !o.is_quick ? slot : null;
      const key = `${o.dealer_id}|${inSlot?.starts_at ?? "now"}`;
      const g = groups.get(key) ?? { key, shopName: dealer?.shop_name ?? "", vertical: o.vertical_type as string, slot: inSlot ? { startsAt: inSlot.starts_at, endsAt: inSlot.ends_at } : null, orders: 0, packed: 0, by: 0, lastPacked: 0, callAt: o.vertical_type === "bakery" && inSlot ? slotSendAt(inSlot.starts_at).getTime() : 0 };
      g.orders += 1;
      if (o.status === "PACKED") {
        g.packed += 1;
        g.lastPacked = Math.max(g.lastPacked, packedAt.get(o.id as string) ?? 0);
      } else if (o.ready_by) {
        g.by = Math.max(g.by, new Date(o.ready_by as string).getTime());
      }
      groups.set(key, g);
    }
    return [...groups.values()]
      .map(({ by, lastPacked, callAt, ...g }) => ({
        ...g,
        // Still packing: the time the shop must have it ready by. All packed: the short wait for one more order.
        // A bakery's ready orders wait for their delivery time: riders are called 15 minutes before it.
        expectedAt: iso(Math.max(callAt, g.packed < g.orders ? by : lastPacked ? lastPacked + TRIP_BUFFER_MIN * 60_000 : 0)),
      }))
      .sort((a, b) => (a.expectedAt ?? "9").localeCompare(b.expectedAt ?? "9"));
  }

  /** Show a skipped order again (the rider changed their mind). */
  async unskip(profileId: string, orderId: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    const { data: o } = await db.from("orders").select("batch_id, group_id").eq("id", orderId).maybeSingle();
    const { data: rest } = o?.batch_id ? await db.from("orders").select("id").eq("batch_id", o.batch_id) : o?.group_id ? await db.from("orders").select("id").eq("group_id", o.group_id) : { data: null };
    const ids = [...new Set([orderId, ...(rest ?? []).map((r) => r.id as string)])];
    await db.from("rider_offers").delete().in("order_id", ids).eq("rider_id", rider.id).eq("outcome", "rejected");
    return { ok: true };
  }

  private async nearby(profileId: string) {
    const none = { open: [] as Record<string, unknown>[], skipped: [] as Record<string, unknown>[] };
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    if (!rider.is_online) return none;

    const { data: inHand } = await db.from("orders").select("id, batch_id").eq("rider_id", rider.id).in("status", RIDER_ACTIVE);
    const active = inHand?.length ?? 0;
    if (active >= RIDER_MAX_ACTIVE_ORDERS) return none;
    // On a slot trip the rider follows its route to the end: nothing new until it is done.
    if ((inHand ?? []).some((o) => o.batch_id)) return none;
    const free = !active;

    const { data: loc } = await db.from("rider_locations").select("lat, lng").eq("rider_id", rider.id).maybeSingle();

    const { data } = await db
      .from("orders")
      .select(ORDER_SELECT)
      .eq("status", "PACKED")
      .is("rider_id", null)
      .order("created_at");
    type Row = { id: string; dealers: unknown; addresses: unknown } & Record<string, unknown>;
    const all = (data ?? []).map(normaliseItems) as unknown as Row[];
    // Slot batches: hidden while the shop still packs; then one job of several
    // orders, offered only to a rider with nothing in hand.
    const batchIds = [...new Set(all.map((o) => o.batch_id as string | null).filter(Boolean))] as string[];
    const { data: batches } = batchIds.length ? await db.from("delivery_batches").select("id, status").in("id", batchIds) : { data: [] as { id: string; status: string }[] };
    const held = new Set((batches ?? []).filter((b) => b.status === "open").map((b) => b.id as string));
    const size = new Map<string, number>();
    for (const o of all) if (o.batch_id && !held.has(o.batch_id as string)) size.set(o.batch_id as string, (size.get(o.batch_id as string) ?? 0) + 1);
    // Two-bakery orders: hidden until both bakeries are ready; then one job (two pickups,
    // one delivery), offered only to a rider with nothing in hand.
    const groupMap = await groupsOf(db, all.map((o) => o.group_id as string | null).filter(Boolean) as string[]);
    const groupOf = (o: Row) => (o.group_id ? groupMap.get(o.group_id as string) : undefined);
    const packed = all
      .filter((o) => !o.batch_id || (!held.has(o.batch_id as string) && (free || size.get(o.batch_id as string) === 1)))
      .filter((o) => {
        const g = groupOf(o);
        return !g || (g.ready && free);
      })
      .map((o): Row => {
        const g = groupOf(o);
        const parts = g ? g.parts.filter((p) => p.status === "PACKED" && !p.rider_id).length : 1;
        return { ...o, batch_size: o.batch_id ? size.get(o.batch_id as string) ?? 1 : 1, ...(g && parts > 1 ? { group_size: parts } : { group_id: null }) };
      });
    if (!packed.length) return none;

    // Orders this rider skipped stay hidden until riders are rung again for them.
    const { data: declined } = await db.from("rider_offers").select("order_id, created_at").eq("rider_id", rider.id).eq("outcome", "rejected");
    const rungAt = new Map(packed.map((o) => [o.id, (o.rider_rung_at as string | null) ?? null]));
    const hidden = new Set((declined ?? []).filter((d) => { const r = rungAt.get(d.order_id as string); return !r || d.created_at >= r; }).map((d) => d.order_id));

    // Location off: the rider's region (pincodes) stands in for "near the shop".
    const region = loc ? undefined : (await riderRegions(db, [rider.id])).get(rider.id);
    const near = packed
      .filter((o) => !!loc || inRegion(region, [(o.addresses as unknown as { pincode: string | null } | null)?.pincode]))
      .map((o) => {
        const dealer = o.dealers as unknown as { shop_name: string; lat: number | null; lng: number | null };
        const addr = o.addresses as unknown as { lat: number | null; lng: number | null };
        const distanceKm =
          loc && dealer?.lat != null ? Math.round(haversineKm(loc, { lat: dealer.lat, lng: dealer.lng! }) * 10) / 10 : null;
        const dropKm =
          dealer?.lat != null && addr?.lat != null
            ? Math.round(haversineKm({ lat: dealer.lat, lng: dealer.lng! }, { lat: addr.lat, lng: addr.lng! }) * 10) / 10
            : null;
        return { ...o, distance_km: distanceKm, drop_km: dropKm };
      })
      // Only nearby shops (with location off: the region filter above).
      .filter((o) => o.distance_km === null || o.distance_km <= RIDER_OFFER_RADIUS_KM);
    return { open: near.filter((o) => !hidden.has(o.id)), skipped: near.filter((o) => hidden.has(o.id)) };
  }

  /**
   * First tap wins: the claim is a single conditional update, so exactly one
   * rider gets it. An order of a slot batch brings the whole batch with it.
   */
  async accept(profileId: string, orderId: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;

    const { count: active } = await db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("rider_id", rider.id)
      .in("status", RIDER_ACTIVE);
    if ((active ?? 0) >= RIDER_MAX_ACTIVE_ORDERS) throw new BadRequestException("You already have the maximum orders");

    const { data: target } = await db.from("orders").select("batch_id, group_id").eq("id", orderId).maybeSingle();
    let ids = [orderId];
    // Bought at two bakeries: one rider takes both parts, and only once both are ready.
    let together = false;
    if (target?.group_id) {
      const g = (await groupsOf(db, [target.group_id as string])).get(target.group_id as string);
      if (g) {
        if (!g.ready) throw new BadRequestException("The other bakery is still getting its part ready");
        const parts = g.parts.filter((p) => p.status === "PACKED" && !p.rider_id).map((p) => p.id).sort();
        if (parts.length > 1) {
          if (active) throw new BadRequestException("Finish your current deliveries first; these two go together");
          ids = parts;
          together = true;
        }
      }
    }
    if (target?.batch_id) {
      const { data: rows } = await db.from("orders").select("id").eq("batch_id", target.batch_id).eq("status", "PACKED").is("rider_id", null).order("created_at");
      if ((rows?.length ?? 0) > 1) {
        if (active) throw new BadRequestException("Finish your current deliveries first; these go together in one trip");
        // the whole batch goes to one rider: whoever flips it first
        const { data: won } = await db.from("delivery_batches").update({ status: "taken", rider_id: rider.id, updated_at: new Date().toISOString() }).eq("id", target.batch_id).eq("status", "released").select("id");
        if (!won?.length) return { accepted: false, reason: "taken" };
        ids = rows!.map((r) => r.id as string);
      }
    }

    // Claim, status change and history happen together; if another rider got it first, we lose cleanly.
    let taken = 0;
    for (const id of ids) {
      let claimed = true;
      try {
        await this.orders.transition({ orderId: id, to: "RIDER_ASSIGNED", actorId: rider.profile_id, note: together ? "Rider accepted both parts of the order" : ids.length > 1 ? "Rider accepted the slot batch" : "Rider accepted", riderId: rider.id });
      } catch (e) {
        if (!(e instanceof ConflictException || e instanceof BadRequestException)) throw e;
        claimed = false; // taken by someone else, or no longer PACKED
      }
      if (claimed) taken += 1;
      await db.from("rider_offers").upsert({ order_id: id, rider_id: rider.id, outcome: claimed ? "won" : "lost" }, { onConflict: "order_id,rider_id" });
      // Two riders tapping at once both start with the same part: whoever loses it stops here, so the parts never split.
      if (together && !claimed && !taken) break;
    }
    if (!taken) return { accepted: false, reason: "taken" };
    if (target?.batch_id && ids.length === 1) await db.from("delivery_batches").update({ status: "taken", rider_id: rider.id, updated_at: new Date().toISOString() }).eq("id", target.batch_id).eq("status", "released");
    return { accepted: true, orders: taken };
  }

  /** Hide a broadcast order from this rider's list. */
  async reject(profileId: string, orderId: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    // Skipping one order of a slot batch skips the batch.
    const { data: o } = await db.from("orders").select("batch_id, group_id").eq("id", orderId).maybeSingle();
    const { data: rest } = o?.batch_id
      ? await db.from("orders").select("id").eq("batch_id", o.batch_id).eq("status", "PACKED").is("rider_id", null)
      : o?.group_id
        ? await db.from("orders").select("id").eq("group_id", o.group_id).eq("status", "PACKED").is("rider_id", null)
        : { data: null };
    const ids = [...new Set([orderId, ...(rest ?? []).map((r) => r.id as string)])];
    const at = new Date().toISOString();
    await db.from("rider_offers").upsert(ids.map((id) => ({ order_id: id, rider_id: rider.id, outcome: "rejected", created_at: at })), { onConflict: "order_id,rider_id" });
    return { rejected: true };
  }

  /** The rider's current work: assigned orders plus the open trip's stops. */
  async tasks(profileId: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    const { data: orders } = await db
      .from("orders")
      .select(ORDER_SELECT)
      .eq("rider_id", rider.id)
      .in("status", RIDER_ACTIVE)
      .order("created_at")
      .then((r) => ({ ...r, data: r.data?.map(normaliseItems) }));

    // A trip with nothing left to deliver is closed here, so it can never keep "Picked up" switched off in the app.
    await this.settleTrips(rider.id);
    const { data: trip } = await db
      .from("trips")
      .select("id, dealer_id, started_at, total_km, trip_stops(order_id, seq, actual_seq, arrived_at, delivered_at, failed_at, returned_at, cash_collected)")
      .eq("rider_id", rider.id)
      .is("ended_at", null)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    return { orders: orders ?? [], trip: trip ?? null };
  }

  /**
   * Pick up the assigned orders at the same shop in one go (up to 3, or a whole slot batch): each moves
   * PICKED_UP → OUT_FOR_DELIVERY and together they form a trip whose stops
   * are sequenced oldest customer first.
   */
  async pickup(profileId: string, input: RiderPickupInput) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;

    const { data: asked } = await db
      .from("orders")
      .select("id, status, rider_id, dealer_id, group_id, created_at, dealers(lat, lng), addresses(lat, lng)")
      .in("id", input.orderIds);
    if (!asked || asked.length !== input.orderIds.length) throw new NotFoundException("Order not found");
    for (const o of asked) {
      if (o.rider_id !== rider.id) throw new ForbiddenException("Not your order");
      if (o.status !== "RIDER_ASSIGNED") throw new BadRequestException(`${o.id} is ${o.status}`);
    }
    // One trip collects from one shop. A rider can hold single orders of two shops, and app builds up to
    // December 2026 send them all in one go: then this trip takes the shop the rider is at (the nearest to
    // their last position; with no position, the shop of the oldest order). The rest stay "to collect"
    // and are picked up after this trip.
    let orders = asked;
    if (new Set(asked.map((o) => o.dealer_id)).size > 1) {
      const { data: at } = await db.from("rider_locations").select("lat, lng").eq("rider_id", rider.id).maybeSingle();
      const km = (o: (typeof asked)[number]) => {
        const d = o.dealers as unknown as { lat: number | null; lng: number | null } | null;
        return at?.lat != null && at?.lng != null && d?.lat != null && d?.lng != null ? haversineKm({ lat: at.lat, lng: at.lng }, { lat: d.lat, lng: d.lng }) : null;
      };
      const first = [...asked].sort((a, b) => (km(a) ?? 1e9) - (km(b) ?? 1e9) || a.created_at.localeCompare(b.created_at))[0];
      orders = asked.filter((o) => o.dealer_id === first.dealer_id);
    }
    const orderIds = orders.map((o) => o.id);

    // A trip with nothing left to deliver (every stop handled, or a pickup that stopped halfway) is closed first.
    await this.settleTrips(rider.id);
    const { data: openTrips } = await db.from("trips").select("id").eq("rider_id", rider.id).is("ended_at", null).limit(1);
    if (openTrips?.length) {
      // The second bakery of a two-bakery order: its part joins the trip the first part is on.
      const tripId = openTrips[0].id as string;
      const { data: on } = await db.from("trip_stops").select("seq, delivered_at, failed_at, orders(group_id)").eq("trip_id", tripId);
      const onTrip = new Set((on ?? []).filter((x) => !x.delivered_at && !x.failed_at).map((x) => ((Array.isArray(x.orders) ? x.orders[0] : x.orders) as { group_id: string | null } | null)?.group_id).filter(Boolean) as string[]);
      if (!orders.every((o) => o.group_id && onTrip.has(o.group_id as string))) throw new BadRequestException("Finish the current trip first");
      await db.from("trip_stops").delete().in("order_id", orderIds);
      let seq = Math.max(0, ...(on ?? []).map((x) => Number(x.seq)));
      const joined: string[] = [];
      try {
        for (const o of orders) {
          const { error: stopError } = await db.from("trip_stops").insert({ trip_id: tripId, order_id: o.id, seq: ++seq });
          if (stopError) throw new BadRequestException(stopError.message);
          await this.orders.transition({ orderId: o.id, to: "PICKED_UP", actorId: rider.profile_id, note: "Picked up at shop" });
          joined.push(o.id);
          await this.orders.transition({ orderId: o.id, to: "OUT_FOR_DELIVERY", actorId: rider.profile_id });
        }
      } catch (e) {
        const left = orderIds.filter((id) => !joined.includes(id));
        if (left.length) await db.from("trip_stops").delete().eq("trip_id", tripId).in("order_id", left);
        throw e;
      }
      const d = orders[0].dealers as unknown as { lat: number | null; lng: number | null } | null;
      if (d?.lat != null && d?.lng != null) await db.from("orders").update({ pickup_lat: d.lat, pickup_lng: d.lng }).in("id", orderIds);
      return { tripId, stops: orders.length, left: asked.length - orders.length };
    }

    // An order waiting to be collected has no stop yet; one left behind by a pickup that stopped halfway
    // would block the new one (an order has one stop).
    await db.from("trip_stops").delete().in("order_id", orderIds);

    const { data: trip, error } = await db
      .from("trips")
      .insert({ rider_id: rider.id, dealer_id: orders[0].dealer_id })
      .select("id")
      .single();
    if (error) throw new BadRequestException(error.message);

    // Oldest customer first, unless a later one is on the way (shared rule).
    const shop = orders[0].dealers as unknown as { lat: number | null; lng: number | null } | null;
    const point = (o: (typeof orders)[number]) => {
      const a = o.addresses as unknown as { lat: number | null; lng: number | null } | null;
      return a?.lat != null && a?.lng != null ? { lat: a.lat, lng: a.lng } : null;
    };
    const order =
      shop?.lat != null && shop?.lng != null
        ? sequenceStops({ lat: shop.lat, lng: shop.lng }, orders.map((o) => ({ id: o.id, createdAt: o.created_at, point: point(o) })))
        : [...orders].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((o) => o.id);
    const sorted = order.map((id) => orders.find((o) => o.id === id)!);
    // Orders already on their way stay on the trip if a later one fails; the rest go back to "to collect",
    // and a trip nothing left on is removed, so the rider can simply tap "Picked up" again.
    const out: string[] = [];
    try {
      const { error: stopsError } = await db.from("trip_stops").insert(sorted.map((o, i) => ({ trip_id: trip.id, order_id: o.id, seq: i + 1 })));
      if (stopsError) throw new BadRequestException(stopsError.message);
      for (const o of sorted) {
        await this.orders.transition({ orderId: o.id, to: "PICKED_UP", actorId: rider.profile_id, note: "Picked up at shop" });
        out.push(o.id);
        await this.orders.transition({ orderId: o.id, to: "OUT_FOR_DELIVERY", actorId: rider.profile_id });
      }
    } catch (e) {
      const left = sorted.map((o) => o.id).filter((id) => !out.includes(id));
      if (left.length) await db.from("trip_stops").delete().eq("trip_id", trip.id).in("order_id", left);
      if (!out.length) await db.from("trips").delete().eq("id", trip.id);
      throw e;
    }
    // The shop is where the trip starts: the customer's map draws its line and road from here.
    if (shop?.lat != null && shop?.lng != null) {
      await db.from("orders").update({ pickup_lat: shop.lat, pickup_lng: shop.lng }).in("id", sorted.map((o) => o.id));
    }
    return { tripId: trip.id, stops: sorted.length, left: asked.length - sorted.length };
  }

  /**
   * "Deliver this next": move an open stop to the front of the remaining
   * stops. A reason is required and kept on the stop for the admin's log.
   */
  async reorder(profileId: string, orderId: string, reason: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    const { data: stop } = await db.from("trip_stops").select("id, trip_id, seq, delivered_at, failed_at").eq("order_id", orderId).maybeSingle();
    if (!stop) throw new NotFoundException("Stop not found");
    const { data: trip } = await db.from("trips").select("id, rider_id, ended_at").eq("id", stop.trip_id).single();
    if (!trip || trip.rider_id !== rider.id || trip.ended_at) throw new ForbiddenException("Not your trip");
    if (stop.delivered_at || stop.failed_at) throw new BadRequestException("Stop already handled");

    const { data: open } = await db
      .from("trip_stops")
      .select("id, seq")
      .eq("trip_id", stop.trip_id)
      .is("delivered_at", null)
      .is("failed_at", null)
      .order("seq");
    const first = open?.[0]?.seq ?? stop.seq;
    if (first === stop.seq) return { moved: false };
    // Shift the stops in between down by one, then put this one first.
    for (const s of (open ?? []).filter((x) => x.seq >= first && x.seq < stop.seq).reverse()) {
      await db.from("trip_stops").update({ seq: s.seq + 1 }).eq("id", s.id);
    }
    await db.from("trip_stops").update({ seq: first, reorder_reason: reason }).eq("id", stop.id);
    return { moved: true };
  }

  /**
   * The parts of a two-bakery order that go with this one at the door: the other
   * part, out with the same rider. Refuses while a part is still to be collected
   * at its bakery: the customer gets everything in one visit.
   */
  private async together(riderId: string, orderId: string): Promise<string[]> {
    const db = this.supabase.admin;
    const { data: o } = await db.from("orders").select("group_id").eq("id", orderId).maybeSingle();
    if (!o?.group_id) return [];
    const { data: rest } = await db.from("orders").select("id, status, rider_id, dealers(shop_name)").eq("group_id", o.group_id).neq("id", orderId).neq("status", "CANCELLED");
    const mine = (rest ?? []).filter((x) => x.rider_id === riderId);
    const waiting = mine.find((x) => x.status === "RIDER_ASSIGNED");
    if (waiting) {
      const shop = ((Array.isArray(waiting.dealers) ? waiting.dealers[0] : waiting.dealers) as { shop_name: string } | null)?.shop_name;
      throw new BadRequestException(`Collect the other part${shop ? ` from ${shop}` : ""} first. Both go to the customer together.`);
    }
    return mine.filter((x) => x.status === "OUT_FOR_DELIVERY").map((x) => x.id as string);
  }

  /**
   * OTP handover: verify, mark delivered, log cash on the stop and the rider.
   * A two-bakery order is handed over in one go: one code, both parts delivered.
   */
  async deliver(profileId: string, input: RiderDeliverInput) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;

    const { data: order } = await db
      .from("orders")
      .select("id, status, rider_id, otp_hash, est_amount, final_amount, advance_paid, payment_mode")
      .eq("id", input.orderId)
      .maybeSingle();
    if (!order || order.rider_id !== rider.id) throw new ForbiddenException("Not your order");
    if (order.status !== "OUT_FOR_DELIVERY") throw new BadRequestException(`Order is ${order.status}`);

    const ok = order.otp_hash ? await bcrypt.compare(input.otp, order.otp_hash) : false;
    if (!ok) throw new BadRequestException("Wrong OTP");

    const withIt = await this.together(rider.id, order.id);
    const { data: others } = withIt.length ? await db.from("orders").select("id, status, rider_id, otp_hash, est_amount, final_amount, advance_paid, payment_mode").in("id", withIt) : { data: [] as (typeof order)[] };

    let total = 0;
    for (const o of [order, ...(others ?? [])]) {
      // A custom cake's advance is already with the bakery: only the rest is collected.
      const amount = dueAtDoor(o);
      const cash = input.payment === "cash" ? amount : 0;
      await this.orders.transition({
        orderId: o.id,
        to: "DELIVERED",
        actorId: rider.profile_id,
        note: input.payment === "cash" ? `Cash collected ₹${amount}` : "Paid by UPI",
      });
      await db.from("payments").insert({ order_id: o.id, method: input.payment === "cash" ? "cash" : "upi_qr", amount, status: "captured" });
      await this.closeStop(rider.id, o.id, { delivered_at: new Date().toISOString(), cash_collected: cash });
      total += cash;
    }
    if (total > 0) {
      await db.from("delivery_partners").update({ cash_balance: Number(rider.cash_balance) + total }).eq("id", rider.id);
    }
    return { delivered: true, cashCollected: total };
  }

  /** Mark a stop failed (app enforces call-and-wait first); the trip continues. */
  async fail(profileId: string, input: RiderFailInput) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    const { data: order } = await db.from("orders").select("id, status, rider_id").eq("id", input.orderId).maybeSingle();
    if (!order || order.rider_id !== rider.id) throw new ForbiddenException("Not your order");
    if (order.status !== "OUT_FOR_DELIVERY") throw new BadRequestException(`Order is ${order.status}`);

    // A two-bakery order is one visit: when it fails, both parts fail.
    const withIt = await this.together(rider.id, order.id).catch(() => [] as string[]);
    for (const id of [order.id as string, ...withIt]) {
      await db.from("delivery_attempts").insert({
        order_id: id,
        rider_id: rider.id,
        reason: input.reason,
        photo_path: input.photoPath ?? null,
      });
      await this.orders.transition({ orderId: id, to: "DELIVERY_FAILED", actorId: rider.profile_id, note: input.reason });
      await this.closeStop(rider.id, id, { failed_at: new Date().toISOString() });
    }
    void this.support.autoTicketFailedDelivery(order.id, input.reason);
    return { failed: true };
  }

  /** Failed packet handed back at the shop after the last stop. */
  async returnToShop(profileId: string, orderId: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    const { data: order } = await db.from("orders").select("id, status, rider_id").eq("id", orderId).maybeSingle();
    if (!order || order.rider_id !== rider.id) throw new ForbiddenException("Not your order");
    if (order.status !== "DELIVERY_FAILED") throw new BadRequestException(`Order is ${order.status}`);
    await this.orders.transition({ orderId, to: "RETURNED", actorId: rider.profile_id, note: "Returned to shop" });
    await db.from("trip_stops").update({ returned_at: new Date().toISOString() }).eq("order_id", orderId);
    return { returned: true };
  }

  /**
   * Who to call for this order. name/phone is the person at the door: the
   * receiver the customer named on the address, else the customer. When they
   * differ, orderedBy is the customer who placed (and holds the OTP for) the order.
   * Today the real numbers; later masked ones — same endpoint.
   */
  async contact(profileId: string, orderId: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    const { data: order } = await db.from("orders").select("id, rider_id, customer_id, addresses(receiver_name, receiver_phone)").eq("id", orderId).maybeSingle();
    if (!order || order.rider_id !== rider.id) throw new ForbiddenException("Not your order");
    const { data: profile } = await db.from("profiles").select("phone, full_name").eq("id", order.customer_id).single();
    const customer = { name: profile?.full_name ?? null, phone: profile?.phone ? `+${profile.phone}` : null };
    const a = order.addresses as unknown as { receiver_name: string | null; receiver_phone: string | null } | null;
    if (!a?.receiver_phone || a.receiver_phone === profile?.phone) return { ...customer, orderedBy: null };
    return { name: a.receiver_name, phone: `+${a.receiver_phone}`, orderedBy: customer };
  }

  /** Today's numbers for the rider's Home. */
  async summary(profileId: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);

    const { data: trips } = await db
      .from("trips")
      .select("id, total_km, trip_stops(delivered_at, failed_at, cash_collected)")
      .eq("rider_id", rider.id)
      .gte("started_at", dayStart.toISOString());

    let deliveries = 0;
    let failed = 0;
    let cash = 0;
    let km = 0;
    for (const t of trips ?? []) {
      km += Number(t.total_km ?? 0);
      for (const s of (t.trip_stops as { delivered_at: string | null; failed_at: string | null; cash_collected: number }[]) ?? []) {
        if (s.delivered_at) deliveries += 1;
        if (s.failed_at) failed += 1;
        cash += Number(s.cash_collected);
      }
    }
    return { deliveries, failed, km: Math.round(km * 10) / 10, cashToday: cash, cashInHand: Number(rider.cash_balance) };
  }

  /** Finished trips, newest first, with their stops. */
  async history(profileId: string) {
    const rider = await this.resolveRider(profileId);
    const { data } = await this.supabase.admin
      .from("trips")
      .select(
        "id, started_at, ended_at, total_km, trip_stops(order_id, seq, actual_seq, delivered_at, failed_at, cash_collected, orders(display_id, est_amount, final_amount))",
      )
      .eq("rider_id", rider.id)
      .not("ended_at", "is", null)
      .order("started_at", { ascending: false })
      .limit(50);
    return data ?? [];
  }

  /** Where the cash in hand came from today (order by order) and past hand-overs. */
  async cash(profileId: string) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const [{ data: stops }, { data: subs }] = await Promise.all([
      db
        .from("trip_stops")
        .select("order_id, delivered_at, cash_collected, trips!inner(rider_id), orders(display_id, payment_mode)")
        .eq("trips.rider_id", rider.id)
        .gte("delivered_at", dayStart.toISOString())
        .order("delivered_at", { ascending: false }),
      db
        .from("cash_submissions")
        .select("id, business_date, expected, submitted, mismatch_note, verified_by, created_at")
        .eq("rider_id", rider.id)
        .order("business_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(14),
    ]);
    return {
      inHand: Number(rider.cash_balance),
      today: (stops ?? []).map((x) => {
        const o = x.orders as unknown as { display_id: string; payment_mode: string } | null;
        return { orderId: x.order_id, displayId: o?.display_id ?? "", deliveredAt: x.delivered_at, cash: Number(x.cash_collected) };
      }),
      handovers: (subs ?? []).map((h) => ({
        id: h.id,
        date: h.business_date,
        expected: Number(h.expected),
        submitted: h.submitted == null ? null : Number(h.submitted),
        note: h.mismatch_note,
        verified: !!h.verified_by,
      })),
    };
  }

  /**
   * Cash hand-over: records it for the admin to count and clears the balance.
   * Adds to the rider's hand-over that is still waiting to be counted; once
   * the admin has counted it, the next hand-over starts a new row.
   */
  async cashSubmit(profileId: string, input: RiderCashSubmitInput) {
    const rider = await this.resolveRider(profileId);
    const db = this.supabase.admin;
    const expected = Number(rider.cash_balance);
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // Indian date
    const note = (e: number, s: number) => (s === e ? null : `expected ₹${e}, handed ₹${s}`);
    const { data: open } = await db
      .from("cash_submissions")
      .select("id, expected, submitted")
      .eq("rider_id", rider.id)
      .is("verified_by", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (open) {
      const e = Number(open.expected) + expected;
      const s = Number(open.submitted ?? 0) + input.amount;
      const { error } = await db.from("cash_submissions").update({ business_date: today, expected: e, submitted: s, mismatch_note: note(e, s) }).eq("id", open.id);
      if (error) throw new BadRequestException(error.message);
    } else {
      const { error } = await db
        .from("cash_submissions")
        .insert({ rider_id: rider.id, business_date: today, expected, submitted: input.amount, mismatch_note: note(expected, input.amount) });
      if (error) throw new BadRequestException(error.message);
    }
    await db.from("delivery_partners").update({ cash_balance: Math.max(0, expected - input.amount) }).eq("id", rider.id);
    return { expected, submitted: input.amount };
  }

  /**
   * Fill the stop row and, when it was the trip's last open stop, close the
   * trip with a straight-line km total (shop → stops in delivered order).
   */
  private async closeStop(riderId: string, orderId: string, patch: Record<string, unknown>) {
    const db = this.supabase.admin;
    const { data: stop } = await db.from("trip_stops").select("id, trip_id").eq("order_id", orderId).maybeSingle();
    if (!stop) return; // order delivered without a trip (shouldn't happen, but never block a handover)

    const { data: all } = await db
      .from("trip_stops")
      .select("id, order_id, delivered_at, failed_at, actual_seq")
      .eq("trip_id", stop.trip_id);
    const done = (all ?? []).filter((s) => s.id !== stop.id && (s.delivered_at || s.failed_at)).length;
    await db.from("trip_stops").update({ ...patch, actual_seq: done + 1 }).eq("id", stop.id);
    await this.closeTripIfDone(stop.trip_id, riderId);
  }

  /**
   * Close the trip when no stop on it is still to be delivered. A stop is still to be delivered while it is
   * neither delivered nor failed AND its order is still out with this rider. So a stop whose order was taken
   * away, cancelled or never left the shop does not hold the trip open for ever.
   */
  private async closeTripIfDone(tripId: string, riderId: string): Promise<boolean> {
    const db = this.supabase.admin;
    const { data: stops, error } = await db.from("trip_stops").select("id, delivered_at, failed_at, orders(status, rider_id)").eq("trip_id", tripId);
    if (error) return false; // never close a trip on a failed read
    const live = (stops ?? []).filter((s) => {
      if (s.delivered_at || s.failed_at) return false;
      const o = (Array.isArray(s.orders) ? s.orders[0] : s.orders) as { status: string; rider_id: string | null } | null;
      return !!o && o.rider_id === riderId && (o.status === "PICKED_UP" || o.status === "OUT_FOR_DELIVERY");
    });
    if (live.length) return false;
    const km = await this.tripKm(tripId);
    await db.from("trips").update({ ended_at: new Date().toISOString(), total_km: km }).eq("id", tripId).is("ended_at", null);
    return true;
  }

  /**
   * Close every open trip of this rider that has nothing left to deliver. A trip started in the last two
   * minutes is left alone: a pickup may still be moving its orders out (pickup() undoes itself if it fails).
   */
  private async settleTrips(riderId: string) {
    const { data: open } = await this.supabase.admin.from("trips").select("id, started_at").eq("rider_id", riderId).is("ended_at", null);
    for (const t of open ?? []) {
      if (Date.now() - new Date(t.started_at as string).getTime() < 2 * 60_000) continue;
      await this.closeTripIfDone(t.id as string, riderId);
    }
  }

  private async tripKm(tripId: string): Promise<number> {
    const db = this.supabase.admin;
    // Road actually ridden, from the GPS trail (ignoring jitter under 15 m).
    const { data: trail } = await db.from("rider_location_points").select("lat, lng").eq("trip_id", tripId).order("recorded_at");
    if (trail && trail.length >= 2) {
      let km = 0;
      for (let i = 1; i < trail.length; i++) {
        const step = haversineKm(trail[i - 1], trail[i]);
        if (step >= 0.015) km += step;
      }
      if (km > 0.2) return Math.round(km * 10) / 10;
    }
    // No usable trail: straight lines shop → stops in delivered order.
    const { data: trip } = await db
      .from("trips")
      .select("dealer_id, dealers(lat, lng), trip_stops(actual_seq, orders(addresses(lat, lng)))")
      .eq("id", tripId)
      .single();
    if (!trip) return 0;
    const dealer = trip.dealers as unknown as { lat: number | null; lng: number | null };
    if (dealer?.lat == null) return 0;
    const stops = ((trip.trip_stops as unknown as { actual_seq: number | null; orders: { addresses: { lat: number | null; lng: number | null } } }[]) ?? [])
      .filter((s) => s.actual_seq != null && s.orders?.addresses?.lat != null)
      .sort((a, b) => (a.actual_seq ?? 0) - (b.actual_seq ?? 0));
    let prev = { lat: dealer.lat, lng: dealer.lng! };
    let km = 0;
    for (const s of stops) {
      const point = { lat: s.orders.addresses.lat!, lng: s.orders.addresses.lng! };
      km += haversineKm(prev, point);
      prev = point;
    }
    return Math.round(km * 10) / 10;
  }
}
