import { useEffect, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Animated, Easing, Modal, Pressable, View } from "react-native";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { useT } from "@/i18n";
import { useTheme } from "@/theme";

type Props = {
  visible: boolean;
  /** Amount shown on the Place order button. */
  amount: number;
  onConfirm: () => void;
  onClose: () => void;
};

/**
 * Shown when Place order is tapped on a meat order for a later day: the order
 * is at today's price, and we check with the customer before delivery if the
 * shop's price changes. Worded to reassure, not to warn.
 */
export function PriceNoteSheet({ visible, amount, onConfirm, onClose }: Props) {
  const { c, tone: tn } = useTheme();
  const insets = useSafeAreaInsets();
  const t = useT();
  const [mounted, setMounted] = useState(visible);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      Animated.timing(progress, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    } else if (mounted) {
      Animated.timing(progress, { toValue: 0, duration: 200, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => finished && setMounted(false));
    }
  }, [visible]);

  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [360, 0] });

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Animated.View style={{ flex: 1, backgroundColor: tn.scrim, opacity: progress }}>
        <Pressable onPress={onClose} style={{ flex: 1 }} accessibilityLabel={t("close")} />
      </Animated.View>
      <Animated.View style={{ position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16 + insets.bottom, transform: [{ translateY }] }}>
        <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: c.border }} />

        <View style={{ alignItems: "center", marginTop: 18, gap: 10 }}>
          <View style={{ width: 60, height: 60, borderRadius: 22, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
            <Icon name="tag" color={c.primary} size={28} />
          </View>
          <AppText variant="title" style={{ fontSize: 20, lineHeight: 26, textAlign: "center" }}>{t("priceNoteTitle")}</AppText>
          <AppText variant="body" muted style={{ textAlign: "center" }}>{t("priceNoteBody")}</AppText>
        </View>

        <View style={{ marginTop: 16, padding: 14, borderRadius: 18, backgroundColor: c.successBg, gap: 10 }}>
          {[t("priceNotePoint1"), t("priceNotePoint2")].map((line) => (
            <View key={line} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
              <View style={{ marginTop: 2 }}>
                <Icon name="check" color={c.successText} size={16} />
              </View>
              <AppText variant="caption" color={c.successText} style={{ flex: 1, fontSize: 13, lineHeight: 18 }}>{line}</AppText>
            </View>
          ))}
        </View>

        <View style={{ marginTop: 18, gap: 4 }}>
          <Button label={`${t("placeOrder")} · ₹ ${amount}`} onPress={onConfirm} />
          <Pressable onPress={onClose} accessibilityRole="button" hitSlop={6} style={{ alignSelf: "center", paddingVertical: 12, paddingHorizontal: 20 }}>
            <AppText variant="bodyBold" muted>{t("priceNoteBack")}</AppText>
          </Pressable>
        </View>
      </Animated.View>
    </Modal>
  );
}
