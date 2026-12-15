import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { ErrorArt, OfflineArt } from "./NetArt";
import { useIsOffline } from "@/lib/network";
import { useOfflineView } from "@/store/offline";
import { useT } from "@/i18n";
import { useTheme } from "@/theme";

/** Offline this long before the page comes up: a signal that drops for a second does not flash it. */
const WAIT_MS = 1200;

/**
 * The whole screen while the phone has no internet: the picture, what is
 * wrong, and Try again. It goes by itself the moment the internet is back.
 * "Use saved pages" puts it aside, so an order's delivery code (already on
 * the phone) can still be read at the door.
 */
export function OfflineScreen() {
  const { c } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const offline = useIsOffline();
  const kept = useOfflineView((s) => s.kept);
  const [due, setDue] = useState(false);
  const [checking, setChecking] = useState(false);
  const [still, setStill] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!offline) {
      setDue(false);
      setStill(false);
      useOfflineView.getState().reset();
      return;
    }
    const h = setTimeout(() => setDue(true), WAIT_MS);
    return () => clearTimeout(h);
  }, [offline]);

  const show = offline && due && !kept;
  useEffect(() => {
    Animated.timing(fade, { toValue: show ? 1 : 0, duration: 200, useNativeDriver: true }).start();
  }, [show]);
  if (!show) return null;

  const retry = async () => {
    setChecking(true);
    setStill(false);
    try {
      const s = await NetInfo.refresh();
      // Back online: the listener takes this page down. Still offline: say so.
      if (s.isConnected === false) setStill(true);
    } catch {
      setStill(true);
    } finally {
      setChecking(false);
    }
  };

  return (
    <Animated.View
      accessibilityViewIsModal
      style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, zIndex: 1000, elevation: 1000, opacity: fade, backgroundColor: c.ground, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, paddingTop: insets.top, paddingBottom: insets.bottom }}
    >
      <OfflineArt size={280} />
      <AppText variant="title" style={{ fontSize: 24, lineHeight: 30, textAlign: "center", marginTop: 20 }}>{t("offlineTitle")}</AppText>
      <AppText muted style={{ textAlign: "center", marginTop: 8 }}>{t(still ? "offlineStill" : "offlineError")}</AppText>
      <View style={{ alignSelf: "stretch", marginTop: 24 }}>
        <Button label={t("retry")} loading={checking} onPress={retry} />
      </View>
      <Pressable onPress={() => useOfflineView.getState().keep()} hitSlop={10} accessibilityRole="button" style={{ marginTop: 18, alignItems: "center", gap: 2 }}>
        <AppText variant="label" color={c.primary}>{t("offlineKeep")}</AppText>
        <AppText variant="caption" muted style={{ textAlign: "center" }}>{t("offlineKeepHint")}</AppText>
      </Pressable>
    </Animated.View>
  );
}

/** The whole screen when a page breaks while it is drawn: the picture, and Try again. */
export function CrashScreen({ onRetry }: { onRetry: () => void }) {
  const { c, dark } = useTheme();
  const t = useT();
  return (
    <View style={{ flex: 1, backgroundColor: c.ground, alignItems: "center", justifyContent: "center", paddingHorizontal: 32 }}>
      {/* this screen replaces the whole app, so it sets the status bar itself: dark icons on the light page */}
      <StatusBar style={dark ? "light" : "dark"} />
      <ErrorArt size={280} />
      <AppText variant="title" style={{ fontSize: 24, lineHeight: 30, textAlign: "center", marginTop: 20 }}>{t("errorTitle")}</AppText>
      <AppText muted style={{ textAlign: "center", marginTop: 8 }}>{t("crashBody")}</AppText>
      <View style={{ alignSelf: "stretch", marginTop: 24 }}>
        <Button label={t("retry")} onPress={onRetry} />
      </View>
    </View>
  );
}
