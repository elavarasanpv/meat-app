import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { SCHEDULED_AFTER_MIN, SHOP_REGION_KM, haversineKm, isHeldSlotOrder, shopServes, slotSendAt } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { PushService } from "../push/push.service";
import { OrdersService } from "../orders/orders.service";

/**
 * How long a shop is expected to answer in. A meat offer is not taken away
 * after this: it is only tracked, and the other shops get to see the order too.
 * A grocery offer (one shop, picked by the customer) still times out.
 */
export const ACCEPT_WINDOW_MIN = 5;
const SWEEP_MS = 30_000;
/** How long an order with no slot that no shop could take keeps being retried. A slot order is retried until its slot ends. */
const RETRY_FOR_H = 24;
/** Placed meat orders older than this are not looked at any more (slots are for today and tomorrow). */
const WAITING_FOR_H = 72;
/** The last minutes before the packing deadline ring every minute. */
const PACK_RING_EACH_MIN = 5;
/** The rider is reminded this many minutes before the slot ends (0: when it ends). */
const DELIVER_RING_MIN = [30, 15, 5, 0];
/** A shop that has not answered is rung again this often… */
const RERING_EVERY_MIN = 5;
/** …for this long after the offer… */
const RERING_FOR_MIN = 30;
/** …and again from this long before the delivery slot (the morning ring for a night order). */
const SLOT_RING_MIN = 120;
/**
 * A bakery order is often for days ahead, so its shop is not rung all night:
 * after the first half hour it is rung this often, and only in the day time.
 */
const BAKERY_RERING_MIN = 30;
const BAKERY_RING_HOURS = { from: 7, until: 22 };
/** A bakery is reminded to have a delivery time's orders ready from this long before riders are called. */
const BAKERY_READY_REMIND_MIN = 30;
/** No preparation time on the order (shelf items): the "time to prepare" reminder comes this long before it must be ready. */
export const BAKERY_PREP_DEFAULT_MIN = 30;
/** A bakery order is ready this long before its delivery time starts (riders are called 15 minutes before). */
export const BAKERY_READY_LEAD_MIN = 30;

const IST_MS = 5.5 * 3600_000;
type Slot = { starts_at: string; ends_at: string };
type Addr = { pincode: string; lat: number | null; lng: number | null };
type Shop = { id: string; profile_id: string; lat: number | null; lng: number | null; is_open: boolean; closed_until: string | null; work_days?: number[] | null };
const one = <T>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? x[0] ?? null : x ?? null);
/** The India date (YYYY-MM-DD) of a moment: the day a shop marks closed. */
export const istDay = (ms: number = Date.now()) => new Date(ms + IST_MS).toISOString().slice(0, 10);
/** Does a shop with these working week days (none set = every day) take orders on this India date? */
const worksOn = (workDays: number[] | null | undefined, day: string) => !workDays || workDays.includes(new Date(`${day}T00:00:00Z`).getUTCDay());

/**
 * A slot order waits until 15 minutes before its slot starts and only then
 * goes to a shop: meat is cut fresh, and grocery is not packed hours early and
 * mislaid. While it waits a meat order is kept for the nearest shop that serves
 * the address and has the items; a grocery order already has the shop the
 * customer picked. That shop sees only a count on its Home screen. Quick
 * orders, and orders placed after that time, go at once.
 *
 * Sending: the order is offered to the nearest shop that
 * serves the address (pincode on its list, or within 5 km) → is open right now and has not marked today closed → has every item in stock.
 * The offer stays in that shop's New tab until someone accepts or rejects it.
 * After 5 minutes with no answer every other shop that can serve it is offered
 * it too (first to accept gets it) and waiting shops are rung again. A shop
 * that rejects is not asked again. The sweeper also keeps trying orders no
 * shop could take, until the slot ends.
 *
 * Accepted slot orders, meat and grocery, are packed by the time the rider
 * leaves ("Send rider" minutes before the slot ends). From "Remind shop"
 * minutes before the slot ends the shop is rung until everything for the slot
 * is packed.
 *
 * Bakery: the basket was priced at one bakery, so the order goes to that
 * bakery at once (a cake needs its preparation time) and to nobody else. An
 * unanswered offer stays and the bakery is rung again; a rejected one waits
 * for the admin. Once accepted, the bakery is reminded when to start, and
 * again shortly before riders are called (15 minutes before the delivery time).
 */
