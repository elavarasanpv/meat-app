import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiUpload } from "@/lib/api";
import { supabase } from "@/lib/supabase";

export type DealerMe = { id: string; shop_name: string; /** A bakery's brand logo (storage path), on newer servers. */ cover_path?: string | null; store_type?: "meat" | "grocery" | "bakery"; is_open: boolean; closed_until: string | null; /** Meat shops on newer servers: the India dates marked closed from today on, and whether orders come right now. */ closed_days?: string[]; open_now?: boolean; /** What the shop gives the app per order (null = nothing). */ app_charge?: { mode: "percent" | "flat"; value: number; basis: string } | null };

export type DealerOrderItem = {
  id: string;
  product_id: string;
  requested_kg: number;
  actual_kg: number | null;
  size: string | null;
  notes: string | null;
  unavailable: boolean;
  shop_price_per_kg: number;
  /** Scale photo already uploaded for this item (storage path), if any. */
  photo_path: string | null;
  /** A free item from one of the shop's own offers: the shop gets nothing for it. */
  is_free?: boolean;
  /** Bakery: what the customer chose (flavour, shape…), in both languages. */
  choices?: { name: string; name_ta: string | null; choice: string; choice_ta: string | null }[];
  egg_choice?: "egg" | "eggless" | null;
  /** Bakery: the words to write on the cake. */
  cake_message?: string | null;
  /** Bakery: taken from the ready pieces on the shelf, nothing to make. */
  from_ready?: boolean;
  /** Bakery combo: what is inside it. */
  combo_parts?: { name: string; name_ta: string | null; pack_size: string | null; qty: number }[];
  /** Picture, brand and pack size come with newer servers; grocery lines carry brand and pack size. */
  products: { name: string; name_ta: string | null; unit: "kg" | "piece"; image_path?: string | null; brand?: string | null; pack_size?: string | null; mrp?: number | null };
};

export type RiderInfo = { name: string | null; phone: string | null; vehicle: string | null };

export type DealerOrder = {
  id: string;
  display_id: string;
  status: "DEALER_ASSIGNED" | "ACCEPTED" | "PACKING" | "PACKED" | "RIDER_ASSIGNED";
  /** meat (cut · weigh · pack) or grocery (pack while the rider comes). */
  vertical_type?: "meat" | "grocery" | "bakery";
  /** Bakery: a custom cake made from the customer's design; the request it came from. */
  cake_request_id?: string | null;
  /** Custom cake: the advance the customer already paid to the shop's UPI. */
  advance_paid?: number;
  /** Bakery: minutes this order needs to be made (none for shelf items). */
  prep_minutes?: number | null;
  /** Quick delivery: the customer wants it now. */
  is_quick?: boolean;
  /** Grocery slot order: it goes with the shop's other orders of the slot, one rider for all. */
  batch_id?: string | null;
  /** Set once a rider has accepted the pickup. */
  rider: RiderInfo | null;
  ready_by: string | null;
  /** Slot order: from this time the shop is reminded to pack (older servers send nothing). */
  pack_remind_at?: string | null;
  /** Customer added items after placing (null when the order is as placed). */
  items_added_at: string | null;
  accept_deadline: string | null;
  created_at: string;
  delivery_slots: { starts_at: string; ends_at: string } | null;
  order_items: DealerOrderItem[];
  /** What the shop gives Thanjoz Mart for this order (grocery; a preview until accepted). */
  app_charge?: number;
  /** The rule behind it, e.g. "3%" or "₹10". */
  app_charge_basis?: string | null;
  /** A next-order coupon the shop gave, used on this order: it comes off the shop's amount. */
  offer_discount?: number;
};

const STAGE: Record<DealerOrder["status"], number> = { DEALER_ASSIGNED: 0, ACCEPTED: 1, PACKING: 2, PACKED: 3, RIDER_ASSIGNED: 4 };
const ms = (s: string | null | undefined) => (s ? new Date(s).getTime() : Infinity);

/**
 * Most urgent first: new offers before work in hand before ready; among new
 * ones the order waiting longest, among the rest the earliest promised ready
 * time, then the oldest order.
 */
export function byUrgency(a: DealerOrder, b: DealerOrder) {
  return (
    STAGE[a.status] - STAGE[b.status] ||
    (a.status === "DEALER_ASSIGNED" ? 0 : ms(a.ready_by) - ms(b.ready_by)) ||
    ms(a.created_at) - ms(b.created_at)
  );
}

export function useDealerMe() {
  return useQuery<DealerMe>({ queryKey: ["dealer", "me"], queryFn: () => api("/dealer/me"), retry: false });
}

