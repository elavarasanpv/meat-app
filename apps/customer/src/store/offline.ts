import { create } from "zustand";

/**
 * While offline the app shows a full page saying so. The customer can put it
 * aside ("use saved pages") to reach what the phone already has, such as an
 * order's delivery code; the thin strip stands in until the internet is back.
 */
export const useOfflineView = create<{ kept: boolean; keep: () => void; reset: () => void }>((set) => ({
  kept: false,
  keep: () => set({ kept: true }),
  reset: () => set({ kept: false }),
}));
