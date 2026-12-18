import { useEffect } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { OrderStatus } from "@thanjozmart/shared";
import { api, ApiError } from "@/lib/api";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/store/auth";
import { useChosenAddress } from "@/store/address";
import { newRequestId, useCheckout } from "@/store/checkout";
import { useCart } from "@/store/cart";
import { usePickedSlot } from "@/store/slot";

export type Address = {
  id: string;
  label: string;
  address_text: string;
  landmark: string | null;
  /** Set when someone else receives the delivery (91XXXXXXXXXX); null = the customer. */
  receiver_name: string | null;
  receiver_phone: string | null;
  pincode: string;
  lat: number | null;
  lng: number | null;
};

export type Slot = { startsAt: string; endsAt: string; day: "today" | "tomorrow"; label: string };

export type OrderSummary = {
  id: string;
  display_id: string;
  status: OrderStatus;
  /** Set when the order is a custom cake (it came from a request). */
  cake_request_id?: string | null;
  vertical_type: "meat" | "grocery" | "bakery";
  dealer_id: string | null;
  /** The checkout it came from: a bakery checkout at two bakeries makes two orders with the same one. */
  group_id?: string | null;
  est_amount: number;
  final_amount: number | null;
  payment_mode: "cod" | "upi_on_delivery" | "prepaid_upi";
  created_at: string;
  delivery_slots: { starts_at: string; ends_at: string } | null;
  /** Present once the customer has rated this order. */
  order_ratings?: { order_id: string } | null;
  order_items: { id: string; product_id: string | null; master_product_id: string | null; requested_kg: number; unit_price_per_kg: number; size: string | null; unavailable: boolean; products: { name: string; name_ta: string | null; unit: "kg" | "piece"; image_path: string | null; base_price_per_kg: number; is_active: boolean; min_qty?: number; qty_step?: number } | null }[];
};

type MasterEmbed = { name: string; name_ta: string | null; unit: "piece" | "pack" | "kg"; pack_size?: string | null; image_path?: string | null; is_active?: boolean; status?: string; min_qty?: number; qty_step?: number } | null;
/**
 * Grocery lines embed master_products instead of products. Present them in the
 * products shape so the order screens render both the same way.
 */
function normaliseItems<T extends { order_items: ({ products?: unknown; master_products?: MasterEmbed; unit_price_per_kg?: number } & Record<string, unknown>)[] }>(o: T): T {
  return {
    ...o,
    order_items: o.order_items.map(({ master_products, ...it }) =>
      it.products || !master_products
        ? it
        : { ...it, products: { name: master_products.name, name_ta: master_products.name_ta, unit: master_products.unit === "kg" ? "kg" : "piece", pack_size: master_products.pack_size ?? null, image_path: master_products.image_path ?? null, base_price_per_kg: Number(it.unit_price_per_kg ?? 0), is_active: master_products.is_active !== false && master_products.status !== "rejected", min_qty: master_products.min_qty == null ? undefined : Number(master_products.min_qty), qty_step: master_products.qty_step == null ? undefined : Number(master_products.qty_step) } },
    ),
  };
}

/** A meat order's price change, as the server saved it (see price-watch.service). */
export type PriceChange = {
  kind: "up" | "down" | "kept" | "kept_old";
  lines: { id: string; name: string; nameTa: string | null; unit: string; qty: number; from: number; to: number }[];
  fromTotal: number;
  toTotal: number;
  deadline?: string;
};

export type OrderDetail = Omit<OrderSummary, "order_items"> & {
  /** "advance": ordered for a later day, the price may still change; "asked": waiting for the customer to keep or cancel. */
  price_state?: "advance" | "asked" | null;
  price_change?: PriceChange | null;
  is_quick?: boolean | null;
  rider_id: string | null;
  /** Delivery charge saved when the order was placed (null on very old orders). */
  delivery_fee: number | null;
  /** Offer or coupon saving taken off the bill. */
  discount_amount?: number | null;
  arrived_at: string | null;
  cancel_reason: string | null;
  /** Bakery: 'prepare' = a large or bulk order, free to cancel until the shop starts preparing it. */
  cancel_until?: string | null;
  /** Custom cake: already paid to the bakery by UPI. The rest is paid at the door. */
  advance_paid?: number | null;
  /** Custom cake: the request this order came from. */
  cake_request_id?: string | null;
  pickup_lat: number | null;
  pickup_lng: number | null;
  addresses: { label: string; address_text: string; landmark: string | null; lat: number | null; lng: number | null } | null;
  order_items: {
    id: string;
    requested_kg: number;
    actual_kg: number | null;
    unit_price_per_kg: number;
    size: string | null;
    notes: string | null;
    /** Added by a shop offer at no charge. */
    is_free?: boolean;
    /** The shop could not supply it: taken off the bill. */
    unavailable?: boolean;
    /** Bakery: what the customer picked in each choice group, egg or eggless, and the words for the cake. */
    /** extra: rupees the choice added to each one; extra_minutes: time it added. Both left out when none. */
    choices?: { name: string; name_ta?: string | null; choice: string; choice_ta?: string | null; extra?: number; extra_minutes?: number }[] | null;
    egg_choice?: "egg" | "eggless" | null;
    cake_message?: string | null;
    products: { name: string; name_ta: string | null; unit: "kg" | "piece" } | null;
  }[];
  order_status_history: { to_status: OrderStatus; created_at: string }[];
};

