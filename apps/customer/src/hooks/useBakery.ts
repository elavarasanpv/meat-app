import { festivalToday } from "@/lib/festivals";
import { useEffect, useMemo } from "react";
import { AppState } from "react-native";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { parseSize, sizeOrder } from "@thanjozmart/shared";
import { api } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { useAddresses, useSelectedAddress } from "@/hooks/useOrders";
import type { GroceryItem } from "@/hooks/useGrocery";
import { useCart, type CartItem } from "@/store/cart";
import { useAuth } from "@/store/auth";
import { usePickedSlot } from "@/store/slot";

/**
 * Bakery section. Like grocery it is empty/false until the admin switches the
 * section on, and on for the customer's pincode: the database lookups key on
 * those switches, so the app needs no new build to go live. The customer sees
 * the shops: every product is listed once for each bakery that sells it, with
 * that bakery's name and price, and a line in the cart is bought from the
 * bakery it was picked at.
 */

/**
 * A shop's listing of a product: "<product>_<shop>". It is what tells the same
 * cake at two bakeries apart, in lists, in the address of its page and in the
 * cart. The product's own id when no shop is known (an older server).
 */
export const listingId = (master: string, dealer?: string | null) => (dealer ? `${master}_${dealer}` : master);
/** The product of a listing. */
export const masterOf = (listing: string) => listing.split("_")[0];

/** Is bakery open at the chosen address? Re-checked each minute and when the app comes back. */
export function useBakeryArea(): { live: boolean; settled: boolean } {
  const addresses = useAddresses();
  const pincode = useSelectedAddress()?.pincode ?? null;
  const q = useQuery({
    queryKey: ["verticals", "bakery", pincode],
    enabled: !addresses.isLoading,
    staleTime: 60_000,
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("section_area_on", { p_vertical: "bakery", p_pincode: pincode });
      if (error) {
        // An older database with no such lookup: bakery stays hidden.
        if (error.code === "PGRST202" || error.code === "42883") return false;
        // Anything else (no network yet, sign-in still settling just after login) is a failed look-up, not "no bakery here":
        // throw so it is retried, instead of hiding bakery until the next poll a minute later.
        throw error;
      }
      return data === true;
    },
  });
  const { refetch } = q;
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => st === "active" && void refetch());
    return () => sub.remove();
  }, [refetch]);
  return { live: q.data === true, settled: q.isSuccess && !q.isPlaceholderData };
}

/** extra_minutes: time the choice adds to the making; extra_price: rupees it adds to each one. The first choice of a group is the standard one. */
export type Choice = { name: string; name_ta?: string | null; extra_minutes?: number | null; extra_price?: number | null };
export type ChoiceGroup = { name: string; name_ta?: string | null; choices: Choice[] };
export type BakeryOptions = { groups?: ChoiceGroup[]; egg?: "egg" | "eggless" | "both" | null; message_max?: number | null } | null;

/** One size of one product, as one bakery near the address sells it. */
export type BakeryItem = GroceryItem & {
  /** This listing (listingId): use it, not master_product_id, to tell rows apart. */
  id: string;
  /** The bakery that sells it (null on an older server, where the server picks the shop). */
  dealer_id: string | null;
  dealer_name: string | null;
  /** The sizes of one product share this; null for a product sold in one size. */
  variant_group: string | null;
  weight_kg: number | null;
  options: BakeryOptions;
  food_type: "veg" | "nonveg" | "egg" | null;
  is_combo: boolean;
  tag_ids: string[] | null;
  combo_parts: { master_product_id: string; name: string; name_ta: string | null; pack_size: string | null; qty: number }[] | null;
  /** Added to each one when the customer picks eggless (a product made both ways). */
  eggless_extra: number | null;
  /** The lower price of each one from `bulk_from_qty` pieces. */
  bulk_price: number | null;
  prep_minutes: number | null;
  same_day_until: string | null;
  first_delivery: string | null;
  sell_from: string | null;
  sell_until: string | null;
  advance_days: number | null;
  large_above_kg: number | null;
  max_kg: number | null;
  bulk_from_qty: number | null;
  max_qty: number | null;
  /** Notice by weight ("above 2 kg: 1 day") and by quantity ("from 25: 1 day"). */
  weight_notice: { above_kg: number; days: number }[] | null;
  qty_notice: { from_qty: number; days: number }[] | null;
  more_images: string[] | null;
  /** Pieces of this size ready on a bakery's shelf today (missing on an older server). */
  ready_qty?: number | null;
  /** Sold in a limited number per day: how many are left today. null = not limited (missing on an older server). */
  stock_left?: number | null;
  /** Sold out for today, it can be ordered from the next batch. */
  stock_later?: boolean | null;
};

