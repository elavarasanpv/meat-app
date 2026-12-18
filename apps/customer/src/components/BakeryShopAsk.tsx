import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Icon } from "@/components/Icon";
import { useT } from "@/i18n";
import { useCart } from "@/store/cart";
import { useShopAsk, type ShopAsk } from "@/store/shopAsk";
import { Accent, useTheme, withAccent } from "@/theme";

/**
 * Asked when a bakery item is added from a bakery the cart does not have yet.
 * One bakery in the cart: "this comes as a separate order with its own delivery
 * charge, add it?". Two already: one of them has to go first. Lives at the root,
 * so it shows over whichever screen the add was tapped on.
 */
export function BakeryShopAsk() {
  const theme = useTheme();
  const c = withAccent(theme.c, "bakery", theme.dark);
  const t = useT();
  const insets = useSafeAreaInsets();
  const ask = useShopAsk((s) => s.ask);
  const set = useShopAsk((s) => s.set);
  // What is shown stays while the sheet slides away.
  const [shown, setShown] = useState<ShopAsk | null>(ask);
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (ask) {
      setShown(ask);
      Animated.timing(progress, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    } else if (shown) {
      Animated.timing(progress, { toValue: 0, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => finished && setShown(null));
    }
  }, [ask]);
  if (!shown) return null;

  const close = () => set(null);
  const add = (dropDealer?: string) => {
    const s = useCart.getState();
    if (dropDealer) for (const i of s.baskets.bakery) if (i.dealerId === dropDealer) s.setActive("bakery"), useCart.getState().remove(i.productId);
    useCart.getState().upsert(shown.line);
    close();
  };
  const name = shown.line.dealerName ?? "";
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [360, 0] });
  return (
    <Modal visible transparent animationType="none" onRequestClose={close} statusBarTranslucent>
      <Accent value="bakery">
        <Animated.View style={{ flex: 1, backgroundColor: theme.tone.scrim, opacity: progress }}>
          <Pressable onPress={close} style={{ flex: 1 }} accessibilityLabel={t("close")} />
        </Animated.View>
        <Animated.View style={{ position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 20 + insets.bottom, gap: 14, transform: [{ translateY }] }}>
          <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: c.border }} />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14, marginTop: 4 }}>
            <View style={{ width: 52, height: 52, borderRadius: 18, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
              <Icon name="store" color={c.primary} size={24} />
            </View>
            <AppText variant="title" style={{ flex: 1, fontSize: 19, lineHeight: 24 }}>{t(shown.kind === "second" ? "bk_askSecondTitle" : "bk_askFullTitle")}</AppText>
          </View>
          {shown.kind === "second" ? (
            <>
              <AppText variant="body" muted style={{ lineHeight: 21 }}>{t("bk_askSecondBody", { have: shown.shops[0]?.dealerName ?? "", name })}</AppText>
              <View style={{ flexDirection: "row", gap: 10, marginTop: 4 }}>
                <Button label={t("cancel")} variant="soft" onPress={close} style={{ flex: 1 }} />
                <Button label={t("bk_askAdd")} onPress={() => add()} style={{ flex: 1 }} />
              </View>
            </>
          ) : (
            <>
              <AppText variant="body" muted style={{ lineHeight: 21 }}>{t("bk_askFullBody", { a: shown.shops[0]?.dealerName ?? "", b: shown.shops[1]?.dealerName ?? "", name })}</AppText>
              <View style={{ gap: 10, marginTop: 4 }}>
                {shown.shops.map((s) => <Button key={s.dealerId} label={t("bk_askDrop", { name: s.dealerName })} variant="soft" onPress={() => add(s.dealerId)} />)}
                <Button label={t("bk_askKeep")} onPress={close} />
              </View>
            </>
          )}
        </Animated.View>
      </Accent>
    </Modal>
  );
}
