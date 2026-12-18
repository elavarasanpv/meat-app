import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { SupabaseService } from "../supabase.service";
import { PushService } from "../push/push.service";
import { TRIP_BUFFER_MIN, slotSendAt } from "@thanjozmart/shared";
import { RiderRingService } from "./rider-ring.service";
import { groupOfOrder } from "../orders/group";

const SWEEP_MS = 60_000;
const IST = 5.5 * 3600_000;
/** The shop still has work to do on these. */
const UNPACKED = ["ACCEPTED", "PACKING"];
/** An order still being packed this many times the shop's usual packing time is left behind; the packed ones go. */
const SLOW_FACTOR = 1.5;
/** The shop's usual packing time (accepted to packed): from its last orders, kept within these bounds. */
const PREP_SAMPLES = 20;
const PREP_MIN_SAMPLES = 3;
const PREP_BOUNDS = { min: 5, max: 30 };
/** No history yet: meat needs its cutting time, grocery is quick, a bakery finishes and boxes. */
const PREP_DEFAULT = { meat: 20, grocery: 10, bakery: 30 } as const;
const PREP_CACHE_MS = 10 * 60_000;
/**
 * Bakery: riders are called 15 minutes before the delivery time. Ready orders wait this much
 * longer for one still being made; after that they go and the late one follows on its own.
 */
const BAKERY_WAIT_MIN = 10;

type Vertical = "meat" | "grocery" | "bakery";
type Batch = { id: string; dealer_id: string; slot_start: string; slot_end: string; status: string; reminded_at: string | null; created_at: string };
type Rules = { remindMin: number; releaseMin: number; slotLimit: number | null; batchMax: number };
type Live = { id: string; display_id: string; status: string; rider_id: string | null; created_at: string };

/**
 * Slot orders, meat and grocery, wait at the shop as one trip per shop and
 * slot, so a single rider collects them together. They reach the shop 15
 * minutes before the slot starts.
 *
 * A trip goes to riders:
 *  - once everything in it is packed and no more orders have come for
 *    TRIP_BUFFER_MIN minutes (a new one that comes in joins and the wait
 *    starts again when it is packed); at once when the trip is full;
 *  - when an order is taking far longer than the shop usually takes
 *    (SLOW_FACTOR × its packing time): the packed ones go, the slow one
 *    follows on its own;
 *  - at the release time ("Send rider" minutes before the slot ENDS) with what
 *    is packed, whatever the rest; the late orders follow on their own.
 * A trip of one order goes as an ordinary order, so a rider with other orders
 * in hand can still take it. Packing reminders come from AssignmentService.
 *
 * Bakery orders are accepted long before their delivery time and made for it.
 * Marked ready early, they wait: riders are called 15 minutes before the time
 * starts, for every ready order of the bakery that goes then. One still being
 * made holds the others back for BAKERY_WAIT_MIN minutes at most.
 */