const numOrNull = (v: unknown) => (v == null ? null : Number(v));

/** Everything a customer at this address can buy from the bakeries, bakery by bakery (empty while the section is off). */
export function useBakeryCatalog(pincode?: string) {
  const a = useSelectedAddress();
  const pin = a && a.pincode === pincode ? { lat: a.lat, lng: a.lng } : { lat: null, lng: null };
  return useQuery({
    queryKey: ["bakery", "catalog", pincode ?? "none", pin.lat, pin.lng],
    enabled: !!pincode,
    staleTime: 60_000,
    queryFn: async () => {
      const args = { p_vertical: "bakery", p_pincode: pincode, p_lat: pin.lat, p_lng: pin.lng };
      let { data, error } = await supabase.rpc("section_shop_catalog", args);
      // A server from before shops were shown: the list without them, and the server picks the shop.
      if (error) ({ data, error } = await supabase.rpc("section_catalog", args));
      if (error) throw error;
      const rows = (data as BakeryItem[]).map((r) => ({
        ...r,
        id: listingId(r.master_product_id, r.dealer_id),
        dealer_id: r.dealer_id ?? null,
        dealer_name: r.dealer_name ?? null,
        // The sizes of a product are grouped within the bakery that sells them.
        variant_group: r.variant_group && r.dealer_id ? `${r.variant_group}_${r.dealer_id}` : r.variant_group,
        selling_price: Number(r.selling_price),
        mrp: numOrNull(r.mrp),
        min_qty: Number(r.min_qty),
        qty_step: Number(r.qty_step),
        shops: Number(r.shops),
        weight_kg: numOrNull(r.weight_kg),
        eggless_extra: numOrNull(r.eggless_extra),
        bulk_price: numOrNull(r.bulk_price),
        large_above_kg: numOrNull(r.large_above_kg),
        max_kg: numOrNull(r.max_kg),
        stock_left: numOrNull(r.stock_left),
        stock_later: !!r.stock_later,
      }));
      // One cake, one look: a size with no photo of its own shows the photos of another size of the
      // same product at the same bakery (a list that shows only that size would otherwise show a letter).
      const groupPhotos = new Map<string, { image_path: string; more_images: string[] | null }>();
      for (const r of rows) if (r.variant_group && r.image_path && !groupPhotos.has(r.variant_group)) groupPhotos.set(r.variant_group, { image_path: r.image_path, more_images: r.more_images });
      return rows.map((r) => (r.image_path || !r.variant_group || !groupPhotos.has(r.variant_group) ? r : { ...r, ...groupPhotos.get(r.variant_group)! }));
    },
  });
}

/** A bakery serving the address, open or not, in the order the admin set for the pincode (then the nearest first). */
export type BakeryShop = {
  dealer_id: string;
  name: string;
  cover_path: string | null;
  about: string | null;
  open: boolean;
  /** When a shop that closed for a while opens again. */
  opens_at: string | null;
  /** It takes custom cake requests. */
  custom_cakes: boolean;
  /** Products on its list. */
  items: number;
  km: number | null;
  rank: number | null;
  stars: number | null;
  ratings: number;
  /** Photos of cakes it made. */
  photos: string[] | null;
};

