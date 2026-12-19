import { isNewReply, useCakeSeen } from "@/store/cakeSeen";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { Animated, Easing, Modal, Pressable, ScrollView, TextInput, View } from "react-native";
import { useKeyboardHeight } from "@/hooks/useKeyboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import Svg, { Circle, Ellipse, G, Path, Polygon, Rect } from "react-native-svg";
import { LinearGradient } from "expo-linear-gradient";
import type { CakeRequestState } from "@thanjozmart/shared";
import { AppText } from "./AppText";
import { Icon, type IconName } from "./Icon";
import type { BakerySlot } from "@/hooks/useBakery";
import { pickCakePhoto, useCakeShops, useMyCakeRequests } from "@/hooks/useCake";
import { useT, type TKey } from "@/i18n";
import { dayLabel, slotWindow } from "@/lib/format";
import { useTheme, type Colors } from "@/theme";

export const rupee = (n: number | null | undefined) => `₹${Math.round(Number(n ?? 0)).toLocaleString("en-IN")}`;
export const kilo = (n: number) => `${n} kg`;

/** "Sat" for an ISO time, in Indian time. */
const weekday = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { weekday: "short", timeZone: "Asia/Kolkata" });

/** "Tomorrow (Sat) · 4 – 6 PM" */
export function useWhen() {
  const t = useT();
  const names = { today: t("today"), tomorrow: t("tomorrow") };
  return (w: { startsAt: string; endsAt: string }) => `${dayLabel(w.startsAt, names)} (${weekday(w.startsAt)}) · ${slotWindow(w.startsAt, w.endsAt)}`;
}

/** Whose turn it is decides the colour: the customer's (warm), the bakery's (blue), done (green), closed (grey). */
export function cakeLook(c: Colors, status: CakeRequestState): { bg: string; fg: string; icon: IconName } {
  if (status === "quoted" || status === "accepted") return { bg: c.warningBg, fg: c.warningText, icon: "bell" };
  if (status === "sent" || status === "paid") return { bg: c.infoBg, fg: c.infoText, icon: "clock" };
  if (status === "confirmed") return { bg: c.successBg, fg: c.successText, icon: "check" };
  return { bg: c.surface2, fg: c.muted, icon: "close" };
}

export function CakeChip({ status }: { status: CakeRequestState }) {
  const { c } = useTheme();
  const t = useT();
  const look = cakeLook(c, status);
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: 9, height: 24, borderRadius: 12, backgroundColor: look.bg, flexDirection: "row", alignItems: "center", gap: 5 }}>
      <Icon name={look.icon} color={look.fg} size={12} strokeWidth={2.4} />
      <AppText variant="label" color={look.fg} style={{ fontSize: 11.5 }}>{t(`ck_c_${status}` as TKey)}</AppText>
    </View>
  );
}

/** A little two-tier cake with a candle. */
export function CakeArt({ size = 64 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Path d="M32 3c2.2 2.6 3.2 4.3 3.2 5.8a3.2 3.2 0 0 1-6.4 0C28.800 7.3 29.800 5.600 32 3z" fill="#E4461F" />
      <Rect x="30" y="11" width="4" height="10" rx="1.5" fill="#F6C97A" />
      <Rect x="17" y="21" width="30" height="14" rx="5" fill="#7A4424" />
      <Path d="M17 28c3.500 3.500 5.500-1.500 9 1.500s5.500-2 9 1 6-3 12-2.500V26a5 5 0 0 0-5-5H22a5 5 0 0 0-5 5z" fill="#FFF6EA" />
      <Rect x="9" y="35" width="46" height="17" rx="6" fill="#5A2F17" />
      <Path d="M9 43c4.500 3.500 6.500-1.500 11.5 1.5s6.500-2 11.500 1 6.500-2 11.500 1 7-3 11.500-2.500V41a6 6 0 0 0-6-6H15a6 6 0 0 0-6 6z" fill="#FFF6EA" />
      <Rect x="4" y="52" width="56" height="5" rx="2.5" fill="#E2C9A6" />
    </Svg>
  );
}

/**
 * On bakery Home: "Want your own design?" with the way in, and the customer's
 * own requests when there are any. Nothing is shown where no bakery takes
 * custom cakes.
 */
/** Every cake for the custom cake card is drawn on the same canvas, tall on purpose: the card shows it with the top standing out above its edge. */
type ArtProps = { width?: number };
const artSize = (width: number) => ({ width, height: (width * 140) / 120, viewBox: "0 0 120 140" });