/** The shop's open orders (15 s poll; `useDealerRealtime` refreshes instantly). */
export function useDealerOrders(dealerId: string | undefined) {
  return useQuery<DealerOrder[]>({
    queryKey: ["dealer", "orders"],
    enabled: !!dealerId,
    refetchInterval: 15_000,
    queryFn: () => api("/dealer/orders"),
  });
}

/** Meat orders waiting for their slot, kept for this shop: how many per slot. No items, so nothing is cut early. */
export type UpcomingSlot = {
  startsAt: string;
  endsAt: string;
  /** When the orders reach the shop to accept. */
  sendAt: string;
  orders: number;
};

/** Older servers have no such list: show nothing then. */
export function useUpcoming(dealerId: string | undefined, enabled = true) {
  return useQuery<UpcomingSlot[]>({
    queryKey: ["dealer", "upcoming"],
    enabled: !!dealerId && enabled,
    refetchInterval: 60_000,
    retry: false,
    queryFn: () => api<UpcomingSlot[]>("/dealer/upcoming").catch(() => []),
  });
}

/**
 * One realtime subscription for the whole app (mount it once, in the tab
 * layout): any change to this shop's orders refreshes orders, summary and
 * history. Supabase refuses a second subscription on the same channel name,
 * so this must not be called from individual screens.
 */
