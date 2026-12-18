import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ProductUnit } from "@/hooks/useCatalog";

export type Vertical = "meat" | "grocery" | "bakery";
/** Delivery terms for a pincode, set by the admin (delivery_quote()). */
export type FeeRule = { minOrder: number; fee: number; freeAbove: number | null; /** This customer's first order: no delivery fee. */ firstOrderFree?: boolean };

export type CartItem = {
  /** Meat: products.id. Grocery: master_products.id. Bakery: the shop's listing of the product ("<product>_<shop>", see listingId). */
  productId: string;
  /** Bakery: master_products.id, what the server is sent. */
  masterId?: string;
  /** English name (also used to pick the image). */
  name: string;
  /** Tamil name, if the product has one. */
  nameTa?: string;
  unit: ProductUnit;
  /** Price per kg or per piece. */
  price: number;
  /** Kg (0.5 steps) or piece count. */
  qty: number;
  size?: "small" | "medium" | "large";
  notes?: string;
  /** Missing on lines saved by older builds = meat. */
  vertical?: Vertical;
  /** Bakery: the shop this line is bought from. (Grocery lines saved by old builds may carry one; it is ignored.) */
  dealerId?: string;
  dealerName?: string;
  mrp?: number | null;
  /** Grocery: quantity step and minimum from the master product. */
  step?: number;
  minQty?: number;
  imagePath?: string | null;
  /** Bakery: the size picked ("500 g", "1 kg"); each size is its own product, so its own line. */
  packSize?: string | null;
  /** Bakery: the pick in each choice group, by the group's English name (what the server checks). */
  choices?: Record<string, string>;
  /** Bakery: the same picks as the customer reads them, for the cart and the order. */
  choiceLines?: { name: string; nameTa?: string | null; choice: string; choiceTa?: string | null; /** Rupees the choice adds to each one. */ extra?: number; /** Minutes it adds to the time to make. */ extraMinutes?: number }[];
  /** Bakery: what the chosen choices add to the price of each one (a heart shape ...). */
  choiceExtra?: number;
  eggChoice?: "egg" | "eggless";
  /** Bakery: added to the price of each one when eggless is picked (already 0 when it is not). */
  eggExtra?: number;
  cakeMessage?: string;
  /** Bakery: the lower price of each one from `bulkFrom` pieces. */
  bulkPrice?: number | null;
  bulkFrom?: number | null;
  /** Bakery: the most in one order. */
  maxQty?: number | null;
  /** Bakery: occasions and flavours of the product, for "You might also need". */
  tagIds?: string[];
};

/** Meat delivery terms until the live ones have loaded once (what the app charged before they were configurable). */
export const DELIVERY_FEE = 20;
export const FREE_DELIVERY_ABOVE = 499;

type Baskets = Record<Vertical, CartItem[]>;

type CartState = {
  /** One basket per section. A section's order is placed from its own basket only. */
  baskets: Baskets;
  /** The section the customer is in. Follows the Home section switch (store/vertical.ts). */
  active: Vertical;
  setActive: (v: Vertical) => void;
  /** The basket of the section the customer is in: what the cart bar, badge, cart and checkout show. */
  items: CartItem[];
  /** Grocery delivery rule captured when the basket was started. */
  feeRule: FeeRule | null;
  setFeeRule: (rule: FeeRule | null) => void;
  /** Meat delivery terms last seen for the chosen address. */
  meatRule: FeeRule | null;
  setMeatRule: (rule: FeeRule | null) => void;
  /** Bakery delivery terms last seen for the chosen address. */
  bakeryRule: FeeRule | null;
  setBakeryRule: (rule: FeeRule | null) => void;
  /** The line most recently added/changed — lets the floating cart bar say "X added". */
  lastAdded: { name: string; nameTa?: string; at: number } | null;
  /** Coupon the customer typed; the server still picks the single best offer. */
  coupon: string | null;
  setCoupon: (code: string | null) => void;
  /** Add or replace the line for a product, in its own section's basket; the app moves to that section. */
  upsert: (item: CartItem) => void;
  /** Set quantity; 0 or less removes the line. */
  setQty: (productId: string, qty: number) => void;
  remove: (productId: string) => void;
  /** Empty the basket of the section the customer is in; the other baskets stay. */
  clear: () => void;
};