/** The stand and the two tiers every drawn cake shares; the colours make it a different cake. */
function Tiers({ low, lowShade, top, icing = "#FFF6EA" }: { low: string; lowShade: string; top: string; icing?: string }) {
  return (
    <G>
      <Ellipse cx="60" cy="132" rx="48" ry="6" fill="#FFF6EA" />
      <Ellipse cx="60" cy="131" rx="48" ry="5" fill="#F3E3D0" />
      <Rect x="18" y="94" width="84" height="36" rx="8" fill={low} />
      <Rect x="18" y="118" width="84" height="12" rx="6" fill={lowShade} />
      <Rect x="33" y="62" width="54" height="36" rx="7" fill={top} />
      <Rect x="33" y="60" width="54" height="11" rx="5.5" fill={icing} />
      <Rect x="40" y="64" width="6" height="14" rx="3" fill={icing} />
      <Rect x="55" y="64" width="6" height="10" rx="3" fill={icing} />
      <Rect x="71" y="64" width="6" height="16" rx="3" fill={icing} />
      <Rect x="18" y="90" width="84" height="12" rx="6" fill={icing} />
      <Rect x="26" y="95" width="7" height="16" rx="3.5" fill={icing} />
      <Rect x="45" y="95" width="7" height="11" rx="3.5" fill={icing} />
      <Rect x="64" y="95" width="7" height="18" rx="3.5" fill={icing} />
      <Rect x="84" y="95" width="7" height="12" rx="3.5" fill={icing} />
    </G>
  );
}

/** For a child: a bright cake with a bunny sitting on top and two balloons. */
export function CakeKidArt({ width = 108 }: ArtProps) {
  return (
    <Svg {...artSize(width)}>
      {/* balloons on their strings */}
      <Path d="M24 27 Q27 46 39 62" stroke="#FFF6EA" strokeWidth={1.4} fill="none" strokeLinecap="round" />
      <Path d="M97 31 Q93 48 81 62" stroke="#FFF6EA" strokeWidth={1.4} fill="none" strokeLinecap="round" />
      <Path d="M22 25 L26 25 L24 28.5 Z" fill="#EF476F" />
      <Ellipse cx="24" cy="14" rx="9.5" ry="11.5" fill="#EF476F" />
      <Ellipse cx="20.5" cy="10" rx="2.4" ry="3.6" fill="#FFFFFF" opacity={0.55} />
      <Path d="M95 29 L99 29 L97 32.5 Z" fill="#3DBE8B" />
      <Ellipse cx="97" cy="18" rx="9.5" ry="11.5" fill="#3DBE8B" />
      <Ellipse cx="93.5" cy="14" rx="2.4" ry="3.6" fill="#FFFFFF" opacity={0.55} />
      {/* the bunny: ears, body (behind the icing), head and face */}
      <G rotation={-9} originX={52} originY={26}>
        <Ellipse cx="52" cy="13" rx="5.2" ry="13" fill="#FF9FBA" />
        <Ellipse cx="52" cy="14" rx="2.4" ry="8.5" fill="#FFD6E2" />
      </G>
      <G rotation={9} originX={68} originY={26}>
        <Ellipse cx="68" cy="13" rx="5.2" ry="13" fill="#FF9FBA" />
        <Ellipse cx="68" cy="14" rx="2.4" ry="8.5" fill="#FFD6E2" />
      </G>
      <Ellipse cx="60" cy="56" rx="13" ry="10" fill="#FF8DAD" />
      <Circle cx="60" cy="38" r="14.5" fill="#FF9FBA" />
      <Ellipse cx="60" cy="43" rx="6.4" ry="4.8" fill="#FFFFFF" />
      <Ellipse cx="60" cy="40.8" rx="2" ry="1.5" fill="#3A2416" />
      <Path d="M57.4 44.2 Q60 46.800 62.600 44.2" stroke="#3A2416" strokeWidth={1.2} fill="none" strokeLinecap="round" />
      <Circle cx="54" cy="35" r="1.9" fill="#3A2416" />
      <Circle cx="66" cy="35" r="1.9" fill="#3A2416" />
      <Circle cx="50.5" cy="41.5" r="2.5" fill="#FF6F97" opacity={0.75} />
      <Circle cx="69.5" cy="41.5" r="2.5" fill="#FF6F97" opacity={0.75} />
      <Tiers low="#4FB3E8" lowShade="#3A9BD0" top="#FFD166" icing="#FFFFFF" />
      {/* stars and dots */}
      <Polygon points="34.0,107.5 35.2,110.4 38.3,110.6 35.9,112.6 36.6,115.6 34.0,114.0 31.4,115.6 32.1,112.6 29.7,110.6 32.8,110.4" fill="#EF476F" />
      <Polygon points="76.0,107.5 77.2,110.4 80.3,110.6 77.9,112.6 78.6,115.6 76.0,114.0 73.4,115.6 74.1,112.6 71.7,110.6 74.8,110.4" fill="#3DBE8B" />
      <Polygon points="42.0,120.4 42.9,122.7 45.4,122.9 43.5,124.5 44.1,126.9 42.0,125.6 39.9,126.9 40.5,124.5 38.6,122.9 41.1,122.7" fill="#FFD166" />
      <Polygon points="60.0,80.4 60.9,82.7 63.4,82.9 61.5,84.5 62.1,86.9 60.0,85.6 57.9,86.9 58.5,84.5 56.6,82.9 59.1,82.7" fill="#FFFFFF" />
      <Circle cx="57" cy="122" r="2.2" fill="#EF476F" />
      <Circle cx="94" cy="116" r="2" fill="#FFD166" />
      <Circle cx="26" cy="122" r="2" fill="#FFFFFF" />
      <Circle cx="80" cy="85" r="1.800" fill="#4FB3E8" />
    </Svg>
  );
}

