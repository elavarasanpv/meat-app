import { useMemo } from "react";
import * as Haptics from "expo-haptics";
import { bakeryLine, maxQtyOf, type BakeryItem, type BakeryPicks, type BakeryProduct } from "@/hooks/useBakery";
import { useCart } from "@/store/cart";

/**
 * Add / step bakery items from any screen. Each size of a product is its own
 * line (its own product on the server), carrying what the customer picked on
 * the product page. Bakery has its own basket, so nothing is ever replaced.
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
  function add(r: BakeryItem, qty = 1, picks?: BakeryPicks) {
    useCart.getState().upsert(bakeryLine(r, Math.min(qty, maxQtyOf(r)), picks));
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }
  function setQty(id: string, qty: number) {
    const line = inCart.get(id);
    front().setQty(id, Math.min(Math.max(0, Math.round(qty)), line?.maxQty ?? 99));
  }
  const qtyOf = (id: string) => inCart.get(id)?.qty ?? 0;
  /** Every size of the product together: what a card shows on its corner. */
  const qtyOfProduct = (p: BakeryProduct) => p.sizes.reduce((n, s) => n + qtyOf(s.master_product_id), 0);
  return { items, inCart, add, setQty, step: (id: string, dir: 1 | -1) => setQty(id, qtyOf(id) + dir), qtyOf, qtyOfProduct };
}
