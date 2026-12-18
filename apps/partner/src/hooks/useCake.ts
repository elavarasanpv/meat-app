import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export type CakeState = "sent" | "quoted" | "accepted" | "paid" | "confirmed" | "declined" | "cancelled" | "expired";
type Window = { startsAt: string; endsAt: string };
export type CakeSlot = Window & { date: string; label?: string };
export type CakeEvent = { id: number; actor: "customer" | "shop" | "admin" | "system"; kind: string; note: string | null; data: Record<string, unknown> | null; created_at: string };

export type CakeSettings = { isBakery: boolean; customCakes: boolean; upiId: string | null; upiName: string | null; noticeHours: number; replyHours: number };

/** One line of the requests list. */
export type CakeCard = {
  id: string;
  displayId: string;
  status: CakeState;
  flavour: string;
  weightKg: number;
  eggChoice: "egg" | "eggless" | null;
  photo: string | null;
  need: Window;
  deliver: Window | null;
  price: number | null;
  advance: number | null;
  changeNote: string | null;
  replyBy: string | null;
  /** false: the bakery is being asked and has not said yes yet (until offerUntil). Missing on an older server. */
  taken?: boolean;
  offerUntil?: string | null;
  orderId: string | null;
  createdAt: string;
  customerName: string;
};

export type CakeRequest = {
  id: string;
  displayId: string;
  status: CakeState;
  flavour: string;
  weightKg: number;
  shape: string | null;
  eggChoice: "egg" | "eggless" | null;
  cakeMessage: string | null;
  note: string | null;
  photos: string[];
  need: Window;
  deliver: Window | null;
  price: number | null;
  advance: number | null;
  deliveryFee: number | null;
  total: number | null;
  balance: number | null;
  shopNote: string | null;
  rounds: number;
  changeNote: string | null;
  replyBy: string | null;
  taken?: boolean;
  offerUntil?: string | null;
  advanceProof: string | null;
  advanceProblem: string | null;
  closedReason: string | null;
  customer: { name: string; phone: string | null };
  address: { pincode: string | null; text: string | null; landmark: string | null };
  order: { id: string; displayId: string; status: string } | null;
  events: CakeEvent[];
  /** The delivery times the bakery can offer instead (while it can still reply). */
  slots: CakeSlot[];
};

/** The bakery's custom cake settings; `isBakery` false for every other shop. */
export function useCakeSettings(enabled: boolean) {
  return useQuery<CakeSettings>({ queryKey: ["dealer", "cakeSettings"], enabled, queryFn: () => api("/dealer/cake/settings"), retry: false });
}

/** The requests, what needs the bakery first. Asked again every 20 s so a new one shows without a refresh. */
export function useCakeRequests(enabled: boolean) {
  return useQuery<{ requests: CakeCard[]; todo: number }>({ queryKey: ["dealer", "cakeRequests"], enabled, refetchInterval: 20_000, queryFn: () => api("/dealer/cake/requests"), retry: false });
}

export function useCakeRequest(id: string | undefined) {
  return useQuery<CakeRequest>({ queryKey: ["dealer", "cakeRequest", id], enabled: !!id, refetchInterval: 15_000, queryFn: () => api(`/dealer/cake/requests/${id}`) });
}

export function useCakeShopActions(id?: string) {
  const qc = useQueryClient();
  const done = (r: CakeRequest) => {
    qc.setQueryData(["dealer", "cakeRequest", r.id], r);
    void qc.invalidateQueries({ queryKey: ["dealer", "cakeRequests"] });
    if (r.order) void qc.invalidateQueries({ queryKey: ["dealer", "orders"] });
  };
  const post = (path: string, body: unknown) => api<CakeRequest>(`/dealer/cake/requests/${id}/${path}`, { method: "POST", body });
  return {
    saveSettings: useMutation({
      mutationFn: (b: { customCakes: boolean; upiId: string | null; upiName: string | null; noticeHours?: number }) => api<CakeSettings>("/dealer/cake/settings", { method: "PUT", body: b }),
      onSuccess: (s) => qc.setQueryData(["dealer", "cakeSettings"], s),
    }),
    quote: useMutation({ mutationFn: (b: { price: number; advance: number; slot: Window | null; note: string | null }) => post("quote", b), onSuccess: done }),
    /** Yes, we can make it: the request is this bakery's to reply to. */
    take: useMutation({ mutationFn: () => post("take", {}), onSuccess: done }),
    /** No: it goes to the next bakery, and leaves this bakery's list. */
    reject: useMutation({
      mutationFn: (note: string | null) => api<{ ok: boolean }>(`/dealer/cake/requests/${id}/reject`, { method: "POST", body: { note } }),
      onSuccess: () => {
        qc.removeQueries({ queryKey: ["dealer", "cakeRequest", id] });
        void qc.invalidateQueries({ queryKey: ["dealer", "cakeRequests"] });
      },
    }),
    decline: useMutation({ mutationFn: (note: string | null) => post("decline", { note }), onSuccess: done }),
    advance: useMutation({ mutationFn: (b: { received: boolean; note?: string | null }) => post("advance", b), onSuccess: done }),
  };
}
