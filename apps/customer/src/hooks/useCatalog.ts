import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { istDay, useSelectedAddress } from "./useOrders";

export type Category = { id: string; name: string; name_ta: string | null; sort: number };
export type ProductUnit = "kg" | "piece";
export type Product = {
  id: string;
  category_id: string;
  subcategory_id: string | null;
  name: string;
  name_ta: string | null;
  base_price_per_kg: number; // price per unit (kg or piece)
  /** Price before discount; shown struck through when above the price the customer pays. */
  was_price: number | null;
  unit: ProductUnit;
  image_path: string | null;
};

export type Subcategory = {
  id: string;
  category_id: string;
  name: string;
  name_ta: string | null;
  image_path: string | null;
  sort: number;
};

export function useSubcategories() {
  return useQuery({
    queryKey: ["subcategories"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subcategories")
        .select("id, category_id, name, name_ta, image_path, sort")
        .eq("is_active", true)
        .order("sort");
      if (error) throw error;
      return data as Subcategory[];
    },
  });
}

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("categories")
        .select("id, name, name_ta, sort")
        .eq("is_active", true)
        .order("sort");
      if (error) throw error;
      return data as Category[];
    },
  });
}

/**
 * Selling-price overrides for the customer's pincode: admin can price an
 * area differently; everywhere else sees the default product price.
 */
export function useSellPrices() {
  const pincode = useSelectedAddress()?.pincode;
  return useQuery({
    queryKey: ["sell_prices", pincode ?? "none"],
    enabled: !!pincode,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("product_prices").select("product_id, price_per_kg").eq("pincode", pincode!);
      if (error) throw error;
      const out: Record<string, number> = {};
      for (const r of data) out[r.product_id] = Number(r.price_per_kg);
      return out;
    },
  });
}

/**
 * Meat products the shops serving the chosen address list. A shop serves an
 * address when the pincode is on its list or it is within 5 km (meat_catalog()).
 */
export function useMeatRegion() {
  return useMeatArea((d) => d.ids);
}

/**
 * True when shops serve the chosen address but cannot take the order right
 * now (closed, or out of stock): for a basket, when any of its items is not
 * available now; with no basket, when nothing is. The order can still be
 * placed; it goes to the shop when it opens.
 */
export function useShopsClosed(productIds?: string[]): boolean {
  const d = useMeatArea((x) => x).data;
  if (!d || !d.ids.length) return false;
  if (!productIds?.length) return d.live.length === 0;
  const here = productIds.filter((id) => d.ids.includes(id));
  return here.some((id) => !d.live.includes(id));
}

/**
 * ids: what the shops near the address sell today (the Home list). live: the
 * ones an open shop has in stock now. ahead: what is sold tomorrow but not
 * today, from a shop that works only some days. special: today's products
 * that are not sold every day. Both only from shops the admin has switched
 * to "Show as Specials"; the rest just show on the days they are sold.
 * days: the dates each of those is sold on, to name the banner. With no shop
 * working today the list is the next day's, so Home is never empty.
 */
type MeatArea = { ids: string[]; live: string[]; ahead: string[]; special: string[]; days: Record<string, string[]> };
type AreaRow = { product_id: string; in_stock: boolean; days?: string[] | null; special?: boolean | null };

function meatArea(rows: AreaRow[], today: string, tomorrow: string): MeatArea {
  const live = rows.filter((r) => r.in_stock).map((r) => r.product_id);
  const all = rows.map((r) => r.product_id);
  // An older server sends no days: everything is for today.
  if (!rows.some((r) => r.days)) return { ids: all, live, ahead: [], special: [], days: {} };
  const on = (day: string) => rows.filter((r) => r.days?.includes(day)).map((r) => r.product_id);
  const now = on(today);
  const next = on(tomorrow);
  if (!now.length) return { ids: next.length ? next : all, live, ahead: [], special: [], days: {} };
  // Days on which anything at all is sold: a product missing on some of them comes from a part-week shop.
  const open = new Set(rows.flatMap((r) => r.days ?? [])).size;
  // Only a switched-on shop's products are specials (a server without the switch sends none).
  const on_ = new Set(rows.filter((r) => r.special).map((r) => r.product_id));
  const special = rows.filter((r) => on_.has(r.product_id) && r.days?.includes(today) && r.days.length < open).map((r) => r.product_id);
  const ahead = next.filter((id) => !now.includes(id) && on_.has(id));
  const days = Object.fromEntries(rows.filter((r) => on_.has(r.product_id)).map((r) => [r.product_id, r.days ?? []]));
  return { ids: now, live, ahead, special: special.length < now.length ? special : [], days };
}

