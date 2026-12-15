import { useEffect, useRef, useState } from "react";
import { Animated, Easing, View, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
import { ErrorArt, OfflineArt } from "./NetArt";
import { useIsOffline } from "@/lib/network";
import { useT } from "@/i18n";
import { radius, useTheme } from "@/theme";

/** Placeholder block with a soft light sweep. Compose several to sketch a screen while it loads. */
export function Skeleton({ style }: { style?: ViewStyle }) {
  const { c, glow } = useTheme();
  const [width, setWidth] = useState(0);
  const sweep = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(sweep, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [sweep]);
  const band = Math.max(80, width * 0.6);
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={[{ backgroundColor: c.surface2, borderRadius: 12, overflow: "hidden" }, style]}>
      {width > 0 && (
        <Animated.View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, width: band, transform: [{ translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-band, width] }) }] }}>
          <LinearGradient colors={["rgba(255,255,255,0)", glow(0.55), "rgba(255,255,255,0)"]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ flex: 1 }} />
        </Animated.View>
      )}
    </View>
  );
}

/** Two product-card placeholders side by side (matches ProductCard sizing). */
export function ProductGridSkeleton({ cardWidth }: { cardWidth: number }) {
  const h = Math.round(cardWidth * 1.3);
  return (
    <View style={{ gap: 10 }}>
      <Skeleton style={{ width: 120, height: 22, marginLeft: 20 }} />
      <View style={{ flexDirection: "row", gap: 12, paddingHorizontal: 20 }}>
        <Skeleton style={{ width: cardWidth, height: h, borderRadius: radius.card }} />
        <Skeleton style={{ width: cardWidth, height: h, borderRadius: radius.card }} />
      </View>
    </View>
  );
}

/** A stack of list-row placeholders. */
export function ListSkeleton({ rows = 3, height = 76 }: { rows?: number; height?: number }) {
  return (
    <View style={{ gap: 10 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} style={{ height, borderRadius: 18 }} />
      ))}
    </View>
  );
}

type StateProps = { title?: string; message?: string; icon?: IconName; onRetry?: () => void; compact?: boolean };

/**
 * Something failed: what is wrong and Retry. The plain case (nothing loaded:
 * no internet, or the server could not be reached) gets the drawing; a page's
 * own message (closed, no address, nothing here) keeps its icon card.
 */
export function ErrorState({ title, message, icon, onRetry, compact }: StateProps) {
  const { c } = useTheme();
  const t = useT();
  const offline = useIsOffline();
  if (!title && !message && !icon && !compact) {
    return (
      <View style={{ alignItems: "center", paddingHorizontal: 24, paddingTop: 28, paddingBottom: 24 }}>
        {offline ? <OfflineArt size={240} /> : <ErrorArt size={240} />}
        <AppText variant="title" style={{ fontSize: 22, lineHeight: 28, textAlign: "center", marginTop: 16 }}>{offline ? t("offlineTitle") : t("errorTitle")}</AppText>
        <AppText muted style={{ textAlign: "center", marginTop: 6 }}>{offline ? t("offlineError") : t("serverError")}</AppText>
        {onRetry ? (
          <View style={{ width: 220, marginTop: 18 }}>
            <Button label={t("retry")} onPress={onRetry} />
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ alignItems: "center", gap: 10, padding: compact ? 16 : 24, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
      <View style={{ width: 56, height: 56, borderRadius: 20, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon ?? "bell"} color={c.primary} size={26} />
      </View>
      <AppText variant="subtitle" numberOfLines={1}>{title ?? (offline ? t("offlineTitle") : t("errorTitle"))}</AppText>
      <AppText variant="caption" muted numberOfLines={3} style={{ textAlign: "center" }}>
        {message ?? (offline ? t("offlineError") : t("serverError"))}
      </AppText>
      {onRetry ? <Button label={t("retry")} size="sm" onPress={onRetry} style={{ marginTop: 4 }} /> : null}
    </View>
  );
}

/** Nothing here yet: icon, title, optional action. */
export function EmptyState({ title, message, icon = "orders", actionLabel, onAction }: { title: string; message?: string; icon?: IconName; actionLabel?: string; onAction?: () => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
      <View style={{ width: 72, height: 72, borderRadius: 24, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} color={c.primary} size={32} />
      </View>
      <AppText variant="title" numberOfLines={1}>{title}</AppText>
      {message ? <AppText muted numberOfLines={2} style={{ textAlign: "center" }}>{message}</AppText> : null}
      {actionLabel && onAction ? (
        <View style={{ width: 220, marginTop: 4 }}>
          <Button label={actionLabel} size="sm" onPress={onAction} />
        </View>
      ) : null}
    </View>
  );
}