/** For Amma and Appa's anniversary: a cream cake with gold icing, red roses and two hearts on top. */
export function CakeCoupleArt({ width = 108 }: ArtProps) {
  return (
    <Svg {...artSize(width)}>
      <Path d="M26 17 L27.4 20.6 L31 22 L27.4 23.4 L26 27 L24.6 23.4 L21 22 L24.6 20.6 Z" fill="#F2B544" />
      <Path d="M98 40.5 L99.0 43.0 L101.5 44 L99.0 45.0 L98 47.5 L97.0 45.0 L94.5 44 L97.0 43.0 Z" fill="#FFF6EA" />
      <Path d="M92 6 L93.1 8.9 L96 10 L93.1 11.1 L92 14 L90.9 11.1 L88 10 L90.9 8.9 Z" fill="#F2B544" />
      {/* two hearts on gold sticks */}
      <Path d="M53 24 L55 62" stroke="#E9C46A" strokeWidth={2} strokeLinecap="round" />
      <Path d="M73 28 L68 62" stroke="#E9C46A" strokeWidth={2} strokeLinecap="round" />
      <Path d="M74.0 29.3 C60.7 20.8, 63.3 7.9, 74.0 14.1 C84.8 7.9, 87.5 20.8, 74.0 29.3 Z" fill="#FF8FA3" />
      <Path d="M52.0 25.7 C34.1 14.1, 37.6 -3.2, 52.0 5.2 C66.5 -3.2, 70.2 14.1, 52.0 25.7 Z" fill="#D7263D" />
      <Path d="M45.5 9.500 c2-2.400 4.400-2.600 6-1.600" stroke="#FF9AA8" strokeWidth={1.6} strokeLinecap="round" fill="none" />
      <Tiers low="#FFF8EE" lowShade="#EAD7BB" top="#FFF8EE" icing="#E9C46A" />
      {/* pearls */}
      <Circle cx="40" cy="124" r="1.800" fill="#E9C46A" />
      <Circle cx="50" cy="124" r="1.800" fill="#E9C46A" />
      <Circle cx="60" cy="124" r="1.800" fill="#E9C46A" />
      <Circle cx="70" cy="124" r="1.800" fill="#E9C46A" />
      <Circle cx="80" cy="124" r="1.800" fill="#E9C46A" />
      {/* roses with their leaves */}
      <Ellipse cx="21" cy="96" rx="5" ry="2.6" fill="#4C9A5B" />
      <Ellipse cx="42" cy="93" rx="4.5" ry="2.4" fill="#4C9A5B" />
      <Circle cx="29" cy="91" r="7" fill="#D7263D" />
      <Path d="M25.500 91 a3.500 3.500 0 1 1 3.500 3.500 M29 88.5 a2.500 2.500 0 0 1 2.500 2.500" stroke="#9E1B2E" strokeWidth={1.3} fill="none" strokeLinecap="round" />
      <Circle cx="38" cy="87" r="4.8" fill="#E8485C" />
      <Path d="M36 87 a2 2 0 1 1 2 2" stroke="#9E1B2E" strokeWidth={1.1} fill="none" strokeLinecap="round" />
      <Ellipse cx="99" cy="122" rx="4.5" ry="2.4" fill="#4C9A5B" />
      <Circle cx="92" cy="118" r="6" fill="#D7263D" />
      <Path d="M89 118 a3 3 0 1 1 3 3 M92 116 a2 2 0 0 1 2 2" stroke="#9E1B2E" strokeWidth={1.2} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

/** For a partner: a chocolate and strawberry cake with a heart and two stars on sticks. */
export function CakeTopperArt({ width = 108 }: ArtProps) {
  return (
    <Svg {...artSize(width)}>
      <Path d="M14 25 L15.4 28.6 L19 30 L15.4 31.4 L14 35 L12.6 31.4 L9 30 L12.6 28.6 Z" fill="#F2B544" />
      <Path d="M106 12 L107.1 14.9 L110 16 L107.1 17.1 L106 20 L104.9 17.1 L102 16 L104.9 14.9 Z" fill="#F2B544" />
      <Path d="M101 48.5 L102.0 51.0 L104.5 52 L102.0 53.0 L101 55.5 L100.0 53.0 L97.5 52 L100.0 51.0 Z" fill="#FFF6EA" />
      {/* toppers: sticks first, then what sits on them */}
      <Path d="M43 62 L36 38" stroke="#E9C46A" strokeWidth={2} strokeLinecap="round" />
      <Path d="M77 62 L84 38" stroke="#E9C46A" strokeWidth={2} strokeLinecap="round" />
      <Rect x="59" y="24" width="2.4" height="38" rx="1.2" fill="#E9C46A" />
      <Polygon points="35.0,22.0 37.4,27.8 43.6,28.2 38.8,32.2 40.3,38.3 35.0,35.0 29.7,38.3 31.2,32.2 26.4,28.2 32.6,27.8" fill="#FFD166" />
      <Polygon points="85.0,22.0 87.4,27.8 93.6,28.2 88.8,32.2 90.3,38.3 85.0,35.0 79.7,38.3 81.2,32.2 76.4,28.2 82.6,27.8" fill="#FFD166" />
      <Path d="M60.200 31 C 43 20, 46.500 3.500, 60.200 11.500 C 74 3.500, 77.500 20, 60.200 31 Z" fill="#E4461F" />
      <Path d="M52 12.500 c2-2.200 4.200-2.400 5.600-1.500" stroke="#FFB4A0" strokeWidth={1.6} strokeLinecap="round" fill="none" />
      <Tiers low="#6B3A1E" lowShade="#5A2F17" top="#F4A9B8" />
      {/* sprinkles */}
      <Circle cx="50" cy="84" r="1.800" fill="#FFFFFF" />
      <Circle cx="64" cy="88" r="1.800" fill="#FFD166" />
      <Circle cx="80" cy="86" r="1.800" fill="#FFFFFF" />
      <Circle cx="38" cy="88" r="1.600" fill="#FFD166" />
      <Circle cx="37" cy="120" r="2" fill="#F2B544" />
      <Circle cx="57" cy="123" r="2" fill="#F4A9B8" />
      <Circle cx="77" cy="119" r="2" fill="#F2B544" />
      <Circle cx="93" cy="123" r="1.800" fill="#F4A9B8" />
    </Svg>
  );
}

/** "I saw this cake": a phone showing a cake picture, with a heart on it. */
export function CakePhoneArt({ width = 108 }: ArtProps) {
  return (
    <Svg {...artSize(width)}>
      <Ellipse cx="62" cy="133" rx="34" ry="4.5" fill="#000000" opacity={0.16} />
      <Path d="M13 35 L14.4 38.6 L18 40 L14.4 41.4 L13 45 L11.6 41.4 L8 40 L11.6 38.6 Z" fill="#F2B544" />
      <Path d="M108 56.5 L109.0 59.0 L111.5 60 L109.0 61.0 L108 63.5 L107.0 61.0 L104.5 60 L107.0 59.0 Z" fill="#FFF6EA" />
      <G rotation={-7} originX={60} originY={70}>
        {/* the phone */}
        <Rect x="28" y="6" width="64" height="124" rx="12" fill="#2B2118" />
        <Rect x="32" y="11" width="56" height="114" rx="8" fill="#FFF8EE" />
        <Rect x="51" y="14" width="18" height="4.5" rx="2.25" fill="#2B2118" />
        {/* a post: who shared it, the picture, the caption */}
        <Circle cx="39.5" cy="27" r="3.2" fill="#C8854F" />
        <Rect x="45.5" y="25.2" width="22" height="3.600" rx="1.800" fill="#E2CDB5" />
        <Rect x="36" y="34" width="48" height="62" rx="6" fill="#FBD9CB" />
        <Ellipse cx="60" cy="87.5" rx="19" ry="2.800" fill="#E9B9A4" />
        <Rect x="44.500" y="70" width="31" height="17" rx="4" fill="#6B3A1E" />
        <Rect x="44.500" y="68" width="31" height="6.5" rx="3.25" fill="#FFF6EA" />
        <Rect x="49" y="70" width="3.600" height="8.5" rx="1.800" fill="#FFF6EA" />
        <Rect x="62" y="70" width="3.600" height="6.5" rx="1.800" fill="#FFF6EA" />
        <Rect x="50.500" y="55" width="19" height="15" rx="3.500" fill="#F4A9B8" />
        <Rect x="50.500" y="53.5" width="19" height="5.5" rx="2.75" fill="#FFF6EA" />
        <Rect x="58.900" y="43.5" width="2.200" height="10" rx="1.100" fill="#E9C46A" />
        <Ellipse cx="60" cy="40.5" rx="2.300" ry="3.400" fill="#E4461F" />
        <Path d="M40.5 109.0 C34.4 105.0, 35.6 99.1, 40.5 101.9 C45.5 99.1, 46.7 105.0, 40.5 109.0 Z" fill="#E4461F" />
        <Rect x="47" y="102.2" width="30" height="3.600" rx="1.800" fill="#E2CDB5" />
        <Rect x="36" y="110" width="36" height="3.600" rx="1.800" fill="#EBDCC8" />
      </G>
      {/* liked */}
      <Circle cx="97" cy="20" r="12" fill="#E4461F" />
      <Path d="M97.0 26.8 C87.1 20.4, 89.1 10.9, 97.0 15.5 C105.0 10.9, 107.0 20.4, 97.0 26.8 Z" fill="#FFFFFF" />
    </Svg>
  );
}

/**
 * The custom cake card's stand-in once it has scrolled away: a slim strip that slides in under the
 * pinned search, where meat shows its specials strip. Up there it never sits on the cart bar or the
 * order bar at the bottom of Home.
 */
export function CakeStrip({ show }: { show: boolean }) {
  const t = useT();
  const router = useRouter();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: show ? 1 : 0, duration: show ? 220 : 160, easing: show ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic), useNativeDriver: true }).start();
  }, [show]);
  return (
    <Animated.View
      pointerEvents={show ? "box-none" : "none"}
      style={{ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) }], borderRadius: 21, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 6 }}
    >
      <Pressable onPress={() => router.push("/bakery/custom/new")} accessibilityRole="button" accessibilityLabel={t("ck_homeCta")} style={({ pressed }) => ({ opacity: pressed ? 0.92 : 1 })}>
        <LinearGradient
          colors={["#C8854F", "#A5602D"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ minHeight: 42, borderRadius: 21, flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 5, paddingRight: 6, paddingVertical: 4, overflow: "hidden" }}
        >
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
            <CakeArt size={24} />
          </View>
          <AppText variant="bodyBold" color="#FFFFFF" numberOfLines={1} style={{ flex: 1, fontSize: 13, lineHeight: 17 }}>{t("ck_strip")}</AppText>
          <View style={{ height: 30, paddingHorizontal: 12, borderRadius: 15, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 2 }}>
            <AppText variant="label" color="#7A4521" style={{ fontSize: 12 }}>{t("ck_stripAsk")}</AppText>
            <Icon name="chevronRight" size={14} color="#7A4521" />
          </View>
        </LinearGradient>
      </Pressable>
    </Animated.View>
  );
}

