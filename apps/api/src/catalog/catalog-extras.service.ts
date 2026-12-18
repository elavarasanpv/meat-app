import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { CatalogTagInput, CatalogTimingInput, ComboInput } from "@thanjozmart/shared";
import type { ProductSize } from "@thanjozmart/shared";
import { SHOP_REGION_KM, parseSize, shopServes, sizeKg, sizeLabel, tidySizes } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";
import { CatalogService, MASTER_COLS, type DbOptions } from "./catalog.service";

/**
 * What bakery added to the catalogue (migration 0071), kept apart from the
 * grocery code in catalog.service.ts:
 *   • a section opening pincode by pincode (grocery's switch is one case of it);
 *   • timing rules on a category, with an optional row on one product;
 *   • occasions (tags on products);
 *   • a product's sizes (500 g, 1 kg, 250 ml): each size is its own product row, grouped by variant_group;
 *   • combos: products of one shop sold together, live once the admin approves.
 */

type Actor = { id: string };
type Area = "grocery" | "bakery";
const AREA_COL: Record<Area, string> = { grocery: "grocery_on", bakery: "bakery_on" };

type TimingRow = {
  prep_minutes: number | null;
  same_day_until: string | null;
  first_delivery: string | null;
  weight_notice: { above_kg: number; days: number }[] | null;
  qty_notice: { from_qty: number; days: number }[] | null;
  advance_days: number | null;
  bulk_advance_days: number | null;
  sell_from: string | null;
  sell_until: string | null;
  large_above_kg: number | null;
  max_kg: number | null;
  bulk_from_qty: number | null;
  max_qty: number | null;
};
const TIMING_COLS = "prep_minutes, same_day_until, first_delivery, weight_notice, qty_notice, advance_days, bulk_advance_days, sell_from, sell_until, large_above_kg, max_kg, bulk_from_qty, max_qty";
const hm = (t: string | null) => (t ? t.slice(0, 5) : null);
const num = (n: number | string | null) => (n == null ? null : Number(n));

/** Photos on one product: the main one and two more. */
export const MAX_PHOTOS = 3;

function timingOut(r: TimingRow) {
  return {
    prepMinutes: r.prep_minutes,
    sameDayUntil: hm(r.same_day_until),
    firstDelivery: hm(r.first_delivery),
    weightNotice: (r.weight_notice ?? []).map((w) => ({ aboveKg: Number(w.above_kg), days: Number(w.days) })),
    qtyNotice: (r.qty_notice ?? []).map((q) => ({ fromQty: Number(q.from_qty), days: Number(q.days) })),
    advanceDays: r.advance_days,
    bulkAdvanceDays: r.bulk_advance_days,
    sellFrom: hm(r.sell_from),
    sellUntil: hm(r.sell_until),
    largeAboveKg: num(r.large_above_kg),
    maxKg: num(r.max_kg),
    bulkFromQty: r.bulk_from_qty,
    maxQty: r.max_qty,
  };
}

function timingIn(t: CatalogTimingInput): TimingRow {
  const weight = [...(t.weightNotice ?? [])].sort((a, b) => a.aboveKg - b.aboveKg);
  const qty = [...(t.qtyNotice ?? [])].sort((a, b) => a.fromQty - b.fromQty);
  return {
    prep_minutes: t.prepMinutes ?? null,
    same_day_until: t.sameDayUntil ?? null,
    first_delivery: t.firstDelivery ?? null,
    weight_notice: weight.length ? weight.map((w) => ({ above_kg: w.aboveKg, days: w.days })) : null,
    qty_notice: qty.length ? qty.map((q) => ({ from_qty: q.fromQty, days: q.days })) : null,
    advance_days: t.advanceDays ?? null,
    bulk_advance_days: t.bulkAdvanceDays ?? null,
    sell_from: t.sellFrom ?? null,
    sell_until: t.sellUntil ?? null,
    large_above_kg: t.largeAboveKg ?? null,
    max_kg: t.maxKg ?? null,
    bulk_from_qty: t.bulkFromQty ?? null,
    max_qty: t.maxQty ?? null,
  };
}

/** What tells two sizes of one product apart: the tidy label ("500 g"), or the text as typed when it is not a size. */
const sizeKey = (packSize: string | null) => {
  const s = parseSize(packSize);
  return s ? sizeLabel(s) : (packSize ?? "").trim().toLowerCase();
};