export function useAddresses() {
  const userId = useAuth((s) => s.session?.user.id);
  return useQuery({
    queryKey: ["addresses", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("addresses")
        .select("id, label, address_text, landmark, pincode, lat, lng, receiver_name, receiver_phone")
        .is("archived_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Address[];
    },
  });
}

/** The address we deliver to: the one the customer picked, else the newest saved. */
export function useSelectedAddress(): Address | null {
  const list = useAddresses().data ?? [];
  const id = useChosenAddress((s) => s.id);
  return list.find((a) => a.id === id) ?? list[0] ?? null;
}

export function useAddAddress() {
  const qc = useQueryClient();
  const userId = useAuth((s) => s.session?.user.id);
  return useMutation({
    mutationFn: async (input: AddressInput) => {
      const { data, error } = await supabase
        .from("addresses")
        .insert({ ...input, user_id: userId })
        .select("id")
        .single();
      if (error) throw error;
      return data as { id: string };
    },
    // A new address is the one the customer means to use next.
    onSuccess: (data) => {
      useChosenAddress.getState().set(data.id);
      return qc.invalidateQueries({ queryKey: ["addresses"] });
    },
  });
}

export type ServiceablePincode = { pincode: string; lat: number | null; lng: number | null; area: string | null };

/** Pincodes we deliver to, with an approximate map centre each. */
export function useServiceablePincodes() {
  return useQuery({
    queryKey: ["zone_pincodes"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("zone_pincodes").select("pincode, lat, lng, area");
      if (error) throw error;
      return data as ServiceablePincode[];
    },
  });
}

export type AddressInput = { label: string; address_text: string; landmark?: string; pincode: string; lat?: number; lng?: number; receiver_name: string | null; receiver_phone: string | null };

export function useUpdateAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...input }: AddressInput & { id: string }) => {
      const { error } = await supabase.from("addresses").update({ ...input, landmark: input.landmark ?? null }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["addresses"] }),
  });
}

/** Archive (soft delete): past orders keep pointing at the row. */
export function useDeleteAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("addresses").update({ archived_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["addresses"] }),
  });
}

export function useUpdateAddressLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, lat, lng, pincode }: { id: string; lat: number; lng: number; pincode?: string }) => {
      const { error } = await supabase.from("addresses").update(pincode ? { lat, lng, pincode } : { lat, lng }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["addresses"] }),
  });
}

const IST_MS = 5.5 * 3600_000;
/** The India date (YYYY-MM-DD) of a moment. */
export const istDay = (at: string | number = Date.now()) => new Date(new Date(at).getTime() + IST_MS).toISOString().slice(0, 10);

/**
 * The days the shops of a kind near the chosen address take orders (today and
 * the next two weeks). `closedToday`: no shop is taking orders for today.
 * `nextOpen`: the first later day one does. Unknown (no address, no shop near
 * it, or an older server) counts as open.
 * With a meat basket: the days one shop can do the whole basket, so a product
 * a shop sells only on some days leaves just those days.
 */
