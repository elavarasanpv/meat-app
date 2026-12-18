import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { AdminBroadcastInput, AdminRiderInput, AdminMarginInput, AdminMarketPriceInput, AdminMeatProductInput, AdminMeatStockInput, AdminSellPriceInput, AdminShopInput, AdminShopPriceInput } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { ImagesService } from "../images/images.service";
import { withProductShapes } from "../orders/item-shape";
import { OrdersService } from "../orders/orders.service";
import { AssignmentService } from "../dealer/assignment.service";
import { RiderRingService } from "../dealer/rider-ring.service";
import { BatchService, slotLabel } from "../dealer/batch.service";
import { AdminService } from "./admin.service";
import { PushService } from "../push/push.service";
import type { AdminUser } from "./admin.guard";
import type { PriceChange } from "../dealer/price-watch.service";
import { RIDER_MAX_ACTIVE_ORDERS, haversineKm, isHeldSlotOrder, slotSendAt } from "@thanjozmart/shared";
import { dueAtDoor } from "../orders/due";

/** A slot order (meat or grocery) kept back until just before its slot: when it goes to the shop (null when not held). */
function heldUntil(o: { vertical_type: unknown; is_quick: unknown; status: unknown; delivery_slots: unknown }) {
  const s = o.delivery_slots as { starts_at: string } | { starts_at: string }[] | null;
  const slotStart = (Array.isArray(s) ? s[0] : s)?.starts_at;
  if (!slotStart || !isHeldSlotOrder({ vertical: o.vertical_type as string, quick: !!o.is_quick, status: o.status as string, slotStart })) return null;
  return slotSendAt(slotStart).toISOString();
}

/** A delivery taking longer than this from pickup to handover counts as late. */
const RIDER_LATE_MIN = 45;
const ACTIVE = ["PLACED", "DEALER_ASSIGNED", "ACCEPTED", "PACKING", "PACKED", "RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY"];
const FILTERS: Record<string, string[]> = {
  active: ACTIVE,
  shop: ["PLACED", "DEALER_ASSIGNED", "ACCEPTED", "PACKING"],
  delivery: ["PACKED", "RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY"],
  delivered: ["DELIVERED"],
  problems: ["CANCELLED", "DELIVERY_FAILED", "RETURNED", "REFUNDED"],
};

type Name = { full_name: string | null; phone: string | null } | null;

/**
 * What the admin pages read and change: orders, shops, riders and cash.
 * Every change is written to the audit log through AdminService.log.
 */