/** The bakeries serving this address (empty on a server from before shops were shown). */
export function useBakeryShops(pincode?: string) {
  const a = useSelectedAddress();
  const pin = a && a.pincode === pincode ? { lat: a.lat, lng: a.lng } : { lat: null, lng: null };
  return useQuery({
    queryKey: ["bakery", "shopList", pincode ?? "none", pin.lat, pin.lng],
    enabled: !!pincode,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("section_shops", { p_vertical: "bakery", p_pincode: pincode, p_lat: pin.lat, p_lng: pin.lng });
      if (error) return [] as BakeryShop[];
      return (data as BakeryShop[]).map((s) => ({ ...s, items: Number(s.items), km: numOrNull(s.km), rank: numOrNull(s.rank), stars: numOrNull(s.stars), ratings: Number(s.ratings ?? 0) }));
    },
  });
}

export type BakeryCategory = { id: string; name: string; name_ta: string | null; image_path: string | null; sort: number; suggest_addons: boolean };

export function useBakeryCategories() {
  return useQuery({
    queryKey: ["bakery", "categories"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("catalog_categories").select("id, name, name_ta, image_path, sort, suggest_addons").eq("vertical_type", "bakery").eq("is_active", true).is("parent_id", null).order("sort").order("name");
      if (error) throw error;
      return (data ?? []) as BakeryCategory[];
    },
  });
}

/** A picture tile: a flavour of one category, an occasion, or a shelf on bakery Home. */
export type BakeryTag = { id: string; kind: "occasion" | "taste" | "shelf" | "festival"; category_id: string | null; name: string; name_ta: string | null; image_path: string | null; sort: number; search_words: string | null; /** Festival cards (0084): the festival's day, the first day shown (null = 10 days before) and the colour. */ festival_day?: string | null; show_from?: string | null; theme?: string | null; /** Which festival's drawing it wears (0085); null = none. */ design?: string | null };

export function useBakeryTags() {
  return useQuery({
    queryKey: ["bakery", "tags"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const COLS = "id, kind, category_id, name, name_ta, image_path, sort, search_words";
      const read = (cols: string) => supabase.from("catalog_tags").select(cols).eq("vertical_type", "bakery").eq("is_active", true).order("sort").order("name");
      // Festival cards (0084) carry their day and colour; a database before that update has only the plain tiles.
      // Newest first: with the festival's drawing (0085), with festival cards (0084), the plain tiles.
      let { data, error } = await read(`${COLS}, festival_day, show_from, theme, design`);
      if (error) ({ data, error } = await read(`${COLS}, festival_day, show_from, theme`));
      if (error) ({ data, error } = await read(COLS));
      if (error) throw error;
      // A festival card is a tile only while it is open: before its first day and after its day it is nowhere.
      return ((data ?? []) as unknown as BakeryTag[]).filter((x) => x.kind !== "festival" || festivalToday(x));
    },
  });
}

/** Bakeries serve this address but none is open right now; `opensAt` when one said when it opens again. */
export function useBakeryClosed(pincode?: string): { closed: boolean; opensAt: string | null } {
  const a = useSelectedAddress();
  const pin = a && a.pincode === pincode ? { lat: a.lat, lng: a.lng } : { lat: null, lng: null };
  const q = useQuery({
    queryKey: ["bakery", "shops", pincode ?? "none", pin.lat, pin.lng],
    enabled: !!pincode,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("section_shops_state", { p_vertical: "bakery", p_pincode: pincode, p_lat: pin.lat, p_lng: pin.lng });
      if (error) throw error;
      const r = (data as { shops: number; open: number; opens_at: string | null }[])[0];
      return { shops: Number(r?.shops ?? 0), open: Number(r?.open ?? 0), opensAt: r?.opens_at ?? null };
    },
  });
  return { closed: !!q.data && q.data.shops > 0 && q.data.open === 0, opensAt: q.data?.opensAt ?? null };
}

// ───────────────────────── products and their sizes ─────────────────────────

/** A product as the customer sees it: one card, with every size it is sold in (lightest first). */
export type BakeryProduct = {
  /** The shared id of the sizes, or the product's own id when it has one size. */
  key: string;
  /** The size the card shows: the cheapest one in stock (else the cheapest). */
  lead: BakeryItem;
  sizes: BakeryItem[];
  in_stock: boolean;
};