@Injectable()
export class CatalogExtrasService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly catalog: CatalogService,
  ) {}
  private get db() {
    return this.supabase.admin;
  }

  // ───────────────────────────── areas ─────────────────────────────
  /**
   * A section opens area by area: every delivery pincode with its own switch
   * and how many live shops of the section deliver there, counted with the
   * pincode's map centre. Grocery is on everywhere until switched off; bakery
   * is off everywhere until switched on.
   */
  async areas(vertical: Area) {
    const col = AREA_COL[vertical];
    const [pins, shops] = await Promise.all([
      this.db.from("zone_pincodes").select("*, zones(name, is_active)").order("pincode"),
      this.db.from("dealers").select("lat, lng, dealer_pincodes(pincode)").eq("store_type", vertical).eq("is_active", true),
    ]);
    if (pins.error) throw pins.error;
    if (shops.error) throw shops.error;
    // Customers who asked for this section in a pincode with no shop yet (none before the 0082 database update).
    const { data: asks } = await this.db.from("area_requests").select("pincode").eq("vertical", vertical);
    const wanted = new Map<string, number>();
    for (const r of asks ?? []) wanted.set(r.pincode as string, (wanted.get(r.pincode as string) ?? 0) + 1);
    const live = (shops.data ?? []).map((d) => ({ lat: d.lat as number | null, lng: d.lng as number | null, pincodes: ((d.dealer_pincodes as { pincode: string }[] | null) ?? []).map((x) => x.pincode) }));
    return (pins.data ?? [])
      .filter((z) => (z.zones as unknown as { is_active: boolean } | null)?.is_active !== false)
      .map((z) => {
        const on = !!(z as Record<string, unknown>)[col];
        return {
          pincode: z.pincode as string,
          area: z.area as string | null,
          zone: (z.zones as unknown as { name: string } | null)?.name ?? null,
          on,
          // The name the admin build before bakery reads.
          ...(vertical === "grocery" ? { groceryOn: on } : {}),
          shops: live.filter((s) => shopServes(s, { pincode: z.pincode, lat: z.lat, lng: z.lng }, SHOP_REGION_KM)).length,
          wanted: wanted.get(z.pincode as string) ?? 0,
        };
      });
  }

  async setArea(vertical: Area, pincode: string, on: boolean) {
    const { data, error } = await this.db.from("zone_pincodes").update({ [AREA_COL[vertical]]: on }).eq("pincode", pincode).select("pincode");
    if (error) throw new BadRequestException(error.message);
    if (!data?.length) throw new NotFoundException("We do not deliver to this pincode");
    return { pincode, on, ...(vertical === "grocery" ? { groceryOn: on } : {}) };
  }

  // ───────────────────────────── timing ─────────────────────────────
  /** The timing rules of every category of a section, by category id. */
  async categoryTimings(vertical: string) {
    const { data: cats, error } = await this.db.from("catalog_categories").select("id").eq("vertical_type", vertical);
    if (error) throw error;
    const ids = (cats ?? []).map((c) => c.id as string);
    if (!ids.length) return {};
    const { data, error: e2 } = await this.db.from("catalog_timing").select(`category_id, ${TIMING_COLS}`).in("category_id", ids);
    if (e2) throw e2;
    return Object.fromEntries((data ?? []).map((r) => [r.category_id as string, timingOut(r as unknown as TimingRow)]));
  }

  /** Save a category's rules whole: a value left empty is "no rule". All empty removes the row. */
  async setCategoryTiming(categoryId: string, input: CatalogTimingInput, actor: Actor) {
    const { data: cat } = await this.db.from("catalog_categories").select("id").eq("id", categoryId).maybeSingle();
    if (!cat) throw new NotFoundException("Category not found");
    const row = timingIn(input);
    if (Object.values(row).every((v) => v == null)) {
      await this.db.from("catalog_timing").delete().eq("category_id", categoryId);
      return null;
    }
    const { data, error } = await this.db.from("catalog_timing").upsert({ category_id: categoryId, ...row, updated_by: actor.id }, { onConflict: "category_id" }).select(TIMING_COLS).single();
    if (error) throw new BadRequestException(error.message);
    return timingOut(data as unknown as TimingRow);
  }

  /** A product's own rules (empty value = same as its category) and what its category says. */
  async productTiming(masterId: string) {
    const m = await this.catalog.getMaster(masterId);
    const [{ data: own }, cat] = await Promise.all([
      this.db.from("catalog_timing").select(TIMING_COLS).eq("master_product_id", masterId).maybeSingle(),
      m.category_id ? this.db.from("catalog_timing").select(TIMING_COLS).eq("category_id", m.category_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    return { own: own ? timingOut(own as unknown as TimingRow) : null, category: cat.data ? timingOut(cat.data as unknown as TimingRow) : null };
  }

  /** Save a product's own rules; every weight of one cake gets the same. All empty = follow the category again. */
  async setProductTiming(masterId: string, input: CatalogTimingInput, actor: Actor) {
    const ids = await this.groupIds(masterId);
    const row = timingIn(input);
    if (Object.values(row).every((v) => v == null)) {
      await this.db.from("catalog_timing").delete().in("master_product_id", ids);
    } else {
      const { error } = await this.db.from("catalog_timing").upsert(ids.map((id) => ({ master_product_id: id, ...row, updated_by: actor.id })), { onConflict: "master_product_id" });
      if (error) throw new BadRequestException(error.message);
    }
    return this.productTiming(masterId);
  }

  // ───────────────────────────── tiles: occasions, tastes, home shelves ─────────────────────────────
  async tags(vertical: string) {
    const cols = "id, vertical_type, kind, category_id, name, name_ta, search_words, image_path, sort, is_active";
    // Festival cards (0084) add their day, first day and colour; before that update the plain list.
    type Tile = { id: string; vertical_type: string; kind: string; category_id: string | null; name: string; name_ta: string | null; search_words: string | null; image_path: string | null; sort: number; is_active: boolean; festival_day?: string | null; show_from?: string | null; theme?: string | null; design?: string | null };
    type Res = { data: Tile[] | null; error: { message: string } | null };
    const read = async (c: string) => (await this.db.from("catalog_tags").select(c).eq("vertical_type", vertical).order("sort").order("name")) as unknown as Res;
    // Newest first: with the festival's drawing (0085), with festival cards (0084), the plain tiles.
    let { data, error } = await read(`${cols}, festival_day, show_from, theme, design`);
    if (error) ({ data, error } = await read(`${cols}, festival_day, show_from, theme`));
    if (error) ({ data, error } = await read(cols));
    if (error) throw error;
    const ids = (data ?? []).map((t) => t.id);
    const used: Record<string, number> = {};
    if (ids.length) {
      // A product sold in three sizes is three rows: count it once.
      const { data: links } = await this.db.from("master_product_tags").select("tag_id, product:master_products(id, variant_group)").in("tag_id", ids);
      const seen = new Set<string>();
      for (const l of (links ?? []) as unknown as { tag_id: string; product: { id: string; variant_group: string | null } | null }[]) {
        const key = `${l.tag_id}:${l.product?.variant_group ?? l.product?.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        used[l.tag_id] = (used[l.tag_id] ?? 0) + 1;
      }
    }
    // What shops put on festival cards themselves.
    const picks: Record<string, number> = {};
    const fest = (data ?? []).filter((t) => t.kind === "festival").map((t) => t.id as string);
    if (fest.length) {
      const { data: rows } = await this.db.from("shop_festival_products").select("tag_id").in("tag_id", fest);
      for (const r of rows ?? []) picks[r.tag_id as string] = (picks[r.tag_id as string] ?? 0) + 1;
    }
    return (data ?? []).map((t) => ({ ...t, products: used[t.id as string] ?? 0, shop_picks: picks[t.id as string] ?? 0 }));
  }

  async createTag(input: CatalogTagInput) {
    const kind = input.kind ?? "occasion";
    if (kind === "taste" && !input.categoryId) throw new BadRequestException("Pick the category this flavour belongs to");
    if (kind === "festival") festivalDates(input.festivalDay, input.showFrom);
    // One tile per name: "Chocolate", "chocolate" and "Choco late" are the same flavour.
    let same = this.db.from("catalog_tags").select("name").eq("vertical_type", input.verticalType).eq("kind", kind);
    if (kind === "taste") same = same.eq("category_id", input.categoryId!);
    const { data: have } = await same;
    const twin = (have ?? []).find((t) => tagKey(t.name as string) === tagKey(input.name));
    if (twin) throw new ConflictException(`"${twin.name}" is already on the list`);
    input = { ...input, name: tidyTagName(input.name) };
    const row = {
      vertical_type: input.verticalType, kind, category_id: kind === "taste" ? input.categoryId : null, search_words: input.searchWords || null, name: input.name, name_ta: input.nameTa ?? null, sort: input.sort ?? 0, is_active: input.isActive ?? true,
      ...(kind === "festival" ? { festival_day: input.festivalDay, show_from: input.showFrom ?? null, theme: input.theme ?? null } : {}),
    };
    const add = (r: Record<string, unknown>) => this.db.from("catalog_tags").insert(r).select().single();
    let { data, error } = await (kind === "festival" && input.design ? add({ ...row, design: input.design }) : add(row));
    // Before the 0085 database update a card has no drawing of its own: it is told by its name.
    if (error && noDesignColumn(error)) ({ data, error } = await add(row));
    if (error) throw error.code === "23505" ? new ConflictException(`"${input.name}" is already on the list`) : new BadRequestException(error.message);
    return data;
  }

  async updateTag(id: string, input: Partial<CatalogTagInput>) {
    const patch: Record<string, unknown> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.nameTa !== undefined) patch.name_ta = input.nameTa;
    if (input.sort !== undefined) patch.sort = input.sort;
    if (input.isActive !== undefined) patch.is_active = input.isActive;
    if (input.categoryId) patch.category_id = input.categoryId;   // moving a flavour to another category; never emptied
    if (input.searchWords !== undefined) patch.search_words = input.searchWords || null;
    if (input.festivalDay !== undefined || input.showFrom !== undefined || input.theme !== undefined) {
      const { data: cur } = await this.db.from("catalog_tags").select("kind, festival_day, show_from").eq("id", id).maybeSingle();
      if (cur?.kind === "festival") {
        const day = input.festivalDay !== undefined ? input.festivalDay : (cur.festival_day as string | null);
        const from = input.showFrom !== undefined ? input.showFrom : (cur.show_from as string | null);
        festivalDates(day, from);
        if (input.festivalDay !== undefined) patch.festival_day = input.festivalDay;
        if (input.showFrom !== undefined) patch.show_from = input.showFrom;
        if (input.theme !== undefined) patch.theme = input.theme;
      }
    }
    const change = (p: Record<string, unknown>) => this.db.from("catalog_tags").update(p).eq("id", id).select().maybeSingle();
    let { data, error } = await change(input.design !== undefined ? { ...patch, design: input.design } : patch);
    if (error && noDesignColumn(error) && Object.keys(patch).length) ({ data, error } = await change(patch));
    if (error) throw error.code === "23505" ? new ConflictException(`"${input.name}" is already on the list`) : new BadRequestException(error.message);
    if (!data) throw new NotFoundException("Not found: it may have been removed");
    return data;
  }

  /** Remove an occasion; it comes off every product that carried it. Switching it off keeps it for next season. */
  async deleteTag(id: string, images: { remove(p: string | null | undefined): Promise<void> }) {
    const { data: row } = await this.db.from("catalog_tags").select("image_path").eq("id", id).maybeSingle();
    if (!row) throw new NotFoundException("Occasion not found");
    const { error } = await this.db.from("catalog_tags").delete().eq("id", id);
    if (error) throw new BadRequestException(error.message);
    if (row.image_path) await images.remove(row.image_path as string);
    return { id };
  }

  async setTagImage(id: string, stored: { path: string } | null, images: { remove(p: string | null | undefined): Promise<void> }) {
    const { data: row } = await this.db.from("catalog_tags").select("image_path").eq("id", id).maybeSingle();
    if (!row) throw new NotFoundException("Occasion not found");
    const { error } = await this.db.from("catalog_tags").update({ image_path: stored?.path ?? null }).eq("id", id);
    if (error) throw new BadRequestException(error.message);
    if (row.image_path && row.image_path !== stored?.path) await images.remove(row.image_path as string);
    return { id, image_path: stored?.path ?? null };
  }

  // ───────────────────────────── photos ─────────────────────────────
  /**
   * A product has up to three photos. The first is the main one (image_path,
   * what lists and the cart show); the others are in more_images. Every weight
   * of one cake shows the same photos.
   */
  private async photosOf(masterId: string) {
    const { data: row } = await this.db.from("master_products").select("*").eq("id", masterId).maybeSingle();
    if (!row) throw new NotFoundException("Product not found");
    const photos = [row.image_path as string | null, ...((row.more_images as string[] | null) ?? [])].filter((p): p is string => !!p);
    return { row, photos };
  }

  private async savePhotos(row: { id: string; variant_group: string | null }, photos: string[]) {
    const upd = this.db.from("master_products").update({ image_path: photos[0] ?? null, more_images: photos.slice(1) });
    const { error } = await (row.variant_group ? upd.eq("variant_group", row.variant_group) : upd.eq("id", row.id));
    if (error) throw new BadRequestException(error.message);
    return { id: row.id, photos };
  }

  /** How many photos the product has now: checked before a new file is stored. */
  async photoCount(masterId: string) {
    return (await this.photosOf(masterId)).photos.length;
  }

  async addPhoto(masterId: string, stored: { path: string }, images: { remove(p: string | null | undefined): Promise<void> }) {
    const { row, photos } = await this.photosOf(masterId);
    if (photos.length >= MAX_PHOTOS) {
      await images.remove(stored.path);
      throw new BadRequestException(`A product can have up to ${MAX_PHOTOS} photos. Remove one first.`);
    }
    return this.savePhotos(row as { id: string; variant_group: string | null }, [...photos, stored.path]);
  }

  /** Remove the photo at this place (0 = the main one; the next becomes main). A bakery product keeps at least one; a combo need not (it then shows the photos of its items). */
  async removePhoto(masterId: string, index: number, images: { remove(p: string | null | undefined): Promise<void> }) {
    const { row, photos } = await this.photosOf(masterId);
    if (!(index >= 0 && index < photos.length)) throw new NotFoundException("Photo not found");
    if (photos.length === 1 && row.vertical_type === "bakery" && !row.is_combo) throw new BadRequestException("A product needs at least one photo. Add another before removing this one.");
    const gone = photos[index];
    const out = await this.savePhotos(row as { id: string; variant_group: string | null }, photos.filter((_, i) => i !== index));
    await images.remove(gone);
    return out;
  }

  /**
   * Put a new photo in the place of the one at this index (0 = the main one),
   * and drop the old file. The way to change a product's only photo, since a
   * bakery product may not be left without one.
   */
  async replacePhoto(masterId: string, index: number, stored: { path: string }, images: { remove(p: string | null | undefined): Promise<void> }) {
    const { row, photos } = await this.photosOf(masterId);
    if (!(index >= 0 && index < photos.length)) {
      await images.remove(stored.path);
      throw new NotFoundException("Photo not found");
    }
    const gone = photos[index];
    const out = await this.savePhotos(row as { id: string; variant_group: string | null }, photos.map((p, i) => (i === index ? stored.path : p)));
    if (gone !== stored.path) await images.remove(gone);
    return out;
  }

  /** Make the photo at this place the main one. */
  async mainPhoto(masterId: string, index: number) {
    const { row, photos } = await this.photosOf(masterId);
    if (!(index >= 0 && index < photos.length)) throw new NotFoundException("Photo not found");
    return this.savePhotos(row as { id: string; variant_group: string | null }, [photos[index], ...photos.filter((_, i) => i !== index)]);
  }

  /**
   * A category that has flavours (Cakes: Chocolate, Red Velvet ...) asks for
   * the flavour of every product in it, so the customer can find any of them
   * from the flavour tiles.
   */
  async requireFlavour(categoryId: string | null | undefined, tagIds: string[]) {
    if (!categoryId) return;
    const { data } = await this.db.from("catalog_tags").select("id").eq("kind", "taste").eq("category_id", categoryId);
    const flavours = (data ?? []).map((r) => r.id as string);
    if (flavours.length && !tagIds.some((t) => flavours.includes(t))) throw new BadRequestException("Pick the flavour of this product. Its category is browsed by flavour.");
  }

  /** The same check when a product's category or tiles are changed. A combo has no flavour of its own. */
  async requireFlavourFor(masterId: string, categoryId: string | null | undefined, tagIds: string[] | undefined) {
    const m = await this.catalog.getMaster(masterId);
    if (m.is_combo) return;
    const tags = tagIds ?? ((await this.db.from("master_product_tags").select("tag_id").eq("master_product_id", masterId)).data ?? []).map((r) => r.tag_id as string);
    await this.requireFlavour(categoryId === undefined ? m.category_id : categoryId, tags);
  }

  /** Put these tiles (flavour, occasions, shelves; and only these) on a product; every size of it gets the same. */
  async setProductTags(masterId: string, tagIds: string[]) {
    const ids = await this.groupIds(masterId);
    const want = [...new Set(tagIds)];
    const { error } = await this.db.from("master_product_tags").delete().in("master_product_id", ids);
    if (error) throw new BadRequestException(error.message);
    if (want.length) {
      const { error: e2 } = await this.db.from("master_product_tags").insert(ids.flatMap((m) => want.map((t) => ({ master_product_id: m, tag_id: t }))));
      if (e2) throw new BadRequestException(e2.code === "23503" ? "One of those flavours or occasions no longer exists" : e2.message);
    }
    return { tagIds: want };
  }

  /** This product and, when it is sold in several sizes, every other size of it. */
  private async groupIds(masterId: string): Promise<string[]> {
    const m = await this.catalog.getMaster(masterId);
    if (!m.variant_group) return [m.id];
    const { data } = await this.db.from("master_products").select("id").eq("variant_group", m.variant_group);
    return (data ?? []).map((r) => r.id as string);
  }

  // ───────────────────────────── sizes ─────────────────────────────
  /**
   * The sizes a product is sold in: 500 g and 1 kg of a cake, 250 ml and 500 ml
   * of a juice, 100 g and 200 g of chips. Each size is its own product row (so
   * each has its own price at the shop), all carrying the same variant_group so
   * the customer sees one product with a size picker. The size is the row's
   * pack_size ("500 g"); weight_kg is filled only for g and kg, which is what
   * the notice and large-order rules read.
   *
   * No size at all = sold by the piece, one row. A size taken off is deleted
   * when no shop sells it, else switched off (its price and past orders stay).
   * Returns the ids of the sizes on sale now.
   */
  async setSizes(masterId: string, sizes: ProductSize[]) {
    const row = await this.catalog.getMaster(masterId);
    if (row.is_combo) throw new BadRequestException("A combo has no sizes");
    const want = tidySizes(sizes);
    const { data: sibRows } = row.variant_group ? await this.db.from("master_products").select(MASTER_COLS).eq("variant_group", row.variant_group) : { data: [row] };
    const sibs = (sibRows ?? []) as unknown as (typeof row)[];
    if (!want.length) {
      if (sibs.filter((x) => x.is_active && x.id !== row.id).length) throw new BadRequestException("Keep at least one size, or remove the other sizes first");
      const { error } = await this.db.from("master_products").update({ variant_group: null, weight_kg: null, pack_size: null }).eq("id", row.id);
      if (error) throw new BadRequestException(error.message);
      return [row.id];
    }
    const group = row.variant_group ?? randomUUID();
    const cols = (s: ProductSize) => ({ variant_group: group, weight_kg: sizeKg(s), pack_size: sizeLabel(s), unit: "piece", min_qty: 1, qty_step: 1 });
    const have = new Map(sibs.filter((x) => x.pack_size && (x.variant_group || x.id !== row.id || parseSize(x.pack_size))).map((x) => [sizeKey(x.pack_size), x]));
    const missing = want.filter((s) => !have.has(sizeLabel(s)));
    // A product that had no size yet becomes the first new one.
    if (![...have.values()].some((x) => x.id === row.id)) {
      const s = missing.shift() ?? want[0];
      const { error } = await this.db.from("master_products").update(cols(s)).eq("id", row.id);
      if (error) throw new BadRequestException(error.message);
      have.set(sizeLabel(s), { ...row, pack_size: sizeLabel(s) });
    }
    if (missing.length) {
      const { data: made, error } = await this.db
        .from("master_products")
        .insert(
          missing.map((s) => ({
            vertical_type: row.vertical_type,
            category_id: row.category_id,
            name: row.name,
            name_ta: row.name_ta,
            brand: row.brand,
            image_path: row.image_path,
            more_images: (row as unknown as { more_images: string[] | null }).more_images ?? [],
            card_bg: (row as unknown as { card_bg: string }).card_bg,
            description: (row as unknown as { description: string | null }).description,
            description_ta: (row as unknown as { description_ta: string | null }).description_ta,
            scope: row.scope,
            status: row.status,
            owner_dealer_id: row.owner_dealer_id,
            reviewed_by: row.reviewed_by,
            reviewed_at: row.reviewed_at,
            options: row.options,
            food_type: row.food_type,
            ...cols(s),
          })),
        )
        .select("id");
      if (error) throw new BadRequestException(error.message);
      // The new sizes carry the same occasions and the same own timing as the product.
      const newIds = (made ?? []).map((r) => r.id as string);
      const [{ data: tg }, { data: tm }] = await Promise.all([
        this.db.from("master_product_tags").select("tag_id").eq("master_product_id", row.id),
        this.db.from("catalog_timing").select(TIMING_COLS).eq("master_product_id", row.id).maybeSingle(),
      ]);
      if (tg?.length) await this.db.from("master_product_tags").insert(newIds.flatMap((m) => tg.map((t) => ({ master_product_id: m, tag_id: t.tag_id }))));
      if (tm) await this.db.from("catalog_timing").insert(newIds.map((m) => ({ master_product_id: m, ...(tm as unknown as TimingRow) })));
    }
    const wanted = new Map(want.map((s) => [sizeLabel(s), s]));
    for (const [key, x] of have) {
      const s = wanted.get(key);
      if (s) {
        // Back on sale, and written the tidy way ("0.5 kg" → "500 g").
        if (!x.is_active || x.pack_size !== sizeLabel(s) || x.variant_group !== group) await this.db.from("master_products").update({ is_active: true, ...cols(s) }).eq("id", x.id);
        continue;
      }
      const { count } = await this.db.from("store_products").select("master_product_id", { count: "exact", head: true }).eq("master_product_id", x.id);
      const gone = !count && !(await this.db.from("master_products").delete().eq("id", x.id)).error;
      if (!gone) await this.db.from("master_products").update({ is_active: false }).eq("id", x.id);
    }
    const { data: now } = await this.db.from("master_products").select("id").eq("variant_group", group).eq("is_active", true);
    return (now ?? []).map((r) => r.id as string);
  }

  // ───────────────────────────── combos ─────────────────────────────
  /** The parts must be this shop's own sellable products of the same section, and not combos themselves. */
  private async checkParts(dealerId: string, vertical: string, parts: { masterProductId: string; qty: number }[]) {
    const ids = parts.map((p) => p.masterProductId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException("The same product is in the combo twice. Raise its quantity instead.");
    const [{ data: ms }, { data: sp }] = await Promise.all([
      this.db.from("master_products").select(MASTER_COLS).in("id", ids),
      this.db.from("store_products").select("master_product_id").eq("dealer_id", dealerId).eq("is_active", true).in("master_product_id", ids),
    ]);
    const masters = (ms ?? []) as unknown as Awaited<ReturnType<CatalogService["getMaster"]>>[];
    const listed = new Set((sp ?? []).map((l) => l.master_product_id as string));
    for (const id of ids) {
      const m = masters.find((x) => x.id === id);
      if (!m || !m.is_active || m.status === "rejected" || m.vertical_type !== vertical) throw new BadRequestException("One of the products is not available");
      if (m.is_combo) throw new BadRequestException(`"${m.name}" is a combo. A combo cannot hold another combo.`);
      if (!listed.has(id)) throw new BadRequestException(`This shop does not sell "${m.name}${m.pack_size ? ` ${m.pack_size}` : ""}". Add it to the shop first.`);
    }
    const cakes = masters.filter((m) => m.options);
    if (cakes.length > 1) throw new BadRequestException("A combo can hold one product with choices (one cake)");
    return masters;
  }

  /**
   * Build a combo for a shop: its own product row (is_combo), its parts, and
   * its price at the shop. It is on sale at once (the admin can take it off
   * sale), and shows only while every part is in stock. The cake inside lends the combo its choices (flavour, egg
   * or eggless, message).
   */
  async createCombo(dealerId: string, input: ComboInput, actor: Actor) {
    const { data: shop } = await this.db.from("dealers").select("store_type").eq("id", dealerId).maybeSingle();
    if (!shop) throw new NotFoundException("Shop not found");
    const vertical = shop.store_type as string;
    const masters = await this.checkParts(dealerId, vertical, input.parts);
    const options = (masters.find((m) => m.options)?.options ?? null) as DbOptions | null;
    const marks = masters.map((m) => m.food_type);
    const foodType = input.foodType !== undefined ? input.foodType : marks.includes("nonveg") ? "nonveg" : marks.every((x) => x === "veg") ? "veg" : null;
    const { data: m, error } = await this.db
      .from("master_products")
      .insert({
        vertical_type: vertical,
        category_id: input.categoryId ?? null,
        name: input.name,
        name_ta: input.nameTa ?? null,
        description: input.description ?? null,
        description_ta: input.descriptionTa ?? null,
        unit: "piece",
        min_qty: 1,
        qty_step: 1,
        is_combo: true,
        options,
        food_type: foodType,
        scope: "store",
        status: "approved",
        owner_dealer_id: dealerId,
      })
      .select("id")
      .single();
    if (error) throw new BadRequestException(error.message);
    try {
      const { error: e2 } = await this.db.from("combo_items").insert(input.parts.map((p) => ({ combo_id: m.id, part_id: p.masterProductId, qty: p.qty })));
      if (e2) throw new BadRequestException(e2.message);
      await this.catalog.listProduct(dealerId, { masterProductId: m.id, shopPrice: input.shopPrice, sellingPrice: input.sellingPrice, priceMode: input.sellingPrice != null && input.sellingPrice !== input.shopPrice ? "custom" : "same", egglessExtra: options?.egg === "both" ? (input.egglessExtra ?? null) : null }, actor);
      if (input.tagIds?.length) await this.setProductTags(m.id, input.tagIds);
    } catch (e) {
      // Nothing half-built is left behind.
      await this.db.from("master_products").delete().eq("id", m.id);
      throw e;
    }
    return this.catalog.getMaster(m.id);
  }

  /** Change what a combo holds. Its choices follow the cake now inside it. */
  async setComboParts(comboId: string, parts: { masterProductId: string; qty: number }[]) {
    const combo = await this.catalog.getMaster(comboId);
    if (!combo.is_combo || !combo.owner_dealer_id) throw new BadRequestException("That product is not a combo");
    const masters = await this.checkParts(combo.owner_dealer_id, combo.vertical_type, parts);
    const { error } = await this.db.from("combo_items").delete().eq("combo_id", comboId);
    if (error) throw new BadRequestException(error.message);
    const { error: e2 } = await this.db.from("combo_items").insert(parts.map((p) => ({ combo_id: comboId, part_id: p.masterProductId, qty: p.qty })));
    if (e2) throw new BadRequestException(e2.message);
    const marks = masters.map((m) => m.food_type);
    await this.db
      .from("master_products")
      .update({ options: masters.find((m) => m.options)?.options ?? null, food_type: marks.includes("nonveg") ? "nonveg" : marks.every((x) => x === "veg") ? "veg" : null })
      .eq("id", comboId);
    return this.catalog.getMaster(comboId);
  }

  /** Change a combo's name (and the category it is also shown under) and what it holds. Its price is its listing's. */
  async updateCombo(comboId: string, input: { name: string; nameTa?: string | null; categoryId?: string | null; parts: { masterProductId: string; qty: number }[] }) {
    const combo = await this.catalog.getMaster(comboId);
    if (!combo.is_combo || !combo.owner_dealer_id) throw new BadRequestException("That product is not a combo");
    await this.setComboParts(comboId, input.parts);
    const { error } = await this.db
      .from("master_products")
      .update({ name: input.name, ...(input.nameTa !== undefined ? { name_ta: input.nameTa || null } : {}), ...(input.categoryId !== undefined ? { category_id: input.categoryId } : {}) })
      .eq("id", comboId);
    if (error) throw new BadRequestException(error.message);
    return this.catalog.getMaster(comboId);
  }
}

/** How two tile names are compared: case, spaces and marks do not count ("White-Forest" = "white forest"). */
/** The database has no `design` column yet (before 0085). */
const noDesignColumn = (e: { message?: string; code?: string }) => e.code === "PGRST204" || e.code === "42703" || /design/.test(e.message ?? "");

/** A festival card needs its day, and its first day can't be after it. */
function festivalDates(day: string | null | undefined, from: string | null | undefined) {
  if (!day) throw new BadRequestException("Pick the festival's day");
  if (from && from > day) throw new BadRequestException("It can't start showing after the festival's day");
}

export const tagKey = (name: string) => name.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "");
/** A tile name as saved: single spaces, each English word starting with a capital ("white forest" → "White Forest"). */
export const tidyTagName = (name: string) =>
  name
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(^|\s)([a-z])/g, (_, sp: string, ch: string) => sp + ch.toUpperCase());