/** The active basket changed: keep `items` and `baskets` saying the same thing. */
const put = (s: CartState, items: CartItem[]) => ({ items, baskets: { ...s.baskets, [s.active]: items } });

export const useCart = create<CartState>()(
  persist(
    (set) => ({
      baskets: { meat: [], grocery: [], bakery: [] },
      active: "meat",
      setActive: (active) => set((s) => (active === s.active ? s : { active, items: s.baskets[active], lastAdded: null })),
      items: [],
      feeRule: null,
      setFeeRule: (feeRule) => set({ feeRule }),
      meatRule: null,
      setMeatRule: (meatRule) => set({ meatRule }),
      bakeryRule: null,
      setBakeryRule: (bakeryRule) => set({ bakeryRule }),
      lastAdded: null,
      coupon: null,
      setCoupon: (code) => set({ coupon: code }),
      upsert: (item) =>
        set((s) => {
          const active = item.vertical ?? "meat";
          // Bakery: a product is bought from one bakery in a checkout, so the same product picked at another bakery takes the place of the earlier line.
          const items = [...s.baskets[active].filter((i) => i.productId !== item.productId && !(item.masterId && item.dealerId && i.masterId === item.masterId)), item];
          return { active, items, baskets: { ...s.baskets, [active]: items }, lastAdded: { name: item.name, nameTa: item.nameTa, at: Date.now() } };
        }),
      setQty: (productId, qty) =>
        set((s) => put(s, qty <= 0 ? s.items.filter((i) => i.productId !== productId) : s.items.map((i) => (i.productId === productId ? { ...i, qty } : i)))),
      remove: (productId) => set((s) => put(s, s.items.filter((i) => i.productId !== productId))),
      // The first-order offer is asked afresh for the next basket: an order may just have used it.
      clear: () =>
        set((s) => ({
          ...put(s, []),
          lastAdded: null,
          coupon: null,
          feeRule: s.active === "grocery" ? null : s.feeRule,
          meatRule: s.meatRule ? { ...s.meatRule, firstOrderFree: false } : null,
          bakeryRule: s.bakeryRule ? { ...s.bakeryRule, firstOrderFree: false } : null,
        })),
    }),
    {
      name: "thanjozmart.cart",
      storage: createJSONStorage(() => AsyncStorage),
      version: 1,
      partialize: (s) => ({ baskets: s.baskets, coupon: s.coupon, feeRule: s.feeRule, meatRule: s.meatRule, bakeryRule: s.bakeryRule }),
      // Builds before per-section baskets saved one `items` list, all of one section.
      migrate: (saved) => {
        const old = (saved ?? {}) as { items?: CartItem[]; baskets?: Baskets };
        if (old.baskets) return old;
        const items = old.items ?? [];
        const { items: _, ...rest } = old;
        return { ...rest, baskets: { meat: [], grocery: [], bakery: [], [cartVertical(items)]: items } };
      },
      // The app opens on Meat & fish, so that basket is the one showing.
      merge: (saved, current) => {
        const s = { ...current, ...(saved as Partial<CartState>) };
        // A basket saved by a build from before bakery has no bakery list.
        const baskets = { meat: s.baskets?.meat ?? [], grocery: s.baskets?.grocery ?? [], bakery: s.baskets?.bakery ?? [] };
        return { ...s, baskets, active: "meat", items: baskets.meat };
      },
    },
  ),
);

/**
 * What one of a line costs. Meat and grocery: the line's price. Bakery: the
 * bulk price once the quantity reaches it, plus the eggless charge and what
 * the chosen choices add, as the server works it out when the order is placed.
 */
export function unitPrice(i: CartItem): number {
  const bulk = i.bulkPrice != null && i.bulkFrom != null && i.bulkPrice < i.price && i.qty >= i.bulkFrom;
  return (bulk ? i.bulkPrice! : i.price) + (i.eggExtra ?? 0) + (i.choiceExtra ?? 0);
}