@Injectable()
export class AssignmentService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private sweeping = false;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly orders: OrdersService,
    private readonly push: PushService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep().catch((e) => console.error("[assign] sweep", e)), SWEEP_MS);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** A new order: keep it for its slot, or send it to a shop now when it is due (or quick). */
  async place(orderId: string): Promise<{ assigned: boolean; held?: boolean; dealerId?: string }> {
    const { data: o } = await this.supabase.admin.from("orders").select("status, vertical_type, is_quick, delivery_slots(starts_at, ends_at)").eq("id", orderId).maybeSingle();
    const slot = one(o?.delivery_slots as Slot | Slot[] | null | undefined);
    if (o && isHeldSlotOrder({ vertical: o.vertical_type, quick: o.is_quick, status: o.status, slotStart: slot?.starts_at })) {
      // Grocery keeps the shop the customer picked.
      if (o.vertical_type === "grocery") return { assigned: false, held: true };
      const dealerId = await this.reserve(orderId);
      return { assigned: false, held: true, dealerId: dealerId ?? undefined };
    }
    return this.offer(orderId);
  }

  /** A new grocery order and its shop: keep it for its slot (on that shop), or offer it now. */
  async placeGrocery(orderId: string, dealerId: string): Promise<{ assigned: boolean; held?: boolean; dealerId?: string }> {
    const db = this.supabase.admin;
    const { data: o } = await db.from("orders").select("status, vertical_type, is_quick, delivery_slots(starts_at, ends_at)").eq("id", orderId).maybeSingle();
    const slot = one(o?.delivery_slots as Slot | Slot[] | null | undefined);
    if (o && isHeldSlotOrder({ vertical: o.vertical_type, quick: o.is_quick, status: o.status, slotStart: slot?.starts_at })) {
      await db.from("orders").update({ dealer_id: dealerId }).eq("id", orderId).eq("status", "PLACED");
      return { assigned: false, held: true, dealerId };
    }
    return this.offerTo(orderId, dealerId);
  }

  /**
   * Keep a waiting order for the nearest shop that serves the address and has
   * the items. Nothing is offered and nobody is rung: the shop only sees it
   * under "Coming up". A shop closed right now still counts, the slot is later;
   * one that marked the slot's day closed does not.
   */
  async reserve(orderId: string, skip?: string): Promise<string | null> {
    const db = this.supabase.admin;
    const { data: order } = await db
      .from("orders")
      .select("id, status, dealer_id, addresses(pincode, lat, lng), order_items(product_id, unavailable), delivery_slots(starts_at, ends_at)")
      .eq("id", orderId)
      .maybeSingle();
    if (!order || order.status !== "PLACED") return null;
    const addr = order.addresses as unknown as Addr | null;
    if (!addr) return null;
    const needed = (order.order_items as { product_id: string; unavailable: boolean }[]).filter((i) => !i.unavailable).map((i) => i.product_id);
    const slot = one(order.delivery_slots as unknown as Slot | Slot[] | null);
    const shops = await this.shopsFor(addr, needed, { openNow: false, day: istDay(slot ? new Date(slot.starts_at).getTime() : undefined), skip: skip ? new Set([skip]) : undefined });
    const dealerId = shops[0]?.id ?? null;
    if (dealerId !== order.dealer_id) await db.from("orders").update({ dealer_id: dealerId }).eq("id", orderId).eq("status", "PLACED");
    return dealerId;
  }

  /**
   * Active meat shops that serve the address, work on `day`, are not closed on
   * it and stock every item, nearest first. `keep`: the shop the order was kept for
   * and that said it will still do it, closed day or not.
   */
  private async shopsFor(addr: Addr, needed: string[], opts: { openNow: boolean; day: string; skip?: Set<string>; keep?: string | null }): Promise<Shop[]> {
    const db = this.supabase.admin;
    const now = new Date().toISOString();
    const cols = "id, profile_id, lat, lng, is_open, closed_until, dealer_pincodes(pincode)";
    let { data: rows } = await db.from("dealers").select(`${cols}, work_days`).eq("is_active", true).eq("store_type", "meat");
    // No column yet (migration 0068 not run): every shop works every day.
    if (!rows) rows = (await db.from("dealers").select(cols).eq("is_active", true).eq("store_type", "meat")).data as typeof rows;
    let shops = ((rows ?? []) as unknown as (Shop & { dealer_pincodes: { pincode: string }[] })[])
      .filter((d) => shopServes({ lat: d.lat, lng: d.lng, pincodes: d.dealer_pincodes.map((x) => x.pincode) }, addr, SHOP_REGION_KM))
      .filter((d) => d.id === opts.keep || worksOn(d.work_days, opts.day))
      .filter((d) => !opts.openNow || (d.is_open && (!d.closed_until || d.closed_until <= now)))
      .filter((d) => !opts.skip?.has(d.id));

    if (shops.length) {
      // No table yet (migration 0063 not run): nobody is closed for the day.
      const { data: off } = await db.from("dealer_closed_days").select("dealer_id").eq("day", opts.day).in("dealer_id", shops.map((d) => d.id));
      const closed = new Set((off ?? []).map((x) => x.dealer_id as string));
      shops = shops.filter((d) => d.id === opts.keep || !closed.has(d.id));
    }

    // Every needed item must be stocked (a dealer_products row, not out of stock)
    if (shops.length && needed.length) {
      const { data: stock } = await db
        .from("dealer_products")
        .select("dealer_id, product_id, out_of_stock_until")
        .in("dealer_id", shops.map((d) => d.id))
        .in("product_id", needed);
      const inStock = new Map<string, Set<string>>();
      for (const s of stock ?? []) {
        if (s.out_of_stock_until && s.out_of_stock_until > now) continue;
        if (!inStock.has(s.dealer_id)) inStock.set(s.dealer_id, new Set());
        inStock.get(s.dealer_id)!.add(s.product_id);
      }
      shops = shops.filter((d) => needed.every((p) => inStock.get(d.id)?.has(p)));
    }
    // Nearest first (haversine; shops without a pin go last)
    return shops.sort((a, b) => this.distance(a, addr) - this.distance(b, addr));
  }

  /**
   * India dates in the next two weeks on which no shop of the kind serving the
   * address takes orders. Empty when no shop serves it at all. With a meat
   * basket (`productIds`): the days on which no single shop can do all of it.
   */
  async closedDays(addressId: string, vertical: "meat" | "grocery" | "bakery" = "meat", productIds?: string[]): Promise<Set<string>> {
    const db = this.supabase.admin;
    const { data: a } = await db.from("addresses").select("pincode, lat, lng").eq("id", addressId).maybeSingle();
    if (!a) return new Set();
    const closed = (rows: unknown) => new Set(((rows ?? []) as { day: string; open: boolean }[]).filter((r) => !r.open).map((r) => r.day));
    if (vertical === "meat" && productIds?.length) {
      const cart = await db.rpc("meat_cart_days", { p_pincode: a.pincode, p_lat: a.lat, p_lng: a.lng, p_products: [...new Set(productIds)] });
      // No function yet (migration 0068 not run): the plain shop days below.
      if (!cart.error) return closed(cart.data);
    }
    // Bakery is ordered up to 30 days ahead.
    const { data, error } =
      vertical === "bakery"
        ? await db.rpc("section_open_days", { p_vertical: "bakery", p_pincode: a.pincode, p_lat: a.lat, p_lng: a.lng, p_days: 31 })
        : await db.rpc(vertical === "grocery" ? "grocery_open_days" : "meat_open_days", { p_pincode: a.pincode, p_lat: a.lat, p_lng: a.lng });
    // No function yet (migration not run): nothing is closed.
    if (error) return new Set();
    return closed(data);
  }

  /** The slot's two buffers, set by the admin. Both count back from the slot END. */
  async slotRules(slotStart: string): Promise<{ remindMin: number; releaseMin: number }> {
    const hour = new Date(new Date(slotStart).getTime() + IST_MS).getUTCHours();
    // Only the windows meat and grocery share: a bakery window starting at the same hour is not theirs.
    // select("*"): vertical_type is new (migration 0071) and is simply missing before it is run.
    const { data: ws } = await this.supabase.admin.from("slot_windows").select("*").eq("start_hour", hour).order("is_active", { ascending: false });
    const w = (ws ?? []).find((x) => !x.vertical_type);
    return { remindMin: Number(w?.remind_min ?? 45), releaseMin: Number(w?.release_min ?? 30) };
  }

  /** When a slot order must be packed: the rider leaves this long before the slot ends. */
  async packBy(slot: Slot): Promise<Date> {
    return new Date(new Date(slot.ends_at).getTime() - (await this.slotRules(slot.starts_at)).releaseMin * 60_000);
  }

  /** Offer the order to the best shop that has not been tried yet. */
  async offer(orderId: string, opts: { retry?: boolean; all?: boolean } = {}): Promise<{ assigned: boolean; dealerId?: string }> {
    const db = this.supabase.admin;
    const { data: order } = await db
      .from("orders")
      .select("id, status, dealer_id, vertical_type, addresses(pincode, lat, lng), order_items(product_id, unavailable)")
      .eq("id", orderId)
      .maybeSingle();
    if (!order || !["PLACED", "DEALER_ASSIGNED"].includes(order.status)) return { assigned: false };
    // Grocery: the customer chose the shop, so there is nobody else to try.
    // Ring the same shop again (up to 3 offers), then leave it for admin.
    if (order.vertical_type === "grocery") {
      if (!order.dealer_id) return { assigned: false };
      const { count } = await db.from("order_assignments").select("id", { count: "exact", head: true }).eq("order_id", orderId);
      if ((count ?? 0) >= 3) {
        console.warn(`[assign] grocery order ${orderId}: shop did not answer after ${count} offers`);
        return { assigned: false };
      }
      return this.offerTo(orderId, order.dealer_id);
    }
    // Bakery: the basket was priced at this one bakery. Its offer stays until it answers;
    // when it said no (or the offer is gone) the order waits for the admin.
    if (order.vertical_type === "bakery") return { assigned: false };
    const addr = order.addresses as unknown as Addr | null;
    if (!addr) return { assigned: false };

    const needed = (order.order_items as { product_id: string; unavailable: boolean }[])
      .filter((i) => !i.unavailable)
      .map((i) => i.product_id);

    // Already-tried shops are out
    const { data: tried } = await db.from("order_assignments").select("dealer_id").eq("order_id", orderId);
    const candidates = await this.shopsFor(addr, needed, {
      openNow: true,
      day: istDay(),
      skip: new Set((tried ?? []).map((t) => t.dealer_id as string)),
      keep: order.status === "PLACED" ? order.dealer_id : null,
    });
    // The shop the order was kept for (it saw it under "Coming up") goes first.
    if (order.status === "PLACED" && order.dealer_id) {
      const kept = candidates.findIndex((d) => d.id === order.dealer_id);
      if (kept > 0) candidates.unshift(...candidates.splice(kept, 1));
    }

    // Shops still holding an open offer for this order.
    const { data: stillOpen } = await db.from("order_assignments").select("dealer_id").eq("order_id", orderId).eq("outcome", "pending");
    const waitingIds = (stillOpen ?? []).map((x) => x.dealer_id as string);

    if (!candidates.length) {
      if (waitingIds.length) {
        // Other shops still have it: keep the order on one of them.
        if (!order.dealer_id || !waitingIds.includes(order.dealer_id)) await db.from("orders").update({ dealer_id: waitingIds[0] }).eq("id", orderId);
        return { assigned: false };
      }
      // Nobody left to try: flag for admin, leave the order where it is.
      if (order.dealer_id) await db.from("orders").update({ dealer_id: null }).eq("id", orderId);
      // The sweeper retries waiting orders every 30 s; log once, not on every retry.
      if (!opts.retry && !opts.all) console.warn(`[assign] no shop available for order ${orderId} (pincode ${addr.pincode})`);
      return { assigned: false };
    }

    // One shop at first; once it has not answered in time, everyone who can serve it.
    const chosen = opts.all ? candidates : [candidates[0]];

    const deadline = new Date(Date.now() + ACCEPT_WINDOW_MIN * 60_000).toISOString();
    const { error } = await db.from("order_assignments").insert(chosen.map((d) => ({ order_id: orderId, dealer_id: d.id, deadline_at: deadline })));
    if (error) throw new Error(error.message);
    // The order sits on the first shop that still has it open.
    if (!order.dealer_id || !waitingIds.includes(order.dealer_id)) await db.from("orders").update({ dealer_id: chosen[0].id }).eq("id", orderId);
    if (order.status === "PLACED") {
      await this.orders.transition({ orderId, to: "DEALER_ASSIGNED", actorId: chosen[0].profile_id, note: "offered to shop" });
    }
    // Ring the shops' phones (even with the app closed). Never blocks the offer.
    for (const d of chosen) void this.ringShop(orderId, d.profile_id);
    if (opts.all) console.log(`[assign] order ${orderId} shown to ${chosen.length} more shop(s)`);
    return { assigned: true, dealerId: chosen[0].id };
  }

  /** Offer the order to one specific shop (grocery: the one the customer picked). */
  async offerTo(orderId: string, dealerId: string): Promise<{ assigned: boolean; dealerId?: string }> {
    const db = this.supabase.admin;
    const [{ data: order }, { data: dealer }] = await Promise.all([
      db.from("orders").select("id, status").eq("id", orderId).maybeSingle(),
      db.from("dealers").select("id, profile_id").eq("id", dealerId).maybeSingle(),
    ]);
    if (!order || !dealer || !["PLACED", "DEALER_ASSIGNED"].includes(order.status)) return { assigned: false };
    const deadline = new Date(Date.now() + ACCEPT_WINDOW_MIN * 60_000).toISOString();
    const { error } = await db.from("order_assignments").insert({ order_id: orderId, dealer_id: dealer.id, deadline_at: deadline });
    if (error) throw new Error(error.message);
    await db.from("orders").update({ dealer_id: dealer.id }).eq("id", orderId);
    if (order.status === "PLACED") {
      await this.orders.transition({ orderId, to: "DEALER_ASSIGNED", actorId: dealer.profile_id, note: "offered to shop" });
    }
    void this.ringShop(orderId, dealer.profile_id);
    return { assigned: true, dealerId: dealer.id };
  }

  /** Offers past their 5 minutes (share meat orders with the other shops and ring again; time out grocery), waiting orders, prep reminders. */
  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const db = this.supabase.admin;
      const now = new Date().toISOString();
      const { data: lapsed } = await db
        .from("order_assignments")
        .select("id, order_id, offered_at, orders!inner(status, vertical_type, delivery_slots(starts_at, ends_at)), dealers(profile_id)")
        .eq("outcome", "pending")
        .lt("deadline_at", now)
        .order("deadline_at")
        .limit(100);
      const shared = new Set<string>();
      for (const a of lapsed ?? []) {
        const o = a.orders as unknown as { status: string; vertical_type: string; delivery_slots: Slot | Slot[] | null };
        if (o.status !== "DEALER_ASSIGNED") {
          // Order moved on (accepted elsewhere/cancelled): close the offer quietly.
          await db.from("order_assignments").update({ outcome: "cancelled", responded_at: now }).eq("id", a.id).eq("outcome", "pending");
          continue;
        }
        if (o.vertical_type === "grocery") {
          await db.from("order_assignments").update({ outcome: "timeout", responded_at: now }).eq("id", a.id).eq("outcome", "pending");
          await this.offer(a.order_id);
          continue;
        }
        const bakery = o.vertical_type === "bakery";
        // Meat: the offer stays. Show the order to every other shop that can
        // serve it (also one that opened or restocked since), once per sweep.
        // Bakery: the offer stays with its one bakery.
        if (!bakery && !shared.has(a.order_id)) {
          shared.add(a.order_id);
          await this.offer(a.order_id, { all: true });
        }
        // Ring this shop again: every few minutes for the first half hour, and
        // again in the hours before the slot (the morning ring for a night order).
        const t = Date.now();
        const slot = one(o.delivery_slots);
        const fresh = t - new Date(a.offered_at).getTime() <= RERING_FOR_MIN * 60_000;
        const nearSlot = !!slot && t >= new Date(slot.starts_at).getTime() - SLOT_RING_MIN * 60_000 && t <= new Date(slot.ends_at).getTime();
        // A bakery order can be for days ahead: after the first half hour it is rung
        // every half hour, in the day time, until the bakery answers or the time has passed.
        const hour = new Date(t + IST_MS).getUTCHours();
        const dayTime = hour >= BAKERY_RING_HOURS.from && hour < BAKERY_RING_HOURS.until;
        const steady = bakery && !fresh && !nearSlot && dayTime && (!slot || t <= new Date(slot.ends_at).getTime());
        if (!fresh && !nearSlot && !steady) continue;
        // No rings at night for a bakery: the first one went out when the order was placed.
        if (bakery && !dayTime) continue;
        const before = new Date(t - (steady ? BAKERY_RERING_MIN : RERING_EVERY_MIN) * 60_000).toISOString();
        // Claim the ring first, so two sweeps never ring twice. No column yet (migration 0043 not run): no re-rings.
        const { data: claimed, error } = await db
          .from("order_assignments")
          .update({ last_rung_at: now })
          .eq("id", a.id)
          .eq("outcome", "pending")
          .or(`last_rung_at.is.null,last_rung_at.lt.${before}`)
          .select("id");
        if (error || !claimed?.length) continue;
        const profileId = one(a.dealers as unknown as { profile_id: string } | { profile_id: string }[] | null)?.profile_id;
        if (profileId) void this.ringShop(a.order_id, profileId, new Date(a.offered_at).getTime());
      }

      // Placed orders not with a shop yet. One still waiting for its slot
      // stays put (a meat one is kept for a shop if it has none). One that is
      // due is sent; if no meat shop could take it (all closed, or none had the
      // items) it is tried again until the slot ends, so a shop that opens or
      // restocks gets it without an admin stepping in. Grocery here is only
      // slot orders: the rest went to their shop when placed.
      const t = Date.now();
      const { data: waiting } = await db
        .from("orders")
        .select("id, dealer_id, vertical_type, is_quick, created_at, delivery_slots(starts_at, ends_at)")
        .eq("status", "PLACED")
        // Waiting for the customer to accept a new price: not sent to a shop until they do.
        .or("price_state.is.null,price_state.neq.asked")
        .in("vertical_type", ["meat", "grocery", "bakery"])
        .gte("created_at", new Date(t - WAITING_FOR_H * 3600_000).toISOString())
        .order("created_at")
        .limit(100);
      for (const o of waiting ?? []) {
        const slot = one(o.delivery_slots as Slot | Slot[] | null);
        // A bakery order goes to its bakery the moment it is placed. Still here: that
        // offer failed (a restart, a network slip), so it is made now.
        if (o.vertical_type === "bakery") {
          if (o.dealer_id && (!slot || t <= new Date(slot.ends_at).getTime())) {
            const r = await this.offerTo(o.id, o.dealer_id).catch(() => ({ assigned: false }));
            if (r.assigned) console.log(`[assign] bakery order ${o.id} sent to its shop`);
          }
          continue;
        }
        if (o.vertical_type === "grocery" && (o.is_quick || !slot)) continue;
        if (isHeldSlotOrder({ vertical: o.vertical_type, quick: o.is_quick, status: "PLACED", slotStart: slot?.starts_at }, t)) {
          if (!o.dealer_id && o.vertical_type === "meat") await this.reserve(o.id);
          continue;
        }
        const live = slot && !o.is_quick ? t <= new Date(slot.ends_at).getTime() : t - new Date(o.created_at).getTime() <= RETRY_FOR_H * 3600_000;
        if (!live) continue;
        const r = await this.offer(o.id, { retry: true });
        if (r.assigned) console.log(`[assign] order ${o.id} sent to a shop`);
      }

      // For-later orders the shop accepted earlier: ring it when it is time to prepare.
      const { data: due } = await db
        .from("orders")
        .select("id, display_id, vertical_type, ready_by, delivery_slots(starts_at, ends_at), dealers(profile_id)")
        .eq("status", "ACCEPTED")
        .lte("prep_remind_at", now)
        .or("price_state.is.null,price_state.neq.asked")
        .limit(20);
      for (const o of due ?? []) {
        const { data: mine } = await db.from("orders").update({ prep_remind_at: null }).eq("id", o.id).not("prep_remind_at", "is", null).select("id");
        if (!mine?.length) continue;
        const profileId = one(o.dealers as { profile_id: string } | { profile_id: string }[] | null)?.profile_id;
        const slot = one(o.delivery_slots as { starts_at: string; ends_at: string } | { starts_at: string; ends_at: string }[] | null);
        if (profileId) void this.remindShop(o.id, o.display_id, profileId, slot ?? null, o.vertical_type === "bakery" ? { readyBy: (o.ready_by as string | null) ?? null } : undefined);
      }

      await this.packRings().catch((e) => console.error("[assign] pack rings", e));
      await this.deliverRings().catch((e) => console.error("[assign] deliver rings", e));
    } finally {
      this.sweeping = false;
    }
  }

  /**
   * Accepted slot orders (meat and grocery) not packed yet: ring the shop from "Remind shop"
   * minutes before the slot ends, again 10 and 5 minutes before the packing
   * deadline, then every minute until the deadline. One ring per shop and slot,
   * however many orders it has; packing everything stops the rings. The
   * reminder last rung is kept on the orders (pack_rung_at), so a restart or a
   * second server never rings the same one again.
   */
  private async packRings() {
    const { data } = await this.supabase.admin
      .from("orders")
      .select("id, dealer_id, vertical_type, pack_rung_at, delivery_slots!inner(starts_at, ends_at), dealers(profile_id)")
      .in("vertical_type", ["meat", "grocery", "bakery"])
      .eq("is_quick", false)
      .in("status", ["ACCEPTED", "PACKING"])
      .order("created_at")
      .limit(500);
    const groups = new Map<string, { slot: Slot; bakery: boolean; profileId: string | null; ids: string[]; rung: number }>();
    for (const o of data ?? []) {
      const slot = one(o.delivery_slots as unknown as Slot | Slot[] | null);
      if (!slot || !o.dealer_id) continue;
      const key = `${o.dealer_id}|${slot.starts_at}`;
      const g = groups.get(key) ?? { slot, bakery: o.vertical_type === "bakery", profileId: one(o.dealers as unknown as { profile_id: string } | { profile_id: string }[] | null)?.profile_id ?? null, ids: [], rung: 0 };
      g.ids.push(o.id);
      if (o.pack_rung_at) g.rung = Math.max(g.rung, new Date(o.pack_rung_at).getTime());
      groups.set(key, g);
    }
    const now = Date.now();
    const min = 60_000;
    const rules = new Map<string, { remindMin: number; releaseMin: number }>();
    for (const g of groups.values()) {
      const end = new Date(g.slot.ends_at).getTime();
      let packBy: number;
      let first: number;
      if (g.bakery) {
        // A bakery's orders are ready when riders are called for the delivery time (15 minutes before it starts).
        packBy = slotSendAt(g.slot.starts_at).getTime();
        first = packBy - BAKERY_READY_REMIND_MIN * min;
      } else {
        if (!rules.has(g.slot.starts_at)) rules.set(g.slot.starts_at, await this.slotRules(g.slot.starts_at));
        const r = rules.get(g.slot.starts_at)!;
        packBy = end - r.releaseMin * min;
        first = Math.min(end - r.remindMin * min, packBy);
      }
      // Not time yet, or the deadline has passed (late orders are the admin's to chase).
      if (now < first || now >= packBy + min) continue;
      const ticks = [first, packBy - 10 * min];
      for (let m = PACK_RING_EACH_MIN; m >= 0; m--) ticks.push(packBy - m * min);
      const tick = Math.max(...ticks.filter((x) => x >= first && x <= now));
      if (g.rung >= tick) continue;
      // Claim this reminder on the orders first: only the sweep that marks them rings.
      const at = new Date(tick).toISOString();
      const { data: claimed, error } = await this.supabase.admin
        .from("orders")
        .update({ pack_rung_at: at })
        .in("id", g.ids)
        .or(`pack_rung_at.is.null,pack_rung_at.lt.${at}`)
        .select("id");
      if (error) {
        console.warn("[assign] pack reminder claim", error.message);
        continue;
      }
      if (!claimed?.length) continue;
      if (g.profileId) void this.ringPack(g.ids, g.profileId, g.slot, packBy, g.bakery);
    }
  }

  private async ringPack(orderIds: string[], profileId: string, slot: Slot, packBy: number, bakery = false) {
    try {
      const n = orderIds.length;
      const left = Math.max(0, Math.round((packBy - Date.now()) / 60_000));
      const by = clockIst(new Date(packBy).toISOString());
      const window = `${clockIst(slot.starts_at)} – ${clockIst(slot.ends_at)}`;
      if (bakery) {
        await this.push.toProfiles([profileId], {
          title: `Get ${n} order${n === 1 ? "" : "s"} ready by ${by}`,
          body: left > 0 ? `${left} min left · delivery time ${window} · the rider is called at ${by}` : `Time is up · delivery time ${window} · mark it ready, the rider is being called`,
          ta: {
            title: `${n} ஆர்டர் · ${by}-க்குள் தயார் செய்யுங்கள்`,
            body: left > 0 ? `${left} நிமிடம் உள்ளது · டெலிவரி நேரம் ${window} · ${by}-க்கு ரைடர் அழைக்கப்படுவார்` : `நேரம் முடிந்தது · டெலிவரி நேரம் ${window} · தயார் என்று குறிக்கவும், ரைடர் அழைக்கப்படுகிறார்`,
          },
          data: { kind: "pack_reminder", orderId: orderIds[0] },
          channelId: "orders",
        });
        console.log(`[assign] bakery ready reminder: ${n} order(s), ${left} min left`);
        return;
      }
      await this.push.toProfiles([profileId], {
        title: `Pack ${n} order${n === 1 ? "" : "s"} by ${by}`,
        body: left > 0 ? `${left} min left · slot ${window} · the rider is coming` : `Time is up · slot ${window} · the rider is coming`,
        ta: {
          title: `${n} ஆர்டர் · ${by}-க்குள் பேக் செய்யுங்கள்`,
          body: left > 0 ? `${left} நிமிடம் உள்ளது · டெலிவரி நேரம் ${window} · ரைடர் வருகிறார்` : `நேரம் முடிந்தது · டெலிவரி நேரம் ${window} · ரைடர் வருகிறார்`,
        },
        data: { kind: "pack_reminder", orderId: orderIds[0] },
        channelId: "orders",
      });
      console.log(`[assign] pack reminder: ${n} order(s), ${left} min left`);
    } catch (e) {
      console.warn("[push] ringPack", (e as Error).message);
    }
  }

  /**
   * Slot orders a rider has taken and not delivered yet: remind the rider 30,
   * 15 and 5 minutes before the slot ends, and when it ends. One reminder per
   * rider and slot, however many orders; delivering them all stops it. The
   * reminder last sent is kept on the orders (deliver_rung_at), like pack_rung_at.
   */
  private async deliverRings() {
    const { data, error: readError } = await this.supabase.admin
      .from("orders")
      .select("id, rider_id, deliver_rung_at, delivery_slots!inner(starts_at, ends_at)")
      .eq("is_quick", false)
      .not("rider_id", "is", null)
      .in("status", ["RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY"])
      .limit(300);
    if (readError) return void console.warn("[assign] deliver reminder read", readError.message);
    const groups = new Map<string, { slot: Slot; riderId: string; ids: string[]; rung: number }>();
    for (const o of data ?? []) {
      const slot = one(o.delivery_slots as unknown as Slot | Slot[] | null);
      if (!slot || !o.rider_id) continue;
      const key = `${o.rider_id}|${slot.ends_at}`;
      const g = groups.get(key) ?? { slot, riderId: o.rider_id as string, ids: [], rung: 0 };
      g.ids.push(o.id);
      if (o.deliver_rung_at) g.rung = Math.max(g.rung, new Date(o.deliver_rung_at).getTime());
      groups.set(key, g);
    }
    const now = Date.now();
    const min = 60_000;
    for (const g of groups.values()) {
      const end = new Date(g.slot.ends_at).getTime();
      const ticks = DELIVER_RING_MIN.map((m) => end - m * min).filter((x) => x <= now);
      // Not time yet, or the slot ended a while ago (late orders are the admin's to chase).
      if (!ticks.length || now >= end + 5 * min) continue;
      const tick = Math.max(...ticks);
      if (g.rung >= tick) continue;
      const at = new Date(tick).toISOString();
      const { data: claimed, error } = await this.supabase.admin
        .from("orders")
        .update({ deliver_rung_at: at })
        .in("id", g.ids)
        .or(`deliver_rung_at.is.null,deliver_rung_at.lt.${at}`)
        .select("id");
      if (error) {
        console.warn("[assign] deliver reminder claim", error.message);
        continue;
      }
      if (!claimed?.length) continue;
      void this.ringDeliver(g.ids, g.riderId, g.slot);
    }
  }

  private async ringDeliver(orderIds: string[], riderId: string, slot: Slot) {
    try {
      const { data: rider } = await this.supabase.admin.from("delivery_partners").select("profile_id").eq("id", riderId).maybeSingle();
      if (!rider?.profile_id) return;
      const n = orderIds.length;
      const left = Math.max(0, Math.round((new Date(slot.ends_at).getTime() - Date.now()) / 60_000));
      const by = clockIst(slot.ends_at);
      await this.push.toProfiles([rider.profile_id as string], {
        title: `Deliver ${n} order${n === 1 ? "" : "s"} by ${by}`,
        body: left > 0 ? `${left} min left · the customer is waiting` : "Time is up · deliver now, the customer is waiting",
        ta: {
          title: `${n} ஆர்டர் · ${by}-க்குள் டெலிவரி செய்யுங்கள்`,
          body: left > 0 ? `${left} நிமிடம் உள்ளது · வாடிக்கையாளர் காத்திருக்கிறார்` : "நேரம் முடிந்தது · உடனே டெலிவரி செய்யுங்கள், வாடிக்கையாளர் காத்திருக்கிறார்",
        },
        data: { kind: "deliver_reminder", orderId: orderIds[0] },
        channelId: "orders",
      });
      console.log(`[assign] deliver reminder: ${n} order(s), ${left} min left`);
    } catch (e) {
      console.warn("[push] ringDeliver", (e as Error).message);
    }
  }

  /** Ring a shop about an order. `waitingSince` set: it was rung before and has not answered. */
  private async ringShop(orderId: string, profileId: string, waitingSince?: number) {
    try {
      const { data: o } = await this.supabase.admin
        .from("orders")
        .select("display_id, vertical_type, is_quick, delivery_slots(starts_at, ends_at), order_items(id, unavailable)")
        .eq("id", orderId)
        .single();
      const n = ((o?.order_items as { unavailable: boolean }[]) ?? []).filter((i) => !i.unavailable).length;
      const id = o?.display_id ?? "";
      const slot = one(o?.delivery_slots as Slot | Slot[] | null | undefined);
      // A meat order for a later slot says so, so the shop does not start cutting at night.
      const bakery = o?.vertical_type === "bakery";
      const later = (o?.vertical_type === "meat" || bakery) && !!slot && new Date(slot.starts_at).getTime() - Date.now() > SCHEDULED_AFTER_MIN * 60_000;
      const when = slot ? slotWords(slot) : null;
      const items = { en: `${n} item${n === 1 ? "" : "s"}`, ta: `${n} பொருள்${n === 1 ? "" : "கள்"}` };
      let en: { title: string; body: string };
      let ta: { title: string; body: string };
      if (waitingSince != null) {
        const mins = Math.max(1, Math.round((Date.now() - waitingSince) / 60_000));
        const waited = mins < 60 ? { en: `${mins} min`, ta: `${mins} நிமிடம்` } : { en: `${Math.floor(mins / 60)} hr ${mins % 60} min`, ta: `${Math.floor(mins / 60)} மணி ${mins % 60} நிமிடம்` };
        en = { title: `${o?.is_quick ? "Quick order" : "Order"} ${id} is waiting`, body: `${when ? `For ${when.en} · ` : ""}waiting ${waited.en} · please accept` };
        ta = { title: `ஆர்டர் ${id} காத்திருக்கிறது`, body: `${when ? `${when.ta} · ` : ""}${waited.ta} காத்திருக்கிறது · ஏற்றுக்கொள்ளுங்கள்` };
      } else if (o?.is_quick) {
        // Quick delivery: the customer paid extra to get it fast.
        en = { title: `Quick order ${id}`, body: `${items.en} · accept and pack it right away` };
        ta = { title: `விரைவு ஆர்டர் ${id}`, body: `${items.ta} · உடனே ஏற்று பேக் செய்யுங்கள்` };
      } else if (later && when) {
        en = { title: `New order ${id} for ${when.en}`, body: `${items.en} · ${bakery ? "accept now, make it for that time" : "accept now, prepare later"}` };
        ta = { title: `புதிய ஆர்டர் ${id} · ${when.ta}`, body: `${items.ta} · ${bakery ? "இப்போது ஏற்கவும், அந்த நேரத்துக்குத் தயார் செய்யவும்" : "இப்போது ஏற்கவும், பிறகு தயார் செய்யவும்"}` };
      } else {
        en = { title: `New order ${id}`.trim(), body: `${items.en} · please accept now` };
        ta = { title: `புதிய ஆர்டர் ${id}`.trim(), body: `${items.ta} · இப்போதே ஏற்றுக்கொள்ளுங்கள்` };
      }
      await this.push.toProfiles([profileId], { ...en, ta, data: { kind: "new_order", orderId }, channelId: "orders" });
    } catch (e) {
      console.warn("[push] ringShop", (e as Error).message);
    }
  }

  private async remindShop(orderId: string, displayId: string, profileId: string, slot: { starts_at: string; ends_at: string } | null, bakery?: { readyBy: string | null }) {
    try {
      const window = slot ? `${clockIst(slot.starts_at)} – ${clockIst(slot.ends_at)}` : "";
      if (bakery) {
        const by = bakery.readyBy ? clockIst(bakery.readyBy) : "";
        await this.push.toProfiles([profileId], {
          title: `Time to prepare ${displayId}`,
          body: [window ? `Delivery time ${window}` : "", by ? `have it ready by ${by}` : "", "start now"].filter(Boolean).join(" · "),
          ta: { title: `${displayId} தயார் செய்யும் நேரம்`, body: [window ? `டெலிவரி நேரம் ${window}` : "", by ? `${by}-க்குள் தயாராக இருக்க வேண்டும்` : "", "இப்போது தொடங்குங்கள்"].filter(Boolean).join(" · ") },
          data: { kind: "prep_reminder", orderId },
          channelId: "orders",
        });
        console.log(`[assign] bakery order ${orderId} prep reminder sent`);
        return;
      }
      await this.push.toProfiles([profileId], {
        title: `Time to prepare ${displayId}`,
        body: window ? `Delivery slot ${window}. Start cutting now.` : "Start cutting now.",
        ta: { title: `${displayId} தயார் செய்யும் நேரம்`, body: window ? `டெலிவரி நேரம் ${window}. இப்போது வெட்ட தொடங்குங்கள்.` : "இப்போது வெட்ட தொடங்குங்கள்." },
        data: { kind: "prep_reminder", orderId },
        channelId: "orders",
      });
      console.log(`[assign] order ${orderId} prep reminder sent`);
    } catch (e) {
      console.warn("[push] remindShop", (e as Error).message);
    }
  }

  private distance(d: { lat: number | null; lng: number | null }, addr: { lat: number | null; lng: number | null }) {
    if (d.lat == null || d.lng == null || addr.lat == null || addr.lng == null) return Number.MAX_SAFE_INTEGER;
    return haversineKm({ lat: d.lat, lng: d.lng }, { lat: addr.lat, lng: addr.lng });
  }
}

function clockIst(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
}

/** "Tomorrow 7:00 am – 9:00 am", with the day as the shop in India sees it. */
function slotWords(slot: Slot): { en: string; ta: string } {
  const day = (ms: number) => Math.floor((ms + IST_MS) / 86_400_000);
  const days = day(new Date(slot.starts_at).getTime()) - day(Date.now());
  const window = `${clockIst(slot.starts_at)} – ${clockIst(slot.ends_at)}`;
  const date = new Date(slot.starts_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  return {
    en: `${days === 0 ? "today" : days === 1 ? "tomorrow" : date} ${window}`,
    ta: `${days === 0 ? "இன்று" : days === 1 ? "நாளை" : date} ${window}`,
  };
}