const sizeRank = (r: BakeryItem) => {
  const s = parseSize(r.pack_size);
  return s ? sizeOrder(s) : Number.MAX_SAFE_INTEGER;
};

/** Folds the sizes of each product into one entry, keeping the order of the list given. */
export function groupProducts(items: BakeryItem[]): BakeryProduct[] {
  const map = new Map<string, BakeryItem[]>();
  for (const r of items) {
    const k = r.variant_group ?? r.id;
    const list = map.get(k);
    if (list) list.push(r);
    else map.set(k, [r]);
  }
  return [...map.entries()].map(([key, list]) => {
    const sizes = [...list].sort((a, b) => sizeRank(a) - sizeRank(b) || a.selling_price - b.selling_price);
    const stocked = sizes.filter((s) => s.in_stock);
    const lead = (stocked.length ? stocked : sizes).reduce((a, b) => (b.selling_price < a.selling_price ? b : a));
    return { key, lead, sizes, in_stock: stocked.length > 0 };
  });
}

/**
 * Each product once, whichever bakeries sell it: from one in stock first, then from the bakery
 * that comes first in the admin's list (`shops`, in that order). Home and its "See all" lists use
 * it, so a shelf is not the same cake twice; the category pages and each bakery's page show them all.
 */
export function onePerProduct(all: BakeryProduct[], shops: { dealer_id: string }[] | undefined): BakeryProduct[] {
  const rank = new Map((shops ?? []).map((s, i) => [s.dealer_id, i]));
  const at = (id: string | null) => (id ? rank.get(id) : undefined) ?? 99;
  // One product whatever the bakery: its sizes are the same products everywhere.
  const same = (p: BakeryProduct) => p.sizes.map((z) => masterOf(z.id)).sort()[0];
  const best = new Map<string, BakeryProduct>();
  for (const p of all) {
    const k = same(p);
    const cur = best.get(k);
    if (!cur || (p.in_stock && !cur.in_stock) || (p.in_stock === cur.in_stock && at(p.lead.dealer_id) < at(cur.lead.dealer_id))) best.set(k, p);
  }
  return all.filter((p) => best.get(same(p)) === p);
}

/**
 * Each product once, the bakeries taking turns: where several bakeries sell the same product,
 * the one shown is the bakery this list has shown least so far (then the first in the admin's
 * list), one in stock before one that is not. So a row on Home is not all one bakery's, and not
 * the same cake twice. `pool` keeps its order.
 */
export function mixBakeries(pool: BakeryProduct[], shops: { dealer_id: string }[] | undefined): BakeryProduct[] {
  const rank = new Map((shops ?? []).map((s, i) => [s.dealer_id, i]));
  const at = (id: string | null) => (id ? rank.get(id) : undefined) ?? 99;
  const same = (p: BakeryProduct) => p.sizes.map((z) => masterOf(z.id)).sort()[0];
  const groups = new Map<string, BakeryProduct[]>();
  for (const p of pool) groups.set(same(p), [...(groups.get(same(p)) ?? []), p]);
  const shown = new Map<string, number>();
  const out: BakeryProduct[] = [];
  for (const list of groups.values()) {
    const stocked = list.filter((p) => p.in_stock);
    const from = stocked.length ? stocked : list;
    const count = (p: BakeryProduct) => shown.get(p.lead.dealer_id ?? "") ?? 0;
    const pick = from.reduce((a, b) => (count(b) < count(a) || (count(b) === count(a) && at(b.lead.dealer_id) < at(a.lead.dealer_id)) ? b : a));
    shown.set(pick.lead.dealer_id ?? "", count(pick) + 1);
    out.push(pick);
  }
  return out;
}

/** The whole product a size belongs to. `id`: a listing; a bare product id (an old link, an order line) finds the first bakery that has it in stock. */
export function productOf(items: BakeryItem[] | undefined, id: string | undefined): BakeryProduct | undefined {
  const me = findListing(items, id);
  if (!me || !items) return undefined;
  return groupProducts(items.filter((r) => (me.variant_group ? r.variant_group === me.variant_group : r.id === me.id)))[0];
}