export function lineTotal(i: CartItem): number {
  return Math.round(unitPrice(i) * i.qty);
}

/** Which section a basket's lines belong to: meat (default), grocery or bakery. */
export function cartVertical(items: CartItem[]): Vertical {
  return items[0]?.vertical ?? "meat";
}

/** Nothing stops a line joining now: each section has its own basket, and upsert() files it there. */
export function basketConflict(_items: CartItem[], _item: CartItem): "vertical" | null {
  return null;
}

export function cartTotals(items: CartItem[], feeRule?: FeeRule | null) {
  const itemTotal = items.reduce((sum, i) => sum + lineTotal(i), 0);
  // Grocery and bakery have no fee until their rule has loaded; meat falls back to what it always charged.
  const grocery = cartVertical(items) !== "meat";
  const rule: FeeRule = feeRule ?? (grocery ? { minOrder: 0, fee: 0, freeAbove: null } : { minOrder: 0, fee: DELIVERY_FEE, freeAbove: FREE_DELIVERY_ABOVE });
  const fee = rule.fee;
  // A rule with no fee has nothing to unlock.
  const freeAbove = fee > 0 ? rule.freeAbove : null;
  const minOrder = rule.minOrder;
  const firstFree = !!rule.firstOrderFree && fee > 0 && itemTotal > 0;
  const delivery = itemTotal === 0 || firstFree || (freeAbove != null && itemTotal >= freeAbove) ? 0 : fee;
  const parts = shopParts(items);
  // Bakery, bought from the bakeries the customer picked: each bakery's part is an order of its own,
  // with its own minimum and its own delivery charge. The first-order gift covers the first part only
  // (the server's order: the part with the most lines, then the dearer one).
  if (parts.length > 0) {
    const priced = parts.map((p, i) => {
      const free = (firstFree && i === 0) || (freeAbove != null && p.itemTotal >= freeAbove);
      return { ...p, delivery: free ? 0 : fee, firstFree: firstFree && i === 0, belowMin: p.itemTotal < minOrder };
    });
    const sum = priced.reduce((n, p) => n + p.delivery, 0);
    return { itemTotal, delivery: sum, toPay: itemTotal + sum, fee, freeAbove, minOrder, firstFree, belowMin: priced.some((p) => p.belowMin), parts: priced };
  }
  return { itemTotal, delivery, toPay: itemTotal + delivery, fee, freeAbove, minOrder, firstFree, belowMin: itemTotal > 0 && itemTotal < minOrder, parts: [] as ShopPart[] };
}

/** One bakery's part of a basket: what the customer sees as one order is, inside, an order for each bakery. */
export type ShopPart = { dealerId: string; dealerName: string; items: CartItem[]; itemTotal: number; delivery: number; firstFree: boolean; belowMin: boolean };

/** A bakery basket by the bakery each line is bought from, in the server's order. Empty when the lines carry no shop (meat, grocery, an older server). */
export function shopParts(items: CartItem[]): Omit<ShopPart, "delivery" | "firstFree" | "belowMin">[] {
  if (items.length === 0 || items.some((i) => i.vertical !== "bakery" || !i.dealerId)) return [];
  const by = new Map<string, CartItem[]>();
  for (const i of items) by.set(i.dealerId!, [...(by.get(i.dealerId!) ?? []), i]);
  return [...by.entries()]
    .map(([dealerId, list]) => ({ dealerId, dealerName: list[0].dealerName ?? "", items: list, itemTotal: list.reduce((n, i) => n + lineTotal(i), 0) }))
    .sort((a, b) => b.items.length - a.items.length || b.itemTotal - a.itemTotal);
}

/** A checkout takes two bakeries at most. */
export const MAX_SHOPS = 2;

/** Step for the +/- controls: 0.5 kg or 1 piece for meat; the master's step for grocery. */
export function qtyStep(unit: ProductUnit, step?: number): number {
  if (step) return step;
  return unit === "kg" ? 0.5 : 1;
}

export function formatQty(qty: number, unit: ProductUnit): string {
  return unit === "kg" ? `${qty} kg` : `${qty}`;
}
