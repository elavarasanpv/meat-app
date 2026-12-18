import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import type { CakeRequestState } from "@thanjozmart/shared";
import { api } from "@/lib/api";
import type { BakerySlot } from "@/hooks/useBakery";

/** A bakery that takes custom cakes for the chosen address. */
/** In the admin's order for the address; the first is the one we recommend. */
export type CakeShop = { id: string; name: string; noticeHours: number; replyHours: number; recommended?: boolean };
type Window = { startsAt: string; endsAt: string };
export type CakeEvent = { id: number; actor: "customer" | "shop" | "admin" | "system"; kind: string; note: string | null; data: Record<string, unknown> | null; created_at: string };

/** One line of "My cake requests". */
export type CakeCard = {
  id: string;
  displayId: string;
  status: CakeRequestState;
  flavour: string;
  weightKg: number;
  eggChoice: "egg" | "eggless" | null;
  photo: string | null;
  need: Window;
  deliver: Window | null;
  price: number | null;
  advance: number | null;
  orderId: string | null;
  createdAt: string;
  updatedAt: string;
  shopName: string;
};

/** A custom cake request with everything on it. */
export type CakeRequest = {
  id: string;
  displayId: string;
  status: CakeRequestState;
  flavour: string;
  weightKg: number;
  shape: string | null;
  eggChoice: "egg" | "eggless" | null;
  cakeMessage: string | null;
  note: string | null;
  photos: string[];
  need: Window;
  /** The time the bakery can do, when it is not the time asked for. */
  deliver: Window | null;
  price: number | null;
  advance: number | null;
  deliveryFee: number | null;
  total: number | null;
  /** To pay at the door: the total minus the advance. */
  balance: number | null;
  shopNote: string | null;
  rounds: number;
  roundsLeft: number;
  changeNote: string | null;
  replyBy: string | null;
  /** 'chosen': the customer picked the bakery; 'priority': bakery by bakery. Missing on an older server. */
  route?: "chosen" | "priority";
  /** false: the bakery it is with has not said yes yet. */
  taken?: boolean;
  offerUntil?: string | null;
  /** The picked bakery could not take it: it can be sent to the others. */
  canReroute?: boolean;
  advanceProof: string | null;
  advanceSentAt: string | null;
  advanceProblem: string | null;
  closedReason: string | null;
  createdAt: string;
  shop: { id: string; name: string; upiId: string | null; upiName: string | null };
  order: { id: string; displayId: string; status: string } | null;
  events: CakeEvent[];
};

/** The bakeries that take custom cakes for this address. Empty: the section is not offered. */
export function useCakeShops(addressId: string | null | undefined) {
  return useQuery({
    queryKey: ["cake", "shops", addressId],
    queryFn: () => api<CakeShop[]>(`/cake/shops?addressId=${addressId}`),
    enabled: !!addressId,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** The delivery times that bakery can be asked for. */
export function useCakeTimes(dealerId: string | null | undefined) {
  return useQuery({
    queryKey: ["cake", "times", dealerId],
    queryFn: () => api<{ noticeHours: number; slots: BakerySlot[] }>(`/cake/times?dealerId=${dealerId}`),
    enabled: !!dealerId,
    staleTime: 60_000,
  });
}

export function useMyCakeRequests(enabled = true) {
  return useQuery({ queryKey: ["cake", "mine"], queryFn: () => api<CakeCard[]>("/cake/requests"), enabled, refetchInterval: 60_000, retry: false });
}

/** One request. Asked again every few seconds while it waits on the bakery, so the reply shows without a refresh. */
export function useCakeRequest(id: string | undefined) {
  return useQuery({
    queryKey: ["cake", "request", id],
    queryFn: () => api<CakeRequest>(`/cake/requests/${id}`),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data && ["sent", "paid"].includes(q.state.data.status) ? 10_000 : 30_000),
  });
}

export type NewCake = {
  addressId: string;
  /** Left out: any bakery, asked one at a time in the admin's order. */
  dealerId?: string;
  flavour: string;
  weightKg: number;
  shape?: string | null;
  eggChoice: "egg" | "eggless";
  cakeMessage?: string | null;
  note?: string | null;
  photos: string[];
  slot: Window;
};

/** Everything the customer can do on a request. Each one refreshes the request and the list. */
export function useCakeActions(id?: string) {
  const qc = useQueryClient();
  const done = (r: CakeRequest) => {
    qc.setQueryData(["cake", "request", r.id], r);
    void qc.invalidateQueries({ queryKey: ["cake", "mine"] });
    if (r.order) void qc.invalidateQueries({ queryKey: ["orders"] });
  };
  const post = (path: string, body?: unknown) => api<CakeRequest>(`/cake/requests${path}`, { method: "POST", body: body ?? {}, timeoutMs: 45_000 });
  return {
    create: useMutation({ mutationFn: (input: NewCake) => post("", input), onSuccess: done }),
    accept: useMutation({ mutationFn: () => post(`/${id}/accept`), onSuccess: done }),
    change: useMutation({ mutationFn: (input: { note: string; weightKg?: number; slot?: Window }) => post(`/${id}/change`, input), onSuccess: done }),
    cancel: useMutation({ mutationFn: () => post(`/${id}/cancel`), onSuccess: done }),
    reroute: useMutation({ mutationFn: () => post(`/${id}/reroute`), onSuccess: done }),
    advance: useMutation({ mutationFn: (photo: string) => post(`/${id}/advance`, { photo }), onSuccess: done }),
  };
}

/**
 * A picture from the camera or the gallery, shrunk for a village connection.
 * Returns the base64 JPEG and a local address to show it. null: cancelled or not allowed.
 */
export async function pickCakePhoto(from: "camera" | "gallery"): Promise<{ base64: string; uri: string } | null> {
  if (from === "camera") {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return null;
  }
  const res =
    from === "camera"
      ? await ImagePicker.launchCameraAsync({ mediaTypes: "images", quality: 0.85 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: "images", quality: 0.85 });
  if (res.canceled || !res.assets[0]) return null;
  const a = res.assets[0];
  const MAX = 1280;
  const ctx = ImageManipulator.manipulate(a.uri);
  if ((a.width ?? 0) > MAX || (a.height ?? 0) > MAX) ctx.resize((a.width ?? 1) >= (a.height ?? 1) ? { width: MAX } : { height: MAX });
  const rendered = await ctx.renderAsync();
  const small = await rendered.saveAsync({ compress: 0.6, format: SaveFormat.JPEG, base64: true });
  return small.base64 ? { base64: small.base64, uri: small.uri } : null;
}

/** The link that opens the customer's UPI app with the bakery and the amount filled in. */
export function upiLink(r: { shop: { upiId: string | null; upiName: string | null }; advance: number | null; displayId: string }): string | null {
  if (!r.shop.upiId || !r.advance) return null;
  const q = [
    `pa=${encodeURIComponent(r.shop.upiId)}`,
    `pn=${encodeURIComponent(r.shop.upiName ?? "")}`,
    `am=${r.advance.toFixed(2)}`,
    "cu=INR",
    `tn=${encodeURIComponent(`Cake ${r.displayId}`)}`,
  ];
  return `upi://pay?${q.join("&")}`;
}