/** The custom cake card: its coloured row, the cake drawn beside it, and how far the cake's toppers stand above the card. */
const CAKE_ROW = 104;
const CAKE_ART_W = 104;
const CAKE_POKE = Math.round((CAKE_ART_W * 140) / 120) + 5 - CAKE_ROW;

/** What the custom cake card turns through on Home: each headline with the cake drawn for it. */
const CAKE_SLIDES: { text: TKey; Art: ComponentType<ArtProps> }[] = [
  { text: "ck_hook1", Art: CakeKidArt },
  { text: "ck_hook2", Art: CakeCoupleArt },
  { text: "ck_hook3", Art: CakeTopperArt },
  { text: "ck_hook4", Art: CakePhoneArt },
];

/**
 * Which slide is showing, and where it is in its move: 0 = waiting below, 1 = in place, 2 = gone above.
 * The headline and the cake both follow `v`, so they leave and arrive together; the slide changes while nothing shows.
 */
function useCakeTurn(count: number) {
  const [i, setI] = useState(0);
  const v = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const id = setInterval(() => {
      Animated.timing(v, { toValue: 2, duration: 280, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => {
        if (!finished) return;
        v.setValue(0);
        setI((n) => (n + 1) % count);
        Animated.timing(v, { toValue: 1, duration: 420, easing: Easing.out(Easing.back(1.2)), useNativeDriver: true }).start();
      });
    }, 3600);
    return () => clearInterval(id);
  }, [count]);
  return { i, v };
}