export function useShopDays(vertical: "meat" | "grocery", productIds?: string[]) {
  const a = useSelectedAddress();
  const basket = vertical === "meat" && productIds?.length ? [...productIds].sort() : null;
  const q = useQuery({
    queryKey: [vertical, "days", a?.pincode ?? "none", a?.lat ?? null, a?.lng ?? null, basket?.join(",") ?? ""],
    enabled: !!a,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
    queryFn: async () => {
      const args = { p_pincode: a!.pincode, p_lat: a!.lat, p_lng: a!.lng };
      // An older server has no basket days: the shop's days then.
      const forBasket = basket ? await supabase.rpc("meat_cart_days", { ...args, p_products: basket }) : null;
      const { data, error } = forBasket && !forBasket.error ? forBasket : await supabase.rpc(vertical === "grocery" ? "grocery_open_days" : "meat_open_days", args);
      if (error) throw error;
      return Object.fromEntries((data as { day: string; open: boolean }[]).map((r) => [r.day, r.open])) as Record<string, boolean>;
    },
  });
  const days = q.data;
  const today = istDay();
  return {
    days,
    closedToday: days?.[today] === false,
    nextOpen: days ? Object.keys(days).sort().find((d) => d > today && days[d]) ?? null : null,
  };
}

export const useMeatDays = () => useShopDays("meat");

/**
 * Delivery slots set by the admin; with a category, slots that are full for it
 * are left out. Slots on a day the shops of that kind are closed (or, with a
 * meat basket, cannot do that basket) are left out too.
 */
export function useSlots(vertical?: "meat" | "grocery", productIds?: string[]) {
  const { days } = useShopDays(vertical === "grocery" ? "grocery" : "meat", productIds);
  return useQuery({
    queryKey: ["slots", vertical ?? "any"],
    queryFn: () => api<Slot[]>(vertical ? `/orders/slots?vertical=${vertical}` : "/orders/slots"),
    staleTime: 60_000,
    // Slots fill up and close while the cart is open: keep the list (and the default pick) current.
    refetchInterval: 60_000,
    select: (list) => (vertical && days ? list.filter((s) => days[istDay(s.startsAt)] !== false) : list),
  });
}

/** The products in the meat basket: they decide which days the order can be for. */
function useMeatBasket(vertical: "meat" | "grocery"): string[] | undefined {
  const items = useCart((s) => s.baskets.meat);
  return vertical === "meat" ? items.map((i) => i.productId) : undefined;
}

/**
 * The delivery time the order goes in: the one the customer picked while it
 * is still offered, otherwise the earliest (today first).
 */
export function useChosenSlot(vertical: "meat" | "grocery") {
  const slots = useSlots(vertical, useMeatBasket(vertical));
  const picked = usePickedSlot((s) => s[vertical]);
  const set = usePickedSlot((s) => s.set);
  const slot = slots.data?.find((s) => s.startsAt === picked) ?? slots.data?.[0];
  return { slots, slot, setSlot: (s: Slot) => set(vertical, s.startsAt) };
}

export type QuickTerms = { enabled: boolean; fee: number; minutes: number };

/** Quick delivery (now, not a slot) per category: is it on, the extra charge and how soon. */
export function useQuick(vertical: "meat" | "grocery") {
  const q = useQuery({
    queryKey: ["quick"],
    queryFn: () => api<{ meat: QuickTerms; grocery: QuickTerms }>("/orders/quick"),
    staleTime: 60_000,
  });
  const { closedToday } = useShopDays(vertical, useMeatBasket(vertical));
  const terms = q.data?.[vertical];
  // Quick means now: not while the shop is closed today, or the basket has something not sold today.
  if (closedToday) return null;
  return terms?.enabled ? terms : null;
}

export type PlaceOrderResult = { orderId: string; displayId: string; estAmount: number; otp: string };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Send a checkout so that it can never become two orders. Every attempt
 * carries the same id; if the reply is lost (weak signal) it is sent again by
 * itself, and the server answers a repeat with the order it already made.
 * The id stays on the phone until the server gives a clear answer, so tapping
 * again later, or after reopening the app, is still the same checkout.
 */
async function submitOrder(path: "/orders" | "/orders/grocery" | "/orders/bakery", body: object): Promise<PlaceOrderResult> {
  const { pending, setPending } = useCheckout.getState();
  const sig = path + JSON.stringify(body);
  let id: string;
  if (pending && pending.sig === sig) {
    id = pending.id;
  } else {
    if (pending) {
      // An earlier attempt got no reply and the basket has changed since: if
      // that one went through, it is the order. Otherwise start afresh.
      const prior = await api<{ order: PlaceOrderResult | null }>(`/orders/request/${pending.id}`, { timeoutMs: 20_000 });
      if (prior.order) {
        setPending(null);
        return prior.order;
      }
    }
    id = newRequestId();
    setPending({ id, sig });
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await api<PlaceOrderResult>(path, { method: "POST", body: { ...body, requestId: id }, timeoutMs: 20_000 });
      setPending(null);
      return result;
    } catch (e) {
      // The server said no (4xx): nothing was ordered, the next try is a new checkout.
      if (e instanceof ApiError && e.status < 500) {
        setPending(null);
        throw e;
      }
      if (attempt >= 2) throw e;
      await wait(1500 * (attempt + 1));
    }
  }
}