/** The row of a listing id, or of a bare product id (then: `dealerId`'s if it sells it, else one in stock, else any). */
export function findListing(items: BakeryItem[] | undefined, id: string | undefined, dealerId?: string | null): BakeryItem | undefined {
  if (!items || !id) return undefined;
  const exact = items.find((r) => r.id === id);
  if (exact) return exact;
  const same = items.filter((r) => r.master_product_id === masterOf(id));
  return (dealerId ? same.find((r) => r.dealer_id === dealerId) : undefined) ?? same.find((r) => r.in_stock) ?? same[0];
}

/**
 * What the picked choices add, as choice_extras() does in the database: rupees
 * for each one, minutes to make, and whether every pick is the standard one
 * (the first of its group).
 */
export function choiceExtras(r: Pick<BakeryItem, "options">, choices?: Record<string, string>): { price: number; minutes: number; standard: boolean } {
  let price = 0;
  let minutes = 0;
  let standard = true;
  for (const g of r.options?.groups ?? []) {
    const name = choices?.[g.name];
    if (!name || !g.choices.length) continue;
    const pick = g.choices.find((ch) => ch.name === name);
    price += Math.max(0, Number(pick?.extra_price ?? 0));
    minutes += Math.max(0, Number(pick?.extra_minutes ?? 0));
    if (name !== g.choices[0].name) standard = false;
  }
  return { price, minutes, standard };
}

/** What one costs at this quantity, egg choice and picks, as the server prices it. */
export function priceOf(r: BakeryItem, qty: number, eggChoice?: "egg" | "eggless", choices?: Record<string, string>): number {
  const bulk = r.bulk_price != null && r.bulk_from_qty != null && r.bulk_price < r.selling_price && qty >= r.bulk_from_qty;
  return (bulk ? r.bulk_price! : r.selling_price) + (eggChoice === "eggless" && r.options?.egg === "both" ? r.eggless_extra ?? 0 : 0) + choiceExtras(r, choices).price;
}

/**
 * Is this the piece a bakery has ready on its shelf today? That many are
 * ready, and it is the standard one: the first choice of every group, and
 * with egg where both are offered. A combo is never taken from the shelf.
 */
export function fromShelf(r: BakeryItem, qty: number, picks: BakeryPicks = {}): boolean {
  // Sold in a limited number per day: any piece of today's count is on the shelf, however it is picked.
  if (r.stock_left != null) return !r.is_combo && r.stock_left >= qty;
  if (r.is_combo || !(Number(r.ready_qty ?? 0) >= qty)) return false;
  if (r.options?.egg === "both" && picks.eggChoice === "eggless") return false;
  return choiceExtras(r, picks.choices).standard;
}

/** Minutes before this piece can leave the shop: its preparation time and what the picks add; none when it comes from the shelf. */
export function makeMinutes(r: BakeryItem, qty: number, picks: BakeryPicks = {}): number {
  if (fromShelf(r, qty, picks)) return 0;
  return Number(r.prep_minutes ?? 0) + choiceExtras(r, picks.choices).minutes;
}

/**
 * A combo as the customer is shown it: each item in it with its picture and
 * its price bought alone, what all of it costs one by one, what the combo
 * saves, and its making time (that of its slowest item). A combo is listed
 * only while every item is in stock, so the list has them all.
 */