/** The headline: two lines high always, so the card never jumps. */
function CakeHook({ text, v, color }: { text: string; v: Animated.Value; color?: string }) {
  return (
    <View style={{ height: 40, justifyContent: "center", overflow: "hidden" }}>
      <Animated.View style={{ opacity: v.interpolate({ inputRange: [0, 1, 2], outputRange: [0, 1, 0], extrapolate: "clamp" }), transform: [{ translateY: v.interpolate({ inputRange: [0, 1, 2], outputRange: [12, 0, -12] }) }] }}>
        <AppText variant="subtitle" color={color} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 15.5, lineHeight: 20 }}>{text}</AppText>
      </Animated.View>
    </View>
  );
}

/**
 * Custom cakes on the Bakery home, near the top so it is seen: one slim row with a headline
 * that keeps changing (surprise your child, your partner…). Under it, the customer's own requests.
 * `onPlace` tells Home where the card ends, so a small floating button can stand in once it is scrolled away.
 */
export function CakeEntry({ addressId, onPlace }: { addressId?: string | null; onPlace?: (bottom: number | null) => void }) {
  const { c } = useTheme();
  const t = useT();
  const router = useRouter();
  const shops = useCakeShops(addressId);
  const mine = useMyCakeRequests(!!addressId);
  const list = mine.data ?? [];
  const offered = (shops.data ?? []).length > 0;
  const turn = useCakeTurn(CAKE_SLIDES.length);
  const slide = CAKE_SLIDES[turn.i];
  // Gone (no bakery takes custom cakes here, or the page closed): no floating button either.
  useEffect(() => {
    if (!offered) onPlace?.(null);
    return () => onPlace?.(null);
  }, [offered]);
  // Every hook before the early return below, or React sees a different number of hooks once the lists load.
  const seen = useCakeSeen((x) => x.seen);
  if (!offered && list.length === 0) return null;
  const yours = list.filter((r) => r.status === "quoted" || r.status === "accepted").length;
  const fresh = list.filter((r) => isNewReply(r, seen)).length;
  return (
    // The cake stands taller than the card: its toppers show above the top edge (room for them is the top margin).
    <View onLayout={(e) => offered && onPlace?.(e.nativeEvent.layout.y + e.nativeEvent.layout.height)} style={{ marginHorizontal: 20, marginTop: offered ? CAKE_POKE - 16 : 0 }}>
      <View style={{ borderRadius: 20, backgroundColor: c.tintSoft, borderWidth: offered ? 0 : 1, borderColor: c.tint, overflow: "hidden" }}>
      {offered ? (
        <Pressable onPress={() => router.push("/bakery/custom/new")} accessibilityRole="button" accessibilityLabel={t("ck_homeCta")} style={{ height: CAKE_ROW, justifyContent: "center", paddingLeft: 16, paddingRight: CAKE_ART_W + 14 }}>
          <LinearGradient colors={["#C8854F", "#A5602D"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
          <View pointerEvents="none" style={{ position: "absolute", right: -40, top: -60, width: 200, height: 200, borderRadius: 100, backgroundColor: "rgba(255,255,255,0.10)" }} />
          <CakeHook text={t(slide.text)} v={turn.v} color="#FFFFFF" />
          <View style={{ alignSelf: "flex-start", marginTop: 8, height: 30, paddingLeft: 12, paddingRight: 9, borderRadius: 15, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 3 }}>
            <AppText variant="label" color="#6B3A1E" numberOfLines={1} style={{ fontSize: 12 }}>{t("ck_homeCta")}</AppText>
            <Icon name="chevronRight" color="#6B3A1E" size={13} strokeWidth={2.6} />
          </View>
        </Pressable>
      ) : null}
      {list.length > 0 ? (
        <Pressable onPress={() => router.push("/bakery/custom")} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, height: 38, borderTopWidth: offered ? 1 : 0, borderTopColor: c.tint, backgroundColor: c.surface }}>
          <Icon name="receipt" color={c.ink} size={16} />
          <AppText variant="bodyBold" style={{ flex: 1, fontSize: 13.500 }}>{t("ck_myRequests")}</AppText>
          {fresh > 0 ? <NewReply n={fresh} /> : yours > 0 ? (
            <View style={{ paddingHorizontal: 9, height: 22, borderRadius: 11, backgroundColor: c.warningBg, justifyContent: "center" }}>
              <AppText variant="label" color={c.warningText} style={{ fontSize: 11 }}>{t("ck_waitingYou", { n: yours })}</AppText>
            </View>
          ) : null}
          <Icon name="chevronRight" color={c.muted} size={15} />
        </Pressable>
      ) : null}
      </View>
      {offered ? (
        // The cake for this headline: it rises in with the words and leaves with them.
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute", right: 8, top: -CAKE_POKE,
            opacity: turn.v.interpolate({ inputRange: [0, 1, 2], outputRange: [0, 1, 0], extrapolate: "clamp" }),
            transform: [
              { translateY: turn.v.interpolate({ inputRange: [0, 1, 2], outputRange: [22, 0, -16] }) },
              { scale: turn.v.interpolate({ inputRange: [0, 1, 2], outputRange: [0.82, 1, 0.9] }) },
            ],
          }}
        >
          <slide.Art width={CAKE_ART_W} />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** The day across the top, then that day's delivery times. */
export function CakeTimes({ slots, slot, onPick }: { slots: BakerySlot[]; slot?: { startsAt: string; endsAt: string } | null; onPick: (s: BakerySlot) => void }) {
  const { c } = useTheme();
  const t = useT();
  const names = { today: t("today"), tomorrow: t("tomorrow") };
  const dates = [...new Set(slots.map((s) => s.date))];
  const picked = slot ? slots.find((s) => s.startsAt === slot.startsAt) : undefined;
  const [day, setDay] = useState<string | undefined>(picked?.date);
  const shown = day && dates.includes(day) ? day : dates[0];
  const times = slots.filter((s) => s.date === shown);
  return (
    <View style={{ gap: 10 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {dates.map((d) => {
          const on = d === shown;
          const iso = `${d}T12:00:00+05:30`;
          return (
            <Pressable key={d} onPress={() => setDay(d)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ minWidth: 66, height: 50, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1.5, borderColor: on ? c.primary : c.border, backgroundColor: on ? c.tint : c.surface, alignItems: "center", justifyContent: "center" }}>
              <AppText variant="bodyBold" color={on ? c.primary : c.ink} numberOfLines={1} style={{ fontSize: 13 }}>{dayLabel(iso, names)}</AppText>
              <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 10.5, lineHeight: 13 }}>{weekday(iso)}</AppText>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {times.map((s) => {
          const on = slot?.startsAt === s.startsAt;
          return (
            <Pressable key={s.startsAt} onPress={() => onPick(s)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ flexBasis: "47%", flexGrow: 1, height: 46, borderRadius: 14, borderWidth: 1.5, borderColor: on ? c.primary : c.border, backgroundColor: on ? c.tint : c.surface, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 }}>
              <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: on ? 0 : 1.5, borderColor: c.border, backgroundColor: on ? c.primary : "transparent", alignItems: "center", justifyContent: "center" }}>
                {on ? <Icon name="check" color="#FFFFFF" size={11} strokeWidth={3} /> : null}
              </View>
              <AppText variant="bodyBold" color={on ? c.price : c.ink} numberOfLines={1} style={{ fontSize: 13.500 }}>{slotWindow(s.startsAt, s.endsAt)}</AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Camera or gallery? A sheet of the app's own (not the phone's grey box):
 * two large choices, then the shrunk picture comes back through onPicked.
 */
export function CakePhotoSheet({ visible, title, onPicked, onClose }: { visible: boolean; title?: string; onPicked: (p: { base64: string; uri: string }) => void; onClose: () => void }) {
  const { c, tone } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (visible) {
      setMounted(true);
      Animated.timing(progress, { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    } else if (mounted) {
      Animated.timing(progress, { toValue: 0, duration: 180, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => finished && setMounted(false));
    }
  }, [visible]);
  // The sheet goes away first: the phone's picker opens over a quiet screen.
  const pick = (from: "camera" | "gallery") => () => {
    onClose();
    setTimeout(() => void pickCakePhoto(from).then((p) => p && onPicked(p)), 260);
  };
  const tile = { flex: 1, height: 112, borderRadius: 20, borderWidth: 1.5, borderColor: c.tint, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center", gap: 8 } as const;
  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Animated.View style={{ flex: 1, backgroundColor: tone.scrim, opacity: progress }}>
        <Pressable onPress={onClose} style={{ flex: 1 }} accessibilityLabel={t("close")} />
      </Animated.View>
      <Animated.View style={{ position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 20 + insets.bottom, gap: 14, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [320, 0] }) }] }}>
        <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: c.border }} />
        <AppText variant="title" style={{ fontSize: 19 }}>{title ?? t("ck_addPhoto")}</AppText>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Pressable onPress={pick("gallery")} accessibilityRole="button" style={tile}>
            <Svg width={30} height={30} viewBox="0 0 24 24" fill="none">
              <Rect x="3" y="4" width="18" height="16" rx="3.5" stroke={c.primary} strokeWidth={2} />
              <Path d="M3.5 16.5l4.8-4.8a1.5 1.5 0 0 1 2.1 0L15 16.300l1.800-1.800a1.5 1.5 0 0 1 2.1 0l1.6 1.6" stroke={c.primary} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
              <Rect x="14.2" y="7.2" width="3.2" height="3.2" rx="1.6" fill={c.primary} />
            </Svg>
            <AppText variant="bodyBold" color={c.primary}>{t("ck_gallery")}</AppText>
          </Pressable>
          <Pressable onPress={pick("camera")} accessibilityRole="button" style={tile}>
            <Icon name="camera" color={c.primary} size={30} />
            <AppText variant="bodyBold" color={c.primary}>{t("ck_camera")}</AppText>
          </Pressable>
        </View>
      </Animated.View>
    </Modal>
  );
}

/**
 * Which bakery makes the cake: "Any bakery" first, then the bakeries, in a
 * sheet that scrolls, with a search box once the list is long.
 */
export function CakeShopSheet({ visible, shops, pickedId, onPick, onClose }: { visible: boolean; shops: { id: string; name: string; recommended?: boolean }[]; pickedId: string | null; onPick: (id: string | null) => void; onClose: () => void }) {
  const { c, tone } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const keys = useKeyboardHeight();
  const [find, setFind] = useState("");
  useEffect(() => { if (visible) setFind(""); }, [visible]);
  const q = find.trim().toLowerCase();
  const rows: ({ id: string; name: string; recommended?: boolean } | null)[] = q ? shops.filter((s) => s.name.toLowerCase().includes(q)) : [null, ...shops];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: tone.scrim }} accessibilityLabel={t("close")} />
      <View style={{ backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28, marginTop: -28, paddingTop: 12, paddingHorizontal: 20, paddingBottom: 16 + (keys || insets.bottom), gap: 12, maxHeight: "70%" }}>
        <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: c.border }} />
        <View style={{ gap: 2 }}>
          <AppText variant="title" style={{ fontSize: 19 }}>{t("ck_bakeryChoose")}</AppText>
          <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t("ck_bakeryAnySub")}</AppText>
        </View>
        {shops.length > 6 ? (
          <TextInput value={find} onChangeText={setFind} placeholder={t("ck_bakerySearch")} placeholderTextColor={c.muted} style={{ height: 44, borderRadius: 14, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, paddingHorizontal: 12, color: c.ink, fontSize: 15 }} />
        ) : null}
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
          {rows.map((s) => {
            const on = s ? s.id === pickedId : !pickedId;
            return (
              <Pressable key={s?.id ?? "any"} onPress={() => { onPick(s?.id ?? null); onClose(); }} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 50, borderBottomWidth: 1, borderBottomColor: c.border }}>
                <AppText variant="bodyBold" numberOfLines={1} style={{ flexShrink: 1, fontSize: 14.5, color: on ? c.primary : c.ink }}>{s ? s.name : t("ck_bakeryAny")}</AppText>
                {s?.recommended ? (
                  <View style={{ paddingHorizontal: 8, height: 20, borderRadius: 10, backgroundColor: c.successBg, justifyContent: "center" }}>
                    <AppText variant="label" color={c.successText} style={{ fontSize: 10.5 }}>{t("ck_recommended")}</AppText>
                  </View>
                ) : null}
                <View style={{ flex: 1 }} />
                {on ? <Icon name="check" color={c.primary} size={18} strokeWidth={2.6} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

/** A picture that opens full screen when tapped. */
export function CakePhoto({ uri, size, radius = 16 }: { uri: string; size: number; radius?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="imagebutton">
        <Image source={{ uri }} style={{ width: size, height: size, borderRadius: radius, backgroundColor: "#00000010" }} contentFit="cover" transition={150} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: "#000000EE", alignItems: "center", justifyContent: "center" }}>
          <Image source={{ uri }} style={{ width: "100%", height: "80%" }} contentFit="contain" />
        </Pressable>
      </Modal>
    </>
  );
}

/** "New reply": the bakery answered and the customer has not opened it yet. A pulsing dot draws the eye. */
export function NewReply({ n }: { n?: number }) {
  const t = useT();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: true }), Animated.timing(v, { toValue: 0, duration: 700, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, []);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingLeft: 7, paddingRight: 9, height: 22, borderRadius: 11, backgroundColor: "#E4461F" }}>
      <Animated.View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: "#FFFFFF", opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.2] }) }] }} />
      <AppText variant="label" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 11 }}>{n && n > 1 ? t("ck_newReplies", { n }) : t("ck_newReply")}</AppText>
    </View>
  );
}
