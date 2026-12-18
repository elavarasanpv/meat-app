import { Pressable, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path, SvgXml } from "react-native-svg";
import { AppText } from "@/components/AppText";
import { Spark } from "@/components/BakeryBits";
import { Icon } from "@/components/Icon";
import { Photo } from "@/components/Photo";
import { useT } from "@/i18n";
import { heroArt } from "@/lib/festivalArt";
import { CONFETTI, type FestivalDay } from "@/lib/festivals";
import { groceryImage } from "@/lib/images";

/** A string of little flags hung across the top, sagging in the middle. */
function Bunting({ width }: { width: number }) {
  const sag = 18;
  const top = 4;
  const y = (x: number) => top + 4 * sag * (x / width) * (1 - x / width);
  const n = Math.max(6, Math.round(width / 38));
  const step = width / n;
  return (
    <Svg pointerEvents="none" width={width} height={sag + 26} style={{ position: "absolute", left: 0 }}>
      <Path d={`M0 ${top} Q ${width / 2} ${top + 2 * sag} ${width} ${top}`} stroke="#FFFFFF" strokeOpacity={0.55} strokeWidth={1.2} fill="none" />
      {Array.from({ length: n }, (_, i) => {
        const x = step * (i + 0.5);
        const at = y(x);
        return <Path key={i} d={`M${x - 8} ${at - 0.5} L${x + 8} ${at - 0.5} L${x} ${at + 15} Z`} fill={CONFETTI[i % CONFETTI.length]} fillOpacity={0.92} />;
      })}
    </Svg>
  );
}

// Where the confetti falls, as parts of the width and height: dots, short ribbons and sparkles.
const BITS: { x: number; y: number; s: number; k: "dot" | "bar" | "spark"; turn?: string }[] = [
  { x: 0.05, y: 0.5, s: 7, k: "dot" },
  { x: 0.14, y: 0.86, s: 10, k: "spark" },
  { x: 0.27, y: 0.4, s: 5, k: "dot" },
  { x: 0.36, y: 0.9, s: 9, k: "bar", turn: "32deg" },
  { x: 0.48, y: 0.44, s: 8, k: "spark" },
  { x: 0.58, y: 0.92, s: 5, k: "dot" },
  { x: 0.66, y: 0.4, s: 9, k: "bar", turn: "-28deg" },
  { x: 0.74, y: 0.88, s: 6, k: "dot" },
  { x: 0.83, y: 0.36, s: 12, k: "spark" },
  { x: 0.93, y: 0.56, s: 6, k: "dot" },
  { x: 0.95, y: 0.9, s: 9, k: "bar", turn: "58deg" },
];

/**
 * The top of a festival's own page: the festival's colour at full strength, a string of flags and
 * confetti over it, the day on a calendar leaf and how many days are left. The Back button sits on it.
 */
export function FestivalHero({ live, name, count, imagePath, width, onBack }: { live: FestivalDay; name: string; /** How many products are below. */ count: number; /** The card's own photo, when the admin gave one. */ imagePath?: string | null; width: number; onBack: () => void }) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const L = live.look;
  const head = live.daysLeft === 0 ? t("bk_festToday", { name }) : live.daysLeft === 1 ? t("bk_festTomorrow", { name }) : t("bk_festDays", { n: live.daysLeft, name });
  // A festival with a drawing of its own wears it (trees and lights, the pot and kolam); any other gets flags and confetti.
  const AREA = 168;
  const art = heroArt(live.design, width, AREA, live.year);
  const img = art ? null : groceryImage(imagePath);
  const height = insets.top + AREA;
  return (
    <View style={{ borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: "hidden" }}>
      <LinearGradient colors={[...L.hero]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ height, paddingTop: insets.top }}>
        {/* two soft lights behind, so the colour is not flat */}
        <View pointerEvents="none" style={{ position: "absolute", right: -70, top: -60, width: 230, height: 230, borderRadius: 115, backgroundColor: "#FFFFFF", opacity: 0.1 }} />
        <View pointerEvents="none" style={{ position: "absolute", left: -50, bottom: -90, width: 190, height: 190, borderRadius: 95, backgroundColor: "#FFFFFF", opacity: 0.07 }} />
        {art ? (
          <View pointerEvents="none" style={{ position: "absolute", left: 0, top: insets.top }}>
            <SvgXml xml={art.back} width={width} height={AREA} />
          </View>
        ) : (
          // the flags hang from just right of the Back button to the edge
          <View pointerEvents="none" style={{ position: "absolute", left: 64, right: 0, top: insets.top + 6 }}>
            <Bunting width={width - 64} />
          </View>
        )}
        {art ? null : BITS.map((b, i) => {
          const color = CONFETTI[(i * 2 + 1) % CONFETTI.length];
          const at = { position: "absolute" as const, left: b.x * width, top: insets.top + 30 + b.y * 118, opacity: 0.75 };
          if (b.k === "spark") return <Spark key={i} size={b.s} color={color} style={at} />;
          if (b.k === "bar") return <View key={i} pointerEvents="none" style={{ ...at, width: b.s + 4, height: 4, borderRadius: 2, backgroundColor: color, transform: [{ rotate: b.turn ?? "0deg" }] }} />;
          return <View key={i} pointerEvents="none" style={{ ...at, width: b.s, height: b.s, borderRadius: b.s / 2, backgroundColor: color }} />;
        })}

        <View style={{ height: 52, paddingHorizontal: 16, justifyContent: "center" }}>
          <Pressable onPress={onBack} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF" }}>
            <Icon name="back" color={L.ink} size={18} />
          </Pressable>
        </View>

        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 20, paddingBottom: 14 }}>
          {/* the day, on a calendar leaf */}
          <View style={{ width: 54, borderRadius: 14, overflow: "hidden", backgroundColor: "#FFFFFF" }}>
            <View style={{ height: 18, backgroundColor: L.leaf, alignItems: "center", justifyContent: "center" }}>
              <AppText variant="label" color="#FFFFFF" style={{ fontSize: 10, lineHeight: 13, letterSpacing: 1.2 }}>{live.month}</AppText>
            </View>
            <View style={{ height: 36, alignItems: "center", justifyContent: "center" }}>
              <AppText variant="title" color={L.ink} style={{ fontSize: 22, lineHeight: 27 }}>{live.day}</AppText>
            </View>
          </View>
          <View style={{ flex: 1, marginRight: art ? 112 : 0 }}>
            <AppText variant="label" color={L.heroAccent} numberOfLines={1} style={{ fontSize: 11, lineHeight: 14, letterSpacing: 1.4, textTransform: "uppercase" }}>{t("bk_festEyebrow", { name })}</AppText>
            <AppText variant="title" color="#FFFFFF" numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 23, lineHeight: 28 }}>{head}</AppText>
            <AppText variant="caption" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 17, opacity: 0.88 }}>{count > 0 ? `${t("bk_nItems", { n: count })} · ${t("bk_festSub")}` : t("bk_festSub")}</AppText>
          </View>
          {img ? (
            <View style={{ width: 66, height: 66, borderRadius: 33, borderWidth: 3, borderColor: "#FFFFFF", overflow: "hidden", backgroundColor: "#FFFFFF" }}>
              <Photo source={img} width={66} contentFit="cover" style={{ width: "100%", height: "100%" }} />
            </View>
          ) : null}
        </View>
        {art?.front ? (
          <View pointerEvents="none" style={{ position: "absolute", left: 0, top: insets.top }}>
            <SvgXml xml={art.front} width={width} height={AREA} />
          </View>
        ) : null}
      </LinearGradient>
    </View>
  );
}