@Injectable()
export class AdminOpsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly orders: OrdersService,
    private readonly assignment: AssignmentService,
    private readonly audit: AdminService,
    private readonly push: PushService,
    private readonly ring: RiderRingService,
    private readonly batch: BatchService,
    private readonly images: ImagesService,
  ) {}

  // ───────────────────────── pricing ─────────────────────────
  /**
   * Everything the Pricing page needs in one call: each product's default
   * selling price, its per-pincode overrides, every shop's cost for it, the
   * serviceable pincodes and the shops. Profit is worked out in the UI.
   */
  async pricing() {
    const db = this.supabase.admin;
    const [{ data: products }, { data: overrides }, { data: costs }, { data: dealers }, { data: pins }, { data: moves }] = await Promise.all([
      // Products taken off sale stay on the page, so the admin can put them back.
      db.from("products").select("id, name, name_ta, unit, base_price_per_kg, was_price, margin_pct, is_active, categories(name, sort)"),
      db.from("product_prices").select("product_id, pincode, price_per_kg"),
      db.from("dealer_products").select("dealer_id, product_id, price_per_kg, market_price, market_price_at, out_of_stock_until"),
      // Only meat shops: grocery stores price their own catalogue (store_products).
      db.from("dealers").select("id, shop_name").eq("is_active", true).eq("store_type", "meat").order("shop_name"),
      db.from("zone_pincodes").select("pincode, area").order("pincode"),
      // The last day's market price changes, so the page can show "₹250 → ₹230".
      db.from("price_history").select("dealer_id, product_id, old_price, created_at").eq("kind", "market").gte("created_at", new Date(Date.now() - 24 * 3600_000).toISOString()).order("created_at", { ascending: false }).limit(500),
    ]);
    const prevOf = new Map<string, number | null>();
    for (const m of moves ?? []) {
      const k = `${m.dealer_id}:${m.product_id}`;
      if (!prevOf.has(k)) prevOf.set(k, m.old_price == null ? null : Number(m.old_price));
    }
    const over = new Map<string, Record<string, number>>();
    for (const o of overrides ?? []) {
      const m = over.get(o.product_id) ?? {};
      m[o.pincode] = Number(o.price_per_kg);
      over.set(o.product_id, m);
    }
    const cost = new Map<string, Record<string, number>>();
    // Per shop: the live market price and whether the shop has it in stock now.
    const market = new Map<string, Record<string, { price: number; at: string | null; prev: number | null }>>();
    const listed = new Map<string, Record<string, { outOfStockUntil: string | null }>>();
    const now = Date.now();
    for (const c of costs ?? []) {
      const until = c.out_of_stock_until as string | null;
      const out = until != null && (until === "infinity" || new Date(until).getTime() > now);
      const l = listed.get(c.product_id) ?? {};
      l[c.dealer_id] = { outOfStockUntil: out ? until : null };
      listed.set(c.product_id, l);
      if (c.market_price != null) {
        const k = market.get(c.product_id) ?? {};
        k[c.dealer_id] = { price: Number(c.market_price), at: c.market_price_at, prev: prevOf.get(`${c.dealer_id}:${c.product_id}`) ?? null };
        market.set(c.product_id, k);
      }
      if (c.price_per_kg == null) continue;
      const m = cost.get(c.product_id) ?? {};
      m[c.dealer_id] = Number(c.price_per_kg);
      cost.set(c.product_id, m);
    }
    return {
      dealers: dealers ?? [],
      pincodes: pins ?? [],
      products: (products ?? [])
        .map((p) => {
          const c = p.categories as unknown as { name: string; sort: number } | null;
          return {
            id: p.id,
            name: p.name,
            nameTa: p.name_ta,
            unit: p.unit,
            category: c?.name ?? "Other",
            sort: c?.sort ?? 99,
            isActive: p.is_active as boolean,
            sellingPrice: Number(p.base_price_per_kg),
            wasPrice: p.was_price == null ? null : Number(p.was_price),
            marginPct: p.margin_pct == null ? null : Number(p.margin_pct),
            overrides: over.get(p.id as string) ?? {},
            costs: cost.get(p.id as string) ?? {},
            market: market.get(p.id as string) ?? {},
            stock: listed.get(p.id as string) ?? {},
          };
        })
        .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name)),
    };
  }

  /** Set the selling price: the default (no pincode), or one pincode's override (price null removes it). */
  async setSellPrice(adminId: string, input: AdminSellPriceInput) {
    const db = this.supabase.admin;
    const { data: product } = await db.from("products").select("id, base_price_per_kg").eq("id", input.productId).single();
    if (!product) throw new NotFoundException("Product not found");
    const base = Number(product.base_price_per_kg);

    if (!input.pincode) {
      if (input.price == null) throw new BadRequestException("The default price cannot be removed");
      // Typing a price by hand is a fixed price again: the margin no longer drives it.
      await db.from("products").update({ base_price_per_kg: input.price, margin_pct: null }).eq("id", input.productId);
      await db.from("price_history").insert({ product_id: input.productId, kind: "sell", pincode: null, old_price: base, new_price: input.price, changed_by: adminId });
      await this.audit.log(adminId, "price.sell", input.productId, { from: base, to: input.price });
      return { ok: true };
    }

    const { data: existing } = await db.from("product_prices").select("price_per_kg").eq("product_id", input.productId).eq("pincode", input.pincode).maybeSingle();
    const old = existing ? Number(existing.price_per_kg) : null;
    if (input.price == null) {
      if (old == null) return { ok: true };
      await db.from("product_prices").delete().eq("product_id", input.productId).eq("pincode", input.pincode);
      await db.from("price_history").insert({ product_id: input.productId, kind: "sell", pincode: input.pincode, old_price: old, new_price: base, changed_by: adminId });
      await this.audit.log(adminId, "price.sell.reset", input.productId, { pincode: input.pincode, from: old, to: base });
      return { ok: true };
    }
    await db.from("product_prices").upsert({ product_id: input.productId, pincode: input.pincode, price_per_kg: input.price, updated_at: new Date().toISOString() }, { onConflict: "product_id,pincode" });
    await db.from("price_history").insert({ product_id: input.productId, kind: "sell", pincode: input.pincode, old_price: old ?? base, new_price: input.price, changed_by: adminId });
    await this.audit.log(adminId, "price.sell", input.productId, { pincode: input.pincode, from: old ?? base, to: input.price });
    return { ok: true };
  }

  /** Set what we pay one shop for a product (the cost price). */
  async setShopPrice(adminId: string, input: AdminShopPriceInput) {
    const db = this.supabase.admin;
    const { data: existing } = await db.from("dealer_products").select("price_per_kg").eq("dealer_id", input.dealerId).eq("product_id", input.productId).maybeSingle();
    const old = existing?.price_per_kg == null ? null : Number(existing.price_per_kg);
    await db.from("dealer_products").upsert({ dealer_id: input.dealerId, product_id: input.productId, price_per_kg: input.price }, { onConflict: "dealer_id,product_id" });
    await db.from("price_history").insert({ product_id: input.productId, kind: "shop", dealer_id: input.dealerId, old_price: old, new_price: input.price, changed_by: adminId });
    await this.audit.log(adminId, "price.shop", input.productId, { dealerId: input.dealerId, from: old, to: input.price });
    await this.applyMargin(adminId, input.productId);
    return { ok: true };
  }

  /** The live market (counter) price at one shop. The shop sets it from its app; the admin can correct it. */
  async setMarketPrice(adminId: string, input: AdminMarketPriceInput) {
    const db = this.supabase.admin;
    const { data: existing } = await db.from("dealer_products").select("market_price").eq("dealer_id", input.dealerId).eq("product_id", input.productId).maybeSingle();
    const old = existing?.market_price == null ? null : Number(existing.market_price);
    if (old === input.price) return { ok: true };
    const { error } = await db
      .from("dealer_products")
      .upsert({ dealer_id: input.dealerId, product_id: input.productId, market_price: input.price, market_price_at: input.price == null ? null : new Date().toISOString() }, { onConflict: "dealer_id,product_id" });
    if (error) throw new BadRequestException(error.message);
    if (input.price != null) await db.from("price_history").insert({ product_id: input.productId, kind: "market", dealer_id: input.dealerId, old_price: old, new_price: input.price, changed_by: adminId });
    await this.audit.log(adminId, "price.market", input.productId, { dealerId: input.dealerId, from: old, to: input.price });
    return { ok: true };
  }

  /** In or out of stock for a meat product at one shop, set by the admin. */
  async setMeatStock(adminId: string, input: AdminMeatStockInput) {
    const db = this.supabase.admin;
    const { data: row } = await db.from("dealer_products").select("product_id").eq("dealer_id", input.dealerId).eq("product_id", input.productId).maybeSingle();
    if (!row) throw new NotFoundException("This shop does not sell this product yet. Set its cost first.");
    const { error } = await db.from("dealer_products").update({ out_of_stock_until: input.outOfStockUntil }).eq("dealer_id", input.dealerId).eq("product_id", input.productId);
    if (error) throw new BadRequestException(error.message);
    await this.audit.log(adminId, "stock.meat", input.productId, { dealerId: input.dealerId, outOfStockUntil: input.outOfStockUntil });
    return { ok: true };
  }

  /** A meat product's unit, whether it is on sale, and its price before discount. */
  async setMeatProduct(adminId: string, input: AdminMeatProductInput) {
    const db = this.supabase.admin;
    const { data: product } = await db.from("products").select("id, unit, is_active, was_price, base_price_per_kg").eq("id", input.productId).maybeSingle();
    if (!product) throw new NotFoundException("Product not found");
    const patch: Record<string, unknown> = {};
    if (input.unit !== undefined) patch.unit = input.unit;
    if (input.isActive !== undefined) patch.is_active = input.isActive;
    if (input.wasPrice !== undefined) {
      if (input.wasPrice != null && input.wasPrice <= Number(product.base_price_per_kg)) throw new BadRequestException("The price before discount must be above the selling price");
      patch.was_price = input.wasPrice;
    }
    if (!Object.keys(patch).length) return { ok: true };
    const { error } = await db.from("products").update(patch).eq("id", input.productId);
    if (error) throw new BadRequestException(error.message);
    await this.audit.log(adminId, "product.meat", input.productId, { from: { unit: product.unit, isActive: product.is_active, wasPrice: product.was_price == null ? null : Number(product.was_price) }, to: patch });
    return { ok: true };
  }

  /** Margin mode on or off for a product; on, the selling price is re-derived at once. */
  async setMargin(adminId: string, input: AdminMarginInput) {
    const db = this.supabase.admin;
    const { data: product } = await db.from("products").select("id, margin_pct").eq("id", input.productId).single();
    if (!product) throw new NotFoundException("Product not found");
    const { error } = await db.from("products").update({ margin_pct: input.marginPct }).eq("id", input.productId);
    if (error) throw new BadRequestException(error.message);
    await this.audit.log(adminId, "price.margin", input.productId, { from: product.margin_pct == null ? null : Number(product.margin_pct), to: input.marginPct });
    const sellingPrice = await this.applyMargin(adminId, input.productId);
    return { ok: true, sellingPrice };
  }

  /**
   * In margin mode the default selling price is the highest shop cost plus the
   * margin, rounded up to the rupee, so the margin holds whichever shop packs
   * the order. Returns the price now in force; nothing changes without a cost.
   */
  private async applyMargin(adminId: string, productId: string) {
    const db = this.supabase.admin;
    const { data: product } = await db.from("products").select("base_price_per_kg, margin_pct").eq("id", productId).single();
    if (!product) return null;
    const base = Number(product.base_price_per_kg);
    if (product.margin_pct == null) return base;
    const { data: costs } = await db.from("dealer_products").select("price_per_kg").eq("product_id", productId).not("price_per_kg", "is", null);
    const top = Math.max(0, ...(costs ?? []).map((c) => Number(c.price_per_kg)));
    if (!top) return base;
    const target = Math.ceil(top * (1 + Number(product.margin_pct) / 100));
    if (target === base) return base;
    await db.from("products").update({ base_price_per_kg: target }).eq("id", productId);
    await db.from("price_history").insert({ product_id: productId, kind: "sell", pincode: null, old_price: base, new_price: target, changed_by: adminId });
    await this.audit.log(adminId, "price.sell.margin", productId, { from: base, to: target, marginPct: Number(product.margin_pct), cost: top });
    return target;
  }

  /** Latest price changes, newest first, with the profit each product makes now. */
  async priceHistory(limit = 12) {
    const db = this.supabase.admin;
    const { data: rows } = await db
      .from("price_history")
      .select("id, kind, pincode, old_price, new_price, created_at, products(id, name, base_price_per_kg), dealers(shop_name), profiles:changed_by(full_name)")
      .order("created_at", { ascending: false })
      .limit(limit);
    const ids = [...new Set((rows ?? []).map((r) => (r.products as unknown as { id: string } | null)?.id).filter(Boolean))] as string[];
    const { data: costs } = ids.length ? await db.from("dealer_products").select("product_id, price_per_kg").in("product_id", ids) : { data: [] };
    const minCost = new Map<string, number>();
    for (const c of costs ?? []) {
      if (c.price_per_kg == null) continue;
      const cur = minCost.get(c.product_id);
      const v = Number(c.price_per_kg);
      if (cur == null || v < cur) minCost.set(c.product_id, v);
    }
    return (rows ?? []).map((r) => {
      const p = r.products as unknown as { id: string; name: string; base_price_per_kg: number } | null;
      const sell = p ? Number(p.base_price_per_kg) : null;
      const c = p ? minCost.get(p.id) ?? null : null;
      return {
        id: r.id,
        kind: r.kind as "sell" | "shop" | "market",
        product: p?.name ?? "—",
        pincode: r.pincode,
        shop: (r.dealers as unknown as { shop_name: string } | null)?.shop_name ?? null,
        from: r.old_price == null ? null : Number(r.old_price),
        to: Number(r.new_price),
        by: (r.profiles as unknown as { full_name: string | null } | null)?.full_name ?? null,
        at: r.created_at,
        profitNow: sell != null && c != null ? Math.round((sell - c) * 100) / 100 : null,
        marginPctNow: sell != null && c != null && sell > 0 ? Math.round(((sell - c) / sell) * 1000) / 10 : null,
      };
    });
  }

  // ───────────────────────── promo pushes ─────────────────────────
  /** Sends a promo push to everyone in the audience and records the result. */
  async broadcast(adminId: string, input: AdminBroadcastInput) {
    const roles = input.audience === "all" ? ["customer", "dealer", "rider"] : input.audience === "customers" ? ["customer"] : input.audience === "shops" ? ["dealer"] : ["rider"];
    const ta = input.titleTa?.trim() && input.bodyTa?.trim() ? { title: input.titleTa.trim(), body: input.bodyTa.trim() } : undefined;
    const result = await this.push.toRoles(roles, { title: input.title, body: input.body, ta, data: { kind: "promo", offerId: input.offerId ?? null }, channelId: "offers" });
    const { data } = await this.supabase.admin
      .from("broadcasts")
      .insert({ title: input.title, body: input.body, title_ta: ta?.title ?? null, body_ta: ta?.body ?? null, audience: input.audience, offer_id: input.offerId ?? null, sent: result.sent, failed: result.failed, sent_by: adminId })
      .select("id")
      .single();
    await this.audit.log(adminId, "broadcast.send", data?.id, { title: input.title, audience: input.audience, sent: result.sent });
    return { id: data?.id ?? null, ...result };
  }

  /** The last promo pushes, newest first. */
  async broadcasts() {
    const { data } = await this.supabase.admin
      .from("broadcasts")
      .select("id, title, body, title_ta, body_ta, audience, offer_id, sent, failed, created_at, profiles:sent_by(full_name), offers:offer_id(title)")
      .order("created_at", { ascending: false })
      .limit(30);
    return (data ?? []).map((b) => ({
      id: b.id, title: b.title, body: b.body, titleTa: b.title_ta, bodyTa: b.body_ta, audience: b.audience, offerId: b.offer_id, sent: b.sent, failed: b.failed, at: b.created_at,
      by: (b.profiles as unknown as { full_name: string | null } | null)?.full_name ?? null,
      offerTitle: (b.offers as unknown as { title: string } | null)?.title ?? null,
    }));
  }

  private get db() {
    return this.supabase.admin;
  }

  // ───────────────────────────── orders ─────────────────────────────

  async listOrders(filter = "active", q = "") {
    let query = this.db
      .from("orders")
      .select(
        "id, display_id, status, vertical_type, is_quick, payment_mode, est_amount, final_amount, created_at, ready_by, dealer_id, price_state, price_change, profiles!orders_customer_id_fkey(full_name, phone), dealers(shop_name), delivery_partners(profiles(full_name)), addresses(pincode), delivery_slots(starts_at)",
      )
      .order("created_at", { ascending: false })
      .limit(100);
    if (FILTERS[filter]) query = query.in("status", FILTERS[filter]);
    const term = q.trim();
    if (term) query = query.ilike("display_id", `%${term}%`);
    const { data, error } = await query;
    if (error) throw new BadRequestException(error.message);
    const now = Date.now();
    return (data ?? []).map((o) => {
      const c = o.profiles as unknown as Name;
      return {
        id: o.id,
        displayId: o.display_id,
        vertical: (o.vertical_type as string | null) ?? "meat",
        status: o.status,
        payment: o.payment_mode,
        amount: Number(o.final_amount ?? o.est_amount),
        createdAt: o.created_at,
        readyBy: o.ready_by,
        late: !!o.ready_by && ["ACCEPTED", "PACKING"].includes(o.status) && new Date(o.ready_by).getTime() < now,
        noShop: !o.dealer_id && ["PLACED", "DEALER_ASSIGNED"].includes(o.status),
        sendAt: heldUntil(o),
        quick: !!o.is_quick,
        // Held for a price rise: how much more the customer is being asked to pay.
        priceAsk: o.price_state === "asked" && o.price_change ? Math.round(Number((o.price_change as { toTotal: number }).toTotal) - Number((o.price_change as { fromTotal: number }).fromTotal)) : null,
        customer: c?.full_name ?? null,
        customerPhone: c?.phone ?? null,
        pincode: (o.addresses as unknown as { pincode: string } | null)?.pincode ?? null,
        shop: (o.dealers as unknown as { shop_name: string } | null)?.shop_name ?? null,
        rider: (o.delivery_partners as unknown as { profiles: Name } | null)?.profiles?.full_name ?? null,
      };
    });
  }

  async orderDetail(id: string) {
    const db = this.db;
    const { data: o, error } = await db
      .from("orders")
      .select(
        "id, display_id, status, vertical_type, is_quick, quick_fee, batch_id, payment_mode, payment_status, est_amount, final_amount, delivery_fee, app_charge, app_charge_basis, discount_amount, discount_shop_share, customer_coupon_id, cancel_reason, created_at, ready_by, dealer_id, rider_id, price_state, price_change, delivery_slots(starts_at), profiles!orders_customer_id_fkey(full_name, phone), addresses(address_text, landmark, pincode, lat, lng, receiver_name, receiver_phone), dealers(id, shop_name, profiles(full_name, phone)), delivery_partners(id, vehicle, profiles(full_name, phone)), order_items(id, requested_kg, actual_kg, cut, size, unavailable, unit_price_per_kg, shop_unit_price, is_free, was_price, products(name, unit), master_products(name, unit))",
      )
      .eq("id", id)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!o) throw new NotFoundException("Order not found");

    const [{ data: history }, { data: offers }, { data: proofs }, { data: attempts }] = await Promise.all([
      db.from("order_status_history").select("to_status, note, created_at, profiles(full_name)").eq("order_id", id).order("created_at"),
      db.from("order_assignments").select("offered_at, responded_at, outcome, reason, dealers(shop_name)").eq("order_id", id).order("offered_at"),
      db.from("order_proofs").select("type, photo_path, order_item_id, created_at").eq("order_id", id).order("created_at"),
      db.from("delivery_attempts").select("reason, photo_path, created_at").eq("order_id", id).order("created_at"),
    ]);

    const sign = async (path: string | null) => {
      if (!path) return null;
      const { data } = await db.storage.from("order-proofs").createSignedUrl(path, 3600);
      return data?.signedUrl ?? null;
    };
    const shop = o.dealers as unknown as { id: string; shop_name: string; profiles: Name } | null;
    const rider = o.delivery_partners as unknown as { id: string; vehicle: string | null; profiles: Name } | null;
    const cust = o.profiles as unknown as Name;
    // The bill: what the customer pays, and what the shop gets after the app charge.
    const lines = (o.order_items as unknown as { requested_kg: number; actual_kg: number | null; unavailable: boolean; unit_price_per_kg: number; shop_unit_price: number | null }[]).filter((i) => !i.unavailable);
    const qty = (i: { requested_kg: number; actual_kg: number | null }) => Number(i.actual_kg ?? i.requested_kg);
    const itemsTotal = lines.reduce((t, i) => t + Math.round(Number(i.unit_price_per_kg) * qty(i)), 0);
    const shopItems = lines.every((i) => i.shop_unit_price != null) ? lines.reduce((t, i) => t + Math.round(Number(i.shop_unit_price) * qty(i)), 0) : null;
    const appCharge = o.app_charge == null ? null : Number(o.app_charge);
    // A next-order coupon comes off the customer's bill, and off the shop's amount when the shop gave it.
    const shopCoupon = o.customer_coupon_id ? Number(o.discount_shop_share ?? o.discount_amount ?? 0) : 0;
    // A custom cake (bakery): the advance went straight to the bakery's UPI, so the rider collects the rest.
    // Asked separately, for bakery orders only, so every other order is read exactly as before.
    let cake: { requestId: string; advance: number } | null = null;
    if (o.vertical_type === "bakery") {
      const { data: c } = await db.from("orders").select("cake_request_id, advance_paid").eq("id", id).maybeSingle();
      if (c?.cake_request_id) cake = { requestId: c.cake_request_id as string, advance: Number(c.advance_paid ?? 0) };
    }
    // What the customer chose on each bakery line (flavour, egg or eggless, the words on the cake), for bakery orders only.
    const lineNote = new Map<string, string>();
    if (o.vertical_type === "bakery") {
      const { data: lines } = await db.from("order_items").select("id, choices, egg_choice, cake_message, from_ready").eq("order_id", id);
      for (const l of lines ?? []) {
        const chosen = (Array.isArray(l.choices) ? l.choices : []) as { name?: string; choice?: string }[];
        const note = [
          ...chosen.filter((x) => x.choice).map((x) => `${x.name ?? ""}: ${x.choice}`),
          l.egg_choice === "eggless" ? "Eggless" : l.egg_choice === "egg" ? "With egg" : null,
          l.cake_message ? `On the cake: “${l.cake_message}”` : null,
          l.from_ready ? "From the shelf" : null,
        ].filter(Boolean).join(" · ");
        if (note) lineNote.set(l.id as string, note);
      }
    }
    return {
      id: o.id,
      cake,
      displayId: o.display_id,
      vertical: (o.vertical_type as string | null) ?? "meat",
      status: o.status,
      payment: o.payment_mode,
      paymentStatus: o.payment_status,
      amount: Number(o.final_amount ?? o.est_amount),
      bill: {
        items: itemsTotal,
        delivery: o.delivery_fee == null ? null : Number(o.delivery_fee),
        quickFee: o.is_quick ? Number(o.quick_fee ?? 0) : 0,
        total: Number(o.final_amount ?? o.est_amount),
        shopItems,
        appCharge,
        appChargeBasis: o.app_charge_basis as string | null,
        discount: Number(o.discount_amount ?? 0),
        shopCoupon,
        shopGets: shopItems == null ? null : shopItems - (appCharge ?? 0) - shopCoupon,
        // What Thanjoz Mart keeps: the gap between the two prices, plus the app charge.
        priceGap: shopItems == null ? null : itemsTotal - shopItems,
        appEarns: shopItems == null ? null : itemsTotal - shopItems + (appCharge ?? 0),
      },
      cancelReason: o.cancel_reason,
      createdAt: o.created_at,
      readyBy: o.ready_by,
      sendAt: heldUntil(o),
      quick: !!o.is_quick,
      price: { state: (o.price_state as "advance" | "asked" | null) ?? null, change: (o.price_change as PriceChange | null) ?? null },
      trip: await this.tripOf(o.batch_id as string | null),
      customer: { name: cust?.full_name ?? null, phone: cust?.phone ?? null },
      address: o.addresses,
      shop: shop ? { id: shop.id, name: shop.shop_name, owner: shop.profiles?.full_name ?? null, phone: shop.profiles?.phone ?? null } : null,
      rider: rider ? { id: rider.id, name: rider.profiles?.full_name ?? null, phone: rider.profiles?.phone ?? null, vehicle: rider.vehicle } : null,
      items: withProductShapes(o.order_items as unknown as { id: string; requested_kg: number; cut: string; size: string | null; unavailable: boolean; unit_price_per_kg: number; is_free: boolean; was_price: number | null; products: { name: string; unit: string } | null; master_products: { name: string; unit: string } | null }[]).map((i) => ({
        id: i.id,
        name: i.products?.name ?? "Item",
        unit: i.products?.unit ?? "kg",
        qty: Number(i.requested_kg),
        cut: i.cut,
        size: i.size,
        unavailable: i.unavailable,
        price: Number(i.unit_price_per_kg),
        free: !!i.is_free,
        wasPrice: i.was_price == null ? null : Number(i.was_price),
        ...(lineNote.has(i.id) ? { note: lineNote.get(i.id) } : {}),
      })),
      timeline: (history ?? []).map((h) => ({ status: h.to_status, note: h.note, at: h.created_at, by: (h.profiles as unknown as Name)?.full_name ?? null })),
      offers: (offers ?? []).map((a) => ({ shop: (a.dealers as unknown as { shop_name: string } | null)?.shop_name ?? "", offeredAt: a.offered_at, respondedAt: a.responded_at, outcome: a.outcome, reason: a.reason })),
      photos: await Promise.all(
        [...(proofs ?? []).map((p) => ({ kind: p.type as string, path: p.photo_path, at: p.created_at })), ...(attempts ?? []).map((a) => ({ kind: `failed: ${a.reason}`, path: a.photo_path, at: a.created_at }))].map(async (p) => ({ kind: p.kind, at: p.at, url: await sign(p.path) })),
      ),
      can: {
        cancel: ["PLACED", "DEALER_ASSIGNED", "ACCEPTED", "PACKING", "PACKED"].includes(o.status),
        reassignShop: ["PLACED", "DEALER_ASSIGNED"].includes(o.status),
        releaseRider: o.status === "RIDER_ASSIGNED",
        assignRider: o.status === "PACKED" && !o.rider_id,
      },
    };
  }

  /** The slot trip an order rides in: its slot, the orders in it and where it stands with riders. */
  private async tripOf(batchId: string | null) {
    if (!batchId) return null;
    const db = this.db;
    const [{ data: b }, { data: rows }] = await Promise.all([
      db.from("delivery_batches").select("id, dealer_id, status, slot_start, slot_end, rung_at, rings, delivery_partners(profiles(full_name))").eq("id", batchId).maybeSingle(),
      db.from("orders").select("id, display_id, status, rider_id").eq("batch_id", batchId).neq("status", "CANCELLED").order("created_at"),
    ]);
    const orders = rows ?? [];
    if (!b || !orders.length) return null;
    return {
      status: b.status as string,
      // A bakery's trip: ready orders wait for the delivery time, and riders are called just before it.
      bakery: (await this.batch.isBakery(b.dealer_id as string)),
      slot: slotLabel(b.slot_start as string, b.slot_end as string),
      callAt: (await this.batch.callAt(b.dealer_id as string, { starts_at: b.slot_start as string, ends_at: b.slot_end as string })).toISOString(),
      rungAt: b.rung_at as string | null,
      rings: Number(b.rings ?? 0),
      rider: orders.some((x) => x.rider_id) ? (b.delivery_partners as unknown as { profiles: Name } | null)?.profiles?.full_name ?? null : null,
      packed: orders.filter((x) => !["ACCEPTED", "PACKING"].includes(x.status as string)).length,
      waiting: orders.filter((x) => x.status === "PACKED" && !x.rider_id).length,
      orders: orders.map((x) => ({ id: x.id as string, displayId: x.display_id as string, status: x.status as string })),
    };
  }

  async cancelOrder(admin: AdminUser, id: string, reason: string) {
    const db = this.db;
    const { data: o } = await db.from("orders").select("status, rider_id").eq("id", id).maybeSingle();
    if (!o) throw new NotFoundException("Order not found");
    await this.orders.transition({ orderId: id, to: "CANCELLED", actorId: admin.id, note: `Cancelled by admin: ${reason}` });
    await db.from("orders").update({ cancel_reason: reason }).eq("id", id);
    await db.from("order_assignments").update({ outcome: "cancelled", responded_at: new Date().toISOString() }).eq("order_id", id).eq("outcome", "pending");
    await this.audit.log(admin.id, "order.cancel", id, { reason, from: o.status });
    return { cancelled: true };
  }

  /** Move an unaccepted order to another shop: a chosen one, or the next best. */
  async reassignShop(admin: AdminUser, id: string, dealerId?: string) {
    const db = this.db;
    const { data: o } = await db.from("orders").select("status, dealer_id, vertical_type").eq("id", id).maybeSingle();
    if (!o) throw new NotFoundException("Order not found");
    if (!["PLACED", "DEALER_ASSIGNED"].includes(o.status)) throw new BadRequestException("The shop has already accepted this order");
    const now = new Date().toISOString();
    await db.from("order_assignments").update({ outcome: "cancelled", responded_at: now, reason: "reassigned by admin" }).eq("order_id", id).eq("outcome", "pending");

    let result: { assigned: boolean; dealerId?: string };
    if (dealerId) {
      const { data: shop } = await db.from("dealers").select("id, profile_id, is_active").eq("id", dealerId).maybeSingle();
      if (!shop?.is_active) throw new BadRequestException("That shop is not active");
      const deadline = new Date(Date.now() + 5 * 60_000).toISOString();
      const { error } = await db.from("order_assignments").insert({ order_id: id, dealer_id: dealerId, deadline_at: deadline });
      if (error) throw new BadRequestException(error.message);
      await db.from("orders").update({ dealer_id: dealerId }).eq("id", id);
      if (o.status === "PLACED") await this.orders.transition({ orderId: id, to: "DEALER_ASSIGNED", actorId: admin.id, note: "assigned by admin" });
      result = { assigned: true, dealerId };
    } else if (o.vertical_type === "bakery") {
      // A bakery order has only its own bakery: "automatic" asks that bakery once more.
      if (!o.dealer_id) throw new BadRequestException("Choose a bakery for this order");
      result = await this.assignment.offerTo(id, o.dealer_id as string);
      if (!result.assigned) throw new BadRequestException("The bakery could not be asked again. Choose another bakery or cancel the order.");
    } else {
      result = await this.assignment.offer(id);
    }
    await this.audit.log(admin.id, "order.reassign_shop", id, { from: o.dealer_id, to: result.dealerId ?? null });
    if (!result.assigned) throw new BadRequestException("No other open shop in this area stocks these items");
    return result;
  }

  /** Take the order off a rider who has not picked it up; it goes back on offer. */
  /**
   * Take an order off its rider before pickup. An order of a slot trip takes
   * the whole trip off that rider, and the trip goes back to riders as one job.
   */
  async releaseRider(admin: AdminUser, id: string) {
    const db = this.db;
    const { data: o } = await db.from("orders").select("status, rider_id, batch_id").eq("id", id).maybeSingle();
    if (!o) throw new NotFoundException("Order not found");
    if (o.status !== "RIDER_ASSIGNED") throw new BadRequestException("Only an order waiting for pickup can be released");
    let ids = [id];
    if (o.batch_id) {
      const { data: rows } = await db.from("orders").select("id").eq("batch_id", o.batch_id).eq("rider_id", o.rider_id).eq("status", "RIDER_ASSIGNED").order("created_at");
      ids = [...new Set([id, ...(rows ?? []).map((x) => x.id as string)])];
    }
    // back to PACKED clears the rider in the same step (transition_order)
    for (const x of ids) {
      await this.orders.transition({ orderId: x, to: "PACKED", actorId: admin.id, note: ids.length > 1 ? "Slot trip released by admin" : "Rider released by admin" });
      await this.audit.log(admin.id, "order.release_rider", x, { rider: o.rider_id, ...(ids.length > 1 ? { trip: o.batch_id } : {}) });
    }
    if (o.batch_id) {
      await db.from("delivery_batches").update({ status: "released", rider_id: null, updated_at: new Date().toISOString() }).eq("id", o.batch_id).eq("status", "taken");
      void this.ring.ring(ids[0]);
    }
    return { released: ids.length };
  }

  /**
   * Riders the admin can give a packed order to: riders of the order's area
   * first, then online ones, then nearest to the shop. Shows who is busy and
   * who skipped it.
   */
  async riderOptions(orderId: string) {
    const db = this.db;
    const { data: o } = await db.from("orders").select("id, status, rider_id, batch_id, rider_rung_at, rider_rings, dealers(lat, lng), addresses(pincode)").eq("id", orderId).maybeSingle();
    if (!o) throw new NotFoundException("Order not found");
    const pin = (o.addresses as unknown as { pincode: string } | null)?.pincode ?? null;
    const shop = o.dealers as unknown as { lat: number | null; lng: number | null } | null;
    const [{ data: riders }, { data: zone }, { data: busy }, { data: skips }] = await Promise.all([
      db.from("delivery_partners").select("id, vehicle, zone_id, is_online, profiles(full_name, phone), rider_locations(lat, lng, updated_at), zones(name)").eq("is_active", true),
      pin ? db.from("zone_pincodes").select("zone_id").eq("pincode", pin).maybeSingle() : Promise.resolve({ data: null }),
      db.from("orders").select("rider_id").not("rider_id", "is", null).in("status", ["RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERY_FAILED"]),
      db.from("rider_offers").select("rider_id, created_at").eq("order_id", orderId).eq("outcome", "rejected"),
    ]);
    const load = new Map<string, number>();
    for (const b of busy ?? []) load.set(b.rider_id as string, (load.get(b.rider_id as string) ?? 0) + 1);
    const skipped = new Map((skips ?? []).map((s) => [s.rider_id as string, s.created_at as string]));
    const zoneId = (zone as { zone_id: string } | null)?.zone_id ?? null;
    // A slot trip of several orders is a trip of its own: any order in hand is too many.
    const trip = ((await this.tripOf(o.batch_id as string | null))?.waiting ?? 0) > 1;
    const list = (riders ?? []).map((r) => {
      const p = r.profiles as unknown as { full_name: string | null; phone: string | null } | null;
      const loc = (Array.isArray(r.rider_locations) ? r.rider_locations[0] : r.rider_locations) as { lat: number; lng: number; updated_at: string } | null;
      const km = loc && shop?.lat != null && shop?.lng != null ? Math.round(haversineKm(loc, { lat: shop.lat, lng: shop.lng }) * 10) / 10 : null;
      return {
        id: r.id as string,
        name: p?.full_name ?? "Rider",
        phone: p?.phone ?? null,
        vehicle: r.vehicle as string | null,
        zone: (r.zones as unknown as { name: string } | null)?.name ?? null,
        inArea: !!zoneId && r.zone_id === zoneId,
        online: !!r.is_online,
        load: load.get(r.id as string) ?? 0,
        full: (load.get(r.id as string) ?? 0) >= (trip ? 1 : RIDER_MAX_ACTIVE_ORDERS),
        km,
        seenAt: loc?.updated_at ?? null,
        skipped: skipped.has(r.id as string),
      };
    });
    list.sort((a, b) => Number(b.inArea) - Number(a.inArea) || Number(b.online) - Number(a.online) || Number(a.full) - Number(b.full) || (a.km ?? 999) - (b.km ?? 999));
    return { rings: o.rider_rings ?? 0, rungAt: o.rider_rung_at, riders: list };
  }

  /** Ring nearby riders again now; riders who skipped it see it again. */
  async ringRiders(admin: AdminUser, orderId: string) {
    const { data: o } = await this.db.from("orders").select("status, rider_id, batch_id").eq("id", orderId).maybeSingle();
    if (!o) throw new NotFoundException("Order not found");
    if (o.status !== "PACKED" || o.rider_id) throw new BadRequestException("Only a packed order with no rider can be rung again");
    // A trip still waiting (for its last orders or a few minutes for one more): it goes now with what is packed.
    if ((await this.tripOf(o.batch_id as string | null))?.status === "open") {
      await this.batch.sendNow(o.batch_id as string);
      await this.audit.log(admin.id, "order.send_trip_now", orderId, { trip: o.batch_id });
      return { rung: true };
    }
    await this.ring.ring(orderId);
    await this.audit.log(admin.id, "order.ring_riders", orderId, {});
    return { rung: true };
  }

  /**
   * The admin gives a packed order to one rider; the rider gets a push. An
   * order of a slot trip takes every packed order of the trip with it, so the
   * trip is never split. Orders of the trip not packed yet go separately.
   */
  async assignRider(admin: AdminUser, orderId: string, riderId: string) {
    const db = this.db;
    const { data: o } = await db.from("orders").select("status, rider_id, display_id, batch_id, dealers(shop_name)").eq("id", orderId).maybeSingle();
    if (!o) throw new NotFoundException("Order not found");
    if (o.status !== "PACKED" || o.rider_id) throw new BadRequestException("Only a packed order with no rider can be assigned");
    const { data: r } = await db.from("delivery_partners").select("id, profile_id, is_active").eq("id", riderId).maybeSingle();
    if (!r?.is_active) throw new BadRequestException("This rider is not active");

    let ids = [orderId];
    const { data: b } = o.batch_id ? await db.from("delivery_batches").select("id, status").eq("id", o.batch_id).maybeSingle() : { data: null };
    if (b && (b.status === "open" || b.status === "released")) {
      const at = new Date().toISOString();
      // whoever moves the trip first has it: a rider may accept it at the same moment
      const { data: won } = await db.from("delivery_batches").update({ status: "taken", rider_id: riderId, updated_at: at }).eq("id", b.id).eq("status", b.status).select("id");
      if (!won?.length) throw new ConflictException("This slot trip just changed. Open the order again.");
      if (b.status === "open") await db.from("orders").update({ batch_id: null }).eq("batch_id", b.id).in("status", ["ACCEPTED", "PACKING"]);
      const { data: rows } = await db.from("orders").select("id").eq("batch_id", b.id).eq("status", "PACKED").is("rider_id", null).order("created_at");
      ids = [...new Set([orderId, ...(rows ?? []).map((x) => x.id as string)])];
    }
    const trip = ids.length > 1;
    for (const id of ids) {
      await this.orders.transition({ orderId: id, to: "RIDER_ASSIGNED", actorId: admin.id, note: trip ? "Slot trip assigned by admin" : "Rider assigned by admin", riderId });
      await db.from("rider_offers").upsert({ order_id: id, rider_id: riderId, outcome: "won", created_at: new Date().toISOString() }, { onConflict: "order_id,rider_id" });
      await this.audit.log(admin.id, "order.assign_rider", id, { rider: riderId, ...(trip ? { trip: b?.id } : {}) });
    }
    const { data: given } = await db.from("orders").select("payment_mode, est_amount, final_amount, advance_paid").in("id", ids);
    const shop = (o.dealers as unknown as { shop_name: string } | null)?.shop_name ?? "the shop";
    const amount = Math.round((given ?? []).filter((x) => x.payment_mode !== "prepaid_upi").reduce((sum, x) => sum + dueAtDoor(x), 0));
    const money = amount ? { en: `collect ₹${amount}${trip ? " in all" : ""}`, ta: `${trip ? "மொத்தம் " : ""}₹${amount} வசூலிக்கவும்` } : { en: "paid online", ta: "ஆன்லைனில் செலுத்தப்பட்டது" };
    void this.push.toProfiles(
      [r.profile_id as string],
      trip
        ? {
            title: `${ids.length} deliveries given to you · ${shop}`,
            body: `One slot trip · ${money.en}. Go to the shop to pick them up.`,
            ta: { title: `${ids.length} டெலிவரிகள் உங்களுக்கு ஒதுக்கப்பட்டன · ${shop}`, body: `ஒரே பயணம் · ${money.ta}. கடைக்குச் சென்று எடுத்துக்கொள்ளுங்கள்.` },
            data: { kind: "assigned", orderId },
            channelId: "orders",
          }
        : {
            title: `Delivery given to you · ${shop}`,
            body: `${o.display_id} · ${money.en}. Go to the shop to pick it up.`,
            ta: { title: `உங்களுக்கு டெலிவரி ஒதுக்கப்பட்டது · ${shop}`, body: `${o.display_id} · ${money.ta}. கடைக்குச் சென்று எடுத்துக்கொள்ளுங்கள்.` },
            data: { kind: "assigned", orderId },
            channelId: "orders",
          },
    );
    return { assigned: ids.length };
  }

  // ───────────────────────────── catalogue & area ─────────────────────────────

  async catalog() {
    const db = this.db;
    const [{ data: products }, { data: pins }] = await Promise.all([
      db
        .from("products")
        .select("id, name, name_ta, unit, base_price_per_kg, is_active, category_id, subcategory_id, categories(name, sort), subcategories(name)")
        .eq("is_active", true),
      db.from("zone_pincodes").select("pincode, area, lat, lng, zones(name, is_active)"),
    ]);
    return {
      products: (products ?? [])
        .map((p) => {
          const c = p.categories as unknown as { name: string; sort: number } | null;
          return {
            id: p.id,
            name: p.name,
            nameTa: p.name_ta,
            unit: p.unit,
            sellingPrice: Number(p.base_price_per_kg),
            category: c?.name ?? "Other",
            sort: c?.sort ?? 99,
            sub: (p.subcategories as unknown as { name: string } | null)?.name ?? null,
            categoryId: p.category_id as string,
            subcategoryId: (p.subcategory_id as string | null) ?? null,
          };
        })
        .sort((a, b) => a.sort - b.sort || (a.sub ?? "").localeCompare(b.sub ?? "") || a.name.localeCompare(b.name)),
      categories: [...new Map((products ?? []).map((p) => [p.category_id, { id: p.category_id as string, name: (p.categories as unknown as { name: string } | null)?.name ?? "Other" }])).values()],
      subcategories: [...new Map((products ?? []).filter((p) => p.subcategory_id).map((p) => [p.subcategory_id, { id: p.subcategory_id as string, categoryId: p.category_id as string, name: (p.subcategories as unknown as { name: string } | null)?.name ?? "" }])).values()],
      pincodes: (pins ?? [])
        .filter((z) => (z.zones as unknown as { is_active: boolean } | null)?.is_active !== false)
        .map((z) => ({ pincode: z.pincode, area: z.area, lat: z.lat, lng: z.lng, zone: (z.zones as unknown as { name: string } | null)?.name ?? null })),
    };
  }

  // ───────────────────────────── partners (shared) ─────────────────────────────

  /**
   * The login for a shop or rider is their phone number (OTP in the partner
   * app). Find that person, or create the auth user, and give them the role.
   * A number already used by a different partner role is refused.
   */
  private async partnerProfile(phone10: string, role: "dealer" | "rider", name: string, keepId?: string) {
    const db = this.db;
    const phone = `91${phone10}`;
    let { data: profile } = await db.from("profiles").select("id, role").eq("phone", phone).maybeSingle();
    if (profile && keepId && profile.id !== keepId) throw new ConflictException("This number already belongs to another account");
    if (profile && profile.role !== role && ["dealer", "rider", "admin"].includes(profile.role)) {
      throw new ConflictException(`This number is already a ${profile.role === "dealer" ? "shop" : profile.role} login`);
    }
    if (!profile) {
      const { data: created, error } = await db.auth.admin.createUser({ phone: `+${phone}`, phone_confirm: true });
      if (error) throw new BadRequestException(error.message);
      for (let i = 0; i < 10 && !profile; i++) {
        await new Promise((r) => setTimeout(r, 300));
        ({ data: profile } = await db.from("profiles").select("id, role").eq("id", created.user.id).maybeSingle());
      }
      if (!profile) {
        const ins = await db.from("profiles").insert({ id: created.user.id, phone, role }).select("id, role").single();
        if (ins.error) throw new BadRequestException(ins.error.message);
        profile = ins.data;
      }
    }
    const { error } = await db.from("profiles").update({ role, full_name: name }).eq("id", profile.id);
    if (error) throw new BadRequestException(error.message);
    return profile.id as string;
  }

  /** Change a partner's login number on their existing account. */
  private async changePhone(profileId: string, phone10: string) {
    const db = this.db;
    const phone = `91${phone10}`;
    const { data: cur } = await db.from("profiles").select("phone").eq("id", profileId).single();
    if (cur?.phone === phone) return;
    const { data: taken } = await db.from("profiles").select("id").eq("phone", phone).maybeSingle();
    if (taken) throw new ConflictException("This number already belongs to another account");
    const { error } = await db.auth.admin.updateUserById(profileId, { phone: `+${phone}`, phone_confirm: true });
    if (error) throw new BadRequestException(error.message);
    await db.from("profiles").update({ phone }).eq("id", profileId);
  }

  // ───────────────────────────── shops ─────────────────────────────

  async listShops() {
    const db = this.db;
    const IST = 5.5 * 3600_000;
    const today0 = new Date(Math.floor((Date.now() + IST) / 86_400_000) * 86_400_000 - IST).toISOString();
    const [{ data: shops }, { data: today }] = await Promise.all([
      db
        .from("dealers")
        .select("id, shop_name, store_type, is_open, is_active, closed_until, open_windows, weekly_off, work_days, show_specials, cover_path, lat, lng, created_at, profiles(full_name, phone), dealer_pincodes(pincode), store_products(count), dealer_products(product_id)")
        .order("created_at"),
      db.from("orders").select("dealer_id, status, final_amount, est_amount").gte("created_at", today0).not("dealer_id", "is", null),
    ]);
    const now = Date.now();
    const shut = await this.audit.closedToday();
    return (shops ?? []).map((s) => {
      const mine = (today ?? []).filter((o) => o.dealer_id === s.id);
      const p = s.profiles as unknown as Name;
      return {
        id: s.id,
        name: s.shop_name,
        storeType: s.store_type ?? "meat",
        logoPath: (s.cover_path as string | null) ?? null,
        owner: p?.full_name ?? null,
        phone: p?.phone ?? null,
        isActive: s.is_active,
        isOpen: !shut.has(s.id) && s.is_open && (!s.closed_until || new Date(s.closed_until).getTime() <= now),
        closedUntil: s.closed_until,
        hours: s.open_windows as [string, string][],
        weeklyOff: s.weekly_off,
        workDays: (s.work_days as number[] | null) ?? null,
        showSpecials: !!s.show_specials,
        hasPin: s.lat != null && s.lng != null,
        lat: s.lat,
        lng: s.lng,
        pincodes: (s.dealer_pincodes as { pincode: string }[]).map((x) => x.pincode),
        // Meat shops price products of their own; grocery and bakery shops list products from the catalogue.
        products: (s.store_type ?? "meat") === "meat" ? (s.dealer_products as unknown[]).length : Number((s.store_products as unknown as { count: number }[])?.[0]?.count ?? 0),
        todayOrders: mine.length,
        todaySales: mine.filter((o) => o.status === "DELIVERED").reduce((t, o) => t + Number(o.final_amount ?? o.est_amount), 0),
      };
    });
  }

  async shopDetail(id: string) {
    const { data: s } = await this.db
      .from("dealers")
      .select("id, shop_name, store_type, fssai_no, cover_path, lat, lng, is_active, open_windows, weekly_off, work_days, show_specials, profiles(full_name, phone), dealer_pincodes(pincode), dealer_products(product_id, price_per_kg)")
      .eq("id", id)
      .maybeSingle();
    if (!s) throw new NotFoundException("Shop not found");
    const p = s.profiles as unknown as Name;
    return {
      id: s.id,
      shopName: s.shop_name,
      storeType: s.store_type ?? "meat",
      logoPath: (s.cover_path as string | null) ?? null,
      ownerName: p?.full_name ?? "",
      phone: (p?.phone ?? "").replace(/^91/, ""),
      fssaiNo: s.fssai_no,
      lat: s.lat,
      lng: s.lng,
      isActive: s.is_active,
      openWindows: s.open_windows,
      weeklyOff: s.weekly_off,
      workDays: (s.work_days as number[] | null) ?? null,
      showSpecials: !!s.show_specials,
      pincodes: (s.dealer_pincodes as { pincode: string }[]).map((x) => x.pincode),
      products: (s.dealer_products as { product_id: string; price_per_kg: number | null }[]).map((x) => ({ productId: x.product_id, pricePerKg: x.price_per_kg == null ? null : Number(x.price_per_kg) })),
    };
  }

  async saveShop(admin: AdminUser, input: AdminShopInput, id?: string) {
    const db = this.db;
    let dealerId = id;
    if (id) {
      const { data: cur } = await db.from("dealers").select("profile_id").eq("id", id).maybeSingle();
      if (!cur) throw new NotFoundException("Shop not found");
      await this.changePhone(cur.profile_id, input.phone);
      await db.from("profiles").update({ full_name: input.ownerName }).eq("id", cur.profile_id);
    } else {
      const profileId = await this.partnerProfile(input.phone, "dealer", input.ownerName);
      const { data: existing } = await db.from("dealers").select("id").eq("profile_id", profileId).maybeSingle();
      if (existing) throw new ConflictException("This number already has a shop");
      const ins = await db.from("dealers").insert({ profile_id: profileId, shop_name: input.shopName, lat: input.lat, lng: input.lng }).select("id").single();
      if (ins.error) throw new BadRequestException(ins.error.message);
      dealerId = ins.data.id;
    }

    const { error } = await db
      .from("dealers")
      .update({
        shop_name: input.shopName,
        fssai_no: input.fssaiNo || null,
        lat: input.lat,
        lng: input.lng,
        open_windows: input.openWindows,
        weekly_off: input.weeklyOff,
        // All seven days is the same as no limit.
        ...(input.workDays === undefined ? {} : { work_days: input.workDays && new Set(input.workDays).size < 7 ? [...new Set(input.workDays)].sort() : null }),
        ...(input.showSpecials === undefined ? {} : { show_specials: input.showSpecials }),
        ...(input.isActive === undefined ? {} : { is_active: input.isActive }),
        ...(input.storeType ? { store_type: input.storeType } : {}),
      })
      .eq("id", dealerId!);
    if (error) throw new BadRequestException(error.message);

    // Pincodes: replace the set.
    await db.from("dealer_pincodes").delete().eq("dealer_id", dealerId!);
    const pins = await db.from("dealer_pincodes").insert([...new Set(input.pincodes)].map((pincode) => ({ dealer_id: dealerId, pincode })));
    if (pins.error) throw new BadRequestException(pins.error.message);

    // Products: keep stock state for products that stay, drop removed ones.
    const keep = input.products.map((p) => p.productId);
    const del = db.from("dealer_products").delete().eq("dealer_id", dealerId!);
    await (keep.length ? del.not("product_id", "in", `(${keep.join(",")})`) : del);
    if (input.products.length) {
      const up = await db
        .from("dealer_products")
        .upsert(input.products.map((p) => ({ dealer_id: dealerId, product_id: p.productId, price_per_kg: p.pricePerKg })), { onConflict: "dealer_id,product_id" });
      if (up.error) throw new BadRequestException(up.error.message);
      for (const p of input.products) await this.applyMargin(admin.id, p.productId);
    }

    await this.audit.log(admin.id, id ? "shop.update" : "shop.enrol", dealerId, {
      shop: input.shopName,
      phone: input.phone,
      pincodes: input.pincodes,
      products: input.products.length,
      active: input.isActive,
      storeType: input.storeType,
    });
    return { id: dealerId };
  }

  /** How a shop has performed over the last 30 days, plus its recent orders. */
  async shopStats(id: string) {
    const db = this.db;
    const IST = 5.5 * 3600_000;
    const DAYS = 30;
    const today0 = Math.floor((Date.now() + IST) / 86_400_000) * 86_400_000 - IST;
    const from = new Date(today0 - (DAYS - 1) * 86_400_000).toISOString();
    const [{ data: shop }, { data: orders }, { data: offers }, { data: prices }] = await Promise.all([
      db.from("dealers").select("id, shop_name, store_type, is_open, is_active, closed_until, created_at, profiles(full_name, phone), dealer_pincodes(pincode), store_products(count)").eq("id", id).maybeSingle(),
      db
        .from("orders")
        .select("id, display_id, status, est_amount, final_amount, app_charge, created_at, ready_by, profiles!orders_customer_id_fkey(full_name), order_items(product_id, master_product_id, requested_kg, unavailable, shop_unit_price, products(name, unit), master_products(name, unit)), order_status_history(to_status, created_at)")
        .eq("dealer_id", id)
        .gte("created_at", from)
        .order("created_at", { ascending: false }),
      db.from("order_assignments").select("offered_at, responded_at, outcome").eq("dealer_id", id).gte("offered_at", from),
      db.from("dealer_products").select("product_id, price_per_kg").eq("dealer_id", id),
    ]);
    if (!shop) throw new NotFoundException("Shop not found");
    const cost = new Map((prices ?? []).map((p) => [p.product_id, Number(p.price_per_kg ?? 0)]));

    const days = Array.from({ length: DAYS }, (_, i) => ({ date: new Date(today0 - (DAYS - 1 - i) * 86_400_000 + IST).toISOString().slice(0, 10), orders: 0, sales: 0 }));
    let delivered = 0, cancelled = 0, failed = 0, sales = 0, spend = 0, appCharges = 0;
    const prep: number[] = [];
    let onTime = 0, timed = 0;
    const products = new Map<string, { name: string; unit: string; qty: number; orders: number }>();
    type H = { to_status: string; created_at: string };
    type It = { product_id: string | null; master_product_id: string | null; requested_kg: number; unavailable: boolean; shop_unit_price: number | null; products: { name: string; unit: string } | null; master_products: { name: string; unit: string } | null };
    for (const o of orders ?? []) o.order_items = withProductShapes(o.order_items as unknown as It[]) as unknown as typeof o.order_items;

    for (const o of orders ?? []) {
      const idx = Math.floor((new Date(o.created_at).getTime() - (today0 - (DAYS - 1) * 86_400_000)) / 86_400_000);
      const amount = Number(o.final_amount ?? o.est_amount);
      if (days[idx]) days[idx].orders += 1;
      if (o.status === "DELIVERED") {
        delivered += 1;
        sales += amount;
        if (days[idx]) days[idx].sales += amount;
        for (const it of o.order_items as unknown as It[]) {
          if (it.unavailable) continue;
          spend += (it.shop_unit_price != null ? Number(it.shop_unit_price) : cost.get(it.product_id ?? "") ?? 0) * Number(it.requested_kg);
        }
        // The app charge stays with Thanjoz Mart: the shop is paid that much less.
        spend -= Number(o.app_charge ?? 0);
        appCharges += Number(o.app_charge ?? 0);
      }
      if (o.status === "CANCELLED" || o.status === "REFUNDED") cancelled += 1;
      if (o.status === "DELIVERY_FAILED" || o.status === "RETURNED") failed += 1;
      for (const it of o.order_items as unknown as It[]) {
        if (it.unavailable || !it.products) continue;
        const key = it.product_id ?? it.master_product_id ?? "";
        const cur = products.get(key) ?? { name: it.products.name, unit: it.products.unit, qty: 0, orders: 0 };
        cur.qty += Number(it.requested_kg);
        cur.orders += 1;
        products.set(key, cur);
      }
      const h = o.order_status_history as unknown as H[];
      const acc = h.find((x) => x.to_status === "ACCEPTED");
      const packed = h.find((x) => x.to_status === "PACKED");
      if (acc && packed) {
        prep.push((new Date(packed.created_at).getTime() - new Date(acc.created_at).getTime()) / 60000);
        if (o.ready_by) {
          timed += 1;
          if (new Date(packed.created_at).getTime() <= new Date(o.ready_by).getTime() + 60_000) onTime += 1;
        }
      }
    }
    const offered = offers?.length ?? 0;
    const accepted = (offers ?? []).filter((a) => a.outcome === "accepted");
    const responseSecs = accepted.filter((a) => a.responded_at).map((a) => (new Date(a.responded_at!).getTime() - new Date(a.offered_at).getTime()) / 1000);
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
    const p = shop.profiles as unknown as Name;
    const now = Date.now();
    return {
      id: shop.id,
      name: shop.shop_name,
      storeType: (shop.store_type ?? "meat") as "meat" | "grocery" | "bakery",
      products: (shop.store_type ?? "meat") === "meat" ? (prices ?? []).length : Number((shop.store_products as unknown as { count: number }[])?.[0]?.count ?? 0),
      owner: p?.full_name ?? null,
      phone: p?.phone ?? null,
      isActive: shop.is_active,
      isOpen: !(await this.audit.closedToday()).has(shop.id) && shop.is_open && (!shop.closed_until || new Date(shop.closed_until).getTime() <= now),
      since: shop.created_at,
      pincodes: (shop.dealer_pincodes as { pincode: string }[]).map((x) => x.pincode),
      totals: {
        orders: orders?.length ?? 0,
        delivered,
        cancelled,
        failed,
        sales: Math.round(sales),
        paidToShop: Math.round(spend),
        appCharges: Math.round(appCharges),
        margin: Math.round(sales - spend),
      },
      offers: {
        offered,
        accepted: accepted.length,
        declined: (offers ?? []).filter((a) => a.outcome === "rejected").length,
        missed: (offers ?? []).filter((a) => a.outcome === "timeout").length,
        acceptRate: offered ? Math.round((accepted.length / offered) * 100) : null,
        avgAcceptSecs: avg(responseSecs) == null ? null : Math.round(avg(responseSecs)!),
      },
      prep: {
        // Median, so one order left sitting overnight doesn't skew it.
        avgMinutes: prep.length ? Math.round([...prep].sort((a, b) => a - b)[Math.floor(prep.length / 2)]) : null,
        fastest: prep.length ? Math.round(Math.min(...prep)) : null,
        slowest: prep.length ? Math.round(Math.max(...prep)) : null,
        onTimePct: timed ? Math.round((onTime / timed) * 100) : null,
        counted: prep.length,
      },
      days,
      topProducts: [...products.values()].sort((a, b) => b.qty - a.qty).slice(0, 5).map((x) => ({ ...x, qty: Math.round(x.qty * 10) / 10 })),
      recent: (orders ?? []).slice(0, 15).map((o) => ({
        id: o.id,
        displayId: o.display_id,
        status: o.status,
        amount: Number(o.final_amount ?? o.est_amount),
        createdAt: o.created_at,
        customer: (o.profiles as unknown as Name)?.full_name ?? null,
        items: (o.order_items as unknown as It[]).filter((i) => !i.unavailable).length,
      })),
    };
  }

  // ───────────────────────────── riders ─────────────────────────────

  /**
   * The admin puts up, changes or takes off a rider's photo. Same rules as a
   * shop logo (JPG/PNG/WebP, at least 200×200, up to 2 MB).
   */
  async setRiderPhoto(riderId: string, file: { buffer: Buffer; mimetype?: string; size: number } | null) {
    const { data: r, error: readErr } = await this.db.from("delivery_partners").select("id, photo_path").eq("id", riderId).maybeSingle();
    if (readErr) throw new BadRequestException(/photo_path/.test(readErr.message) ? "Rider photos need the 0080 database update first." : readErr.message);
    if (!r) throw new NotFoundException("Rider not found");
    if (file) await this.images.checkLogo(file);
    const stored = file ? await this.images.store("rider", riderId, file) : null;
    const { error } = await this.db.from("delivery_partners").update({ photo_path: stored?.path ?? null }).eq("id", riderId);
    if (error) throw new BadRequestException(error.message);
    if (r.photo_path && r.photo_path !== stored?.path) await this.images.remove(r.photo_path as string).catch(() => undefined);
    return { photoPath: stored?.path ?? null };
  }

  // ───────────────────────── storage clean-up ─────────────────────────
  /** Picture files nothing points at any more (database function 0081), with the reason. Read only. */
  async unusedFiles() {
    const { data, error } = await this.db.rpc("unused_storage_files", { min_age_days: 2 });
    if (error) throw new BadRequestException(/unused_storage_files/.test(error.message) ? "Storage clean-up needs the 0081 database update first." : error.message);
    return ((data ?? []) as { bucket: string; name: string; uploaded: string; bytes: number; why: string }[]).map((f) => ({ ...f, bytes: Number(f.bytes) }));
  }

  /**
   * Delete the files the admin saw and confirmed. Every file is checked again
   * here: one that is in use again, or was not on the unused list, is left alone.
   * Deleted through Supabase's storage delete, so the files really go.
   */
  async deleteUnusedFiles(adminId: string, files: { bucket: string; name: string }[]) {
    const now = await this.unusedFiles();
    const still = new Set(now.map((f) => `${f.bucket}|${f.name}`));
    const ok = files.filter((f) => still.has(`${f.bucket}|${f.name}`));
    let deleted = 0;
    let bytes = 0;
    for (const bucket of [...new Set(ok.map((f) => f.bucket))]) {
      const names = ok.filter((f) => f.bucket === bucket).map((f) => f.name);
      for (let i = 0; i < names.length; i += 100) {
        const part = names.slice(i, i + 100);
        const { data, error } = await this.db.storage.from(bucket).remove(part);
        if (error) throw new BadRequestException(`Stopped after ${deleted} files: ${error.message}`);
        deleted += data?.length ?? 0;
        bytes += now.filter((f) => f.bucket === bucket && part.includes(f.name)).reduce((t, f) => t + f.bytes, 0);
      }
    }
    await this.audit.log(adminId, "storage.cleanup", undefined, { asked: files.length, deleted, kept: files.length - ok.length, bytes });
    return { deleted, kept: files.length - ok.length, bytes };
  }

  /** Rider id → photo path. Empty before the 0080 database update, so nothing breaks while it is pending. */
  async riderPhotos(): Promise<Record<string, string>> {
    const { data, error } = await this.db.from("delivery_partners").select("id, photo_path").not("photo_path", "is", null);
    if (error) return {};
    return Object.fromEntries((data ?? []).map((r) => [r.id as string, r.photo_path as string]));
  }

  /** Each rider's usual pincodes (read on its own: before the 0082 database update there is no such column). */
  private async riderPincodes(): Promise<Record<string, string[]>> {
    const { data } = await this.db.from("delivery_partners").select("id, pincodes");
    return Object.fromEntries((data ?? []).map((r) => [r.id as string, ((r as { pincodes?: string[] | null }).pincodes ?? []) as string[]]));
  }

  async listRiders() {
    const db = this.db;
    const IST = 5.5 * 3600_000;
    const today0 = new Date(Math.floor((Date.now() + IST) / 86_400_000) * 86_400_000 - IST).toISOString();
    const [{ data: riders }, { data: locs }, { data: trips }, { data: active }, photos] = await Promise.all([
      db.from("delivery_partners").select("id, vehicle, is_online, is_active, cash_balance, created_at, profiles(full_name, phone)").order("created_at"),
      db.from("rider_locations").select("rider_id, lat, lng, updated_at"),
      db.from("trips").select("rider_id, total_km, trip_stops(delivered_at, failed_at)").gte("started_at", today0),
      db.from("orders").select("rider_id").in("status", ["RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY"]).not("rider_id", "is", null),
      this.riderPhotos(),
    ]);
    const pins = await this.riderPincodes();
    return (riders ?? []).map((r) => {
      const p = r.profiles as unknown as Name;
      const mine = (trips ?? []).filter((t) => t.rider_id === r.id);
      const stops = mine.flatMap((t) => t.trip_stops as { delivered_at: string | null; failed_at: string | null }[]);
      const loc = (locs ?? []).find((l) => l.rider_id === r.id);
      return {
        id: r.id,
        name: p?.full_name ?? null,
        phone: p?.phone ?? null,
        vehicle: r.vehicle,
        photoPath: photos[r.id as string] ?? null,
        pincodes: pins[r.id as string] ?? [],
        isOnline: r.is_online,
        isActive: r.is_active,
        cash: Number(r.cash_balance),
        carrying: (active ?? []).filter((o) => o.rider_id === r.id).length,
        today: {
          trips: mine.length,
          delivered: stops.filter((s) => s.delivered_at).length,
          failed: stops.filter((s) => s.failed_at).length,
          km: Math.round(mine.reduce((t, x) => t + Number(x.total_km ?? 0), 0) * 10) / 10,
        },
        lastSeen: loc?.updated_at ?? null,
        location: loc ? { lat: loc.lat, lng: loc.lng } : null,
      };
    });
  }

  async saveRider(admin: AdminUser, input: AdminRiderInput, id?: string) {
    const db = this.db;
    let riderId = id;
    if (id) {
      const { data: cur } = await db.from("delivery_partners").select("profile_id").eq("id", id).maybeSingle();
      if (!cur) throw new NotFoundException("Rider not found");
      await this.changePhone(cur.profile_id, input.phone);
      await db.from("profiles").update({ full_name: input.name }).eq("id", cur.profile_id);
    } else {
      const profileId = await this.partnerProfile(input.phone, "rider", input.name);
      const { data: existing } = await db.from("delivery_partners").select("id").eq("profile_id", profileId).maybeSingle();
      if (existing) throw new ConflictException("This number is already a rider");
      const ins = await db.from("delivery_partners").insert({ profile_id: profileId }).select("id").single();
      if (ins.error) throw new BadRequestException(ins.error.message);
      riderId = ins.data.id;
    }
    const patch: Record<string, unknown> = { vehicle: input.vehicle || null };
    if (input.isActive !== undefined) {
      patch.is_active = input.isActive;
      if (!input.isActive) patch.is_online = false;
    }
    const { error } = await db.from("delivery_partners").update(patch).eq("id", riderId!);
    if (error) throw new BadRequestException(error.message);
    if (input.pincodes) {
      const pins = [...new Set(input.pincodes)].sort();
      const r = await db.from("delivery_partners").update({ pincodes: pins }).eq("id", riderId!);
      if (r.error && pins.length) throw new BadRequestException("The rider's pincodes need the 0082 database update first.");
    }
    await this.audit.log(admin.id, id ? "rider.update" : "rider.enrol", riderId, { name: input.name, phone: input.phone, vehicle: input.vehicle, active: input.isActive, pincodes: input.pincodes });
    return { id: riderId };
  }

  /**
   * A rider's last 30 days: offers taken or turned down, how long deliveries
   * took (pickup → handover), failures and why, km, online hours and cash.
   */
  async riderStats(id: string) {
    const db = this.db;
    const IST = 5.5 * 3600_000;
    const DAYS = 30;
    const LATE_MIN = RIDER_LATE_MIN;
    const today0 = Math.floor((Date.now() + IST) / 86_400_000) * 86_400_000 - IST;
    const start = today0 - (DAYS - 1) * 86_400_000;
    const from = new Date(start).toISOString();
    const [{ data: r }, { data: offers }, { data: trips }, { data: attempts }, { data: shifts }, { data: subs }] = await Promise.all([
      db.from("delivery_partners").select("id, vehicle, is_online, is_active, cash_balance, created_at, profiles(full_name, phone)").eq("id", id).maybeSingle(),
      db.from("rider_offers").select("order_id, outcome, created_at").eq("rider_id", id).gte("created_at", from),
      db
        .from("trips")
        .select("id, started_at, ended_at, total_km, dealers(shop_name), trip_stops(order_id, seq, actual_seq, reorder_reason, delivered_at, failed_at, returned_at, cash_collected, orders(display_id, final_amount, est_amount))")
        .eq("rider_id", id)
        .gte("started_at", from)
        .order("started_at", { ascending: false }),
      db.from("delivery_attempts").select("reason").eq("rider_id", id).gte("created_at", from),
      db.from("rider_shifts").select("started_at, ended_at").eq("rider_id", id).gte("started_at", from),
      db.from("cash_submissions").select("business_date, expected, submitted, mismatch_note, verified_by").eq("rider_id", id).gte("business_date", from.slice(0, 10)).order("business_date", { ascending: false }),
    ]);
    if (!r) throw new NotFoundException("Rider not found");

    // How long after the order was packed the rider grabbed it.
    const wonIds = (offers ?? []).filter((o) => o.outcome === "won").map((o) => o.order_id);
    const { data: packed } = wonIds.length
      ? await db.from("order_status_history").select("order_id, created_at").in("order_id", wonIds).eq("to_status", "PACKED")
      : { data: [] as { order_id: string; created_at: string }[] };
    const packedAt = new Map((packed ?? []).map((p) => [p.order_id, new Date(p.created_at).getTime()]));
    const grabSecs = (offers ?? [])
      .filter((o) => o.outcome === "won" && packedAt.has(o.order_id))
      .map((o) => (new Date(o.created_at).getTime() - packedAt.get(o.order_id)!) / 1000)
      .filter((x) => x >= 0);

    type S = { order_id: string; seq: number; actual_seq: number | null; reorder_reason: string | null; delivered_at: string | null; failed_at: string | null; returned_at: string | null; cash_collected: number; orders: { display_id: string; final_amount: number | null; est_amount: number } | null };
    const days = Array.from({ length: DAYS }, (_, i) => ({ date: new Date(start + i * 86_400_000 + IST).toISOString().slice(0, 10), delivered: 0, failed: 0, km: 0 }));
    const dayOf = (iso: string) => days[Math.floor((new Date(iso).getTime() - start) / 86_400_000)];
    const durations: number[] = [];
    let delivered = 0, failed = 0, returned = 0, reordered = 0, km = 0, cash = 0, late = 0;
    for (const t of trips ?? []) {
      km += Number(t.total_km ?? 0);
      const d0 = dayOf(t.started_at);
      if (d0) d0.km += Number(t.total_km ?? 0);
      for (const st of t.trip_stops as unknown as S[]) {
        if (st.reorder_reason) reordered += 1;
        if (st.returned_at) returned += 1;
        cash += Number(st.cash_collected ?? 0);
        if (st.delivered_at) {
          delivered += 1;
          const d = dayOf(st.delivered_at);
          if (d) d.delivered += 1;
          const mins = (new Date(st.delivered_at).getTime() - new Date(t.started_at).getTime()) / 60000;
          durations.push(mins);
          if (mins > LATE_MIN) late += 1;
        } else if (st.failed_at) {
          failed += 1;
          const d = dayOf(st.failed_at);
          if (d) d.failed += 1;
        }
      }
    }
    const reasons: Record<string, number> = {};
    for (const a of attempts ?? []) reasons[a.reason] = (reasons[a.reason] ?? 0) + 1;
    const now = Date.now();
    const onlineHours = (shifts ?? []).reduce((t, s) => t + ((s.ended_at ? new Date(s.ended_at).getTime() : now) - new Date(s.started_at).getTime()) / 3600_000, 0);
    const sorted = [...durations].sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
    const count = (o: string) => (offers ?? []).filter((x) => x.outcome === o).length;
    const taken = count("won");
    const declined = count("rejected");
    const lost = count("lost");
    const p = r.profiles as unknown as Name;

    return {
      id: r.id,
      name: p?.full_name ?? "Rider",
      since: r.created_at,
      lateAfterMin: LATE_MIN,
      offers: {
        responded: taken + declined + lost,
        accepted: taken,
        declined,
        lost,
        acceptRate: taken + declined ? Math.round((taken / (taken + declined)) * 100) : null,
        avgGrabSecs: grabSecs.length ? Math.round(grabSecs.reduce((a, b) => a + b, 0) / grabSecs.length) : null,
      },
      deliveries: {
        delivered,
        failed,
        returned,
        reordered,
        late,
        onTimePct: delivered ? Math.round(((delivered - late) / delivered) * 100) : null,
        successPct: delivered + failed ? Math.round((delivered / (delivered + failed)) * 100) : null,
        typicalMin: median == null ? null : Math.round(median),
        slowestMin: sorted.length ? Math.round(sorted[sorted.length - 1]) : null,
        failReasons: reasons,
      },
      work: {
        trips: trips?.length ?? 0,
        km: Math.round(km * 10) / 10,
        onlineHours: Math.round(onlineHours * 10) / 10,
        cashCollected: Math.round(cash),
        cashInHand: Number(r.cash_balance),
        handovers: (subs ?? []).length,
        mismatches: (subs ?? []).filter((x) => x.mismatch_note).length,
      },
      days: days.map((d) => ({ ...d, km: Math.round(d.km * 10) / 10 })),
      trips: (trips ?? []).slice(0, 12).map((t) => {
        const stops = t.trip_stops as unknown as S[];
        return {
          id: t.id,
          startedAt: t.started_at,
          endedAt: t.ended_at,
          km: t.total_km == null ? null : Number(t.total_km),
          shop: (t.dealers as unknown as { shop_name: string } | null)?.shop_name ?? null,
          stops: stops
            .sort((a, b) => (a.actual_seq ?? a.seq) - (b.actual_seq ?? b.seq))
            .map((s) => ({
              orderId: s.order_id,
              displayId: s.orders?.display_id ?? "",
              outcome: s.delivered_at ? "delivered" : s.returned_at ? "returned" : s.failed_at ? "failed" : "open",
              minutes: s.delivered_at ? Math.round((new Date(s.delivered_at).getTime() - new Date(t.started_at).getTime()) / 60000) : null,
              reordered: !!s.reorder_reason,
            })),
        };
      }),
    };
  }

  /** Where a rider is right now, where they've been today, and what they're carrying. */
  async riderLive(id: string) {
    const db = this.db;
    const IST = 5.5 * 3600_000;
    const today0 = new Date(Math.floor((Date.now() + IST) / 86_400_000) * 86_400_000 - IST).toISOString();
    const [{ data: r }, { data: loc }, { data: trail }, { data: orders }, { data: shift }] = await Promise.all([
      db.from("delivery_partners").select("id, vehicle, is_online, cash_balance, profiles(full_name, phone)").eq("id", id).maybeSingle(),
      db.from("rider_locations").select("lat, lng, heading, speed_kmh, updated_at").eq("rider_id", id).maybeSingle(),
      db.from("rider_location_points").select("lat, lng, recorded_at").eq("rider_id", id).gte("recorded_at", today0).order("recorded_at").limit(2000),
      db
        .from("orders")
        .select("id, display_id, status, est_amount, final_amount, pickup_lat, pickup_lng, profiles!orders_customer_id_fkey(full_name), addresses(address_text, pincode, lat, lng), dealers(shop_name, lat, lng)")
        .eq("rider_id", id)
        .in("status", ["RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY"])
        .order("created_at"),
      db.from("rider_shifts").select("started_at").eq("rider_id", id).is("ended_at", null).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (!r) throw new NotFoundException("Rider not found");
    const p = r.profiles as unknown as Name;
    const km = (trail ?? []).reduce((t, x, i, a) => (i ? t + hav(a[i - 1], x) : 0), 0);
    return {
      id: r.id,
      name: p?.full_name ?? "Rider",
      phone: p?.phone ?? null,
      vehicle: r.vehicle,
      isOnline: r.is_online,
      cash: Number(r.cash_balance),
      onlineSince: shift?.started_at ?? null,
      position: loc ? { lat: loc.lat, lng: loc.lng, heading: loc.heading, speedKmh: loc.speed_kmh, at: loc.updated_at } : null,
      trail: (trail ?? []).map((x) => [x.lat, x.lng] as [number, number]),
      trailKm: Math.round(km * 10) / 10,
      stops: (orders ?? []).map((o) => {
        const a = o.addresses as unknown as { address_text: string; pincode: string; lat: number | null; lng: number | null } | null;
        const d = o.dealers as unknown as { shop_name: string; lat: number | null; lng: number | null } | null;
        return {
          id: o.id,
          displayId: o.display_id,
          status: o.status,
          amount: Number(o.final_amount ?? o.est_amount),
          customer: (o.profiles as unknown as Name)?.full_name ?? "Customer",
          address: a ? `${a.address_text} · ${a.pincode}` : null,
          at: a?.lat != null && a?.lng != null ? { lat: a.lat, lng: a.lng } : null,
          shop: d ? { name: d.shop_name, at: d.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng } : null } : null,
        };
      }),
    };
  }

  // ───────────────────────────── cash ─────────────────────────────

  /** Ratings overview: app and rider averages, every product by how many customers buy it, recent feedback. */
  async ratings() {
    const db = this.db;
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const [{ data: orderRatings }, { data: products }, { data: stats }, { data: riders }, { data: riderStats }, { data: recentItems }] = await Promise.all([
      db.from("order_ratings").select("order_id, rider_id, rider_stars, rider_note, rider_tags, app_stars, app_note, created_at, orders(display_id), profiles:customer_id(full_name)").order("created_at", { ascending: false }).limit(500),
      db.from("products").select("id, name, is_active"),
      db.from("product_stats").select("product_id, avg_stars, rating_count, customers"),
      db.from("delivery_partners").select("id, profiles(full_name)"),
      db.from("rider_stats_public").select("rider_id, avg_stars, rating_count"),
      db.from("product_ratings").select("stars, note, created_at, products(name), orders(display_id)").not("note", "is", null).gte("created_at", since).order("created_at", { ascending: false }).limit(50),
    ]);
    const all = (orderRatings ?? []) as unknown as { order_id: string; rider_id: string | null; rider_stars: number | null; rider_note: string | null; rider_tags: string[] | null; app_stars: number | null; app_note: string | null; created_at: string; orders: { display_id: string } | null; profiles: { full_name: string | null } | null }[];
    const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
    const appStars = all.map((r) => r.app_stars).filter((x): x is number => !!x);
    const riderStars = all.map((r) => r.rider_stars).filter((x): x is number => !!x);
    const dist = (xs: number[]) => [1, 2, 3, 4, 5].map((n) => xs.filter((x) => x === n).length);
    const statBy = new Map((stats ?? []).map((x) => [x.product_id as string, x]));
    const riderStatBy = new Map((riderStats ?? []).map((x) => [x.rider_id as string, x]));
    return {
      app: { avg: avg(appStars), count: appStars.length, dist: dist(appStars) },
      rider: { avg: avg(riderStars), count: riderStars.length, dist: dist(riderStars) },
      products: (products ?? [])
        .map((p) => {
          const st = statBy.get(p.id);
          return { id: p.id, name: p.name, active: p.is_active, avg: st?.avg_stars != null ? Number(st.avg_stars) : null, ratings: Number(st?.rating_count ?? 0), customers: Number(st?.customers ?? 0) };
        })
        .sort((a, b) => b.customers - a.customers || (b.avg ?? 0) - (a.avg ?? 0)),
      riders: ((riders ?? []) as unknown as { id: string; profiles: { full_name: string | null } | null }[])
        .map((r) => {
          const st = riderStatBy.get(r.id);
          return { id: r.id, name: r.profiles?.full_name ?? "Rider", avg: st?.avg_stars != null ? Number(st.avg_stars) : null, ratings: Number(st?.rating_count ?? 0) };
        })
        .sort((a, b) => b.ratings - a.ratings),
      recent: [
        ...all
          .filter((r) => r.app_note || r.rider_note || r.rider_tags?.length)
          .slice(0, 50)
          .flatMap((r) => [
            ...(r.app_note ? [{ kind: "app" as const, stars: r.app_stars!, note: r.app_note, who: r.profiles?.full_name ?? null, order: r.orders?.display_id ?? null, at: r.created_at }] : []),
            ...(r.rider_note || r.rider_tags?.length
              ? [{ kind: "rider" as const, stars: r.rider_stars!, note: [r.rider_tags?.length ? `[${r.rider_tags.join(", ")}]` : "", r.rider_note ?? ""].filter(Boolean).join(" "), who: r.profiles?.full_name ?? null, order: r.orders?.display_id ?? null, at: r.created_at }]
              : []),
          ]),
        ...((recentItems ?? []) as unknown as { stars: number; note: string; created_at: string; products: { name: string } | null; orders: { display_id: string } | null }[]).map((x) => ({ kind: "product" as const, stars: x.stars, note: x.note, who: x.products?.name ?? null, order: x.orders?.display_id ?? null, at: x.created_at })),
      ]
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 60),
    };
  }

  async cash() {
    const db = this.db;
    const [{ data: riders }, { data: subs }] = await Promise.all([
      db.from("delivery_partners").select("id, cash_balance, is_online, profiles(full_name, phone)").eq("is_active", true).order("cash_balance", { ascending: false }),
      db
        .from("cash_submissions")
        .select("id, business_date, expected, submitted, mismatch_note, verified_by, created_at, delivery_partners(profiles(full_name))")
        .order("business_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(60),
    ]);
    const list = (subs ?? []).map((s) => ({
      id: s.id,
      rider: (s.delivery_partners as unknown as { profiles: Name } | null)?.profiles?.full_name ?? "Rider",
      date: s.business_date,
      expected: Number(s.expected),
      submitted: s.submitted == null ? null : Number(s.submitted),
      note: s.mismatch_note,
      verified: !!s.verified_by,
      at: s.created_at,
    }));
    return {
      inHand: (riders ?? []).map((r) => ({
        id: r.id,
        name: (r.profiles as unknown as Name)?.full_name ?? "Rider",
        phone: (r.profiles as unknown as Name)?.phone ?? null,
        online: r.is_online,
        cash: Number(r.cash_balance),
      })),
      totalInHand: (riders ?? []).reduce((t, r) => t + Number(r.cash_balance), 0),
      toVerify: list.filter((s) => !s.verified),
      verified: list.filter((s) => s.verified),
    };
  }

  /** The admin counted the hand-over: record what actually arrived. */
  async verifyCash(admin: AdminUser, id: string, received: number, note?: string) {
    const db = this.db;
    const { data: s } = await db.from("cash_submissions").select("id, submitted, verified_by").eq("id", id).maybeSingle();
    if (!s) throw new NotFoundException("Hand-over not found");
    if (s.verified_by) throw new BadRequestException("Already verified");
    const submitted = Number(s.submitted ?? 0);
    const diff = received - submitted;
    const mismatch = diff === 0 ? null : `rider said ₹${submitted}, counted ₹${received}${note ? ` — ${note}` : ""}`;
    const { error } = await db.from("cash_submissions").update({ verified_by: admin.id, mismatch_note: mismatch ?? (note || null) }).eq("id", id);
    if (error) throw new BadRequestException(error.message);
    await this.audit.log(admin.id, "cash.verify", id, { submitted, received, note });
    return { verified: true, diff };
  }
}

function hav(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