export function usePlaceOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: object) => submitOrder("/orders", body),
    onSuccess: () => {
      // The first-order offer may just have been used.
      void qc.invalidateQueries({ queryKey: ["delivery"] });
      return qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}

/** Grocery basket → POST /orders/grocery (the shop is the one the basket was built from). */
export function usePlaceGroceryOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { addressId: string; slot?: { startsAt: string; endsAt: string }; quick?: boolean; paymentMode: "cod" | "upi_on_delivery"; items: { masterProductId: string; qty: number; notes?: string }[] }) =>
      submitOrder("/orders/grocery", body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["delivery"] });
      return qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}

export type BakeryOrderBody = {
  addressId: string;
  slot: { startsAt: string; endsAt: string };
  paymentMode: "cod" | "upi_on_delivery";
  appCouponDealerId?: string;
  items: { masterProductId: string; dealerId?: string; qty: number; notes?: string; choices?: Record<string, string>; eggChoice?: "egg" | "eggless"; cakeMessage?: string }[];
  /** A large or bulk order: the customer agreed it cannot be cancelled once the shop starts preparing it. */
  agreeNoCancel?: boolean;
};

/** Bakery basket → POST /orders/bakery. Always for a delivery time; the server checks the basket can be ready for it. */
export function usePlaceBakeryOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: BakeryOrderBody) => submitOrder("/orders/bakery", body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["delivery"] });
      void qc.invalidateQueries({ queryKey: ["slots", "bakery"] });
      return qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}

/** Add items to an order already placed; the server refuses (409) once the shop has accepted. */
export function useAddOrderItems(orderId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { items: { productId: string; qty: number; size?: "small" | "medium" | "large" }[] }) =>
      api<{ orderId: string; estAmount: number }>(`/orders/${orderId}/items`, { method: "POST", body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["orders"] }),
  });
}

/** The customer's answer to a price rise on a meat order: keep it at the new price, or cancel free. */
export function usePriceAnswer(orderId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (answer: "keep" | "cancel") => api(`/orders/${orderId}/price`, { method: "POST", body: { answer } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["orders"] }),
  });
}

export function useCancelOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, reason }: { orderId: string; reason: string }) =>
      api(`/orders/${orderId}/cancel`, { method: "POST", body: { reason } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["orders"] }),
  });
}

const SUMMARY = "id,display_id,status,vertical_type,dealer_id,group_id,cake_request_id,est_amount,final_amount,payment_mode,created_at,delivery_slots(starts_at,ends_at),order_ratings(order_id),order_items(id,product_id,master_product_id,requested_kg,unit_price_per_kg,size,unavailable,products(name,name_ta,unit,image_path,base_price_per_kg,is_active),master_products(name,name_ta,unit,image_path,is_active,status,min_qty,qty_step))";

/** Orders fetched per step of "My orders": about one screenful. */
const ORDERS_PAGE = 5;

/**
 * The customer's orders, newest first, a screenful at a time. Each step asks
 * for one row more than it shows, which tells us whether "Load more" has
 * anything left to bring.
 */
export function useOrders() {
  const userId = useAuth((s) => s.session?.user.id);
  return useInfiniteQuery({
    // "v5": pages, each order says if it was rated; copies saved by older builds are skipped
    queryKey: ["orders", userId, "v5"],
    enabled: !!userId,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase
        .from("orders")
        .select(SUMMARY)
        .order("created_at", { ascending: false })
        .range(pageParam, pageParam + ORDERS_PAGE);
      if (error) throw error;
      const rows = (data as unknown as OrderSummary[]).map(normaliseItems);
      return { rows: rows.slice(0, ORDERS_PAGE), next: rows.length > ORDERS_PAGE ? pageParam + ORDERS_PAGE : null };
    },
    getNextPageParam: (last) => last.next,
  });
}

/** Statuses where the customer is waiting on someone else, so the screen must stay fresh. */
const LIVE: string[] = ["PLACED", "DEALER_ASSIGNED", "ACCEPTED", "PACKING", "PACKED", "RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY"];

