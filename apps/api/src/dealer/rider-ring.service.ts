import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { RIDER_MAX_ACTIVE_ORDERS, RIDER_OFFER_RADIUS_KM, haversineKm } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { PushService } from "../push/push.service";
import { dueAtDoor } from "../orders/due";
import { groupsOf } from "../orders/group";
import { inRegion, orderPincodes, riderRegions } from "../rider/region";

/** Ring riders again this often while a packed order has none … */
export const RIDER_RERING_MIN = 5;
/** … and after this many rings (half an hour), every 10 minutes until someone takes it. */
const SLOW_AFTER_RINGS = 6;
const SLOW_RERING_MIN = 10;
/** Everyone nearby skipped it: remind them sooner. */
const ALL_SKIPPED_MIN = 2;
const SWEEP_MS = 60_000;

/**
 * Packed orders are broadcast to nearby online riders. If nobody accepts,
 * they are rung again (every 5 minutes, sooner when everyone skipped, then
 * every 10 minutes after half an hour) until someone takes it, and the
 * riders who skipped see it again each time.
 */
@Injectable()
export class RiderRingService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  constructor(
    private readonly supabase: SupabaseService,
    private readonly push: PushService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep().catch((e) => console.error("[rider-ring] sweep", e)), SWEEP_MS);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Every minute: ring again any packed order with no rider whose time has
   * come (5 min, then 10 min after half an hour), or sooner (2 min) when
   * every nearby rider skipped it. It never stops while the order waits.
   */
  private async sweep() {
    const db = this.supabase.admin;
    const now = Date.now();
    const { data } = await db
      .from("orders")
      .select("id, dealer_id, rider_rings, rider_rung_at, batch_id, group_id")
      .eq("status", "PACKED")
      .is("rider_id", null)
      .or(`rider_rung_at.is.null,rider_rung_at.lt.${new Date(now - ALL_SKIPPED_MIN * 60_000).toISOString()}`)
      .order("created_at")
      .limit(100);
    // A batch rings once, through its oldest order; ring() stamps the rest.
    const seen = new Set<string>();
    for (const o of data ?? []) {
      if (o.batch_id) {
        if (seen.has(o.batch_id as string)) continue;
        seen.add(o.batch_id as string);
      }
      // The two parts of a two-bakery order ring once, through the first; ring() stamps the other.
      if (o.group_id) {
        if (seen.has(o.group_id as string)) continue;
        seen.add(o.group_id as string);
      }
      const rungAt = o.rider_rung_at ? new Date(o.rider_rung_at as string).getTime() : 0;
      const every = (o.rider_rings ?? 0) >= SLOW_AFTER_RINGS ? SLOW_RERING_MIN : RIDER_RERING_MIN;
      if (!rungAt || now - rungAt >= every * 60_000) {
        await this.ring(o.id as string);
        continue;
      }
      // Everyone it went to has skipped it: no point waiting the full 5 minutes.
      const near = await this.nearRiders(o.dealer_id as string, [o.id as string], !!o.batch_id);
      if (!near.length) continue;
      const { data: skips } = await db.from("rider_offers").select("rider_id").eq("order_id", o.id).eq("outcome", "rejected").gte("created_at", o.rider_rung_at as string);
      const skipped = new Set((skips ?? []).map((s) => s.rider_id as string));
      if (near.every((r) => skipped.has(r.id))) await this.ring(o.id as string);
    }
  }

  /**
   * Online riders near the shop who still have room. A rider whose phone gives
   * no location is matched by region instead: the pincodes of these orders
   * against the rider's own (see riderRegions).
   */
  private async nearRiders(dealerId: string, orderIds: string[], freeOnly = false) {
    const db = this.supabase.admin;
    const [{ data: shop }, { data: riders }] = await Promise.all([
      db.from("dealers").select("lat, lng").eq("id", dealerId).single(),
      db.from("delivery_partners").select("id, profile_id, rider_locations(lat, lng)").eq("is_online", true).eq("is_active", true),
    ]);
    if (!riders?.length) return [];
    const { data: busy } = await db
      .from("orders")
      .select("rider_id")
      .in("rider_id", riders.map((r) => r.id))
      .in("status", ["RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERY_FAILED"]);
    const load = new Map<string, number>();
    for (const b of busy ?? []) load.set(b.rider_id as string, (load.get(b.rider_id as string) ?? 0) + 1);
    const blind = riders.filter((r) => !(Array.isArray(r.rider_locations) ? r.rider_locations[0] : r.rider_locations)).map((r) => r.id as string);
    const [regions, pins] = blind.length ? await Promise.all([riderRegions(db, blind), orderPincodes(db, orderIds)]) : [new Map<string, Set<string>>(), new Set<string>()];
    return riders.filter((r) => {
      // a slot batch is a trip of its own: only riders with nothing in hand
      if ((load.get(r.id) ?? 0) >= (freeOnly ? 1 : RIDER_MAX_ACTIVE_ORDERS)) return false;
      const loc = (Array.isArray(r.rider_locations) ? r.rider_locations[0] : r.rider_locations) as { lat: number; lng: number } | null;
      if (!loc) return inRegion(regions.get(r.id as string), pins); // location off: their region
      if (shop?.lat == null || shop?.lng == null) return true;
      return haversineKm(loc, { lat: shop.lat, lng: shop.lng }) <= RIDER_OFFER_RADIUS_KM;
    });
  }

  /**
   * A slot batch is one job: riders get one ring for all its packed orders.
   * While the shop is still packing (batch open) nobody is rung. Returns
   * false when the order should ring on its own after all.
   */
  private async ringBatch(batchId: string, dealerId: string, again: boolean, rings: number) {
    const db = this.supabase.admin;
    const { data: b } = await db.from("delivery_batches").select("id, status, slot_start, slot_end").eq("id", batchId).maybeSingle();
    if (!b) return false;
    if (b.status === "open") return true; // held until the shop has packed the slot
    const { data: rows } = await db.from("orders").select("id, payment_mode, est_amount, final_amount, advance_paid").eq("batch_id", batchId).eq("status", "PACKED").is("rider_id", null).order("created_at");
    const orders = rows ?? [];
    if (!orders.length) return true;
    const at = new Date().toISOString();
    // back with the riders (first release, or the admin took it off a rider)
    if (b.status !== "released") await db.from("delivery_batches").update({ status: "released", rider_id: null, updated_at: at }).eq("id", batchId);
    await db.from("orders").update({ rider_rung_at: at, rider_rings: rings }).in("id", orders.map((x) => x.id));
    await db.from("delivery_batches").update({ rung_at: at, rings }).eq("id", batchId);
    const [{ data: shop }, near] = await Promise.all([db.from("dealers").select("shop_name").eq("id", dealerId).single(), this.nearRiders(dealerId, orders.map((x) => x.id as string), true)]);
    if (!near.length) return true;
    const shopName = shop?.shop_name ?? "Thanjoz Mart";
    const n = orders.length;
    const collect = Math.round(orders.filter((x) => x.payment_mode !== "prepaid_upi").reduce((sum, x) => sum + dueAtDoor(x), 0));
    const money = collect ? { en: `collect ₹${collect} in all`, ta: `மொத்தம் ₹${collect} வசூலிக்கவும்` } : { en: "all paid online", ta: "அனைத்தும் ஆன்லைனில் செலுத்தப்பட்டது" };
    const en = `${n} deliver${n === 1 ? "y" : "ies"} in one trip · ${money.en}`;
    const ta = `ஒரே பயணத்தில் ${n} டெலிவரி · ${money.ta}`;
    await this.push.toProfiles(
      near.map((x) => x.profile_id),
      again
        ? { title: `Still waiting for a rider · ${shopName}`, body: `${en} · packed and ready, please accept`, ta: { title: `ரைடருக்காக இன்னும் காத்திருக்கிறது · ${shopName}`, body: `${ta} · தயார், ஏற்றுக்கொள்ளுங்கள்` }, data: { kind: "offer", orderId: orders[0].id, batchId }, channelId: "orders" }
        : { title: `Slot deliveries · ${shopName}`, body: en, ta: { title: `ஸ்லாட் டெலிவரிகள் · ${shopName}`, body: ta }, data: { kind: "offer", orderId: orders[0].id, batchId }, channelId: "orders" },
    );
    return true;
  }

  /**
   * A bakery order bought at two bakeries is one job: nobody is rung until both
   * parts are ready, then riders get one ring for the two pickups and the one
   * delivery. Returns false when the order is an ordinary one after all.
   */
  private async ringGroup(groupId: string, again: boolean, rings: number) {
    const db = this.supabase.admin;
    const g = (await groupsOf(db, [groupId])).get(groupId);
    if (!g) return false;
    if (!g.ready) return true; // held until the other bakery is ready too
    const ids = g.parts.filter((p) => p.status === "PACKED" && !p.rider_id).map((p) => p.id);
    if (!ids.length) return true;
    const { data: rows } = await db.from("orders").select("id, display_id, dealer_id, payment_mode, est_amount, final_amount, advance_paid, dealers(shop_name)").in("id", ids).order("created_at");
    const orders = rows ?? [];
    if (!orders.length) return true;
    await db.from("orders").update({ rider_rung_at: new Date().toISOString(), rider_rings: rings }).in("id", ids);
    const near = await this.nearRiders(orders[0].dealer_id as string, ids, true);
    if (!near.length) return true;
    const shops = orders.map((x) => ((Array.isArray(x.dealers) ? x.dealers[0] : x.dealers) as { shop_name: string } | null)?.shop_name).filter(Boolean).join(" + ") || "Thanjoz Mart";
    const collect = Math.round(orders.filter((x) => x.payment_mode !== "prepaid_upi").reduce((sum, x) => sum + dueAtDoor(x), 0));
    const money = collect ? { en: `collect ₹${collect} in all`, ta: `மொத்தம் ₹${collect} வசூலிக்கவும்` } : { en: "paid online", ta: "ஆன்லைனில் செலுத்தப்பட்டது" };
    const n = orders.length;
    const en = `Collect from ${n} bakeries, deliver together to one customer · ${money.en}`;
    const ta = `${n} பேக்கரிகளில் எடுத்து, ஒரே வாடிக்கையாளருக்கு ஒன்றாக டெலிவரி · ${money.ta}`;
    await this.push.toProfiles(
      near.map((x) => x.profile_id),
      again
        ? { title: `Still waiting for a rider · ${shops}`, body: `${en} · ready, please accept`, ta: { title: `ரைடருக்காக இன்னும் காத்திருக்கிறது · ${shops}`, body: `${ta} · தயார், ஏற்றுக்கொள்ளுங்கள்` }, data: { kind: "offer", orderId: orders[0].id as string }, channelId: "orders" }
        : { title: `New delivery · ${shops}`, body: en, ta: { title: `புதிய டெலிவரி · ${shops}`, body: ta }, data: { kind: "offer", orderId: orders[0].id as string }, channelId: "orders" },
    );
    return true;
  }

  /** Ring every online rider near the shop who still has room. Never throws. */
  async ring(orderId: string) {
    try {
      const db = this.supabase.admin;
      const { data: o } = await db.from("orders").select("display_id, payment_mode, est_amount, final_amount, advance_paid, dealer_id, rider_rings, status, rider_id, batch_id, group_id").eq("id", orderId).single();
      if (!o || o.status !== "PACKED" || o.rider_id) return;
      const again = (o.rider_rings ?? 0) > 0;
      if (o.group_id && (await this.ringGroup(o.group_id as string, again, (o.rider_rings ?? 0) + 1))) return;
      if (o.batch_id && (await this.ringBatch(o.batch_id as string, o.dealer_id as string, again, (o.rider_rings ?? 0) + 1))) return;
      // Stamp first: skips from before now no longer hide the order.
      await db.from("orders").update({ rider_rung_at: new Date().toISOString(), rider_rings: (o.rider_rings ?? 0) + 1 }).eq("id", orderId);
      const [{ data: shop }, near] = await Promise.all([db.from("dealers").select("shop_name").eq("id", o.dealer_id).single(), this.nearRiders(o.dealer_id as string, [orderId])]);
      if (!near.length) return;
      const amount = Math.round(dueAtDoor(o));
      const shopName = shop?.shop_name ?? "Thanjoz Mart";
      const money = o.payment_mode === "prepaid_upi" ? { en: "paid online", ta: "ஆன்லைனில் செலுத்தப்பட்டது" } : { en: `collect ₹${amount}`, ta: `₹${amount} வசூலிக்கவும்` };
      const r = await this.push.toProfiles(
        near.map((x) => x.profile_id),
        again
          ? {
              title: `Still waiting for a rider · ${shopName}`,
              body: `${o.display_id} · ${money.en} · packed and ready, please accept`,
              ta: { title: `ரைடருக்காக இன்னும் காத்திருக்கிறது · ${shopName}`, body: `${o.display_id} · ${money.ta} · தயார், ஏற்றுக்கொள்ளுங்கள்` },
              data: { kind: "offer", orderId },
              channelId: "orders",
            }
          : {
              title: `New delivery · ${shopName}`,
              body: `${o.display_id} · ${money.en}`,
              ta: { title: `புதிய டெலிவரி · ${shopName}`, body: `${o.display_id} · ${money.ta}` },
              data: { kind: "offer", orderId },
              channelId: "orders",
            },
      );
      if (again) console.log(`[rider-ring] ${o.display_id} rung again (${(o.rider_rings ?? 0) + 1}): ${r.sent} phones`);
    } catch (e) {
      console.warn("[rider-ring]", (e as Error).message);
    }
  }
}
