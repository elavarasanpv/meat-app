import { useEffect, useMemo, useRef } from "react";
import { Animated, Easing, ScrollView, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import Svg, { Circle, Path } from "react-native-svg";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/Icon";
import { useOrder, useOrderParts } from "@/hooks/useOrders";
import { useT } from "@/i18n";
import { dayLabel, slotWindow } from "@/lib/format";
import { playPlaced } from "@/lib/sounds";
import { Accent, BAKERY_HEADER, useTheme, withAccent } from "@/theme";

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);

const BADGE = 136;
const R = 62;
const RING_LEN = 2 * Math.PI * R;
const TICK = "M43 70 L61 88 L95 52";
const TICK_LEN = 76;
/** Sunny yellow that sits with both the ember and the green half of the brand. */
const SUN = "#F5B82E";

/** Confetti: where each piece lands (angle, distance), its size and whether it is a dot or a strip. */
const PIECES = Array.from({ length: 16 }, (_, i) => {
  const angle = (i / 16) * Math.PI * 2 + (i % 2 ? 0.18 : -0.1);
  const far = 92 + ((i * 37) % 46);
  return { x: Math.cos(angle) * far, y: Math.sin(angle) * far, size: 6 + ((i * 5) % 6), strip: i % 3 === 0, spin: i % 2 ? 220 : -160, tone: i % 4 };
});

/**
 * "Order placed" page shown right after checkout, in the colours of what was
 * bought (ember for meat, green for grocery): the circle draws itself, fills,
 * the tick is written in and confetti flies out; then the order number, the
 * delivery time and the amount, with Track order and Back to home.
 */
