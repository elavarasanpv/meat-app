import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { RIDER_MAX_ACTIVE_ORDERS, RIDER_OFFER_RADIUS_KM, haversineKm } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { PushService } from "../push/push.service";
import { dueAtDoor } from "../orders/due";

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
      .select("id, dealer_id, rider_rings, rider_rung_at, batch_id")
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
      const rungAt = o.rider_rung_at ? new Date(o.rider_rung_at as string).getTime() : 0;
      const every = (o.rider_rings ?? 0) >= SLOW_AFTER_RINGS ? SLOW_RERING_MIN : RIDER_RERING_MIN;
      if (!rungAt || now - rungAt >= every * 60_000) {
        await this.ring(o.id as string);
        continue;
      }
      // Everyone it went to has skipped it: no point waiting the full 5 minutes.
      const near = await this.nearRiders(o.dealer_id as string, !!o.batch_id);
      if (!near.length) continue;
      const { data: skips } = await db.from("rider_offers").select("rider_id").eq("order_id", o.id).eq("outcome", "rejected").gte("created_at", o.rider_rung_at as string);
      const skipped = new Set((skips ?? []).map((s) => s.rider_id as string));
      if (near.every((r) => skipped.has(r.id))) await this.ring(o.id as string);
    }
  }

  /** Online riders near the shop who still have room (riders with no location yet count as near). */
  private async nearRiders(dealerId: string, freeOnly = false) {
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
    return riders.filter((r) => {
      // a slot batch is a trip of its own: only riders with nothing in hand
      if ((load.get(r.id) ?? 0) >= (freeOnly ? 1 : RIDER_MAX_ACTIVE_ORDERS)) return false;
      const loc = (Array.isArray(r.rider_locations) ? r.rider_locations[0] : r.rider_locations) as { lat: number; lng: number } | null;
      if (!loc || shop?.lat == null || shop?.lng == null) return true; // no fix yet: let them see it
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
    const [{ data: shop }, near] = await Promise.all([db.from("dealers").select("shop_name").eq("id", dealerId).single(), this.nearRiders(dealerId, true)]);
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

  /** Ring every online rider near the shop who still has room. Never throws. */
  async ring(orderId: string) {
    try {
      const db = this.supabase.admin;
      const { data: o } = await db.from("orders").select("display_id, payment_mode, est_amount, final_amount, advance_paid, dealer_id, rider_rings, status, rider_id, batch_id").eq("id", orderId).single();
      if (!o || o.status !== "PACKED" || o.rider_id) return;
      const again = (o.rider_rings ?? 0) > 0;
      if (o.batch_id && (await this.ringBatch(o.batch_id as string, o.dealer_id as string, again, (o.rider_rings ?? 0) + 1))) return;
      // Stamp first: skips from before now no longer hide the order.
      await db.from("orders").update({ rider_rung_at: new Date().toISOString(), rider_rings: (o.rider_rings ?? 0) + 1 }).eq("id", orderId);
      const [{ data: shop }, near] = await Promise.all([db.from("dealers").select("shop_name").eq("id", o.dealer_id).single(), this.nearRiders(o.dealer_id as string)]);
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
