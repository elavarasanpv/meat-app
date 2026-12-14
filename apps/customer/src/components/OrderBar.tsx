import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Image, Pressable, View, type ImageSourcePropType } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { OrderStatus } from "@thanjozmart/shared";
import { AppText } from "./AppText";
import { statusKey } from "./StatusBadge";
import type { LiveOrder } from "@/hooks/useOrders";
import { useLocalName, useT } from "@/i18n";
import { useTheme, withAccent } from "@/theme";

export const ORDER_BAR_HEIGHT = 60;
/** Room the bar takes at the bottom of a screen: what the cart bar is lifted by, and what a page adds under its last row. */
export const ORDER_BAR_SPACE = ORDER_BAR_HEIGHT + 8;
/** With more than one order on the way, how long each one shows before the next. */
const TURN_MS = 4000;
const MAX_DOTS = 5;

/** One picture per step of the order's journey, so the bar changes as the order moves. */
const STEP_ART: Partial<Record<OrderStatus, ImageSourcePropType>> = {
  PLACED: require("@thanjozmart/assets/images/status-placed.webp"),
  DEALER_ASSIGNED: require("@thanjozmart/assets/images/status-shop.webp"),
  ACCEPTED: require("@thanjozmart/assets/images/status-accepted.webp"),
  PACKING: require("@thanjozmart/assets/images/status-packing.webp"),
  PACKED: require("@thanjozmart/assets/images/status-packed.webp"),
  RIDER_ASSIGNED: require("@thanjozmart/assets/images/status-rider.webp"),
  PICKED_UP: require("@thanjozmart/assets/images/status-pickedup.webp"),
  OUT_FOR_DELIVERY: require("@thanjozmart/assets/images/status-ontheway.webp"),
};
/** Grocery reads "Packing" as soon as the shop accepts, so it shows the packing picture then too. */
function artFor(status: OrderStatus, vertical: "meat" | "grocery" | "bakery"): ImageSourcePropType {
  if (vertical === "grocery" && status === "ACCEPTED") return STEP_ART.PACKING!;
  return STEP_ART[status] ?? STEP_ART.PLACED!;
}

type Props = {
  /** Orders still on their way to the customer, newest first. Nothing is drawn for an empty list. */
  orders: LiveOrder[];
  /** True on tab screens, where the tab bar already covers the bottom inset. */
  aboveTabBar?: boolean;
};

/**
 * Where the customer's order is, without leaving Home: the status in the same
 * words the tracking page uses, what is in the order, and "View" to track it.
 * It shows from the moment an order is placed until it is delivered (or
 * cancelled). Several orders take turns, with "1/2" and dots to say so.
 * The cart bar, when there is one, sits just above (see `raise` on CartBar).
 */
export function OrderBar({ orders, aboveTabBar = false }: Props) {
  const { c, dark } = useTheme();
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const many = orders.length > 1;

  // Slides up when the first order appears.
  const slide = useRef(new Animated.Value(1)).current;
  const visible = orders.length > 0;
  useEffect(() => {
    Animated.timing(slide, { toValue: visible ? 0 : 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [visible]);

  // One order at a time: the words lift away and the next order's rise in.
  const [turn, setTurn] = useState(0);
  const show = useRef(new Animated.Value(1)).current;
  const shift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!many) return;
    const timer = setInterval(() => {
      Animated.parallel([
        Animated.timing(show, { toValue: 0, duration: 180, useNativeDriver: true }),
        Animated.timing(shift, { toValue: -10, duration: 180, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]).start(() => {
        setTurn((n) => n + 1);
        shift.setValue(10);
        Animated.parallel([
          Animated.timing(show, { toValue: 1, duration: 220, useNativeDriver: true }),
          Animated.timing(shift, { toValue: 0, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        ]).start();
      });
    }, TURN_MS);
    return () => {
      clearInterval(timer);
      show.setValue(1);
      shift.setValue(0);
    };
  }, [many]);

  if (!visible) return null;
  const at = turn % orders.length;
  const o = orders[at];
  const g = withAccent(c, o.vertical_type, dark);
  const title = t(statusKey(o.status, o.vertical_type));
  const first = o.items[0] ? localName(o.items[0]) : o.display_id;
  const what = o.items.length > 1 ? t("obMore", { name: first, n: o.items.length - 1 }) : first;
  const open = () => router.push({ pathname: "/order/[id]", params: { id: o.id } });
  const dots = Math.min(orders.length, MAX_DOTS);

  return (
    <Animated.View
      pointerEvents="box-none"
      style={{ position: "absolute", left: 16, right: 16, bottom: (aboveTabBar ? 0 : insets.bottom) + 12, transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [0, 120] }) }] }}
    >
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${what}. ${t("view")}`}
        style={({ pressed }) => ({ height: ORDER_BAR_HEIGHT, borderRadius: ORDER_BAR_HEIGHT / 2, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, opacity: pressed ? 0.94 : 1, flexDirection: "row", alignItems: "center", paddingLeft: 8, paddingRight: 8, elevation: 8, shadowColor: "#000", shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } })}
      >
        <Animated.View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, opacity: show, transform: [{ translateY: shift }] }}>
          <Image source={artFor(o.status, o.vertical_type)} style={{ width: 46, height: 46 }} resizeMode="contain" />
          <View style={{ flex: 1 }}>
            <AppText variant="bodyBold" color={c.ink} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 15 }}>{title}</AppText>
            <AppText variant="caption" muted numberOfLines={1}>{what}</AppText>
          </View>
          <View style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1.5, borderColor: g.primary, backgroundColor: g.tintSoft, alignItems: "center", justifyContent: "center" }}>
            <AppText variant="bodyBold" color={g.primary} numberOfLines={1} style={{ fontSize: 13 }}>{t("view")}</AppText>
          </View>
        </Animated.View>
        {many ? (
          <View style={{ marginLeft: 8, paddingLeft: 8, paddingRight: 6, height: 36, borderLeftWidth: 1, borderLeftColor: c.border, alignItems: "center", justifyContent: "center", gap: 4 }}>
            <AppText variant="label" color={c.ink} style={{ fontSize: 12 }}>{at + 1}/{orders.length}</AppText>
            <View style={{ flexDirection: "row", gap: 3 }}>
              {Array.from({ length: dots }, (_, i) => (
                <View key={i} style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: i === Math.min(at, dots - 1) ? c.ink : c.border }} />
              ))}
            </View>
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}
