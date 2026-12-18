import { useMemo } from "react";
import * as Haptics from "expo-haptics";
import { bakeryLine, byWeight, maxQtyOf, type BakeryItem, type BakeryPicks, type BakeryProduct } from "@/hooks/useBakery";
import { MAX_SHOPS, useCart } from "@/store/cart";
import { useShopAsk } from "@/store/shopAsk";

/**
 * Add / step bakery items from any screen. Each size of a product is its own
 * line (its own product on the server), carrying what the customer picked on
 * the product page. Bakery has its own basket, so nothing is ever replaced.
 * A line is bought from the bakery it was picked at; a cart takes two bakeries,
 * and the first item from a second one is asked about first (BakeryShopAsk).
 */
export function useBakeryBasket() {
  const items = useCart((s) => s.baskets.bakery);
  const inCart = useMemo(() => new Map(items.map((i) => [i.productId, i])), [items]);

  /** The quantity buttons work on the basket in front: make that the bakery one first. */
  const front = () => {
    const s = useCart.getState();
    if (s.active !== "bakery") s.setActive("bakery");
    return s;
  };
  function add(r: BakeryItem, qty = byWeight(r) ? r.min_qty : 1, picks?: BakeryPicks) {
    const line = bakeryLine(r, Math.min(qty, maxQtyOf(r)), picks);
    // From a bakery the cart does not have yet: ask first (a separate order, its own delivery charge; two at most).
    const shops = [...new Map(useCart.getState().baskets.bakery.filter((i) => i.dealerId).map((i) => [i.dealerId!, { dealerId: i.dealerId!, dealerName: i.dealerName ?? "" }])).values()];
    if (line.dealerId && shops.length > 0 && !shops.some((s) => s.dealerId === line.dealerId)) {
      // Unless this takes the place of the only thing the other bakery had in the cart (the same product, picked here instead).
      const left = new Set(useCart.getState().baskets.bakery.filter((i) => i.masterId !== line.masterId).map((i) => i.dealerId));
      if (left.size > 0) return void useShopAsk.getState().set({ kind: left.size >= MAX_SHOPS ? "full" : "second", line, shops: shops.filter((s) => left.has(s.dealerId)) });
    }
    useCart.getState().upsert(line);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }
  function setQty(id: string, qty: number) {
    const line = inCart.get(id);
    // Sold by weight: kilos in the line's steps, and less than its smallest order takes it out.
    const kg = line?.unit === "kg";
    const q = kg ? Math.round(qty * 1000) / 1000 : Math.round(qty);
    front().setQty(id, kg && q < (line?.minQty ?? 0) - 0.0005 ? 0 : Math.min(Math.max(0, q), line?.maxQty ?? (kg ? 50 : 99)));
  }
  const stepOf = (id: string) => (inCart.get(id)?.unit === "kg" ? inCart.get(id)?.step ?? 0.05 : 1);
  const qtyOf = (id: string) => inCart.get(id)?.qty ?? 0;
  /** Every size of the product together: what a card shows on its corner. */
  const qtyOfProduct = (p: BakeryProduct) => p.sizes.reduce((n, s) => n + qtyOf(s.id), 0);
  return { items, inCart, add, setQty, step: (id: string, dir: 1 | -1) => setQty(id, qtyOf(id) + dir * stepOf(id)), qtyOf, qtyOfProduct };
}
