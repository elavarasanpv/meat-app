import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { CUSTOM_CAKE_PRODUCT_ID, parseSize, sizeLabel, sizeOrder, type ShopBakeryPricesInput, type ShopBakeryProductInput, type ShopComboInput, type ShopFlavourInput } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { CatalogExtrasService, tagKey } from "./catalog-extras.service";
import { ShopShelfService } from "./shop-shelf.service";
import { CatalogService, LIMIT_COLS, LISTING_COLS, MASTER_COLS, istToday, readyToday, type Listing, type Master, type StockLimit } from "./catalog.service";

type Actor = { id: string };
type SizeIn = { price?: number; egglessExtra?: number | null; readyQty?: number | null; limitDaily?: number | null };
/** "Limited per day" as the shop app's form sends it, for every size of the product. */
type LimitIn = { on: boolean; mode?: "manual" | "daily"; time?: string; next?: "tomorrow" | "stop" } | undefined;

/**
 * A bakery looking after its own products from the shop app: adding a
 * product, its sizes and prices, what the customer chooses (and what a choice
 * adds in time and money), the making time, and how many of a size are ready
 * on the shelf today.
 *
 * A product of the shop's own (every product the admin adds for a bakery is
 * one) can be changed whole. On any other product, and on a combo, the shop
 * changes its prices and ready count only.
 */
/** How a product without sizes is sold: loose by weight (the price is for 1 kg) or by the piece. */
const sellBy = (w: { minG: number; stepG: number } | null, packet = false) => (w ? { unit: "kg" as const, minQty: w.minG / 1000, qtyStep: w.stepG / 1000 } : { unit: packet ? ("pack" as const) : ("piece" as const), minQty: 1, qtyStep: 1 });

