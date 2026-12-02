import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { slotSendAt } from "@thanjozmart/shared";
import { OrdersService } from "../orders/orders.service";
import { PushService } from "../push/push.service";
import { SupabaseService } from "../supabase.service";

const SWEEP_MS = 60_000;
/** A change is acted on after this many quiet minutes, so a morning of price edits reaches the customer as one message. */
const QUIET_MIN = 5;
/** The customer always gets at least this long to answer, even when the price changes just before the order is due at the shop. */
const MIN_ANSWER_MIN = 20;
/** One reminder this long before the answer is due. */
const REMIND_BEFORE_MIN = 30;
/** Cancel reason saved on the order; the app shows it in words. */
export const PRICE_CANCEL_REASON = "price_changed";

type Line = { id: string; product_id: string | null; requested_kg: number; unit_price_per_kg: number; price_seen: number | null; unavailable: boolean; is_free: boolean | null; products: { name: string; name_ta: string | null; unit: string } | null };
type Watched = {
  id: string;
  display_id: string;
  status: string;
  customer_id: string;
  est_amount: number;
  delivery_fee: number | null;
  discount_amount: number | null;
  price_state: "advance" | "asked";
  price_change: PriceChange | null;
  price_diff_seen_at: string | null;
  price_asked_at: string | null;
  price_reminded_at: string | null;
  addresses: { pincode: string } | null;
  delivery_slots: { starts_at: string; ends_at: string } | null;
  order_items: Line[];
};
export type PriceLine = { id: string; name: string; nameTa: string | null; unit: string; qty: number; from: number; to: number };
export type PriceChange = { kind: "up" | "down" | "kept" | "kept_old"; lines: PriceLine[]; fromTotal: number; toTotal: number; deadline?: string; at: string };

const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);
const rs = (n: number) => `₹${Math.round(n)}`;
const istDay = (t: string | number | Date) => new Date(new Date(t).getTime() + 330 * 60_000).toISOString().slice(0, 10);
const clockIst = (t: string | number | Date) => new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/** A meat order whose slot is on a later day than today: its price may change before it is made. */
export function isAdvanceOrder(slotStart: string, now: number = Date.now()): boolean {
  return istDay(slotStart) > istDay(now);
}

/**
 * Watches meat orders placed for a later day. Every minute: a line whose
 * catalogue price has changed is noticed; after a few quiet minutes the order
 * is re-priced. Cheaper: applied and the customer told. Dearer: the order is
 * held (not sent to the shop) and the customer asked to keep it at the new
 * price or cancel free; one reminder; no answer when it is due at the shop
 * (or 20 minutes after asking, if later) cancels it. The price is final once
 * the order goes to the shop.
 */
