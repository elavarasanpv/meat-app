import { create } from "zustand";
import type { CartItem } from "./cart";

/**
 * A bakery line waiting for the customer's answer before it goes in the cart:
 * "second": the cart has one bakery and this is from another (it becomes a
 * separate order with its own delivery charge); "full": the cart already has
 * two bakeries, and one has to go to make room.
 */
export type ShopAsk = { kind: "second" | "full"; line: CartItem; /** The bakeries in the cart now. */ shops: { dealerId: string; dealerName: string }[] };

/** Two bakeries in the cart: the one whose part the customer put a Thanjozmart coupon on (null: where it saves most). */
export const useAppCoupon = create<{ dealerId: string | null; set: (d: string | null) => void }>((set) => ({ dealerId: null, set: (dealerId) => set({ dealerId }) }));

export const useShopAsk = create<{ ask: ShopAsk | null; set: (a: ShopAsk | null) => void }>((set) => ({ ask: null, set: (ask) => set({ ask }) }));