export function comboView(catalog: BakeryItem[] | undefined, combo: BakeryItem) {
  // The items of a combo are the ones its own bakery sells.
  const mine = (catalog ?? []).filter((r) => r.dealer_id === combo.dealer_id);
  const by = new Map(mine.map((r) => [r.master_product_id, r]));
  // A size without a photo of its own (1 kg) shows the photo of another size of the same product (500 g).
  const groupPhoto = new Map<string, string>();
  for (const r of mine) if (r.variant_group && r.image_path && !groupPhoto.has(r.variant_group)) groupPhoto.set(r.variant_group, r.image_path);
  const parts = (combo.combo_parts ?? [])
    .map((p) => {
      const r = by.get(p.master_product_id);
      return { ...p, qty: Number(p.qty), image_path: r?.image_path ?? (r?.variant_group ? groupPhoto.get(r.variant_group) ?? null : null), price: r ? Number(r.selling_price) : null, prep_minutes: Number(r?.prep_minutes ?? 0) };
    })
    .sort((a, b) => (b.price ?? 0) * b.qty - (a.price ?? 0) * a.qty);
  const apart = parts.length > 0 && parts.every((p) => p.price != null) ? Math.round(parts.reduce((n, p) => n + (p.price as number) * p.qty, 0) * 100) / 100 : null;
  const saves = apart != null && apart > combo.selling_price ? Math.round((apart - combo.selling_price) * 100) / 100 : 0;
  return { parts, apart, saves, minutes: Math.max(Number(combo.prep_minutes ?? 0), ...parts.map((p) => p.prep_minutes)) };
}

/** Sold loose by weight: the price is for 1 kg, and the quantity is kilos (from min_qty, in steps of qty_step). */
export const byWeight = (r: { unit?: string | null }) => r.unit === "kg";
/** A weight in kg as people say it: 0.2 → "200 g", 1.25 → "1.25 kg". */
export const weightText = (kg: number) => {
  const g = Math.round(kg * 1000);
  return g < 1000 ? `${g} g` : `${Math.round(g) / 1000} kg`;
};

/** The most of one size in one order: the limit the admin set, else 99 (50 kg of what is sold by weight). */
export const maxQtyOf = (r: Pick<BakeryItem, "max_qty"> & { stock_left?: number | null; unit?: string | null }) => {
  const most = r.max_qty != null && r.max_qty > 0 ? r.max_qty : byWeight(r) ? 50 : 99;
  // Sold in a limited number per day: no more than what is left today (sold out, the next batch has room again).
  return r.stock_left != null && r.stock_left > 0 ? Math.min(most, r.stock_left) : most;
};

export type BakeryPicks = { choices?: Record<string, string>; eggChoice?: "egg" | "eggless"; cakeMessage?: string };