@Injectable()
export class PriceWatchService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private sweeping = false;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly push: PushService,
    private readonly orders: OrdersService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep().catch((e) => console.error("[price] sweep", e)), SWEEP_MS);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Right after a meat order is placed: watch its price when it is for a later day. */
  async markIfAdvance(orderId: string, slotStart: string) {
    if (!isAdvanceOrder(slotStart)) return;
    await this.supabase.admin.from("orders").update({ price_state: "advance" }).eq("id", orderId).is("price_state", null);
  }

  private async load(filter: { id?: string; customerId?: string } = {}) {
    let q = this.supabase.admin
      .from("orders")
      .select(
        "id, display_id, status, customer_id, est_amount, delivery_fee, discount_amount, price_state, price_change, price_diff_seen_at, price_asked_at, price_reminded_at, addresses(pincode), delivery_slots(starts_at, ends_at), order_items(id, product_id, requested_kg, unit_price_per_kg, price_seen, unavailable, is_free, products(name, name_ta, unit))",
      )
      .not("price_state", "is", null)
      .eq("vertical_type", "meat");
    if (filter.id) q = q.eq("id", filter.id);
    if (filter.customerId) q = q.eq("customer_id", filter.customerId);
    const { data, error } = await q.limit(200);
    if (error) throw error;
    return (data ?? []).map((o) => ({ ...o, addresses: one(o.addresses), delivery_slots: one(o.delivery_slots), order_items: (o.order_items as unknown as Line[]).map((l) => ({ ...l, products: one(l.products) })) })) as unknown as Watched[];
  }

  /** Today's customer price of each product for this pincode (pincode price, else the base price). */
  private async prices(productIds: string[], pincode: string | null) {
    const ids = [...new Set(productIds)];
    if (!ids.length) return new Map<string, number>();
    const [{ data: base }, { data: local }] = await Promise.all([
      this.supabase.admin.from("products").select("id, base_price_per_kg").in("id", ids),
      pincode ? this.supabase.admin.from("product_prices").select("product_id, price_per_kg").in("product_id", ids).eq("pincode", pincode) : Promise.resolve({ data: [] as { product_id: string; price_per_kg: number }[] }),
    ]);
    const m = new Map<string, number>((base ?? []).map((p) => [p.id as string, Number(p.base_price_per_kg)]));
    for (const p of local ?? []) m.set(p.product_id, Number(p.price_per_kg));
    return m;
  }

  private static live(l: Line) {
    return !l.unavailable && !l.is_free && !!l.product_id;
  }

  /** Items at their line prices, plus the delivery fee kept from placing, minus the coupon. */
  private static total(o: Watched, price: (l: Line) => number) {
    const items = o.order_items.filter((l) => !l.unavailable).reduce((s, l) => s + Math.round(price(l) * Number(l.requested_kg)), 0);
    return items + Number(o.delivery_fee ?? 0) - Number(o.discount_amount ?? 0);
  }

  private static deadline(o: Watched, sendAt: number) {
    const asked = o.price_asked_at ? new Date(o.price_asked_at).getTime() : Date.now();
    return Math.max(sendAt, asked + MIN_ANSWER_MIN * 60_000);
  }

  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const now = Date.now();
      for (const o of await this.load()) {
        try {
          await this.check(o, now);
        } catch (e) {
          console.error(`[price] order ${o.id}`, e);
        }
      }
    } finally {
      this.sweeping = false;
    }
  }

  private async check(o: Watched, now: number) {
    const db = this.supabase.admin;
    const open = ["PLACED", "DEALER_ASSIGNED", "ACCEPTED"].includes(o.status);
    const slot = o.delivery_slots;
    if (!open || !slot) {
      await db.from("orders").update({ price_state: null, price_diff_seen_at: null }).eq("id", o.id);
      return;
    }
    const sendAt = slotSendAt(slot.starts_at).getTime();

    if (o.price_state === "asked") {
      const due = PriceWatchService.deadline(o, sendAt);
      if (now >= due) return this.cancelUnanswered(o);
      if (!o.price_reminded_at && now >= due - REMIND_BEFORE_MIN * 60_000 && o.price_asked_at && now - new Date(o.price_asked_at).getTime() >= 10 * 60_000) {
        const { data: mine } = await db.from("orders").update({ price_reminded_at: new Date(now).toISOString() }).eq("id", o.id).is("price_reminded_at", null).select("id");
        if (mine?.length) await this.notify(o, "remind", o.price_change, due);
      }
    } else if (now >= sendAt) {
      // Going to the shop now: the price is final.
      await db.from("orders").update({ price_state: null, price_diff_seen_at: null }).eq("id", o.id);
      return;
    }

    // Has any catalogue price moved since we last acted?
    const lines = o.order_items.filter(PriceWatchService.live);
    const cur = await this.prices(lines.map((l) => l.product_id!), o.addresses?.pincode ?? null);
    const seen = (l: Line) => Number(l.price_seen ?? l.unit_price_per_kg);
    const moved = lines.filter((l) => cur.has(l.product_id!) && cur.get(l.product_id!) !== seen(l));
    if (!moved.length) {
      if (o.price_diff_seen_at) await db.from("orders").update({ price_diff_seen_at: null }).eq("id", o.id);
      return;
    }
    if (!o.price_diff_seen_at) {
      await db.from("orders").update({ price_diff_seen_at: new Date(now).toISOString() }).eq("id", o.id);
      return;
    }
    if (now - new Date(o.price_diff_seen_at).getTime() < QUIET_MIN * 60_000) return;
    if (o.price_state !== "asked" && now >= sendAt) return;

    // Act: compare the agreed prices with today's.
    const to = (l: Line) => (PriceWatchService.live(l) && cur.has(l.product_id!) ? cur.get(l.product_id!)! : Number(l.unit_price_per_kg));
    const changed = o.order_items.filter((l) => !l.unavailable && Number(l.unit_price_per_kg) !== to(l));
    const fromTotal = PriceWatchService.total(o, (l) => Number(l.unit_price_per_kg));
    const toTotal = PriceWatchService.total(o, to);
    const change: PriceChange = {
      kind: toTotal > fromTotal ? "up" : "down",
      lines: changed.map((l) => ({ id: l.id, name: l.products?.name ?? "", nameTa: l.products?.name_ta ?? null, unit: l.products?.unit ?? "kg", qty: Number(l.requested_kg), from: Number(l.unit_price_per_kg), to: to(l) })),
      fromTotal,
      toTotal,
      at: new Date(now).toISOString(),
    };

    // The prices just acted on are the new "seen" ones, so this change is not picked up again.
    for (const l of lines) {
      if (cur.has(l.product_id!)) await db.from("order_items").update({ price_seen: cur.get(l.product_id!) }).eq("id", l.id);
    }

    if (toTotal > fromTotal) {
      const askedAt = o.price_state === "asked" && o.price_asked_at ? o.price_asked_at : new Date(now).toISOString();
      const due = Math.max(sendAt, new Date(askedAt).getTime() + MIN_ANSWER_MIN * 60_000);
      change.deadline = new Date(due).toISOString();
      await db
        .from("orders")
        .update({ price_state: "asked", price_change: change, price_diff_seen_at: null, price_asked_at: askedAt, price_reminded_at: null })
        .eq("id", o.id);
      console.log(`[price] order ${o.display_id} up ${rs(fromTotal)} → ${rs(toTotal)}: asked`);
      await this.notify(o, "up", change, due);
      return;
    }

    // Same or cheaper: the new prices apply at once.
    for (const l of changed) await db.from("order_items").update({ unit_price_per_kg: to(l) }).eq("id", l.id);
    await db
      .from("orders")
      .update({ est_amount: toTotal, price_state: now < sendAt ? "advance" : null, price_change: toTotal < fromTotal ? change : o.price_change, price_diff_seen_at: null, price_asked_at: null, price_reminded_at: null })
      .eq("id", o.id);
    console.log(`[price] order ${o.display_id} ${rs(fromTotal)} → ${rs(toTotal)}: applied`);
    if (toTotal < fromTotal) await this.notify(o, "down", change);
  }

  private async cancelUnanswered(o: Watched) {
    const db = this.supabase.admin;
    const { data: mine } = await db.from("orders").update({ price_state: null }).eq("id", o.id).eq("price_state", "asked").select("id");
    if (!mine?.length) return;
    try {
      await this.orders.transition({ orderId: o.id, to: "CANCELLED", actorId: o.customer_id, note: "No answer to the new price" });
      await db.from("orders").update({ cancel_reason: PRICE_CANCEL_REASON }).eq("id", o.id);
      console.log(`[price] order ${o.display_id} cancelled: no answer`);
      await this.notify(o, "cancelled", o.price_change);
    } catch (e) {
      console.error(`[price] cancel ${o.display_id}`, e);
    }
  }

  /** The customer keeps the order at the new price. */
  async keep(customerId: string, orderId: string) {
    const [o] = await this.load({ id: orderId, customerId });
    if (!o) throw new NotFoundException("Order not found");
    if (o.price_state !== "asked" || !o.price_change || o.price_change.kind !== "up") throw new ConflictException("Nothing to confirm on this order");
    const db = this.supabase.admin;
    for (const l of o.price_change.lines) await db.from("order_items").update({ unit_price_per_kg: l.to }).eq("id", l.id).eq("order_id", o.id);
    const sendAt = o.delivery_slots ? slotSendAt(o.delivery_slots.starts_at).getTime() : 0;
    const { data: mine } = await db
      .from("orders")
      .update({ est_amount: o.price_change.toTotal, price_state: Date.now() < sendAt ? "advance" : null, price_change: { ...o.price_change, kind: "kept", at: new Date().toISOString() }, price_asked_at: null, price_reminded_at: null })
      .eq("id", o.id)
      .eq("price_state", "asked")
      .select("id");
    if (!mine?.length) throw new ConflictException("This order was just updated. Refresh and try again.");
    return { orderId: o.id, estAmount: o.price_change.toTotal };
  }

  /** The customer cancels because of the new price: free, even if the shop accepted it already. */
  async decline(customerId: string, orderId: string) {
    const [o] = await this.load({ id: orderId, customerId });
    if (!o) throw new NotFoundException("Order not found");
    if (o.price_state !== "asked") throw new ConflictException("This order has no price to confirm");
    const db = this.supabase.admin;
    await db.from("orders").update({ price_state: null }).eq("id", o.id);
    const r = await this.orders.transition({ orderId: o.id, to: "CANCELLED", actorId: customerId, note: "Cancelled after the price changed" });
    await db.from("orders").update({ cancel_reason: PRICE_CANCEL_REASON }).eq("id", o.id);
    return r;
  }

  /** Admin goodwill: the order keeps its old price; the customer is told. */
  async keepOldPrice(orderId: string) {
    const [o] = await this.load({ id: orderId });
    if (!o) throw new NotFoundException("Order not found");
    if (o.price_state !== "asked" || !o.price_change) throw new BadRequestException("This order is not waiting on a price answer");
    const sendAt = o.delivery_slots ? slotSendAt(o.delivery_slots.starts_at).getTime() : 0;
    await this.supabase.admin
      .from("orders")
      .update({ price_state: Date.now() < sendAt ? "advance" : null, price_change: { ...o.price_change, kind: "kept_old", at: new Date().toISOString() }, price_asked_at: null, price_reminded_at: null })
      .eq("id", o.id);
    await this.notify(o, "kept_old", o.price_change);
    return { orderId: o.id };
  }

  private async notify(o: Watched, kind: "up" | "down" | "remind" | "cancelled" | "kept_old", change: PriceChange | null, due?: number) {
    const id = o.display_id;
    const first = change?.lines[0];
    const more = change && change.lines.length > 1 ? change.lines.length - 1 : 0;
    const unit = (u: string) => (u === "piece" ? "/pc" : u === "kg" ? "/kg" : "");
    const lineEn = first ? `${first.name} ${rs(first.from)} → ${rs(first.to)}${unit(first.unit)}${more ? ` and ${more} more` : ""}. ` : "";
    const lineTa = first ? `${first.nameTa ?? first.name} ${rs(first.from)} → ${rs(first.to)}${unit(first.unit)}${more ? ` மற்றும் ${more} பொருள்` : ""}. ` : "";
    const totals = change ? { en: `New total ${rs(change.toTotal)} (was ${rs(change.fromTotal)}).`, ta: `புதிய மொத்தம் ${rs(change.toTotal)} (முன்பு ${rs(change.fromTotal)}).` } : { en: "", ta: "" };
    const by = due ? clockIst(due) : "";
    const text = {
      up: {
        title: "Market price changed today",
        body: `${id} · ${lineEn}${totals.en} Tap to keep or cancel free.`,
        ta: { title: "இன்று சந்தை விலை மாறியது", body: `${id} · ${lineTa}${totals.ta} தொடர அல்லது இலவசமாக ரத்து செய்ய தட்டவும்.` },
      },
      down: {
        title: "Good news! The price dropped",
        body: `${id} · ${lineEn}${totals.en} You save ${rs((change?.fromTotal ?? 0) - (change?.toTotal ?? 0))}.`,
        ta: { title: "நல்ல செய்தி! விலை குறைந்தது", body: `${id} · ${lineTa}${totals.ta} உங்களுக்கு ${rs((change?.fromTotal ?? 0) - (change?.toTotal ?? 0))} மிச்சம்.` },
      },
      remind: {
        title: "Please confirm the new price",
        body: `${id} · Keep or cancel by ${by}. If we don't hear from you, we'll cancel it at no charge.`,
        ta: { title: "புதிய விலையை உறுதிப்படுத்துங்கள்", body: `${id} · ${by}க்குள் தொடரவும் அல்லது ரத்து செய்யவும். பதில் இல்லையெனில் கட்டணமின்றி ரத்து செய்வோம்.` },
      },
      cancelled: {
        title: "Order cancelled",
        body: `${id} · We didn't hear back about the new price, so we cancelled it. No charge. You can order again anytime.`,
        ta: { title: "ஆர்டர் ரத்து செய்யப்பட்டது", body: `${id} · புதிய விலை பற்றி பதில் வரவில்லை, எனவே ரத்து செய்தோம். கட்டணம் இல்லை. எப்போது வேண்டுமானாலும் மீண்டும் ஆர்டர் செய்யலாம்.` },
      },
      kept_old: {
        title: "Good news! Your old price stays",
        body: `${id} · Prices went up today, but we're keeping your order at ${rs(change?.fromTotal ?? Number(o.est_amount))}.`,
        ta: { title: "நல்ல செய்தி! பழைய விலையே தொடரும்", body: `${id} · இன்று விலை உயர்ந்தது, ஆனால் உங்கள் ஆர்டர் ${rs(change?.fromTotal ?? Number(o.est_amount))}க்கே தொடரும்.` },
      },
    }[kind];
    try {
      await this.push.toProfiles([o.customer_id], { ...text, data: { kind: "price_change", orderId: o.id }, channelId: "delivery" });
    } catch (e) {
      console.warn("[push] price", (e as Error).message);
    }
  }
}