export default function OrderPlaced() {
  const theme = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const p = useLocalSearchParams<{ id: string; displayId?: string; amount?: string; vertical?: string }>();
  const o = useOrder(p.id).data;
  // Two bakeries: one order for the customer; the amount is both parts together.
  const group = useOrderParts(o);
  const section = o?.vertical_type ?? p.vertical;
  const vertical: "meat" | "grocery" | "bakery" = section === "grocery" ? "grocery" : section === "bakery" ? "bakery" : "meat";
  const c = withAccent(theme.c, vertical, theme.dark);

  const ring = useRef(new Animated.Value(0)).current;
  const fill = useRef(new Animated.Value(0)).current;
  const tick = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const rise = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;

  useEffect(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    playPlaced();
    Animated.sequence([
      Animated.timing(ring, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
      Animated.parallel([
        Animated.spring(fill, { toValue: 1, friction: 5, tension: 90, useNativeDriver: true }),
        Animated.timing(burst, { toValue: 1, duration: 1400, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.sequence([Animated.delay(140), Animated.timing(tick, { toValue: 1, duration: 360, easing: Easing.out(Easing.quad), useNativeDriver: false })]),
        Animated.stagger(110, rise.map((v) => Animated.timing(v, { toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true }))),
      ]),
    ]).start();
    // A soft ring keeps going out from the badge, so the page stays alive while it is open.
    const loop = Animated.loop(Animated.sequence([Animated.delay(700), Animated.timing(pulse, { toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true }), Animated.timing(pulse, { toValue: 0, duration: 0, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, []);

  const up = (v: Animated.Value) => ({ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] });
  const confetti = useMemo(() => [c.primary, SUN, c.successText, c.primaryPressed], [c.primary, c.successText, c.primaryPressed]);

  const displayId = o?.display_id ?? p.displayId;
  const amount = group.parts.length > 1 ? group.total : vertical === "bakery" && p.amount ? Number(p.amount) : o ? Number(o.final_amount ?? o.est_amount) : p.amount ? Number(p.amount) : null;
  const slot = o?.delivery_slots;
  const when = slot ? `${dayLabel(slot.starts_at, { today: t("today"), tomorrow: t("tomorrow") })}, ${slotWindow(slot.starts_at, slot.ends_at)}` : o?.is_quick ? t("quickDelivery") : null;
  const count = group.parts.length > 1 && group.items ? group.items : o?.order_items?.length ?? 0;
  const pay = o ? (o.payment_mode === "cod" ? t("payCod") : t("payUpi")) : null;

  const row = (icon: IconName, label: string, value: string | null, big?: boolean) =>
    value ? (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
          <Icon name={icon} color={c.price} size={18} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText variant="caption" muted>{label}</AppText>
          <AppText variant={big ? "price" : "bodyBold"} color={big ? c.price : undefined} style={big ? { fontSize: 20, lineHeight: 26 } : { fontSize: 15 }}>{value}</AppText>
        </View>
      </View>
    ) : null;

  return (
    <Accent value={vertical}>
      <View style={{ flex: 1, backgroundColor: c.ground }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: 16 }} showsVerticalScrollIndicator={false}>
          <LinearGradient
            colors={[...(vertical === "grocery" ? theme.tone.groceryHeader : vertical === "bakery" ? BAKERY_HEADER[theme.dark ? "dark" : "light"] : theme.tone.header)]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0.8, y: 1 }}
            style={{ paddingTop: insets.top + 44, paddingBottom: 34, paddingHorizontal: 24, alignItems: "center", borderBottomLeftRadius: 40, borderBottomRightRadius: 40, overflow: "hidden" }}
          >
            <View style={{ width: BADGE, height: BADGE, alignItems: "center", justifyContent: "center" }}>
              {PIECES.map((k, i) => (
                <Animated.View
                  key={i}
                  style={{
                    position: "absolute",
                    width: k.strip ? k.size * 0.6 : k.size,
                    height: k.strip ? k.size * 1.8 : k.size,
                    borderRadius: k.size,
                    backgroundColor: confetti[k.tone],
                    opacity: burst.interpolate({ inputRange: [0, 0.1, 0.75, 1], outputRange: [0, 1, 1, 0] }),
                    transform: [
                      { translateX: burst.interpolate({ inputRange: [0, 1], outputRange: [k.x * 0.5, k.x] }) },
                      { translateY: burst.interpolate({ inputRange: [0, 1], outputRange: [k.y * 0.5, k.y > 0 ? k.y * 0.6 : k.y] }) },
                      { rotate: burst.interpolate({ inputRange: [0, 1], outputRange: ["0deg", `${k.spin}deg`] }) },
                    ],
                  }}
                />
              ))}
              <Animated.View
                style={{
                  position: "absolute",
                  width: BADGE,
                  height: BADGE,
                  borderRadius: BADGE / 2,
                  borderWidth: 3,
                  borderColor: c.primary,
                  opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
                  transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }],
                }}
              />
              <Animated.View style={{ position: "absolute", width: BADGE - 12, height: BADGE - 12, borderRadius: BADGE / 2, backgroundColor: c.primary, opacity: fill, transform: [{ scale: fill.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }] }} />
              <Svg width={BADGE} height={BADGE} viewBox={`0 0 ${BADGE} ${BADGE}`}>
                <AnimatedCircle
                  cx={BADGE / 2}
                  cy={BADGE / 2}
                  r={R}
                  fill="none"
                  stroke={c.primary}
                  strokeWidth={5}
                  strokeLinecap="round"
                  strokeDasharray={RING_LEN}
                  strokeDashoffset={ring.interpolate({ inputRange: [0, 1], outputRange: [RING_LEN, 0] })}
                  transform={`rotate(-90 ${BADGE / 2} ${BADGE / 2})`}
                />
                <AnimatedPath d={TICK} fill="none" stroke={c.onPrimary} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={TICK_LEN} strokeDashoffset={tick.interpolate({ inputRange: [0, 1], outputRange: [TICK_LEN, 0] })} />
              </Svg>
            </View>

            <Animated.View style={[{ alignItems: "center", gap: 6, marginTop: 26 }, up(rise[0])]}>
              <AppText variant="display" style={{ fontSize: 26, lineHeight: 34, textAlign: "center" }}>{t("orderPlacedSuccess")}</AppText>
              <AppText muted style={{ textAlign: "center", fontSize: 15 }}>{t("placedSub")}</AppText>
            </Animated.View>
          </LinearGradient>

          <Animated.View style={[{ marginHorizontal: 20, marginTop: 20, padding: 18, borderRadius: 24, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, gap: 16 }, up(rise[1])]}>
            {row("receipt", t("orderIdLabel"), displayId ? `#${displayId}` : null)}
            {group.parts.length > 1 ? row("shop", t("bk_orderParts", { n: group.parts.length }), group.parts.map((x) => x.shopName).filter(Boolean).join(" + ") || t("bk_twoDeliveries", { n: group.parts.length })) : null}
            {row("clock", t("deliverySlot"), when)}
            {row("cart", t("placedItems"), count ? (count === 1 ? t("itemsCountOne") : t("itemsCount", { n: count })) : null)}
            <View style={{ borderTopWidth: 1.5, borderStyle: "dashed", borderColor: c.border }} />
            {row("tag", pay ? `${t("toPay")} · ${pay}` : t("toPay"), amount != null ? `₹ ${amount}` : null, true)}
          </Animated.View>
        </ScrollView>

        <Animated.View style={[{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: insets.bottom + 14, gap: 10 }, up(rise[2])]}>
          <Button label={t("trackOrder")} icon="scooter" onPress={() => router.replace({ pathname: "/order/[id]", params: { id: p.id, placed: "1" } })} />
          <Button label={t("backHome")} variant="outline" icon="home" onPress={() => router.replace("/(tabs)")} />
        </Animated.View>
      </View>
    </Accent>
  );
}
