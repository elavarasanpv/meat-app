import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Image, Modal, Pressable, ScrollView, View, type StyleProp, type ViewStyle } from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Photo } from "./Photo";
import { ProductPhoto } from "./ProductPhoto";
import { useForTomorrow } from "@/hooks/useCatalog";
import { istDay, useShopDays } from "@/hooks/useOrders";
import { useLocalName, useT } from "@/i18n";
import { cartImage } from "@/lib/images";
import { useCart, type CartItem } from "@/store/cart";
import { useVertical } from "@/store/vertical";
import { useTheme } from "@/theme";

/**
 * A meat basket that cannot go as one order: some items are tomorrow's
 * specials, the rest are today's, and no day takes them all. Null when the
 * basket is fine (or still loading).
 */
export function useSplitBasket(productIds?: string[]): { today: CartItem[]; later: CartItem[] } | null {
  const items = useCart((s) => s.items);
  const forTomorrow = useForTomorrow();
  const { days } = useShopDays("meat", productIds);
  if (!productIds?.length || !days) return null;
  if (days[istDay()] !== false || days[istDay(Date.now() + 86_400_000)] !== false) return null;
  const mine = items.filter((i) => productIds.includes(i.productId));
  const later = mine.filter((i) => forTomorrow(i.productId));
  const today = mine.filter((i) => !forTomorrow(i.productId));
  return later.length && today.length ? { today, later } : null;
}

const ART = require("@thanjozmart/assets/images/split-basket.webp");

/** The sad basket with a hand taking one pack out. */
function SplitIcon({ size = 150 }: { size?: number }) {
  const bob = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(bob, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(bob, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, []);
  return (
    <Animated.View style={{ transform: [{ translateY: bob.interpolate({ inputRange: [0, 1], outputRange: [0, -5] }) }, { rotate: bob.interpolate({ inputRange: [0, 1], outputRange: ["-2deg", "2deg"] }) }] }}>
      <Image source={ART} style={{ width: size, height: size }} resizeMode="contain" />
    </Animated.View>
  );
}

function Group({ label, icon, items, action, primary, onPress }: { label: string; icon: "clock" | "tag"; items: CartItem[]; action: string; primary?: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const localName = useLocalName();
  return (
    <View style={{ padding: 12, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: primary ? c.tint : c.border, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flexDirection: "row" }}>
          {items.slice(0, 3).map((it, i) => {
            const img = cartImage(it);
            return (
              <View key={it.productId} style={{ width: 40, height: 40, borderRadius: 12, marginLeft: i ? -10 : 0, backgroundColor: c.tintSoft, borderWidth: 2, borderColor: c.surface, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                {img ? (it.vertical === "bakery" ? <ProductPhoto source={img} width={40} inset={0.08} /> : <Photo source={img} style={{ width: 34, height: 34 }} />) : <AppText variant="bodyBold" color={c.price}>{it.name.charAt(0)}</AppText>}
              </View>
            );
          })}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Icon name={icon} color={c.price} size={13} />
            <AppText variant="label" color={c.price} style={{ fontSize: 12 }}>{label}</AppText>
          </View>
          <AppText variant="bodyBold" numberOfLines={2} style={{ fontSize: 13.5, lineHeight: 19 }}>{items.map((it) => localName({ name: it.name, name_ta: it.nameTa })).join(", ")}</AppText>
        </View>
      </View>
      <Button label={action} size="sm" variant={primary ? "primary" : "outline"} onPress={onPress} style={{ height: 44 }} />
    </View>
  );
}

/**
 * The warning in the cart for a basket that cannot go as one order, and the
 * sheet behind it: which items are today's, which are tomorrow's, and a
 * button to carry on with either set (the other set leaves the basket, to be
 * ordered next), or go back to Home. The sheet opens by itself the first time.
 */
export function SplitBasketNote({ split, style }: { split: { today: CartItem[]; later: CartItem[] }; style?: StyleProp<ViewStyle> }) {
  const { c, tone: tn } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const remove = useCart((s) => s.remove);
  const setVertical = useVertical((s) => s.set);
  const [visible, setVisible] = useState(true);
  const [mounted, setMounted] = useState(true);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      Animated.timing(progress, { toValue: 1, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    } else if (mounted) {
      Animated.timing(progress, { toValue: 0, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => finished && setMounted(false));
    }
  }, [visible]);

  const close = () => setVisible(false);
  // Keeping one set takes the other out; with that this note (and its sheet) goes away.
  const keep = (drop: CartItem[]) => drop.forEach((it) => remove(it.productId));
  const home = () => {
    setMounted(false);
    setVertical("meat");
    router.push("/(tabs)");
  };

  return (
    <>
      <Pressable onPress={() => setVisible(true)} accessibilityRole="button" style={[{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }, style]}>
        <Icon name="clock" color={c.price} size={18} />
        <AppText variant="bodyBold" style={{ flex: 1, fontSize: 13.5, lineHeight: 19 }}>{t("splitNote")}</AppText>
        <AppText variant="label" color={c.price} style={{ fontSize: 12.5 }}>{t("splitSee")}</AppText>
      </Pressable>

      <Modal visible={mounted} transparent animationType="none" onRequestClose={close} statusBarTranslucent>
        <Animated.View style={{ flex: 1, backgroundColor: tn.scrim, opacity: progress }}>
          <Pressable onPress={close} style={{ flex: 1 }} accessibilityLabel={t("close")} />
        </Animated.View>
        <Animated.View style={{ position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "88%", backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 12, paddingBottom: 12 + insets.bottom, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [560, 0] }) }] }}>
          <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: c.border }} />
          <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 14 }}>
            <View style={{ alignItems: "center", gap: 8 }}>
              <SplitIcon />
              <AppText variant="title" style={{ fontSize: 20, lineHeight: 27, textAlign: "center" }}>{t("splitTitle")}</AppText>
              <AppText variant="body" muted style={{ textAlign: "center" }}>{t("splitBody")}</AppText>
            </View>

            <View style={{ marginTop: 16, gap: 10 }}>
              <Group label={t("splitToday")} icon="clock" items={split.today} action={t("splitKeepToday")} primary onPress={() => keep(split.later)} />
              <Group label={t("splitTomorrow")} icon="tag" items={split.later} action={t("splitKeepTomorrow")} onPress={() => keep(split.today)} />
            </View>

            <AppText variant="caption" muted style={{ textAlign: "center", marginTop: 12 }}>{t("splitHint")}</AppText>
            <Pressable onPress={home} accessibilityRole="button" hitSlop={6} style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 12, paddingHorizontal: 20 }}>
              <Icon name="back" color={c.muted} size={14} />
              <AppText variant="bodyBold" muted>{t("splitHome")}</AppText>
            </Pressable>
          </ScrollView>
        </Animated.View>
      </Modal>
    </>
  );
}
