import { useEffect, useState } from "react";
import { AppState } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { focusManager, onlineManager, type QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

/**
 * Offline only when the phone has no connection at all. NetInfo's extra
 * "internet reachable" probe (a fetch to a Google URL) fails or times out on
 * many Indian mobile networks while everything else works, so it is ignored:
 * trusting it froze the app with "No internet" on a connected phone.
 */
const isOnline = (s: { isConnected: boolean | null }) => s.isConnected !== false;

/**
 * Tell TanStack Query when the device is offline so queries pause instead
 * of failing, and resume (refetch) the moment connectivity returns.
 */
export function bindOnlineManager(queryClient: QueryClient) {
  let wasOnline = true;
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => {
      const online = isOnline(state);
      setOnline(online);
      // Right after reconnecting, DNS/radio can still be flaky and the first
      // refetch may fail; give it a moment, then retry anything that errored.
      if (online && !wasOnline) {
        setTimeout(() => {
          queryClient.invalidateQueries({ predicate: (q) => q.state.status === "error" });
          queryClient.resumePausedMutations().catch(() => {});
        }, 2500);
      }
      wasOnline = online;
    }),
  );
}

/** Away at least this long, the app coming back counts as opening it again. */
const LONG_AWAY_MS = 30 * 60_000;

/**
 * Tell TanStack Query when the app is off screen, so the timed refetches
 * (shop open, slots, order status) stop there instead of running all day.
 * Coming back does not refetch by itself (refetchOnWindowFocus is off): prices
 * and products change at night, not mid-visit. Only after a long time away is
 * everything fetched again, as on a fresh open.
 */
export function bindFocusManager(queryClient: QueryClient) {
  let leftAt = 0;
  focusManager.setEventListener((setFocused) => {
    const sub = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      if (!active && !leftAt) leftAt = Date.now();
      if (active) {
        if (leftAt && Date.now() - leftAt > LONG_AWAY_MS) queryClient.invalidateQueries();
        leftAt = 0;
      }
      setFocused(active);
    });
    return () => sub.remove();
  });
}

/** true while the device has no usable internet. */
export function useIsOffline(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const sub = NetInfo.addEventListener((s) => setOffline(!isOnline(s)));
    return () => sub();
  }, []);
  return offline;
}

type QueryLike = { isLoading: boolean; isError: boolean; data: unknown; fetchStatus: "fetching" | "paused" | "idle" };

/** Loading = first fetch in flight; failed = errored, or paused offline with nothing cached. */
export function queryState(q: QueryLike): { loading: boolean; failed: boolean } {
  const noData = q.data === undefined;
  const paused = q.fetchStatus === "paused";
  return { loading: q.isLoading && noData && !paused, failed: (q.isError || paused) && noData };
}

/** Friendly message for a failed request. */
export function errorMessage(e: unknown, t: (k: "offlineError" | "serverError") => string): string {
  const msg = (e as Error)?.message ?? "";
  if (/network request failed|fetch failed|timeout|abort/i.test(msg)) return t("offlineError");
  return msg ? `${t("serverError")} (${msg})` : t("serverError");
}

type OrderKey = "offlineError" | "serverError" | "orderFailed" | "notDeliveredHere" | "orderRefused";

/** Why an order didn't go through. A refusal (wrong area, out of stock) says so plainly instead of reading like a network fault. */
export function orderErrorMessage(e: unknown, t: (k: OrderKey, vars?: Record<string, string>) => string): string {
  if (e instanceof ApiError && e.status === 409) {
    const name = /^(.+) is not delivered to this address$/.exec(e.message)?.[1];
    if (name) return t("notDeliveredHere", { name });
    return t("orderRefused", { reason: e.message });
  }
  return `${t("orderFailed")} ${errorMessage(e, t)}`;
}