@Injectable()
export class ShopBakeryService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly catalog: CatalogService,
    private readonly extras: CatalogExtrasService,
    private readonly shelf: ShopShelfService,
  ) {}
  private get db() {
    return this.supabase.admin;
  }

  /** Making time of every bakery category, in minutes; a sub-category without its own follows its parent. */
  private async categoryPrep() {
    const [cats, timings] = await Promise.all([this.catalog.categories("bakery"), this.extras.categoryTimings("bakery")]);
    const own = (id: string | null | undefined) => (id ? ((timings as Record<string, { prepMinutes: number | null }>)[id]?.prepMinutes ?? null) : null);
    return { cats: cats ?? [], prep: new Map((cats ?? []).map((c) => [c.id as string, own(c.id as string) ?? own(c.parent_id as string | null)])) };
  }

  /** What the product form offers: the categories (with the sizes and choices each suggests and its making time), the flavours and the occasions. */
  async setup() {
    const [{ cats, prep }, tags] = await Promise.all([this.categoryPrep(), this.extras.tags("bakery")]);
    return {
      categories: cats
        .filter((c) => c.is_active)
        .map((c) => ({ id: c.id, parent_id: c.parent_id, name: c.name, name_ta: c.name_ta, sort: c.sort, presets: c.presets ?? null, prep_minutes: prep.get(c.id as string) ?? null })),
      // Home shelves are the admin's to fill; festival cards come with each product.
      tags: tags.filter((t) => t.is_active && t.kind !== "shelf" && t.kind !== "festival").map((t) => ({ id: t.id, kind: t.kind, category_id: t.category_id, name: t.name, name_ta: t.name_ta, sort: t.sort })),
    };
  }

  /**
   * A new flavour for a category that is browsed by flavour, usable at once.
   * A flavour already there under the same name is used as it is (and switched
   * back on if it was off). The admin can give it a picture, rename it or
   * remove it under "Flavours and occasions"; until it has a picture the
   * customer sees a photo of one of its products on the tile.
   */
  async addFlavour(input: ShopFlavourInput) {
    const { data: cat } = await this.db.from("catalog_categories").select("id, vertical_type, is_active").eq("id", input.categoryId).maybeSingle();
    if (!cat || cat.vertical_type !== "bakery" || !cat.is_active) throw new BadRequestException("Pick a category");
    const { data: have } = await this.db.from("catalog_tags").select("id, kind, category_id, name, name_ta, sort, is_active").eq("vertical_type", "bakery").eq("kind", "taste").eq("category_id", input.categoryId);
    const list = (have ?? []) as { id: string; kind: string; category_id: string | null; name: string; name_ta: string | null; sort: number; is_active: boolean }[];
    if (!list.length) throw new BadRequestException("This category is not sorted by flavour");
    const out = (t: (typeof list)[number]) => ({ id: t.id, kind: t.kind, category_id: t.category_id, name: t.name, name_ta: t.name_ta, sort: t.sort });
    const same = list.find((t) => tagKey(t.name) === tagKey(input.name));
    if (same) {
      if (!same.is_active) await this.db.from("catalog_tags").update({ is_active: true }).eq("id", same.id);
      return out(same);
    }
    if (list.length >= 60) throw new BadRequestException("This category has too many flavours already");
    const made = await this.extras.createTag({ verticalType: "bakery", kind: "taste", categoryId: input.categoryId, name: input.name, nameTa: input.nameTa || null, sort: Math.max(...list.map((t) => t.sort)) + 1 });
    return out(made as (typeof list)[number]);
  }

  // ───────────────────────────── combos ─────────────────────────────
  /**
   * The shop's combos, and the products it can put in one (everything it
   * sells that is not itself a combo). A combo shows to customers while it is
   * switched on and every part is in stock; `missing` names the parts that
   * hide it now.
   */
  async combos(dealerId: string) {
    const { data, error } = await this.db
      .from("store_products")
      .select("master_product_id, selling_price, eggless_extra, is_active, out_of_stock_until, master_products(id, name, name_ta, pack_size, image_path, more_images, is_combo, is_active, status, options, catalog_categories(name, name_ta, sort, parent:parent_id(name, name_ta, sort)))")
      .eq("dealer_id", dealerId);
    if (error) throw new BadRequestException(error.message);
    type Cat = { name: string; name_ta: string | null; sort: number; parent?: Cat | null };
    type Row = {
      master_product_id: string; selling_price: number; eggless_extra: number | null; is_active: boolean; out_of_stock_until: string | null;
      master_products: { id: string; name: string; name_ta: string | null; pack_size: string | null; image_path: string | null; more_images: string[] | null; is_combo: boolean; is_active: boolean; status: string; options: { groups?: unknown[]; egg?: string | null; message_max?: number | null } | null; catalog_categories: Cat | null } | null;
    };
    const rows = ((data ?? []) as unknown as Row[]).filter((r) => r.master_products?.is_active);
    const now = Date.now();
    const inStock = (r: Row) => r.is_active && !(r.out_of_stock_until && (r.out_of_stock_until === "infinity" || Date.parse(r.out_of_stock_until) > now));
    const by = new Map(rows.map((r) => [r.master_product_id, r]));
    const comboRows = rows.filter((r) => r.master_products!.is_combo);
    const { data: ci } = comboRows.length ? await this.db.from("combo_items").select("combo_id, part_id, qty").in("combo_id", comboRows.map((r) => r.master_product_id)) : { data: [] };
    const parts = rows
      .filter((r) => !r.master_products!.is_combo && r.is_active && r.master_products!.status !== "rejected")
      .map((r) => {
        const m = r.master_products!;
        const cat = m.catalog_categories?.parent ?? m.catalog_categories;
        return {
          id: m.id, name: m.name, name_ta: m.name_ta, pack_size: m.pack_size, image_path: m.image_path, price: Number(r.selling_price), in_stock: inStock(r),
          has_choices: !!m.options, egg_both: m.options?.egg === "both",
          category: cat?.name ?? null, category_ta: cat?.name_ta ?? null, category_sort: cat?.sort ?? 9999,
        };
      })
      .sort((a, b) => a.category_sort - b.category_sort || a.name.localeCompare(b.name) || a.price - b.price);
    const combos = comboRows
      .map((r) => {
        const m = r.master_products!;
        const holds = (ci ?? [])
          .filter((c) => c.combo_id === m.id)
          .map((c) => {
            const p = by.get(c.part_id as string);
            return { id: c.part_id as string, qty: Number(c.qty), name: p?.master_products?.name ?? "", name_ta: p?.master_products?.name_ta ?? null, pack_size: p?.master_products?.pack_size ?? null, image_path: p?.master_products?.image_path ?? null, price: p ? Number(p.selling_price) : null, in_stock: !!p && inStock(p) };
          })
          .sort((a, b) => (b.price ?? 0) * b.qty - (a.price ?? 0) * a.qty);
        const missing = holds.filter((h) => !h.in_stock).map((h) => ({ name: h.name, name_ta: h.name_ta, pack_size: h.pack_size }));
        const off = m.status !== "approved";
        return {
          id: m.id, name: m.name, name_ta: m.name_ta, photos: [m.image_path, ...(m.more_images ?? [])].filter(Boolean) as string[],
          price: Number(r.selling_price), eggless_extra: r.eggless_extra == null ? null : Number(r.eggless_extra), egg_both: m.options?.egg === "both",
          is_active: r.is_active, out_of_stock: r.is_active && !inStock(r), taken_off: off, parts: holds,
          apart: holds.every((h) => h.price != null) ? holds.reduce((t, h) => t + (h.price as number) * h.qty, 0) : null,
          missing, visible: !off && inStock(r) && !missing.length,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return { combos, parts };
  }

  private async ownCombo(dealerId: string, comboId: string) {
    const m = await this.catalog.getMaster(comboId);
    if (!m.is_combo || m.owner_dealer_id !== dealerId || !m.is_active) throw new NotFoundException("Combo not found");
    return m;
  }

  /** A new combo from what the shop sells, on sale at once at the price the shop types. */
  async createCombo(dealerId: string, input: ShopComboInput, actor: Actor) {
    const m = await this.extras.createCombo(dealerId, { name: input.name, nameTa: input.nameTa ?? null, parts: input.parts, shopPrice: input.price, egglessExtra: input.egglessExtra ?? null }, actor);
    if (input.isActive === false) await this.show(dealerId, [m.id], false);
    return { id: m.id };
  }

  async updateCombo(dealerId: string, comboId: string, input: ShopComboInput, actor: Actor) {
    await this.ownCombo(dealerId, comboId);
    const m = await this.extras.updateCombo(comboId, { name: input.name, nameTa: input.nameTa ?? null, parts: input.parts });
    await this.price(dealerId, comboId, { price: input.price, egglessExtra: (m.options as { egg?: string } | null)?.egg === "both" ? (input.egglessExtra ?? null) : null }, actor);
    if (input.isActive !== undefined) await this.show(dealerId, [comboId], input.isActive);
    return { id: comboId };
  }

  /** Remove a combo for good: it leaves the shop's list and customers stop seeing it. Orders already placed keep it. */
  async removeCombo(dealerId: string, comboId: string) {
    await this.ownCombo(dealerId, comboId);
    await this.show(dealerId, [comboId], false);
    const { error } = await this.db.from("master_products").update({ is_active: false }).eq("id", comboId);
    if (error) throw new BadRequestException(error.message);
    return { ok: true };
  }

  /**
   * The Thanjoz Mart bakery catalogue for the shop to choose from: every product the admin made for all
   * bakeries (not another shop's own, not combos), one entry per product with its sizes, and how many of
   * those sizes this shop already sells. Opening one shows the usual price form; a size given a price
   * goes on sale at this shop, a size left empty is not sold here.
   */
  async catalogue(dealerId: string) {
    const [{ data, error }, { data: mine }, { cats }] = await Promise.all([
      this.db
        .from("master_products")
        .select("id, name, name_ta, image_path, category_id, food_type, pack_size, variant_group")
        .eq("vertical_type", "bakery")
        .eq("scope", "shared")
        .eq("status", "approved")
        .eq("is_active", true)
        .eq("is_combo", false)
        .neq("id", CUSTOM_CAKE_PRODUCT_ID),
      this.db.from("store_products").select("master_product_id, is_active").eq("dealer_id", dealerId),
      this.categoryPrep(),
    ]);
    if (error) throw new BadRequestException(error.message);
    const selling = new Set((mine ?? []).filter((l) => l.is_active).map((l) => l.master_product_id as string));
    type Row = { id: string; name: string; name_ta: string | null; image_path: string | null; category_id: string | null; food_type: string | null; pack_size: string | null; variant_group: string | null };
    const groups = new Map<string, Row[]>();
    for (const r of (data ?? []) as Row[]) groups.set(r.variant_group ?? r.id, [...(groups.get(r.variant_group ?? r.id) ?? []), r]);
    const order = (r: Row) => {
      const z = parseSize(r.pack_size);
      return z ? sizeOrder(z) : 0;
    };
    const catName = new Map(cats.map((c) => [c.id as string, { name: c.name as string, name_ta: (c.name_ta as string | null) ?? null, sort: Number(c.sort ?? 0) }]));
    return [...groups.values()]
      .map((rows) => rows.sort((a, b) => order(a) - order(b)))
      .map((rows) => {
        const lead = rows[0];
        const cat = lead.category_id ? catName.get(lead.category_id) : undefined;
        return {
          id: lead.id,
          name: lead.name,
          name_ta: lead.name_ta,
          image_path: rows.map((r) => r.image_path).find(Boolean) ?? null,
          food_type: lead.food_type,
          category: cat ? { id: lead.category_id, ...cat } : null,
          sizes: rows.map((r) => r.pack_size).filter((x): x is string => !!x),
          selling: rows.filter((r) => selling.has(r.id)).length,
          size_count: rows.length,
        };
      })
      .sort((a, b) => (a.category?.sort ?? 999) - (b.category?.sort ?? 999) || a.name.localeCompare(b.name));
  }

  /**
   * For the stock list, for every size the shop sells: whether it is made to order, how many are on the
   * shelf, how many the app sold today, and (0078) whether it is sold in a limited number per day, with
   * what is already ordered ahead from today's batch and from later ones.
   */
  async readyList(dealerId: string) {
    const { data, error } = await this.db
      .from("store_products")
      .select("master_product_id, ready_qty, ready_day, master_products(category_id, is_combo)")
      .eq("dealer_id", dealerId);
    if (error) throw new BadRequestException(error.message);
    const rows = (data ?? []) as unknown as { master_product_id: string; ready_qty: number | null; ready_day: string | null; master_products: { category_id: string | null; is_combo: boolean } | null }[];
    const ids = rows.map((r) => r.master_product_id);
    const today = istToday();
    const day0 = new Date(`${today}T00:00:00+05:30`).toISOString();
    const [{ prep }, own, limits, booked, sold] = await Promise.all([
      this.categoryPrep(),
      ids.length ? this.db.from("catalog_timing").select("master_product_id, prep_minutes").in("master_product_id", ids) : Promise.resolve({ data: [] }),
      // The three below need migration 0078; before it they read as "nothing limited, nothing booked".
      this.db.from("store_products").select(`master_product_id, ${LIMIT_COLS}`).eq("dealer_id", dealerId),
      this.db.from("stock_bookings").select("master_product_id, day, qty").eq("dealer_id", dealerId).gte("day", today),
      this.db.from("order_items").select("master_product_id, requested_kg, unavailable, booked_day, orders!inner(dealer_id, status, created_at)").eq("orders.dealer_id", dealerId).gte("orders.created_at", day0).not("orders.status", "in", "(CANCELLED,REFUNDED)"),
    ]);
    const ownPrep = new Map(((own.data ?? []) as { master_product_id: string; prep_minutes: number | null }[]).map((r) => [r.master_product_id, r.prep_minutes]));
    const limitOf = new Map(((limits.data ?? []) as unknown as ({ master_product_id: string } & StockLimit)[]).map((l) => [l.master_product_id, l]));
    const soldToday = new Map<string, number>();
    // Today's sales only: a line ordered from a later batch is counted in "ordered for the coming days".
    for (const l of (sold.data ?? []) as unknown as { master_product_id: string | null; requested_kg: number; unavailable: boolean; booked_day?: string | null }[]) {
      if (l.master_product_id && !l.unavailable && (!l.booked_day || l.booked_day === today)) soldToday.set(l.master_product_id, (soldToday.get(l.master_product_id) ?? 0) + Math.ceil(Number(l.requested_kg)));
    }
    const bookedToday = new Map<string, number>();
    const bookedLater = new Map<string, number>();
    for (const b of (booked.data ?? []) as { master_product_id: string; day: string; qty: number }[]) {
      const into = b.day === today ? bookedToday : bookedLater;
      into.set(b.master_product_id, (into.get(b.master_product_id) ?? 0) + Number(b.qty));
    }
    return rows.map((r) => {
      const minutes = ownPrep.get(r.master_product_id) ?? (r.master_products?.category_id ? prep.get(r.master_products.category_id) : null) ?? 0;
      const lim = limitOf.get(r.master_product_id);
      const limited = !!lim?.limit_on;
      return {
        master_product_id: r.master_product_id,
        // A limited size has a count too, so app builds from before 0078 show its count box as well.
        made_to_order: limited || (!r.master_products?.is_combo && minutes > 0),
        ready_qty: readyToday(r).ready_qty ?? 0,
        sold_today: soldToday.get(r.master_product_id) ?? 0,
        limited,
        limit_mode: lim?.limit_mode ?? "manual",
        limit_daily: lim?.limit_daily ?? null,
        limit_time: (lim?.limit_time ?? "07:00").slice(0, 5),
        limit_next: lim?.limit_next ?? "tomorrow",
        /** "Same every day": today's count is not set yet (it is at limit_time, or when the shop enters it). */
        count_pending: limited && lim?.limit_mode === "daily" && r.ready_day !== today,
        booked_today: bookedToday.get(r.master_product_id) ?? 0,
        booked_later: bookedLater.get(r.master_product_id) ?? 0,
      };
    });
  }

  /** Every size row of a product (one row when it has no sizes). */
  private async rows(masterId: string): Promise<Master[]> {
    const m = await this.catalog.getMaster(masterId);
    if (!m.variant_group) return [m];
    const { data } = await this.db.from("master_products").select(MASTER_COLS).eq("variant_group", m.variant_group);
    return (data ?? []) as unknown as Master[];
  }

  /** Another shop's own product is open only to a shop that already sells it (prices only, as with catalogue products). */
  private async mayOpen(dealerId: string, lead: Master, all: Master[]) {
    if (lead.scope !== "store" || lead.owner_dealer_id === dealerId) return;
    const { count } = await this.db.from("store_products").select("master_product_id", { count: "exact", head: true }).eq("dealer_id", dealerId).in("master_product_id", all.map((r) => r.id));
    if (!count) throw new NotFoundException("Product not found");
  }

  private own(dealerId: string, m: Master) {
    return m.scope === "store" && m.owner_dealer_id === dealerId;
  }

  /** The product as the form shows it: details, choices, making time, and each size with the shop's price and ready count. */
  async product(dealerId: string, masterId: string) {
    const all = await this.rows(masterId);
    const lead = all.find((r) => r.id === masterId) ?? all[0];
    if (!lead || lead.vertical_type !== "bakery" || lead.status === "rejected") throw new NotFoundException("Product not found");
    await this.mayOpen(dealerId, lead, all);
    const rows = all.filter((r) => r.is_active || r.id === lead.id);
    const [{ data: ls }, { data: lm }, { data: tg }, timing, { prep }] = await Promise.all([
      this.db.from("store_products").select(LISTING_COLS).eq("dealer_id", dealerId).in("master_product_id", rows.map((r) => r.id)),
      this.db.from("store_products").select(`master_product_id, ${LIMIT_COLS}`).eq("dealer_id", dealerId).in("master_product_id", rows.map((r) => r.id)),
      this.db.from("master_product_tags").select("tag_id").eq("master_product_id", lead.id),
      this.extras.productTiming(lead.id),
      this.categoryPrep(),
    ]);
    const listings = new Map(((ls ?? []) as unknown as Listing[]).map((l) => [l.master_product_id, readyToday(l)]));
    const limits = new Map(((lm ?? []) as unknown as ({ master_product_id: string } & StockLimit)[]).map((l) => [l.master_product_id, l]));
    // The switch is one for the product: on when any size has it on.
    const anyLimit = [...limits.values()].find((l) => l.limit_on) ?? [...limits.values()][0];
    const order = (r: Master) => {
      const s = parseSize(r.pack_size);
      return s ? sizeOrder(s) : 0;
    };
    const more = (lead as unknown as { more_images: string[] | null }).more_images ?? [];
    const mine = this.own(dealerId, lead);
    return {
      id: lead.id,
      /** A Thanjozmart product can carry photos of the shop's own (0083); null where that does not apply. */
      shop_photos: mine || lead.is_combo ? null : await this.shelf.shopPhotos(dealerId, lead.variant_group ?? lead.id),
      own: mine && !lead.is_combo,
      is_combo: lead.is_combo,
      name: lead.name,
      name_ta: lead.name_ta,
      description: (lead as unknown as { description: string | null }).description,
      description_ta: (lead as unknown as { description_ta: string | null }).description_ta,
      category_id: lead.category_id,
      food_type: lead.food_type,
      options: lead.options,
      /** Sold loose by weight: the price is for 1 kg, from min_g grams up in steps of step_g. null = by the piece or in sizes. */
      by_weight: lead.unit === "kg" ? { min_g: Math.round(Number(lead.min_qty) * 1000), step_g: Math.round(Number(lead.qty_step) * 1000) } : null,
      /** Sold by the packet, with nothing said about what a packet holds. */
      packet: lead.unit === "pack",
      photos: [lead.image_path, ...more].filter((p): p is string => !!p),
      tag_ids: (tg ?? []).map((t) => t.tag_id as string),
      /** The product's own making time; null = it follows its category (category_prep_minutes). */
      prep_minutes: timing.own?.prepMinutes ?? null,
      category_prep_minutes: (lead.category_id ? prep.get(lead.category_id) : null) ?? null,
      /** Sold in a limited number per day (0078). */
      limit: { on: !!anyLimit?.limit_on, mode: anyLimit?.limit_mode ?? "manual", time: (anyLimit?.limit_time ?? "07:00").slice(0, 5), next: anyLimit?.limit_next ?? "tomorrow" },
      sizes: [...rows]
        .sort((a, b) => order(a) - order(b))
        .map((r) => {
          const l = listings.get(r.id);
          return {
            id: r.id,
            pack_size: r.pack_size,
            size: r.variant_group ? parseSize(r.pack_size) : null,
            limit_daily: limits.get(r.id)?.limit_daily ?? null,
            listing: l
              ? { shop_price: Number(l.shop_price), selling_price: Number(l.selling_price), locked: l.selling_set_by === "admin", eggless_extra: l.eggless_extra == null ? null : Number(l.eggless_extra), ready_qty: l.ready_qty ?? 0, is_active: l.is_active, out_of_stock_until: l.out_of_stock_until }
              : null,
          };
        }),
    };
  }

  /** The category is a live bakery one, and a category browsed by flavour has its flavour picked. */
  private async checkDetails(input: ShopBakeryProductInput) {
    const { data: cat } = await this.db.from("catalog_categories").select("id, vertical_type, is_active").eq("id", input.categoryId).maybeSingle();
    if (!cat || cat.vertical_type !== "bakery" || !cat.is_active) throw new BadRequestException("Pick a category");
    await this.extras.requireFlavour(input.categoryId, input.tagIds ?? []);
  }

  /** Set (or start) the shop's price of one size, with its eggless extra and ready count. */
  private async price(dealerId: string, masterId: string, s: SizeIn, actor: Actor, limit?: LimitIn) {
    const extra = {
      ...(s.egglessExtra !== undefined ? { egglessExtra: s.egglessExtra } : {}),
      ...(s.readyQty !== undefined ? { readyQty: s.readyQty } : {}),
      // "Limited per day" is one switch for the product; each size has its own usual number.
      ...(limit ? { limitOn: limit.on, ...(limit.mode ? { limitMode: limit.mode } : {}), ...(limit.time ? { limitTime: limit.time } : {}), ...(limit.next ? { limitNext: limit.next } : {}) } : {}),
      ...(s.limitDaily !== undefined ? { limitDaily: s.limitDaily } : {}),
    };
    const { data: cur } = await this.db.from("store_products").select(LISTING_COLS).eq("dealer_id", dealerId).eq("master_product_id", masterId).maybeSingle();
    if (!cur) {
      if (s.price === undefined) return;
      return this.catalog.listProduct(dealerId, { masterProductId: masterId, shopPrice: s.price, ...extra }, actor);
    }
    const c = cur as unknown as Listing;
    // A customer price set by Thanjoz Mart stays as it is.
    if (s.price === undefined || c.selling_set_by === "admin") return this.catalog.patchListing(dealerId, masterId, extra, actor);
    // A lower shop price agreed with Thanjoz Mart is kept, never above the customer price.
    const agreed = Number(c.shop_price) < Number(c.selling_price) ? Number(c.shop_price) : null;
    const shop = agreed != null ? Math.min(agreed, s.price) : s.price;
    return this.catalog.patchListing(dealerId, masterId, { shopPrice: shop, sellingPrice: s.price, priceMode: shop === s.price ? "same" : "custom", ...extra }, actor);
  }

  /** Sizes, occasions, making time and prices of a product the shop owns. Returns the id of a size that is on sale. */
  private async apply(dealerId: string, masterId: string, input: ShopBakeryProductInput, actor: Actor) {
    const sized = input.sizes.filter((s) => s.size);
    const before = await this.catalog.getMaster(masterId);
    let keep = masterId;
    // A product with no sizes that stays that way is left alone (its pack text, if any, is kept).
    if (sized.length || before.variant_group) {
      const left = await this.extras.setSizes(masterId, sized.map((s) => s.size!));
      if (!left.includes(masterId) && left.length) keep = left[0];
    }
    // Home shelves and festival cards are the admin's ticks: the ones already on the product stay.
    if (input.tagIds !== undefined) {
      const { data: had } = await this.db.from("master_product_tags").select("tag_id, tag:catalog_tags(kind)").eq("master_product_id", keep);
      const shelves = ((had ?? []) as unknown as { tag_id: string; tag: { kind: string } | null }[]).filter((t) => t.tag?.kind === "shelf" || t.tag?.kind === "festival").map((t) => t.tag_id);
      await this.extras.setProductTags(keep, [...input.tagIds, ...shelves]);
    }
    // Only the making time is the shop's to set; the product's other timing rules stay.
    if (input.prepMinutes !== undefined) {
      const { own } = await this.extras.productTiming(keep);
      if ((own?.prepMinutes ?? null) !== input.prepMinutes) await this.extras.setProductTiming(keep, { ...(own ?? {}), prepMinutes: input.prepMinutes }, actor);
    }
    const rows = (await this.rows(keep)).filter((r) => r.is_active);
    const byLabel = new Map(rows.map((r) => [parseSize(r.pack_size) ? sizeLabel(parseSize(r.pack_size)!) : "", r]));
    for (const s of input.sizes) {
      const row = s.size ? byLabel.get(sizeLabel(s.size)) : rows.find((r) => r.id === keep);
      if (row) await this.price(dealerId, row.id, s, actor, input.limit);
    }
    if (input.isActive !== undefined) await this.showOrHide(dealerId, rows, input.isActive, !!input.confirmOrders, actor);
    return keep;
  }

  /**
   * Show or hide every size. Hiding a product that was showing first settles the orders still waiting
   * for the shop's answer: the item is taken off them (the shop said yes to that), and the customers are told.
   */
  private async showOrHide(dealerId: string, rows: Master[], on: boolean, confirm: boolean, actor: Actor) {
    const ids = rows.map((r) => r.id);
    if (!on && ids.length) {
      const { count } = await this.db.from("store_products").select("master_product_id", { count: "exact", head: true }).eq("dealer_id", dealerId).in("master_product_id", ids).eq("is_active", true);
      if (count) await this.shelf.beforeOffShelf(dealerId, ids, rows[0], confirm, actor);
    }
    await this.show(dealerId, ids, on);
  }

  private async show(dealerId: string, ids: string[], on: boolean) {
    if (!ids.length) return;
    const { error } = await this.db.from("store_products").update({ is_active: on }).eq("dealer_id", dealerId).in("master_product_id", ids);
    if (error) throw new BadRequestException(error.message);
  }

  /** A new product of the shop's own, on sale at once (the admin can still change it or take it off). */
  async create(dealerId: string, input: ShopBakeryProductInput, actor: Actor) {
    await this.checkDetails(input);
    const m = await this.catalog.createMaster(
      { verticalType: "bakery", name: input.name, nameTa: input.nameTa, description: input.description, descriptionTa: input.descriptionTa, categoryId: input.categoryId, foodType: input.foodType, options: input.options, ...sellBy(input.byWeight ?? null, !!input.packet), ownerDealerId: dealerId },
      actor,
    );
    try {
      const keep = await this.apply(dealerId, m.id, input, actor);
      return await this.product(dealerId, keep);
    } catch (e) {
      // Nothing half-built is left behind.
      const rows = await this.rows(m.id).catch(() => [] as Master[]);
      await this.db.from("master_products").delete().in("id", [m.id, ...rows.map((r) => r.id)]);
      throw e;
    }
  }

  /** Save a product of the shop's own whole. */
  async update(dealerId: string, masterId: string, input: ShopBakeryProductInput, actor: Actor) {
    const m = await this.catalog.getMaster(masterId);
    if (m.vertical_type !== "bakery") throw new NotFoundException("Product not found");
    if (!this.own(dealerId, m) || m.is_combo) throw new ForbiddenException("You can change your prices and stock of this product only.");
    await this.checkDetails(input);
    // Details first, so a size added now is born with them.
    await this.catalog.updateMaster(masterId, { name: input.name, nameTa: input.nameTa ?? null, description: input.description ?? null, descriptionTa: input.descriptionTa ?? null, categoryId: input.categoryId, foodType: input.foodType ?? null, options: input.options ?? null });
    const keep = await this.apply(dealerId, masterId, input, actor);
    // By weight or by the piece, set last: giving a product sizes makes it sold by the piece. An older app says nothing: as it is.
    if ((input.byWeight !== undefined || input.packet !== undefined) && !input.sizes.some((s) => s.size)) await this.catalog.updateMaster(keep, sellBy(input.byWeight ?? null, !!input.packet));
    return this.withAccepted(dealerId, keep, input.isActive === false);
  }

  /** The saved product, and after hiding it the orders the shop accepted with it: those still have to be delivered. */
  private async withAccepted(dealerId: string, masterId: string, hidden: boolean) {
    const doc = await this.product(dealerId, masterId);
    if (!hidden) return doc;
    const { accepted } = await this.shelf.openOrders(dealerId, doc.sizes.map((x) => x.id));
    return { ...doc, accepted_orders: accepted.map((o) => o.displayId) };
  }

  /** A product that is not the shop's own, or a combo: prices, eggless extra, ready count, shown or hidden. */
  async setPrices(dealerId: string, masterId: string, input: ShopBakeryPricesInput, actor: Actor) {
    const all = await this.rows(masterId);
    const lead = all.find((r) => r.id === masterId);
    if (!lead || lead.vertical_type !== "bakery") throw new NotFoundException("Product not found");
    await this.mayOpen(dealerId, lead, all);
    const ids = new Set(all.map((r) => r.id));
    for (const s of input.sizes) {
      if (!ids.has(s.id)) throw new BadRequestException("That size is not of this product");
      await this.price(dealerId, s.id, s, actor, input.limit);
    }
    if (input.isActive !== undefined) await this.showOrHide(dealerId, all, input.isActive, !!input.confirmOrders, actor);
    return this.withAccepted(dealerId, masterId, input.isActive === false);
  }
}
