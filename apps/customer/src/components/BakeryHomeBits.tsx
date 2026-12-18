import { useState } from "react";
import { Pressable, View } from "react-native";
import { SvgXml } from "react-native-svg";
import { LinearGradient } from "expo-linear-gradient";
import { AppText } from "@/components/AppText";
import { Spark } from "@/components/BakeryBits";
import { Photo } from "@/components/Photo";
import type { BakeryProduct } from "@/hooks/useBakery";
import { useT } from "@/i18n";
import { bannerArt } from "@/lib/festivalArt";
import type { FestivalDay } from "@/lib/festivals";
import { groceryImage } from "@/lib/images";

/**
 * A festival card that is open (the admin made it, bakeries put their specials on it): a soft
 * banner washed in the festival's colour, with the day on a calendar leaf, how many days are
 * left, and a photo or two of what is on it. A tap opens the festival's own page.
 */
export function FestiveSpot({ live, name, products, onAll }: { live: FestivalDay; /** The card's own name ("Christmas"). */ name: string; products: BakeryProduct[]; onAll: () => void }) {
  const t = useT();
  const L = live.look;
  const head = live.daysLeft === 0 ? t("bk_festToday", { name }) : live.daysLeft === 1 ? t("bk_festTomorrow", { name }) : t("bk_festDays", { n: live.daysLeft, name });
  // Two photos at most, of different products, overlapping: a taste of the page, not the page.
  const faces = [...new Set(products.map((p) => p.lead.image_path).filter((x): x is string => !!x))].slice(0, 2);
  // The festival's own drawing (Christmas lights, the new year's figures, the kolam), faint, behind the words.
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const art = size ? bannerArt(live.design, size.w, size.h, live.year, L.ink, L.accent) : null;
  return (
    <Pressable onPress={onAll} accessibilityRole="button" accessibilityLabel={`${head}. ${t("seeAll")}`} style={({ pressed }) => ({ marginHorizontal: 20, borderRadius: 22, overflow: "hidden", borderWidth: 1, borderColor: L.border, opacity: pressed ? 0.88 : 1 })}>
      <LinearGradient onLayout={(e) => setSize({ w: Math.round(e.nativeEvent.layout.width), h: Math.round(e.nativeEvent.layout.height) })} colors={[...L.bg]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: live.design ? 18 : 14, paddingHorizontal: 14 }}>
        {art ? (
          <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0 }}>
            <SvgXml xml={art} width={size!.w} height={size!.h} />
          </View>
        ) : (
          <>
            {/* one soft glow and two small sparkles: a hint of the festival, no more */}
            <View pointerEvents="none" style={{ position: "absolute", right: -60, top: -80, width: 190, height: 190, borderRadius: 95, backgroundColor: L.glow, opacity: 0.6 }} />
            <Spark size={11} color={L.accent} style={{ position: "absolute", right: 22, top: 8, opacity: 0.55 }} />
            <Spark size={7} color={L.accent} style={{ position: "absolute", right: 44, top: 24, opacity: 0.4 }} />
          </>
        )}

        {/* the day, on a calendar leaf */}
        <View style={{ width: 44, borderRadius: 11, overflow: "hidden", backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: L.border }}>
          <View style={{ height: 15, backgroundColor: L.leaf, alignItems: "center", justifyContent: "center" }}>
            <AppText variant="label" color="#FFFFFF" style={{ fontSize: 8.5, lineHeight: 11, letterSpacing: 1 }}>{live.month}</AppText>
          </View>
          <View style={{ height: 28, alignItems: "center", justifyContent: "center" }}>
            <AppText variant="title" color={L.ink} style={{ fontSize: 17, lineHeight: 21 }}>{live.day}</AppText>
          </View>
        </View>
        <View style={{ flex: 1 }}>
          <AppText variant="label" color={L.accent} numberOfLines={1} style={{ fontSize: 10, lineHeight: 13, letterSpacing: 1.2, textTransform: "uppercase" }}>{t("bk_festEyebrow", { name })}</AppText>
          <AppText variant="title" color={L.ink} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 17, lineHeight: 22 }}>{head}</AppText>
          <AppText variant="caption" color={L.sub} numberOfLines={1} style={{ fontSize: 11.5, lineHeight: 15 }}>{t("bk_festSub")}</AppText>
        </View>
        {faces.length ? (
          <View style={{ flexDirection: "row" }}>
            {faces.map((path, i) => (
              <View key={path} style={{ width: 42, height: 42, borderRadius: 21, marginLeft: i ? -14 : 0, borderWidth: 2, borderColor: "#FFFFFF", overflow: "hidden", backgroundColor: "#FFFFFF" }}>
                <Photo source={groceryImage(path)!} width={42} contentFit="cover" style={{ width: "100%", height: "100%" }} />
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ height: 28, paddingHorizontal: 11, borderRadius: 14, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: L.border, justifyContent: "center" }}>
          <AppText variant="label" color={L.ink} numberOfLines={1} style={{ fontSize: 12 }}>{t("seeAll")}</AppText>
        </View>
      </LinearGradient>
    </Pressable>
  );
}

/** One "Under ₹99" tile: the price, how many products fit under it, and a photo of one of them. */
export type BudgetTile = { under: number; count: number; imagePath: string | null };

// Each tile its own warm tone, so the three read as a set: honey, caramel, cocoa.
const TONES: { bg: [string, string]; ink: string; sub: string; ring: string }[] = [
  { bg: ["#FFF3D6", "#FBE0A6"], ink: "#5A3A07", sub: "#8A6A2A", ring: "#FFFFFF" },
  { bg: ["#F9DFC4", "#EDBE92"], ink: "#5B2E10", sub: "#8A5A36", ring: "#FFFFFF" },
  { bg: ["#7A4526", "#553018"], ink: "#FFFFFF", sub: "#F0D9C6", ring: "#F3D2B4" },
];

/**
 * "Treats for every budget": up to three tiles, "Under ₹99", "Under ₹199"…, each opening the
 * list of everything that fits. The line under the title says the minimum order, when there is one.
 */
export function BudgetTiles({ tiles, minOrder, width, onOpen }: { tiles: BudgetTile[]; minOrder?: number | null; /** Screen width. */ width: number; onOpen: (under: number) => void }) {
  const t = useT();
  if (tiles.length === 0) return null;
  const gap = 10;
  const w = Math.floor((width - 40 - gap * (tiles.length - 1)) / tiles.length);
  const photo = Math.min(64, Math.round(w * 0.56));
  return (
    <View style={{ gap: 10 }}>
      <View style={{ paddingHorizontal: 20 }}>
        <AppText variant="title" numberOfLines={1} style={{ fontSize: 18 }}>{t("bk_budget")}</AppText>
        {minOrder ? <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 12.5, marginTop: 1 }}>{t("bk_budgetMin", { n: minOrder })}</AppText> : null}
      </View>
      <View style={{ flexDirection: "row", gap, paddingHorizontal: 20 }}>
        {tiles.map((x, i) => {
          const T = TONES[(i + (3 - tiles.length)) % 3];
          const img = groceryImage(x.imagePath);
          return (
            <Pressable key={x.under} onPress={() => onOpen(x.under)} accessibilityRole="button" accessibilityLabel={t("bk_under", { n: x.under })} style={({ pressed }) => ({ width: w, height: 132, borderRadius: 22, overflow: "hidden", opacity: pressed ? 0.9 : 1 })}>
              <LinearGradient colors={[...T.bg]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, padding: 12 }}>
                <View pointerEvents="none" style={{ position: "absolute", right: -26, bottom: -30, width: 110, height: 110, borderRadius: 55, backgroundColor: "#FFFFFF", opacity: 0.18 }} />
                <AppText variant="label" color={T.sub} numberOfLines={1} style={{ fontSize: 10, lineHeight: 13, letterSpacing: 1.3, textTransform: "uppercase" }}>{t("bk_underCap")}</AppText>
                <AppText variant="title" color={T.ink} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ fontSize: 26, lineHeight: 31 }}>₹{x.under}</AppText>
                <AppText variant="caption" color={T.sub} numberOfLines={1} style={{ fontSize: 11.5, lineHeight: 15 }}>{t("bk_nItems", { n: x.count })}</AppText>
                {img ? (
                  <View pointerEvents="none" style={{ position: "absolute", right: 8, bottom: 8, width: photo, height: photo, borderRadius: photo / 2, borderWidth: 2.5, borderColor: T.ring, overflow: "hidden", backgroundColor: "#FFFFFF" }}>
                    <Photo source={img} width={photo} contentFit="cover" style={{ width: "100%", height: "100%" }} />
                  </View>
                ) : null}
              </LinearGradient>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Up to three price tiles from what is on sale: only the prices a few products fit under, each tile wider than the one before. */
export function budgetTiles(products: BakeryProduct[]): BudgetTile[] {
  const pool = products.filter((p) => p.in_stock && !p.lead.is_combo);
  const out: BudgetTile[] = [];
  const shown = new Set<string>();
  let last = 0;
  for (const under of [49, 99, 149, 199, 299, 499, 999]) {
    const fit = pool.filter((p) => p.lead.selling_price <= under);
    // Worth a tile: at least three products, and a good few more (a third) than the tile before it.
    if (fit.length < 3 || fit.length < last + Math.max(2, Math.ceil(last * 0.3))) continue;
    // Its photo: the dearest that fits and no other tile shows.
    const face = [...fit].sort((a, b) => b.lead.selling_price - a.lead.selling_price).find((p) => p.lead.image_path && !shown.has(p.lead.image_path));
    if (face?.lead.image_path) shown.add(face.lead.image_path);
    out.push({ under, count: fit.length, imagePath: face?.lead.image_path ?? null });
    last = fit.length;
  }
  // Three at most: the lowest, the middle and the highest, so the set spans the range.
  if (out.length <= 3) return out;
  return [out[0], out[Math.floor(out.length / 2)], out[out.length - 1]];
}