function useMeatArea<T>(select: (d: MeatArea) => T) {
  const a = useSelectedAddress();
  const today = istDay();
  return useQuery({
    queryKey: ["meat", "area4", a?.pincode ?? "none", a?.lat ?? null, a?.lng ?? null, today],
    enabled: !!a,
    staleTime: 60_000,
    queryFn: async (): Promise<MeatArea> => {
      const args = { p_pincode: a!.pincode, p_lat: a!.lat, p_lng: a!.lng };
      const tomorrow = istDay(Date.now() + 86_400_000);
      const byDay = await supabase.rpc("meat_catalog_days", args);
      if (!byDay.error) return meatArea(byDay.data as AreaRow[], today, tomorrow);
      // An older server: no days yet.
      const { data, error } = await supabase.rpc("meat_catalog", args);
      if (error) throw error;
      return meatArea(data as AreaRow[], today, tomorrow);
    },
    select,
  });
}

/**
 * What the Home banner shows: products a part-week shop brings. `tomorrow`:
 * sold tomorrow and not today, to order ahead. `today`: today's products that
 * are not there every day.
 */
export function useMeatSpecials() {
  const d = useMeatArea((x) => x).data;
  const all = useProducts(null, "orderable").data;
  return useMemo(() => {
    const pick = (ids: string[] | undefined) => (all && ids?.length ? all.filter((p) => ids.includes(p.id)) : []);
    const tomorrow = pick(d?.ahead);
    const found = tomorrow.length
      ? { day: "tomorrow" as const, date: istDay(Date.now() + 86_400_000), products: tomorrow }
      : { day: "today" as const, date: istDay(), products: pick(d?.special) };
    // date: the India date the products are for. weekdays: the week days
    // (0 = Sunday) they are sold on, to name the banner ("Weekend Special").
    const weekdays = [...new Set(found.products.flatMap((p) => d?.days?.[p.id] ?? []).map((x) => new Date(`${x}T00:00:00Z`).getUTCDay()))].sort();
    return { ...found, weekdays };
  }, [d, all]);
}

/** Is this product one that can only be ordered for tomorrow? */
export function useForTomorrow(): (productId: string) => boolean {
  const ahead = useMeatArea((x) => x.ahead).data;
  return (id) => !!ahead?.includes(id);
}

/**
 * Active meat products, narrowed to what the customer's area sells once an
 * address is chosen: today's ("today"), or with tomorrow's too ("orderable":
 * everything a delivery time can be picked for).
 */
export function useProducts(categoryId?: string | null, scope: "today" | "orderable" = "today") {
  const prices = useSellPrices().data;
  const hasAddress = !!useSelectedAddress();
  const region = useMeatArea((d) => (scope === "orderable" ? [...d.ids, ...d.ahead] : d.ids));
  const q = useQuery({
    queryKey: ["products", categoryId ?? "all"],
    queryFn: async () => {
      let q = supabase
        .from("products")
        .select("id, category_id, subcategory_id, name, name_ta, base_price_per_kg, was_price, unit, image_path")
        .eq("is_active", true)
        .order("name");
      if (categoryId) q = q.eq("category_id", categoryId);
      const { data, error } = await q;
      if (error) throw error;
      return data as Product[];
    },
  });
  // overlay the pincode's prices so every screen shows what this customer pays
  const priced = useMemo(
    () => (q.data && prices && Object.keys(prices).length ? q.data.map((p) => (prices[p.id] != null ? { ...p, base_price_per_kg: prices[p.id] } : p)) : q.data),
    [q.data, prices],
  );
  // Only what shops in this customer's area list. No address yet (or the
  // area lookup failed): the whole list; checkout still checks the address.
  const waiting = hasAddress && region.data === undefined && !region.isError;
  const data = useMemo(() => {
    if (waiting) return undefined;
    if (!priced || !hasAddress || !region.data) return priced;
    const here = new Set(region.data);
    return priced.filter((p) => here.has(p.id));
  }, [priced, hasAddress, region.data, waiting]);
  return { ...q, data, isLoading: q.isLoading || (waiting && region.isLoading), refetch: () => { void region.refetch(); return q.refetch(); } };
}

export type ProductStat = { product_id: string; avg_stars: number | null; rating_count: number; customers: number };

/** Product id → stats. A plain object, not a Map: the query cache is saved to the phone as JSON. */
export type ProductStats = Record<string, ProductStat>;

/** Stars and how many customers bought each product; drives "most bought first" and the product page. */
export function useProductStats() {
  return useQuery({
    queryKey: ["product_stats", "v2"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("product_stats").select("product_id, avg_stars, rating_count, customers");
      if (error) throw error;
      const out: ProductStats = {};
      for (const row of data as ProductStat[]) out[row.product_id] = { ...row, avg_stars: row.avg_stars == null ? null : Number(row.avg_stars), rating_count: Number(row.rating_count), customers: Number(row.customers) };
      return out;
    },
  });
}

/** Most-bought first (by number of customers), then by name; keeps the list as-is before stats load. */
export function byPopularity<T extends { id: string; name: string }>(items: T[], stats?: ProductStats): T[] {
  if (!stats || typeof stats !== "object") return items;
  return [...items].sort((a, b) => (stats[b.id]?.customers ?? 0) - (stats[a.id]?.customers ?? 0) || a.name.localeCompare(b.name));
}