/** The cart line for a size with what the customer picked on its page. */
export function bakeryLine(r: BakeryItem, qty: number, picks: BakeryPicks = {}): CartItem {
  const groups = r.options?.groups ?? [];
  const choiceLines = groups
    .map((g) => {
      const pick = g.choices.find((ch) => ch.name === picks.choices?.[g.name]);
      return pick ? { name: g.name, nameTa: g.name_ta ?? null, choice: pick.name, choiceTa: pick.name_ta ?? null, extra: Math.max(0, Number(pick.extra_price ?? 0)) || undefined, extraMinutes: Math.max(0, Number(pick.extra_minutes ?? 0)) || undefined } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const egg = r.options?.egg === "both" ? picks.eggChoice : undefined;
  return {
    productId: r.id,
    masterId: r.master_product_id,
    dealerId: r.dealer_id ?? undefined,
    dealerName: r.dealer_name ?? undefined,
    name: r.name,
    nameTa: r.name_ta ?? undefined,
    unit: byWeight(r) ? "kg" : "piece",
    price: r.selling_price,
    qty,
    vertical: "bakery",
    mrp: r.mrp,
    step: byWeight(r) ? r.qty_step || 0.05 : 1,
    minQty: byWeight(r) ? r.min_qty || r.qty_step || 0.05 : 1,
    imagePath: r.image_path,
    packSize: r.pack_size,
    choices: choiceLines.length ? Object.fromEntries(choiceLines.map((l) => [l.name, l.choice])) : undefined,
    choiceLines: choiceLines.length ? choiceLines : undefined,
    choiceExtra: choiceLines.reduce((s, l) => s + (l.extra ?? 0), 0),
    eggChoice: egg,
    eggExtra: egg === "eggless" ? r.eggless_extra ?? 0 : 0,
    cakeMessage: picks.cakeMessage?.trim() || undefined,
    bulkPrice: r.bulk_price,
    bulkFrom: r.bulk_from_qty,
    maxQty: maxQtyOf(r),
    tagIds: r.tag_ids ?? undefined,
  };
}

/** True when a size cannot go into the basket from a card: the customer has something to choose first. */
export function needsChoosing(p: BakeryProduct): boolean {
  // Sold by weight: how much is picked on its page.
  if (p.sizes.length > 1 || byWeight(p.lead)) return true;
  const o = p.lead.options;
  return !!o && ((o.groups?.some((g) => g.choices.length > 0) ?? false) || o.egg === "both" || (o.message_max ?? 0) > 0);
}

/**
 * "You might also need": products of the categories marked as add-ons (candles,
 * caps, knives), first those ticked for an occasion of what the customer is
 * buying, then the rest. Nothing already in the basket. With `dealers` (the
 * bakeries the basket is bought from): only what those bakeries sell, so a
 * suggestion never starts another order.
 */
export function alsoNeed(catalog: BakeryItem[] | undefined, cats: BakeryCategory[] | undefined, tags: BakeryTag[] | undefined, boughtTagIds: (string[] | null | undefined)[], skip: Set<string>, max = 10, dealers?: Set<string>): BakeryProduct[] {
  if (!catalog || !cats) return [];
  const addon = new Set(cats.filter((x) => x.suggest_addons).map((x) => x.id));
  if (addon.size === 0) return [];
  // A product already in the cart is not suggested again, from whichever bakery it came.
  const skipped = new Set([...skip].map(masterOf));
  const occasions = new Set((tags ?? []).filter((t) => t.kind === "occasion").map((t) => t.id));
  const wanted = new Set(boughtTagIds.flatMap((ids) => ids ?? []).filter((id) => occasions.has(id)));
  const list = groupProducts(catalog.filter((r) => r.category_id && addon.has(r.category_id) && r.in_stock && (!dealers?.size || (r.dealer_id != null && dealers.has(r.dealer_id))))).filter((p) => !p.sizes.some((s) => skipped.has(masterOf(s.id))));
  const shares = (p: BakeryProduct) => (p.lead.tag_ids ?? []).some((id) => wanted.has(id));
  return [...list.filter(shares), ...list.filter((p) => !shares(p))].slice(0, max);
}

// ───────────────────────── delivery times ─────────────────────────

/** The days ahead a bakery near the chosen address takes orders for (a shop can mark days closed). Unknown counts as open. */
export function useBakeryDays(enabled = true) {
  const a = useSelectedAddress();
  return useQuery({
    queryKey: ["bakery", "days", a?.pincode ?? "none", a?.lat ?? null, a?.lng ?? null],
    enabled: enabled && !!a,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("section_open_days", { p_vertical: "bakery", p_pincode: a!.pincode, p_lat: a!.lat, p_lng: a!.lng, p_days: 60 });
      if (error) throw error;
      return Object.fromEntries((data as { day: string; open: boolean }[]).map((r) => [r.day, r.open])) as Record<string, boolean>;
    },
  });
}

export type BakerySlot = { startsAt: string; endsAt: string; day: "today" | "tomorrow" | "later"; date: string; label: string };
export type BasketTiming = {
  earliestAt: string | null;
  lastDay: string | null;
  dayFrom: string | null;
  dayUntil: string | null;
  /** Minutes the slowest line needs before it can leave the shop. */
  prepMinutes: number;
  large: boolean;
  bulk: boolean;
  blocked: string | null;
  /** The line the delivery time waits for (missing on an older server). */
  slowItem?: string | null;
  /** The lines a bakery gives from its shelf: ready now. */
  readyItems?: string[];
  /** Lines sold out for today that come from the next batch, not before `at`. */
  laterItems?: { masterProductId: string; at: string }[];
};

/**
 * The delivery times this basket can be ready for (preparation time, the
 * same-day last order time, notice for big cakes and big quantities, selling
 * hours), as the server works them out. `timing.large` / `timing.bulk`: the
 * customer must agree to the cancel rule. `timing.blocked`: why it cannot be
 * ordered in the app at all. The picks go along (a shape can take longer to
 * make), and the address (a piece a bakery there has ready is not made to wait).
 */
export function useBakerySlots(items: Pick<CartItem, "productId" | "masterId" | "dealerId" | "qty" | "choices" | "eggChoice">[], enabled = true) {
  const addressId = useSelectedAddress()?.id;
  const key = useMemo(() => `${addressId ?? "none"}|` + items.map((i) => `${i.productId}:${i.qty}:${i.eggChoice ?? ""}:${Object.entries(i.choices ?? {}).map((e) => e.join("=")).sort().join("&")}`).sort().join(","), [items, addressId]);
  const days = useBakeryDays(enabled && items.length > 0).data;
  return useQuery({
    queryKey: ["slots", "bakery", key],
    enabled: enabled && items.length > 0,
    // A day every bakery here has marked closed is left out.
    select: (r) => (days ? { ...r, slots: r.slots.filter((s) => days[s.date] !== false) } : r),
    staleTime: 30_000,
    // Times pass and fill while the cart is open.
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
    queryFn: () => api<{ slots: BakerySlot[]; timing: BasketTiming | null }>("/orders/slots/basket", { method: "POST", body: { vertical: "bakery", ...(addressId ? { addressId } : {}), items: items.map((i) => ({ masterProductId: i.masterId ?? masterOf(i.productId), qty: i.qty, ...(i.dealerId ? { dealerId: i.dealerId } : {}), ...(i.choices ? { choices: i.choices } : {}), ...(i.eggChoice ? { eggChoice: i.eggChoice } : {}) })) } }),
  });
}

/** "3 hours", "20 min", "1 hour 30 min", with the words in the customer's language. */
export function prepWords(minutes: number, w: { min: string; hour: string; hours: string }): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h > 0 ? `${h} ${h === 1 ? w.hour : w.hours}` : "", m > 0 ? `${m} ${w.min}` : ""].filter(Boolean).join(" ");
}