/** An order still on its way, as the bar on Home shows it. */
export type LiveOrder = { id: string; display_id: string; status: OrderStatus; vertical_type: "meat" | "grocery" | "bakery"; created_at: string; items: { name: string; name_ta: string | null }[] };
type LiveRow = Omit<LiveOrder, "items"> & { order_items: { id: string; products: LiveOrder["items"][number] | null; master_products: LiveOrder["items"][number] | null }[] };
/** A list saved by an earlier visit and older than this is not shown while the fresh one loads: the order may be delivered by now. */
const LIVE_TRUST_MS = 2 * 60_000;

/**
 * The customer's orders that are placed and not yet delivered or cancelled,
 * newest first, for the order bar on Home. Empty when there are none. A status
 * change comes in at once over realtime; the timed check behind it runs only
 * while there is such an order and the app is on screen.
 */
export function useLiveOrders(): LiveOrder[] {
  const userId = useAuth((s) => s.session?.user.id);
  const qc = useQueryClient();
  const query = useQuery({
    // under "orders": placing, cancelling and the tracking page refresh it with the rest
    queryKey: ["orders", "live", userId],
    enabled: !!userId,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (q) => ((q.state.data as LiveOrder[] | undefined)?.length ? 20_000 : false),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("id,display_id,status,vertical_type,created_at,order_items(id,products(name,name_ta),master_products(name,name_ta))")
        .in("status", LIVE)
        .order("created_at", { ascending: false })
        .limit(5);
      if (error) throw error;
      return (data as unknown as LiveRow[]).map(({ order_items, ...o }): LiveOrder => ({
        ...o,
        items: order_items.map((i) => i.products ?? i.master_products).filter((p): p is LiveOrder["items"][number] => !!p),
      }));
    },
  });

  const ids = (query.data ?? []).map((o) => o.id).join(",");
  useEffect(() => {
    if (!ids) return;
    const channel = supabase.channel(`live-orders-${Math.random().toString(36).slice(2, 8)}`);
    for (const id of ids.split(",")) {
      channel.on("postgres_changes", { event: "UPDATE", schema: "public", table: "orders", filter: `id=eq.${id}` }, () => qc.invalidateQueries({ queryKey: ["orders"] }));
    }
    channel.subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [ids]);

  const old = query.isFetching && Date.now() - query.dataUpdatedAt > LIVE_TRUST_MS;
  return old ? [] : (query.data ?? []);
}

export function useOrder(id: string | undefined) {
  return useQuery({
    queryKey: ["orders", "detail", id],
    enabled: !!id,
    // Realtime pushes status changes instantly; this poll covers a dropped socket.
    refetchInterval: (q) => (q.state.data && LIVE.includes((q.state.data as OrderDetail).status) ? 15_000 : false),
    queryFn: async () => {
      // PostgREST rejects whitespace in select and duplicate embeds, so build it compact.
      const select = [
        "id,display_id,status,vertical_type,is_quick,dealer_id,group_id,est_amount,final_amount,delivery_fee,discount_amount,payment_mode,created_at,rider_id,arrived_at,cancel_reason,cancel_until,pickup_lat,pickup_lng,price_state,price_change,advance_paid,cake_request_id",
        "delivery_slots(starts_at,ends_at)",
        "addresses(label,address_text,landmark,lat,lng)",
        "order_items(id,requested_kg,actual_kg,unit_price_per_kg,size,notes,is_free,unavailable,choices,egg_choice,cake_message,products(name,name_ta,unit),master_products(name,name_ta,unit,pack_size))",
        "order_status_history(to_status,created_at)",
      ].join(",");
      const { data, error } = await supabase.from("orders").select(select).eq("id", id!).single();
      if (error) throw error;
      return normaliseItems(data as unknown as OrderDetail);
    },
  });
}

/** One bakery's part of what the customer placed as one order. */
export type OrderPart = { id: string; display_id: string; status: OrderStatus; amount: number; dealer_id: string | null; shopName: string | null };

/** The bakeries' names of the customer's own bakery orders, by order id (empty on a server from before shops were shown). */
export function useOrderShopNames(orderIds: string[]) {
  const ids = [...orderIds].sort();
  return useQuery({
    // "v2": saved answers from before were Maps
    queryKey: ["orders", "shopNames", "v2", ids.join(",")],
    enabled: ids.length > 0,
    staleTime: 10 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("order_shop_names", { p_orders: ids });
      // A plain object, not a Map: the app saves its data on the phone as JSON, and a Map would come back broken after a restart.
      if (error) return {} as Record<string, string>;
      return Object.fromEntries((data as { order_id: string; shop_name: string }[]).map((r) => [r.order_id, r.shop_name])) as Record<string, string>;
    },
  });
}

