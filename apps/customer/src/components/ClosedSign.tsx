import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, View } from "react-native";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Circle, Line } from "react-native-svg";
import { AppText } from "./AppText";
import { Icon } from "./Icon";
import { useLang, useT } from "@/i18n";
import { radius, useTheme } from "@/theme";

const BOARD_W = 210;
const ROPE_H = 50;

/** The shop's door sign: a board on two ropes from one nail, swinging a little. */
function HangingBoard({ color, small }: { color: string; /** The tiny one for strips: no word, no swing. */ small?: boolean }) {
  const t = useT();
  const ta = useLang((s) => s.lang) === "ta";
  const k = small ? 0.42 : 0.74;
  const w = BOARD_W * k;
  const swing = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (small) return;
    const half = (toValue: number) => Animated.timing(swing, { toValue, duration: 1700, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([half(1), half(-1)]));
    loop.start();
    return () => loop.stop();
  }, [small, swing]);
  const rotate = swing.interpolate({ inputRange: [-1, 1], outputRange: ["-3.5deg", "3.5deg"] });

  return (
    <Animated.View style={{ width: w, alignItems: "center", transformOrigin: "50% 4%", transform: [{ rotate }] }}>
      <Svg width={w} height={ROPE_H * k} viewBox={`0 0 ${BOARD_W} ${ROPE_H}`}>
        <Line x1={BOARD_W / 2} y1={8} x2={34} y2={ROPE_H} stroke="#8A6B4E" strokeWidth={3} strokeLinecap="round" />
        <Line x1={BOARD_W / 2} y1={8} x2={BOARD_W - 34} y2={ROPE_H} stroke="#8A6B4E" strokeWidth={3} strokeLinecap="round" />
        <Circle cx={BOARD_W / 2} cy={8} r={7} fill="#5B4636" />
        <Circle cx={BOARD_W / 2 - 2} cy={6} r={2.2} fill="#B9A089" />
      </Svg>
      <View style={{ width: w, height: 74 * k, marginTop: -2, borderRadius: 16 * k, backgroundColor: color, padding: 6 * k, shadowColor: "#000", shadowOpacity: 0.22, shadowRadius: 10, shadowOffset: { width: 0, height: 6 }, elevation: small ? 0 : 6 }}>
        <View style={{ flex: 1, borderRadius: 11 * k, borderWidth: small ? 1 : 2, borderColor: "rgba(255,255,255,0.85)", alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}>
          {small ? null : (
            <AppText variant="display" color="#FFFFFF" numberOfLines={1} adjustsFontSizeToFit style={ta ? { fontSize: 17, lineHeight: 26 } : { fontSize: 23, lineHeight: 30, letterSpacing: 4 }}>
              {t("closedWord")}
            </AppText>
          )}
        </View>
      </View>
    </Animated.View>
  );
}

/** A small hanging sign for the one-line "closed today" strips. */
export function ClosedBadge({ color }: { color: string }) {
  return <HangingBoard color={color} small />;
}

/**
 * The home screen while the shop is closed: a frosted film over the products
 * with a glass card and the shop's hanging "CLOSED" sign. Says sorry, when it
 * opens again, and offers the two ways on: order for the next open day, or
 * shop the other section.
 */
export function ClosedSign({
  title,
  opens,
  orderLabel,
  onOrder,
  switchLabel,
  onSwitch,
}: {
  title: string;
  /** "Opens again: Tomorrow", when a day is known. */
  opens?: string | null;
  /** "Order for Tomorrow", when an open day can already be booked. */
  orderLabel?: string | null;
  onOrder?: () => void;
  /** "Shop grocery now", when the other section is there. */
  switchLabel?: string | null;
  onSwitch?: () => void;
}) {
  const { c, dark } = useTheme();
  const ios = Platform.OS === "ios";
  // A light film, so the products stay in view. Android has no safe blur here (see GlassDock),
  // so its glass is a little more solid to keep the words readable.
  const film = dark ? "rgba(20,17,16,0.38)" : "rgba(251,247,243,0.34)";
  const glass = dark ? `rgba(40,34,31,${ios ? 0.42 : 0.66})` : `rgba(255,255,255,${ios ? 0.36 : 0.62})`;
  const edge = dark ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.9)";
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(enter, { toValue: 1, duration: 380, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [enter]);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: enter }]}>
      <BlurView intensity={14} tint={dark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: film }]} />

      <Animated.View style={{ alignSelf: "center", width: "100%", maxWidth: 330, paddingHorizontal: 24, marginTop: 46, transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] }}>
        <View style={{ borderRadius: 26, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }}>
          <View style={{ borderRadius: 26, overflow: "hidden", borderWidth: 1.5, borderColor: edge }}>
            <BlurView intensity={dark ? 45 : 55} tint={dark ? "dark" : "light"}>
              <LinearGradient colors={[glass, dark ? "rgba(40,34,31,0.3)" : "rgba(255,255,255,0.28)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
              <View style={{ paddingTop: 78, paddingBottom: 14, paddingHorizontal: 14, alignItems: "center", gap: 4, backgroundColor: ios ? "transparent" : glass }}>
                <AppText variant="subtitle" style={{ textAlign: "center" }}>{title}</AppText>
                {opens ? (
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}>
                    <Icon name="clock" color={c.price} size={15} />
                    <AppText variant="bodyBold" color={c.price} style={{ flexShrink: 1, textAlign: "center", fontSize: 13, lineHeight: 19 }}>{opens}</AppText>
                  </View>
                ) : null}
                {orderLabel ? (
                  <Pressable onPress={onOrder} accessibilityRole="button" style={({ pressed }) => ({ alignSelf: "stretch", minHeight: 44, marginTop: 8, paddingHorizontal: 14, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: pressed ? c.primaryPressed : c.primary, alignItems: "center", justifyContent: "center" })}>
                    <AppText variant="bodyBold" color={c.onPrimary} style={{ textAlign: "center" }}>{orderLabel}</AppText>
                  </Pressable>
                ) : null}
                {switchLabel ? (
                  <Pressable onPress={onSwitch} accessibilityRole="button" hitSlop={4} style={({ pressed }) => ({ alignSelf: "stretch", minHeight: 40, marginTop: orderLabel ? 4 : 8, paddingHorizontal: 14, paddingVertical: 5, borderRadius: radius.pill, borderWidth: 1.5, borderColor: edge, backgroundColor: pressed ? "rgba(255,255,255,0.5)" : dark ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.35)", alignItems: "center", justifyContent: "center" })}>
                    <AppText variant="bodyBold" style={{ textAlign: "center", fontSize: 13, lineHeight: 19 }}>{switchLabel}</AppText>
                  </Pressable>
                ) : null}
              </View>
            </BlurView>
          </View>
        </View>
        {/* The sign hangs from a nail above the card and swings over its top */}
        <View pointerEvents="none" style={{ position: "absolute", top: -22, left: 0, right: 0, alignItems: "center" }}>
          <HangingBoard color={c.primary} />
        </View>
      </Animated.View>
    </Animated.View>
  );
}