@Injectable()
export class BatchService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  constructor(
    private readonly supabase: SupabaseService,
    private readonly push: PushService,
    private readonly ring: RiderRingService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep().catch((e) => console.error("[batch] sweep", e)), SWEEP_MS);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private get db() {
    return this.supabase.admin;
  }

  /** The slot's buffers and order limit for the category, and how many orders one rider takes. */
  private async rules(slotStart: string, vertical: Vertical): Promise<Rules> {
    const hour = new Date(new Date(slotStart).getTime() + IST).getUTCHours();
    // Only the windows meat and grocery share: a bakery window starting at the same hour is not theirs.
    // select("*"): vertical_type is new (migration 0071) and is simply missing before it is run.
    const [{ data: ws }, { data: v }] = await Promise.all([
      this.db.from("slot_windows").select("*").eq("start_hour", hour).order("is_active", { ascending: false }),
      this.db.from("verticals").select("batch_max").eq("type", vertical).maybeSingle(),
    ]);
    // A bakery has its own windows (vertical_type 'bakery'); its trips never close early on a meat or grocery limit.
    const w = (ws ?? []).find((x) => (vertical === "bakery" ? x.vertical_type === "bakery" : !x.vertical_type)) as { remind_min: number | null; release_min: number | null; meat_limit: number | null; grocery_limit: number | null } | undefined;
    const limit = vertical === "bakery" ? null : w?.[vertical === "meat" ? "meat_limit" : "grocery_limit"];
    return {
      remindMin: Number(w?.remind_min ?? 45),
      releaseMin: Number(w?.release_min ?? 30),
      slotLimit: limit == null ? null : Number(limit),
      batchMax: Number(v?.batch_max ?? 10),
    };
  }

  /** A shop sells one category; its trips are of that category. */
  private readonly kinds = new Map<string, Vertical>();
  private async verticalOf(dealerId: string): Promise<Vertical> {
    const known = this.kinds.get(dealerId);
    if (known) return known;
    const { data } = await this.db.from("dealers").select("store_type").eq("id", dealerId).maybeSingle();
    const v: Vertical = data?.store_type === "grocery" ? "grocery" : data?.store_type === "bakery" ? "bakery" : "meat";
    this.kinds.set(dealerId, v);
    return v;
  }

  /** When each order was last accepted and packed (the status history). */
  private async times(orderIds: string[]) {
    const accepted = new Map<string, number>();
    const packed = new Map<string, number>();
    if (!orderIds.length) return { accepted, packed };
    const { data } = await this.db.from("order_status_history").select("order_id, to_status, created_at").in("order_id", orderIds).in("to_status", ["ACCEPTED", "PACKED"]);
    for (const h of data ?? []) {
      const m = h.to_status === "ACCEPTED" ? accepted : packed;
      const t = new Date(h.created_at as string).getTime();
      m.set(h.order_id as string, Math.max(m.get(h.order_id as string) ?? 0, t));
    }
    return { accepted, packed };
  }

  /** The shop's usual minutes from accepting an order to packing it, from its last orders. */
  private readonly prep = new Map<string, { min: number; at: number }>();
  async prepMinutes(dealerId: string, vertical: Vertical): Promise<number> {
    const cached = this.prep.get(dealerId);
    if (cached && Date.now() - cached.at < PREP_CACHE_MS) return cached.min;
    const { data: rows } = await this.db
      .from("orders")
      .select("id, delivery_slots(starts_at)")
      .eq("dealer_id", dealerId)
      .eq("vertical_type", vertical)
      .in("status", ["PACKED", "RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED"])
      .order("created_at", { ascending: false })
      .limit(PREP_SAMPLES);
    const { accepted, packed } = await this.times((rows ?? []).map((r) => r.id as string));
    const spans: number[] = [];
    for (const r of rows ?? []) {
      const done = packed.get(r.id as string);
      const slot = (Array.isArray(r.delivery_slots) ? r.delivery_slots[0] : r.delivery_slots) as { starts_at: string } | null;
      if (!done || !accepted.has(r.id as string)) continue;
      const m = (done - startedAt(accepted.get(r.id as string), slot?.starts_at ?? null)) / 60_000;
      if (m > 0 && m < 180) spans.push(m);
    }
    const avg = spans.length >= PREP_MIN_SAMPLES ? spans.reduce((a, b) => a + b, 0) / spans.length : PREP_DEFAULT[vertical];
    const min = Math.min(PREP_BOUNDS.max, Math.max(PREP_BOUNDS.min, avg));
    this.prep.set(dealerId, { min, at: Date.now() });
    return min;
  }

  /** When the rider leaves for this slot: the shop's packing deadline ("Send rider" minutes before the slot ends). */
  async releaseAt(slot: { starts_at: string; ends_at: string }) {
    return new Date(new Date(slot.ends_at).getTime() - (await this.rules(slot.starts_at, "meat")).releaseMin /* same for both categories */ * 60_000);
  }

  /**
   * When riders are called for a shop's trip, for the admin. Meat and grocery: the packing
   * deadline. Bakery: 15 minutes before the delivery time starts, when everything is ready.
   */
  async isBakery(dealerId: string) {
    return (await this.verticalOf(dealerId)) === "bakery";
  }

  async callAt(dealerId: string, slot: { starts_at: string; ends_at: string }) {
    return (await this.verticalOf(dealerId)) === "bakery" ? slotSendAt(slot.starts_at) : this.releaseAt(slot);
  }

  private async liveOrders(batchId: string) {
    const { data } = await this.db.from("orders").select("id, display_id, status, rider_id, created_at").eq("batch_id", batchId).neq("status", "CANCELLED").order("created_at");
    return (data ?? []) as Live[];
  }

  /** No more orders of the category can come for this slot: it reached its limit and none waits on a shop. */
  private async slotClosed(slotStart: string, vertical: Vertical, limit: number | null) {
    if (limit == null) return false;
    const { data } = await this.db
      .from("orders")
      .select("id, group_id, status, delivery_slots!inner(starts_at)")
      .eq("vertical_type", vertical)
      .eq("is_quick", false)
      .eq("delivery_slots.starts_at", slotStart)
      .neq("status", "CANCELLED");
    const rows = data ?? [];
    if (rows.some((o) => o.status === "PLACED" || o.status === "DEALER_ASSIGNED")) return false;
    return new Set(rows.map((o) => (o.group_id ?? o.id) as string)).size >= limit;
  }

  /**
   * A shop accepted a slot order: put it in the shop's open batch for
   * that slot (a new one when the last is full). Too close to the slot, it
   * stays on its own and goes to riders as soon as it is packed.
   */
  async attach(orderId: string, dealerId: string, slot: { starts_at: string; ends_at: string }) {
    // One at a time per shop and slot: orders accepted together must land in the same batch.
    const key = `${dealerId}|${slot.starts_at}`;
    const run = (this.attaching.get(key) ?? Promise.resolve()).catch(() => null).then(() => this.attachNow(orderId, dealerId, slot));
    this.attaching.set(key, run);
    void run.finally(() => this.attaching.get(key) === run && this.attaching.delete(key));
    return run;
  }

  private readonly attaching = new Map<string, Promise<string | null>>();

  private async attachNow(orderId: string, dealerId: string, slot: { starts_at: string; ends_at: string }) {
    try {
      // Bought at two bakeries: its trip is the two parts together, not this shop's orders for the slot.
      if (await groupOfOrder(this.db, orderId)) {
        console.log(`[batch] order ${orderId.slice(0, 8)} is part of a two-bakery order, goes with its other part`);
        return null;
      }
      const rules = await this.rules(slot.starts_at, await this.verticalOf(dealerId));
      if (Date.now() >= new Date(slot.ends_at).getTime() - rules.releaseMin * 60_000) {
        console.log(`[batch] order ${orderId.slice(0, 8)} too close to the slot, goes alone`);
        return null;
      }
      const { data: open } = await this.db.from("delivery_batches").select("id").eq("dealer_id", dealerId).eq("slot_start", slot.starts_at).eq("status", "open").order("created_at");
      let batchId: string | null = null;
      for (const b of open ?? []) {
        const { count } = await this.db.from("orders").select("id", { count: "exact", head: true }).eq("batch_id", b.id).neq("status", "CANCELLED");
        if ((count ?? 0) < rules.batchMax) {
          batchId = b.id as string;
          break;
        }
      }
      if (!batchId) {
        const { data: made, error } = await this.db.from("delivery_batches").insert({ dealer_id: dealerId, slot_start: slot.starts_at, slot_end: slot.ends_at }).select("id").single();
        if (error) throw new Error(error.message);
        batchId = made.id as string;
      }
      const { error: joinError } = await this.db.from("orders").update({ batch_id: batchId }).eq("id", orderId);
      if (joinError) throw new Error(joinError.message);
      console.log(`[batch] order ${orderId.slice(0, 8)} joined trip ${batchId.slice(0, 8)}`);
      return batchId;
    } catch (e) {
      console.warn("[batch] attach", (e as Error).message);
      return null;
    }
  }

  /** The shop packed an order: its batch may be ready for a rider now. Orders outside a batch ring at once. */
  async onPacked(orderId: string) {
    const { data: o } = await this.db.from("orders").select("batch_id").eq("id", orderId).maybeSingle();
    if (!o?.batch_id) return void this.ring.ring(orderId);
    const { data: b } = await this.db.from("delivery_batches").select("id, dealer_id, slot_start, slot_end, status, reminded_at, created_at").eq("id", o.batch_id).maybeSingle();
    if (!b || b.status !== "open") return void this.ring.ring(orderId);
    await this.check(b as Batch).catch((e) => console.warn("[batch] check", (e as Error).message));
  }

  private async sweep() {
    const { data } = await this.db.from("delivery_batches").select("id, dealer_id, slot_start, slot_end, status, reminded_at, created_at").eq("status", "open").order("slot_start").limit(100);
    for (const b of data ?? []) await this.check(b as Batch).catch((e) => console.warn("[batch] check", (e as Error).message));
  }

  /** Release or wait: the whole rule for one open batch. */
  private async check(b: Batch) {
    const now = Date.now();
    const orders = await this.liveOrders(b.id);
    if (!orders.length) {
      // every order was cancelled (a brand-new batch gets its first order a moment after it is made)
      if (now - new Date(b.created_at).getTime() > 2 * 60_000) await this.db.from("delivery_batches").update({ status: "done", updated_at: new Date().toISOString() }).eq("id", b.id);
      return;
    }
    const vertical = await this.verticalOf(b.dealer_id);
    const rules = await this.rules(b.slot_start, vertical);
    const { accepted, packed } = await this.times(orders.map((o) => o.id));
    const allPacked = !orders.some((o) => UNPACKED.includes(o.status));
    const d = tripDecision({
      now,
      slotStart: b.slot_start,
      slotEnd: b.slot_end,
      releaseMin: rules.releaseMin,
      batchMax: rules.batchMax,
      prepMin: allPacked ? 0 : await this.prepMinutes(b.dealer_id, vertical),
      // Only asked when it matters: everything packed and the trip not full.
      slotClosed: allPacked && orders.length < rules.batchMax ? await this.slotClosed(b.slot_start, vertical, rules.slotLimit) : false,
      waitUntil: vertical === "bakery" ? slotSendAt(b.slot_start).getTime() + BAKERY_WAIT_MIN * 60_000 : undefined,
      orders: orders.map((o) => ({ id: o.id, status: o.status, hasRider: !!o.rider_id, acceptedAt: accepted.get(o.id), packedAt: packed.get(o.id) })),
    });
    if (d.leave.length) await this.leaveBehind(b, orders.filter((o) => d.leave.includes(o.id)));
    if (d.release) await this.release(b, d.release);
  }

  /** Orders the rider will not wait for: out of the trip, and the shop is told; each goes on its own once packed. */
  private async leaveBehind(b: Batch, late: Live[]) {
    await this.db.from("orders").update({ batch_id: null }).in("id", late.map((o) => o.id));
    console.log(`[batch] ${b.id.slice(0, 8)} goes without ${late.length} order(s) still being packed`);
    await this.remind(b, late.length);
  }

  /**
   * Admin "call riders now" on a trip that is still waiting: what is packed
   * goes now, anything still being packed follows on its own.
   */
  async sendNow(batchId: string) {
    const { data: b } = await this.db.from("delivery_batches").select("id, dealer_id, slot_start, slot_end, status, reminded_at, created_at").eq("id", batchId).maybeSingle();
    if (!b || b.status !== "open") return false;
    const orders = await this.liveOrders(b.id as string);
    const unpacked = orders.filter((o) => UNPACKED.includes(o.status));
    if (unpacked.length) await this.leaveBehind(b as Batch, unpacked);
    await this.release(b as Batch, orders.filter((o) => o.status === "PACKED" && !o.rider_id).map((o) => o.id));
    return true;
  }

  /**
   * The batch goes to riders as one job (nothing packed: there is no job). A
   * trip of one order goes as an ordinary order, so a rider who already has
   * orders in hand can take it too.
   */
  private async release(b: Batch, orderIds: string[]) {
    const at = new Date().toISOString();
    const alone = orderIds.length === 1;
    // Only the call that moves it out of "open" rings riders (two orders packed at once would ring twice).
    const { data: moved } = await this.db
      .from("delivery_batches")
      .update({ status: orderIds.length && !alone ? "released" : "done", released_at: at, updated_at: at })
      .eq("id", b.id)
      .eq("status", "open")
      .select("id");
    if (!moved?.length) return;
    console.log(`[batch] ${b.id.slice(0, 8)} released with ${orderIds.length} packed order(s)`);
    if (alone) await this.db.from("orders").update({ batch_id: null }).eq("id", orderIds[0]);
    if (orderIds.length) void this.ring.ring(orderIds[0]);
  }

  /** The rider is leaving without some orders: tell the shop they are late. */
  private async remind(b: Batch, count: number) {
    try {
      const { data: shop } = await this.db.from("dealers").select("profile_id").eq("id", b.dealer_id).maybeSingle();
      if (!shop?.profile_id) return;
      const slot = slotLabel(b.slot_start, b.slot_end);
      const msg = {
        title: `${count} order${count === 1 ? " is" : "s are"} late · ${slot}`,
        body: "The rider is leaving with the packed orders. Pack the rest right away; they will go separately.",
        ta: { title: `${count} ஆர்டர் தாமதம் · ${slot}`, body: "பேக் ஆன ஆர்டர்களுடன் ரைடர் புறப்படுகிறார். மீதியை உடனே பேக் செய்யுங்கள்; அவை தனியாகச் செல்லும்." },
      };
      console.log(`[batch] ${b.id.slice(0, 8)} shop told: ${msg.title}`);
      await this.push.toProfiles([shop.profile_id as string], { ...msg, data: { kind: "pack_reminder", batchId: b.id }, channelId: "orders" });
    } catch (e) {
      console.warn("[batch] remind", (e as Error).message);
    }
  }
}