/**
 * The parts of a bakery order bought at two bakeries: inside, each bakery has
 * its own order; the customer sees one. Empty for an order from one shop.
 */
export function useOrderParts(o: { id: string; vertical_type: string; group_id?: string | null } | undefined) {
  const gid = o?.vertical_type === "bakery" ? o.group_id : null;
  const rows = useQuery({
    queryKey: ["orders", "parts", gid],
    enabled: !!gid,
    refetchInterval: 20_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("orders").select("id,display_id,status,est_amount,final_amount,dealer_id,order_items(count)").eq("group_id", gid!).order("display_id");
      if (error) throw error;
      return data as unknown as { id: string; display_id: string; status: OrderStatus; est_amount: number; final_amount: number | null; dealer_id: string | null; order_items?: { count: number }[] }[];
    },
  });
  const list = (rows.data?.length ?? 0) > 1 ? rows.data! : [];
  const names = useOrderShopNames(list.map((r) => r.id));
  const parts: OrderPart[] = list.map((r) => ({ id: r.id, display_id: r.display_id, status: r.status, amount: Number(r.final_amount ?? r.est_amount), dealer_id: r.dealer_id, shopName: names.data?.[r.id] ?? null }));
  // Lines across both bakeries' parts (null until loaded).
  const items = list.length ? list.reduce((n, r) => n + Number(r.order_items?.[0]?.count ?? 0), 0) : null;
  return { parts, total: parts.reduce((n, p) => n + p.amount, 0), items };
}

/** This order's place in the rider's remaining stops (null when it's next or not on a trip). */
export function useRiderQueue(id: string | undefined, live: boolean) {
  return useQuery<{ position: number; total: number } | null>({
    queryKey: ["orders", "queue", id],
    enabled: !!id && live,
    refetchInterval: 20_000,
    queryFn: () => api(`/orders/${id}/queue`),
  });
}

/** Phone to call the assigned rider — through the server, so it can be masked later. */
export function useRiderContact(id: string | undefined, hasRider: boolean) {
  return useQuery<{ name: string | null; phone: string | null; vehicle: string | null; photoPath?: string | null } | null>({
    queryKey: ["orders", "rider-contact", id],
    enabled: !!id && hasRider,
    staleTime: 5 * 60_000,
    queryFn: () => api(`/orders/${id}/rider-contact`),
  });
}

/** The road from the shop to the house for the tracking map; null when the server has no route. */
export function useOrderRoute(id: string | undefined, enabled: boolean) {
  return useQuery<{ points: { lat: number; lng: number }[] } | null>({
    queryKey: ["orders", "route", id],
    enabled: !!id && enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: () => api(`/orders/${id}/route`),
  });
}

export function useOrderOtp(id: string | undefined) {
  return useQuery({
    queryKey: ["orders", "otp", id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from("order_otps").select("otp").eq("order_id", id!).maybeSingle();
      if (error) throw error;
      return (data?.otp as string | undefined) ?? null;
    },
  });
}

// ───────────────────────── ratings ─────────────────────────
export type OrderRating = { rider: { stars: number; note: string | null; tags: string[] } | null; app: { stars: number; note: string | null } | null; items: { order_item_id: string; stars: number; note: string | null }[]; createdAt: string } | null;

export function useOrderRating(orderId: string | undefined, enabled = true) {
  return useQuery({ queryKey: ["orders", "rating", orderId], enabled: !!orderId && enabled, queryFn: () => api<OrderRating>(`/orders/${orderId}/rating`), staleTime: 5 * 60_000 });
}

export function useRateOrder(orderId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { rider?: { stars: number; note?: string | null; tags?: string[] } | null; app?: { stars: number; note?: string | null } | null; shop?: { stars: number } | null; items: { orderItemId: string; stars: number; note?: string | null }[] }) =>
      api<{ ok: true }>(`/orders/${orderId}/rating`, { method: "POST", body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["orders"] }); // the rating itself and "Rate order" on My orders
      void qc.invalidateQueries({ queryKey: ["product_stats"] }); // prefix match covers "v2"
    },
  });
}
