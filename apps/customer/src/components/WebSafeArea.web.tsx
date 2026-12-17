import { useMemo, type ReactNode } from "react";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * Opened from the iPhone Home Screen, the web app runs full screen and iOS reports 34 pt at the
 * bottom for the home bar. Every bottom bar (tabs, cart's Place order, sheets) adds all of it,
 * which looks like an empty strip under the bar. ~20 pt already keeps buttons clear of the home
 * bar, so the web app hands that smaller figure to every screen. Phones without a home bar
 * (inset 0) and the Safari or Chrome tab (no inset) are unchanged.
 */
const HOME_BAR_TRIM = 14;

export function WebSafeArea({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const bottom = insets.bottom > HOME_BAR_TRIM + 6 ? insets.bottom - HOME_BAR_TRIM : insets.bottom;
  const value = useMemo(() => ({ ...insets, bottom }), [insets.top, insets.left, insets.right, bottom]);
  return <SafeAreaInsetsContext.Provider value={value}>{children}</SafeAreaInsetsContext.Provider>;
}