/** "5 – 7 PM" in India time. */
export function slotLabel(startIso: string, endIso: string) {
  const h = (iso: string) => new Date(new Date(iso).getTime() + IST).getUTCHours();
  const fmt = (x: number) => `${x % 12 === 0 ? 12 : x % 12}`;
  const ap = (x: number) => (x < 12 ? "AM" : "PM");
  const [s, e] = [h(startIso), h(endIso)];
  return ap(s) === ap(e) ? `${fmt(s)} – ${fmt(e)} ${ap(e)}` : `${fmt(s)} ${ap(s)} – ${fmt(e)} ${ap(e)}`;
}

export type TripOrder = { id: string; status: string; hasRider: boolean; acceptedAt?: number; packedAt?: number };

/**
 * The rule for one open slot trip, on its own so it can be tested. Answers
 * which orders leave the trip (to go alone once packed) and, when it is time,
 * which packed orders go to riders now. `prepMin`: the shop's usual minutes
 * from accepting an order to packing it.
 */
export function tripDecision(t: {
  now: number;
  slotStart: string;
  slotEnd: string;
  releaseMin: number;
  batchMax: number;
  prepMin: number;
  slotClosed: boolean;
  /** Ready orders wait for the unready ones only until this moment (bakery). */
  waitUntil?: number;
  orders: TripOrder[];
}): { leave: string[]; release: string[] | null } {
  const min = 60_000;
  const unpacked = t.orders.filter((o) => UNPACKED.includes(o.status));
  const packed = t.orders.filter((o) => o.status === "PACKED" && !o.hasRider).map((o) => o.id);

  // The release time: the rider goes with what is packed; the rest go alone.
  if (t.now >= new Date(t.slotEnd).getTime() - t.releaseMin * min) return { leave: unpacked.map((o) => o.id), release: packed };

  if (unpacked.length) {
    // Wait for orders still being packed, unless one is taking far longer than this shop usually does.
    if (!packed.length) return { leave: [], release: null };
    // Promised for a time: the ready ones do not wait past it for the others.
    if (t.waitUntil != null && t.now >= t.waitUntil) return { leave: unpacked.map((o) => o.id), release: packed };
    const slow = unpacked.filter((o) => t.now - startedAt(o.acceptedAt, t.slotStart) > SLOW_FACTOR * t.prepMin * min).map((o) => o.id);
    // The others are on time: keep waiting for them (the slow ones still leave).
    if (!slow.length || slow.length < unpacked.length) return { leave: slow, release: null };
    return { leave: slow, release: packed };
  }

  // Everything is packed. A full trip, or a slot that takes no more orders, goes at once.
  const atCap = t.orders.length >= t.batchMax;
  if (atCap || t.slotClosed) return { leave: [], release: packed };
  // Not every order of the slot has reached its shop yet (an order sent early): more may come.
  if (t.now < slotSendAt(t.slotStart).getTime()) return { leave: [], release: null };
  // Give one more order of the shop and slot a few minutes to come in.
  const lastPacked = Math.max(0, ...t.orders.map((o) => o.packedAt ?? 0));
  if (t.now - lastPacked < TRIP_BUFFER_MIN * min) return { leave: [], release: null };
  return { leave: [], release: packed };
}

/** Work on a slot order starts when it is accepted, but never before it reaches the shop (an early accept waits). */
export function startedAt(acceptedAt: number | undefined, slotStart: string | null): number {
  const at = acceptedAt ?? 0;
  return slotStart ? Math.max(at, slotSendAt(slotStart).getTime()) : at;
}
