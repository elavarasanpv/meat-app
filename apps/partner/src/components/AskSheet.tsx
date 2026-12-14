import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Btn, Txt, useC } from "@/ui";
import { Icon, type IconName } from "./Icon";

type Props = {
  visible: boolean;
  /** good: a step forward (green). danger: turning something down (red). */
  tone?: "good" | "danger";
  icon: IconName;
  title: string;
  message?: string;
  /** A figure shown large, like the amount being confirmed. */
  figure?: string;
  yesLabel: string;
  noLabel: string;
  busy?: boolean;
  /** What went wrong when "yes" failed; the sheet stays open to show it. */
  error?: string | null;
  onYes: () => void;
  onClose: () => void;
};

/**
 * "Are you sure?" in the app's own look: slides up from the bottom, the safe
 * choice on the left, the action on the right. Used instead of the phone's
 * plain grey box.
 */
export function AskSheet({ visible, tone = "good", icon, title, message, figure, yesLabel, noLabel, busy, error, onYes, onClose }: Props) {
  const c = useC();
  const insets = useSafeAreaInsets();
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

  const fg = tone === "danger" ? c.danger : c.success;
  const bg = tone === "danger" ? c.tint : c.successBg;
  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={busy ? undefined : onClose} statusBarTranslucent>
      <Animated.View style={{ flex: 1, backgroundColor: "#00000066", opacity: progress }}>
        <Pressable onPress={busy ? undefined : onClose} style={{ flex: 1 }} accessibilityLabel={noLabel} />
      </Animated.View>
      <Animated.View
        style={{
          position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28,
          padding: 20, paddingBottom: 20 + insets.bottom, gap: 14,
          transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [360, 0] }) }],
        }}
      >
        <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: c.border }} />
        <View style={{ alignItems: "center", gap: 10, marginTop: 4 }}>
          <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
            <Icon name={icon} color={fg} size={30} strokeWidth={2.4} />
          </View>
          {figure ? <Txt bold size={34} color={fg}>{figure}</Txt> : null}
          <Txt bold size={19} style={{ textAlign: "center" }}>{title}</Txt>
          {message ? <Txt size={14} muted style={{ textAlign: "center", lineHeight: 20 }}>{message}</Txt> : null}
        </View>
        {error ? (
          <View style={{ padding: 12, borderRadius: 14, backgroundColor: c.tint }}>
            <Txt size={13} color={c.danger} style={{ textAlign: "center" }}>{error}</Txt>
          </View>
        ) : null}
        <View style={{ flexDirection: "row", gap: 10, marginTop: 2 }}>
          <Btn label={noLabel} kind="soft" big disabled={busy} onPress={onClose} style={{ flex: 1 }} />
          <Btn label={yesLabel} kind={tone === "danger" ? "danger" : "success"} big loading={busy} onPress={onYes} style={{ flex: 1.4 }} />
        </View>
      </Animated.View>
    </Modal>
  );
}