export function useDealerRealtime(dealerId: string | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!dealerId) return;
    const channel = supabase
      .channel(`dealer-${dealerId}-${Date.now()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `dealer_id=eq.${dealerId}` }, () => {
        qc.invalidateQueries({ queryKey: ["dealer", "orders"] });
        qc.invalidateQueries({ queryKey: ["dealer", "summary"] });
        qc.invalidateQueries({ queryKey: ["dealer", "history"] });
        qc.invalidateQueries({ queryKey: ["dealer", "upcoming"] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [dealerId]);
}

/** Resolves once the lists are fresh, so a button keeps spinning until the screen shows the new stage. */
function invalidate(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all([qc.invalidateQueries({ queryKey: ["dealer", "orders"] }), qc.invalidateQueries({ queryKey: ["dealer", "summary"] })]);
}

export function useAccept() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { orderId: string; readyMinutes?: number }) => api("/dealer/orders/accept", { method: "POST", body: p }),
    onSettled: () => invalidate(qc),
  });
}

export function useReject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { orderId: string; reason: string }) => api("/dealer/orders/reject", { method: "POST", body: p }),
    onSettled: () => invalidate(qc),
  });
}

export function useStartCutting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => api(`/dealer/orders/${orderId}/start-cutting`, { method: "POST" }),
    onSettled: () => invalidate(qc),
  });
}

export function useItemPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { orderId: string; orderItemId: string; photoPath: string }) => api("/dealer/orders/item-photo", { method: "POST", body: p }),
    onSettled: () => invalidate(qc),
  });
}

export function useWeigh() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { orderId: string; orderItemId: string; actualQty: number }) => api("/dealer/orders/weigh", { method: "POST", body: p }),
    onSettled: () => invalidate(qc),
  });
}

export function usePacked() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => api(`/dealer/orders/${orderId}/packed`, { method: "POST" }),
    onSettled: () => invalidate(qc),
  });
}

export function useShopState() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { isOpen?: boolean; closedUntil?: string | null }) => api("/dealer/shop", { method: "POST", body: p }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["dealer", "me"] }),
  });
}

/** An order the shop has for a day it is closing: accepted, offered and not answered, or kept for its slot. */
export type InHandOrder = { id: string; day?: string; displayId: string; kind: "accepted" | "offered" | "coming"; quick: boolean; slot: { startsAt: string; endsAt: string } | null };

/** Mark a day, or a run of days up to `until`, closed (or open again). Closing answers with the orders the shop has for those days. */
export function useClosedDay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { day: string; until?: string; closed: boolean }) => api<{ closed_days: string[]; open_now: boolean; orders: InHandOrder[] }>("/dealer/closed-days", { method: "POST", body: p }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["dealer", "me"] }),
  });
}

/** The shop cannot do these orders: Thanjoz Mart is told, with the reason. */
export function useCantDo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { orderIds: string[]; reason: string }) => api<{ sent: number }>("/dealer/orders/cant-do", { method: "POST", body: p }),
    onSettled: () => invalidate(qc),
  });
}

export type Summary = { newCount: number; inProgressCount: number; readyCount: number; todayOrders: number; todaySales: number; todayItems?: number; todayAppCharge?: number; todayOfferDiscount?: number };

export function useSummary(dealerId: string | undefined) {
  return useQuery<Summary>({ queryKey: ["dealer", "summary"], enabled: !!dealerId, refetchInterval: 30_000, queryFn: () => api("/dealer/summary") });
}

export type HistoryRow = { id: string; display_id: string; status: string; created_at: string; shop_amount: number; app_charge?: number; offer_discount?: number; items: { name: string; name_ta: string | null }[] };

export function useHistory(dealerId: string | undefined) {
  return useQuery<HistoryRow[]>({ queryKey: ["dealer", "history"], enabled: !!dealerId, queryFn: () => api("/dealer/history") });
}

type Group = { name: string; name_ta: string | null; sort: number; image_path?: string | null };
/** `product_id` is the meat product, or the master product for a grocery shop. `detail` is the brand and pack size of a grocery item. */
export type StockRow = { product_id: string; name: string; name_ta: string | null; unit: string; image_path: string | null; out_of_stock_until: string | null; category: Group; subcategory: Group | null; detail?: string;
  /** Bakery: the size of this row ("500 g") and the id every size of one product shares (the row's own id when it has no sizes). */
  size?: string | null;
  group?: string;
  /** Bakery: a combo (items sold together at one price); the stock list shows these in their own section. */
  combo?: boolean;
  /** Grocery listings only: the three prices, and whether the shop has hidden it from customers. */
  prices?: { mrp: number | null; selling: number; shop: number };
  hidden?: boolean;
  /** Meat listings only: the shop's live market (counter) price; null until the shop sets it. */
  market?: { price: number | null; at: string | null };
};

const OTHER: Group = { name: "Other", name_ta: null, sort: 99 };
const byGroup = (a: StockRow, b: StockRow) => a.category.sort - b.category.sort || (a.subcategory?.sort ?? 0) - (b.subcategory?.sort ?? 0) || a.name.localeCompare(b.name);

/**
 * The shop's product list with stock state (read straight from Supabase).
 * A meat shop lists in dealer_products, a grocery shop in store_products;
 * a shop only has rows in its own table, so both are read and joined.
 */
export function useStock(dealerId: string | undefined) {
  return useQuery<StockRow[]>({
    queryKey: ["dealer", "stock"],
    enabled: !!dealerId,
    queryFn: async () => {
      const [meat, grocery] = await Promise.all([
        supabase
          .from("dealer_products")
          .select("product_id, out_of_stock_until, market_price, market_price_at, products(name, name_ta, unit, image_path, categories(name, name_ta, sort), subcategories(name, name_ta, sort, image_path))")
          .eq("dealer_id", dealerId!),
        supabase
          .from("store_products")
          .select("master_product_id, out_of_stock_until, shop_price, selling_price, mrp, is_active, master_products(name, name_ta, unit, brand, pack_size, variant_group, is_combo, image_path, catalog_categories(name, name_ta, sort, image_path, parent:parent_id(name, name_ta, sort, image_path)))")
          .eq("dealer_id", dealerId!),
      ]);
      if (meat.error) throw meat.error;
      if (grocery.error) throw grocery.error;
      const meatRows: StockRow[] = (meat.data ?? []).map((r) => {
        const p = r.products as unknown as { name: string; name_ta: string | null; unit: string; image_path: string | null; categories: Group | null; subcategories: Group | null };
        return {
          product_id: r.product_id,
          out_of_stock_until: r.out_of_stock_until,
          name: p.name,
          name_ta: p.name_ta,
          unit: p.unit,
          image_path: p.image_path,
          category: p.categories ?? OTHER,
          subcategory: p.subcategories,
          market: { price: r.market_price == null ? null : Number(r.market_price), at: r.market_price_at },
        };
      });
      const groceryRows: StockRow[] = (grocery.data ?? []).flatMap((r) => {
        const p = r.master_products as unknown as { name: string; name_ta: string | null; unit: string; brand: string | null; pack_size: string | null; variant_group: string | null; is_combo?: boolean; image_path: string | null; catalog_categories: (Group & { parent: Group | null }) | null } | null;
        if (!p) return [];
        // Two-level tree: the top level heads the section, the second level is the sub-heading.
        const cat = p.catalog_categories;
        return [{
          product_id: r.master_product_id,
          out_of_stock_until: r.out_of_stock_until,
          name: p.name,
          name_ta: p.name_ta,
          unit: p.unit,
          image_path: p.image_path,
          category: cat?.parent ?? cat ?? OTHER,
          subcategory: cat?.parent ? cat : null,
          detail: [p.brand, p.pack_size].filter(Boolean).join(" · ") || undefined,
          size: p.pack_size,
          group: p.variant_group ?? r.master_product_id,
          combo: !!p.is_combo,
          prices: { mrp: r.mrp == null ? null : Number(r.mrp), selling: Number(r.selling_price), shop: Number(r.shop_price) },
          hidden: !r.is_active,
        }];
      });
      return [...meatRows, ...groceryRows].sort(byGroup);
    },
  });
}

export function useSetStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { productId: string; outOfStockUntil: string | null }) => api("/dealer/stock", { method: "POST", body: p }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["dealer", "stock"] }),
  });
}

/** A meat shop keeps its live market price current; the admin sees it at once. */
export function useSetMarketPrice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { productId: string; price: number }) => api("/dealer/market-price", { method: "POST", body: p }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["dealer", "stock"] }),
  });
}

// ───────────── grocery shop: its own products and prices ─────────────
export type CatalogCategory = { id: string; parent_id: string | null; name: string; name_ta: string | null; sort: number };
export type MyListing = {
  master_product_id: string;
  shop_price: number;
  selling_price: number;
  mrp: number | null;
  selling_set_by: "store" | "admin";
  is_active: boolean;
  product: {
    id: string; name: string; name_ta: string | null; brand: string | null; pack_size: string | null; unit: "piece" | "pack" | "kg";
    category_id: string | null; image_path: string | null; description: string | null; description_ta: string | null;
    scope: "shared" | "store"; owner_dealer_id: string | null;
  };
};
export type ProductDetails = {
  name: string; nameTa: string | null; brand: string | null; description: string | null; descriptionTa: string | null;
  categoryId: string | null; unit: "piece" | "pack" | "kg"; packSize: string | null; mrp: number; shopPrice: number; sellingPrice: number;
};

/** The shop's listings with full product details, for the edit form. */
export function useMyListings(enabled = true) {
  return useQuery<MyListing[]>({ queryKey: ["dealer", "catalog"], enabled, queryFn: () => api("/dealer/catalog") });
}

export function useCatalogCategories() {
  return useQuery<CatalogCategory[]>({ queryKey: ["dealer", "catalogCategories"], staleTime: 10 * 60_000, queryFn: () => api("/dealer/catalog/categories") });
}

/** Add, edit, show/hide a product and set its photo. Each refreshes the stock list. */
export function useProductActions() {
  const qc = useQueryClient();
  const done = () => Promise.all([qc.invalidateQueries({ queryKey: ["dealer", "stock"] }), qc.invalidateQueries({ queryKey: ["dealer", "catalog"] })]);
  const mode = (d: { shopPrice: number; sellingPrice: number }) => (d.sellingPrice === d.shopPrice ? "same" : "custom");
  return {
    create: async (d: ProductDetails) => {
      const r = await api<{ product: { id: string } }>("/dealer/catalog/custom", { method: "POST", body: { ...d, priceMode: mode(d) } });
      return r.product.id;
    },
    updateOwn: (id: string, d: ProductDetails) => api(`/dealer/catalog/${id}/product`, { method: "PATCH", body: d }),
    /** A catalogue product: the shop sets its prices only. */
    setPrices: (id: string, d: { shopPrice: number; sellingPrice?: number }) =>
      api(`/dealer/catalog/${id}`, { method: "PATCH", body: d.sellingPrice === undefined ? { shopPrice: d.shopPrice } : { ...d, priceMode: mode({ shopPrice: d.shopPrice, sellingPrice: d.sellingPrice }) } }),
    setActive: (id: string, isActive: boolean) => api(`/dealer/catalog/${id}`, { method: "PATCH", body: { isActive } }),
    setPhoto: (id: string, file: { uri: string; name: string; type: string }) => apiUpload(`/dealer/catalog/${id}/image`, file),
    removePhoto: (id: string) => api(`/dealer/catalog/${id}/image`, { method: "DELETE" }),
    done,
  };
}

// ───────────── bakery: its own products (sizes, choices, making time, ready today) ─────────────
export type SizeUnit = "g" | "kg" | "ml" | "L" | "pcs";
/** A choice the customer makes ("Heart"), and what it adds: minutes to make and rupees on each one. */
export type BakeryChoice = { name: string; name_ta: string | null; extra_minutes?: number; extra_price?: number };
export type BakeryGroup = { name: string; name_ta: string | null; choices: BakeryChoice[] };
export type BakeryOptions = { groups?: BakeryGroup[]; egg?: "egg" | "eggless" | "both" | null; message_max?: number | null };
export type BakerySetup = {
  categories: { id: string; parent_id: string | null; name: string; name_ta: string | null; sort: number; presets: { sizes?: { qty: number; unit: SizeUnit }[]; groups?: BakeryGroup[] } | null; prep_minutes: number | null }[];
  tags: { id: string; kind: "occasion" | "taste"; category_id: string | null; name: string; name_ta: string | null; sort: number }[];
};
export type BakeryProductDoc = {
  id: string;
  /** The shop's own product: it can change everything. Otherwise its prices and ready count only. */
  own: boolean;
  is_combo: boolean;
  name: string; name_ta: string | null; description: string | null; description_ta: string | null;
  category_id: string | null; food_type: "veg" | "nonveg" | null; options: BakeryOptions | null;
  photos: string[]; tag_ids: string[];
  /** Sold loose by weight: the price is for 1 kg, from min_g grams up in steps of step_g. null or missing = by the piece or in sizes. */
  by_weight?: { min_g: number; step_g: number } | null;
  /** Sold by the packet, with nothing said about what a packet holds. */
  packet?: boolean;
  /** Its own making time; null = it follows the category (category_prep_minutes). */
  prep_minutes: number | null; category_prep_minutes: number | null;
  sizes: {
    id: string; pack_size: string | null; size: { qty: number; unit: SizeUnit } | null;
    listing: { shop_price: number; selling_price: number; locked: boolean; eggless_extra: number | null; ready_qty: number; is_active: boolean; out_of_stock_until: string | null } | null;
    /** "Same every day": the usual number of this size (sent by the API from December 2026). */
    limit_daily?: number | null;
  }[];
  /** Sold in a limited number per day (sent by the API from December 2026). */
  limit?: StockLimit;
  /** A Thanjozmart product: the shop's own photos of it. Null or missing where that does not apply. */
  shop_photos?: ShopPhotos | null;
  /** After hiding: the orders the shop accepted with it, still to be delivered. */
  accepted_orders?: string[];
};
/**
 * A shop's own photos of a Thanjozmart product. `live` is what customers see now (empty = the
 * Thanjozmart photos); `pending` is what waits for approval (null = nothing waiting).
 */
export type ShopPhotos = { live: string[]; pending: string[] | null; status: "none" | "pending" | "approved" | "rejected"; reason: string | null; max: number };
/**
 * A product sold in a limited number per day. mode: "manual" = the shop enters the count,
 * "daily" = it is set to the usual number each day at `time` ("07:00"). next: sold out,
 * "tomorrow" = customers can order from the next batch, "stop" = not until the count is set again.
 */
export type StockLimit = { on: boolean; mode: "manual" | "daily"; time: string; next: "tomorrow" | "stop" };
type SizeBody = { price: number; egglessExtra?: number | null; readyQty?: number | null };
export type BakeryProductBody = {
  name: string; nameTa: string | null; description: string | null; descriptionTa: string | null;
  categoryId: string; foodType: "veg" | "nonveg" | null;
  options: { groups: { name: string; nameTa: string | null; choices: { name: string; nameTa: string | null; extraMinutes: number | null; extraPrice: number | null }[] }[]; egg: "egg" | "eggless" | "both" | null; messageMax: number | null };
  tagIds: string[]; prepMinutes: number | null;
  sizes: (SizeBody & { size: { qty: number; unit: SizeUnit } | null })[];
  /** Sold loose by weight (the one price is for 1 kg); null = by the piece or in sizes. */
  byWeight: { minG: number; stepG: number } | null;
  /** A packet whose contents are not given. */
  packet: boolean;
  isActive: boolean;
  /** Hiding while orders wait for the shop's answer: yes, take it off them. */
  confirmOrders?: boolean;
};
export type BakeryPricesBody = { sizes: ({ id: string } & Partial<SizeBody>)[]; isActive: boolean; confirmOrders?: boolean };

/** What the bakery product form offers: categories (with suggested sizes and choices), flavours, occasions. */
export function useBakerySetup(enabled = true) {
  return useQuery<BakerySetup>({ queryKey: ["dealer", "bakerySetup"], enabled, staleTime: 10 * 60_000, queryFn: () => api("/dealer/catalog/bakery/setup") });
}

export function useBakeryProduct(id: string | undefined) {
  return useQuery<BakeryProductDoc>({ queryKey: ["dealer", "bakeryProduct", id], enabled: !!id, queryFn: () => api(`/dealer/catalog/bakery/${id}`) });
}

/** A Thanjozmart catalogue product a bakery can choose to sell: one entry per product, with its sizes. */
export type CatalogueItem = {
  id: string;
  name: string;
  name_ta: string | null;
  image_path: string | null;
  food_type: "veg" | "nonveg" | null;
  category: { id: string; name: string; name_ta: string | null; sort: number } | null;
  sizes: string[];
  /** How many of its sizes this bakery sells now. */
  selling: number;
  size_count: number;
};
/** The Thanjozmart bakery catalogue: products the admin made for every bakery. */
export function useBakeryCatalogue(enabled = true) {
  return useQuery<CatalogueItem[]>({ queryKey: ["dealer", "bakeryCatalogue"], enabled, queryFn: () => api("/dealer/catalog/bakery/catalogue") });
}

export type ReadyRow = {
  master_product_id: string;
  /** It has a count: made to order, or sold in a limited number per day. */
  made_to_order: boolean;
  ready_qty: number;
  // From December 2026 (older answers leave these out):
  /** Pieces ordered in the app today. */
  sold_today?: number;
  /** Sold in a limited number per day: the count is all that can be ordered for today. */
  limited?: boolean;
  limit_mode?: "manual" | "daily";
  limit_daily?: number | null;
  limit_time?: string;
  limit_next?: "tomorrow" | "stop";
  /** "Same every day": today's count is not set yet. */
  count_pending?: boolean;
  /** Ordered ahead from today's batch, and from later ones. */
  booked_today?: number;
  booked_later?: number;
};
/** Which of the bakery's products are made to order, and how many of each are ready on the shelf today. */
export function useBakeryReady(enabled: boolean) {
  // App orders take pieces off on the server: read the counts again every half minute and whenever Stock opens.
  return useQuery<ReadyRow[]>({ queryKey: ["dealer", "bakeryReady"], enabled, refetchInterval: 30_000, refetchOnMount: "always", queryFn: () => api("/dealer/catalog/bakery/ready") });
}

// ───────────── bakery: festival cards (Thanjozmart makes the card, the shop puts its specials on it) ─────────────
export type ShopFestival = {
  id: string;
  name: string;
  name_ta: string | null;
  image_path: string | null;
  /** The festival's day and the first day customers see the card (null = 10 days before), as "2026-12-25". */
  festival_day: string;
  show_from: string | null;
  theme: string | null;
  /** Product keys (a product's group, or its own id) this shop put on the card, and the ones Thanjozmart put there for every bakery. */
  mine: string[];
  ours: string[];
};

/** The festival cards that are open. An older server has none: the list stays empty. */
export function useBakeryFestivals(enabled = true) {
  return useQuery<ShopFestival[]>({
    queryKey: ["dealer", "bakeryFestivals"],
    enabled,
    retry: false,
    queryFn: async () => {
      try {
        return await api<ShopFestival[]>("/dealer/catalog/bakery/festivals");
      } catch {
        return [];
      }
    },
  });
}

/** Put a product on a festival card or take it off; the tick moves at once and goes back if the server says no. */
export function useSetFestivalPick() {
  const qc = useQueryClient();
  const KEY = ["dealer", "bakeryFestivals"];
  return useMutation({
    mutationFn: (p: { tagId: string; productId: string; key: string; on: boolean }) => api(`/dealer/catalog/bakery/festivals/${p.tagId}/${p.productId}`, { method: "PUT", body: { on: p.on } }),
    onMutate: async (p) => {
      await qc.cancelQueries({ queryKey: KEY });
      const before = qc.getQueryData<ShopFestival[]>(KEY);
      qc.setQueryData<ShopFestival[]>(KEY, (list) => list?.map((f) => (f.id === p.tagId ? { ...f, mine: p.on ? [...f.mine.filter((k) => k !== p.key), p.key] : f.mine.filter((k) => k !== p.key) } : f)));
      return { before };
    },
    onError: (_e, _p, ctx) => qc.setQueryData(KEY, ctx?.before),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

// ───────────── bakery: combos (items sold together at one price) ─────────────
/** Something the shop sells that can go into a combo. */
export type ComboChoice = { id: string; name: string; name_ta: string | null; pack_size: string | null; image_path: string | null; price: number; in_stock: boolean; has_choices: boolean; egg_both: boolean; category: string | null; category_ta: string | null };
export type ComboPart = { id: string; qty: number; name: string; name_ta: string | null; pack_size: string | null; image_path: string | null; price: number | null; in_stock: boolean };
export type ShopCombo = {
  id: string; name: string; name_ta: string | null; photos: string[]; price: number; eggless_extra: number | null; egg_both: boolean;
  /** Switched on by the shop. */
  is_active: boolean;
  out_of_stock: boolean;
  /** Taken off sale by Thanjozmart. */
  taken_off: boolean;
  parts: ComboPart[];
  /** What the items cost bought one by one; null when a price is not known. */
  apart: number | null;
  /** The items that are out of stock now, which hides the combo. */
  missing: { name: string; name_ta: string | null; pack_size: string | null }[];
  /** Customers can see it right now. */
  visible: boolean;
};
export type ComboBody = { name: string; nameTa: string | null; parts: { masterProductId: string; qty: number }[]; price: number; egglessExtra?: number | null; isActive?: boolean };

export function useBakeryCombos(enabled: boolean) {
  return useQuery<{ combos: ShopCombo[]; parts: ComboChoice[] }>({ queryKey: ["dealer", "bakeryCombos"], enabled, queryFn: () => api("/dealer/catalog/bakery/combos") });
}

/**
 * Change a product's count: set it outright (readyQty, after counting the shelf), or step it
 * (step −1 = one sold at the counter, +1 = one more made). Steps go to the server one after another
 * and each counts from what the count is there, so quick taps are never lost. The list shows the
 * new count at once.
 */
export function useSetReady() {
  const qc = useQueryClient();
  return useMutation({
    scope: { id: "stock-count" },
    mutationFn: (p: { productId: string; readyQty?: number; step?: number }) =>
      api(`/dealer/catalog/${p.productId}`, { method: "PATCH", body: p.step !== undefined ? { readyStep: p.step } : { readyQty: p.readyQty } }),
    onMutate: async (p) => {
      await qc.cancelQueries({ queryKey: ["dealer", "bakeryReady"] });
      const before = qc.getQueryData<ReadyRow[]>(["dealer", "bakeryReady"]);
      qc.setQueryData<ReadyRow[]>(["dealer", "bakeryReady"], (rows) =>
        rows?.map((r) => (r.master_product_id === p.productId ? { ...r, ready_qty: p.step !== undefined ? Math.max(0, r.ready_qty + p.step) : (p.readyQty ?? 0) } : r)),
      );
      return { before };
    },
    onError: (_e, _p, ctx) => qc.setQueryData(["dealer", "bakeryReady"], ctx?.before),
    // Read the counts back once the last tap is saved.
    onSettled: () => (qc.isMutating({ mutationKey: undefined }) <= 1 ? qc.invalidateQueries({ queryKey: ["dealer", "bakeryReady"] }) : undefined),
  });
}

/** "Limited quantity per day" for one size the shop sells, as the Stock screen saves it. */
export type LimitBody = { limitOn: boolean; limitMode: "manual" | "daily"; limitDaily: number | null; limitTime: string; limitNext: "tomorrow" | "stop" };
/** Switch the daily limit of a size on or off, or change how it works. It is a stock setting: nothing about the product itself changes. */
export function useSetLimit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (p: { productId: string; body: LimitBody }) => api(`/dealer/catalog/${p.productId}`, { method: "PATCH", body: p.body }),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["dealer", "bakeryReady"] }), qc.invalidateQueries({ queryKey: ["dealer", "stock"] })]),
  });
}

/** Add and change a bakery product and its photos. `done` refreshes every list that shows it. */
export function useBakeryActions() {
  const qc = useQueryClient();
  return {
    create: (b: BakeryProductBody) => api<BakeryProductDoc>("/dealer/catalog/bakery", { method: "POST", body: b }),
    update: (id: string, b: BakeryProductBody) => api<BakeryProductDoc>(`/dealer/catalog/bakery/${id}`, { method: "PUT", body: b }),
    setPrices: (id: string, b: BakeryPricesBody) => api<BakeryProductDoc>(`/dealer/catalog/bakery/${id}/prices`, { method: "PATCH", body: b }),
    /** A new flavour for a category; the form's flavour list has it at once. */
    addFlavour: async (b: { categoryId: string; name: string; nameTa: string | null }) => {
      const tag = await api<BakerySetup["tags"][number]>("/dealer/catalog/bakery/flavours", { method: "POST", body: b });
      qc.setQueryData<BakerySetup>(["dealer", "bakerySetup"], (s) => (s ? { ...s, tags: [...s.tags.filter((x) => x.id !== tag.id), tag] } : s));
      return tag;
    },
    addPhoto: (id: string, file: { uri: string; name: string; type: string }) => apiUpload(`/dealer/catalog/bakery/${id}/photos`, file),
    replacePhoto: (id: string, index: number, file: { uri: string; name: string; type: string }) => apiUpload(`/dealer/catalog/bakery/${id}/photos/${index}/replace`, file),
    removePhoto: (id: string, index: number) => api(`/dealer/catalog/bakery/${id}/photos/${index}`, { method: "DELETE" }),
    /** My own photos of a Thanjozmart product: each change answers with the new set. */
    addShopPhoto: (id: string, file: { uri: string; name: string; type: string }) => apiUpload<ShopPhotos>(`/dealer/catalog/bakery/${id}/shop-photos`, file),
    replaceShopPhoto: (id: string, index: number, file: { uri: string; name: string; type: string }) => apiUpload<ShopPhotos>(`/dealer/catalog/bakery/${id}/shop-photos/${index}/replace`, file),
    removeShopPhoto: (id: string, index: number) => api<ShopPhotos>(`/dealer/catalog/bakery/${id}/shop-photos/${index}`, { method: "DELETE" }),
    resetShopPhotos: (id: string) => api<ShopPhotos>(`/dealer/catalog/bakery/${id}/shop-photos`, { method: "DELETE" }),
    /** Take the product off my shop. `confirm`: yes, take it off the orders still waiting for my answer. */
    removeProduct: (id: string, confirm: boolean) => api<{ ok: boolean; dropped: number; cancelled: number }>(`/dealer/catalog/bakery/${id}${confirm ? "?confirm=1" : ""}`, { method: "DELETE" }),
    createCombo: (b: ComboBody) => api<{ id: string }>("/dealer/catalog/bakery/combos", { method: "POST", body: b }),
    updateCombo: (id: string, b: ComboBody) => api<{ id: string }>(`/dealer/catalog/bakery/combos/${id}`, { method: "PUT", body: b }),
    removeCombo: (id: string) => api(`/dealer/catalog/bakery/combos/${id}`, { method: "DELETE" }),
    done: () => Promise.all(["stock", "catalog", "bakeryReady", "bakeryProduct", "bakeryCombos", "bakeryCatalogue"].map((k) => qc.invalidateQueries({ queryKey: ["dealer", k] }))),
  };
}

// ───────────── grocery shop: offers for customers ─────────────
export type OfferKind = "price" | "bogo" | "free_gift" | "next_order";
export type OfferScope = "product" | "products" | "category";
export type OfferState = "waiting" | "rejected" | "off" | "scheduled" | "live" | "ended";
export type ShopOffer = {
  id: string;
  kind: OfferKind;
  productId: string | null;
  product: { name: string; nameTa: string | null; imagePath: string | null; packSize: string | null; mrp: number | null } | null;
  /** Price and buy-get-free offers: one product, chosen products, or a whole category. */
  scope: OfferScope;
  productIds: string[] | null;
  category: { id: string; name: string; nameTa: string | null } | null;
  pct: number | null;
  buyQty: number | null;
  /** Buy-and-get-free on many products: any mix counts, not each product on its own. */
  mix?: boolean;
  /** Any-mix offers: the product given free. */
  freeProductId?: string | null;
  freeProduct?: { name: string; nameTa: string | null; imagePath: string | null } | null;
  /** The card colour; null wears the kind's own colour. */
  color?: string | null;
  freeQty: number | null;
  minOrder: number | null;
  maxDiscount: number | null;
  validDays: number | null;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  status: "pending" | "approved" | "rejected";
  state: OfferState;
  rejectReason: string | null;
  /** The offer's own banner picture; without one the product photo is shown. */
  bannerPath: string | null;
  /** 'app': Thanjoz Mart made this offer and pays for it; the shop cannot change it. */
  paidBy: "shop" | "app";
  /** Price offers: today's customer price and shop amount, before and during the offer. */
  priceNow: { usual: number; offer: number; shopUsual: number; shopGets: number } | null;
  /** What the offer has done so far; `given` is the rupees it has cost the shop. */
  stats: { orders: number; freeUnits: number; couponsGiven: number; couponsUsed: number; given: number };
};
export type ShopOfferInput = {
  kind: OfferKind;
  masterProductId?: string | null;
  scope?: OfferScope;
  productIds?: string[] | null;
  categoryId?: string | null;
  pct?: number | null;
  buyQty?: number | null;
  freeQty?: number | null;
  mix?: boolean;
  freeProductId?: string | null;
  color?: string | null;
  minOrder?: number | null;
  maxDiscount?: number | null;
  validDays?: number | null;
  startsAt: string;
  endsAt: string;
};

export function useShopOffers(enabled = true) {
  return useQuery<ShopOffer[]>({ queryKey: ["dealer", "offers"], enabled, queryFn: () => api("/dealer/offers") });
}

/** Make, change, switch on/off or end an offer. A new or changed offer waits for Thanjoz Mart to approve it. */
export function useOfferActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ["dealer", "offers"] });
  return {
    save: (input: ShopOfferInput, id?: string) => api<{ id: string }>(id ? `/dealer/offers/${id}` : "/dealer/offers", { method: "POST", body: input }),
    setActive: (id: string, active: boolean) => api(`/dealer/offers/${id}/active`, { method: "POST", body: { active } }),
    end: (id: string) => api(`/dealer/offers/${id}/end`, { method: "POST" }),
    setBanner: (id: string, file: { uri: string; name: string; type: string }) => apiUpload(`/dealer/offers/${id}/image`, file),
    removeBanner: (id: string) => api(`/dealer/offers/${id}/image`, { method: "DELETE" }),
    done,
  };
}