/** "18:00:00" → "6 PM", "16:30:00" → "4:30 PM". */
export function clock(time: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  const mm = m[2];
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${mm === "00" ? "" : `:${mm}`} ${h >= 12 && h < 24 ? "PM" : "AM"}`;
}

/**
 * The delivery time the bakery basket goes in: the one the customer picked
 * while the basket can still be ready for it, otherwise the earliest.
 */
export function useBakeryChosenSlot(enabled = true) {
  const items = useCart((st) => st.baskets.bakery);
  const query = useBakerySlots(items, enabled);
  const picked = usePickedSlot((st) => st.bakery);
  const set = usePickedSlot((st) => st.set);
  const slots = query.data?.slots;
  const slot = slots?.find((x) => x.startsAt === picked) ?? slots?.[0];
  return { query, slots, timing: query.data?.timing ?? null, slot, setSlot: (x: BakerySlot) => set("bakery", x.startsAt) };
}

/**
 * What this customer bought from the bakeries before, the latest first: for
 * "Order again" on Home. Each entry is a product and the bakery it came from.
 */
export function useBakeryBoughtBefore() {
  const userId = useAuth((s) => s.session?.user.id);
  return useQuery({
    queryKey: ["bakery", "boughtBefore", userId],
    enabled: !!userId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("dealer_id,status,order_items(master_product_id,is_free)")
        .eq("vertical_type", "bakery")
        .neq("status", "cancelled")
        .order("created_at", { ascending: false })
        .limit(15);
      if (error) throw error;
      const seen = new Set<string>();
      const out: { master: string; dealer: string | null }[] = [];
      for (const o of (data ?? []) as unknown as { dealer_id: string | null; order_items: { master_product_id: string | null; is_free: boolean | null }[] | null }[]) {
        for (const it of o.order_items ?? []) {
          if (!it.master_product_id || it.is_free || seen.has(it.master_product_id)) continue;
          seen.add(it.master_product_id);
          out.push({ master: it.master_product_id, dealer: o.dealer_id });
        }
      }
      return out;
    },
  });
}
