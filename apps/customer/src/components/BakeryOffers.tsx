import { useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Path } from "react-native-svg";
import { AppText } from "@/components/AppText";
import { useOfferWords } from "@/components/GroceryOffers";
import { ProductPhoto } from "@/components/ProductPhoto";
import { offerIsMany, useGroceryOffers, type GroceryOffer } from "@/hooks/useGrocery";
import { useLocalName, useT } from "@/i18n";
import { groceryThumb } from "@/lib/images";
import { useTheme } from "@/theme";

const GAP = 10;

/**
 * "Special offers" on bakery Home, in bakery's own chocolate and cream: one
 * card per live offer, swiped sideways, with dots. A product offer opens that
 * product; nothing here says which shop made it.
 */
export function BakeryOfferStrip({ pincode }: { pincode?: string }) {
  const { c } = useTheme();
  const t = useT();
  const { width: screen } = useWindowDimensions();
  const offers = useGroceryOffers(pincode, "bakery").data ?? [];
  const [at, setAt] = useState(0);
  if (offers.length === 0) return null;
  const many = offers.length > 1;
  // Several: the next card peeks in from the right.
  const cardW = many ? screen - 68 : screen - 40;
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => setAt(Math.max(0, Math.min(offers.length - 1, Math.round(e.nativeEvent.contentOffset.x / (cardW + GAP)))));
  return (
    <View style={{ gap: 10 }}>
      <View style={{ paddingHorizontal: 20, height: 24, justifyContent: "center" }}>
        <AppText variant="title" numberOfLines={1} style={{ fontSize: 18 }}>{t("bk_specialOffers")}</AppText>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} decelerationRate="fast" snapToInterval={cardW + GAP} snapToAlignment="start" onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={{ paddingHorizontal: 20, gap: GAP }}>
        {offers.map((o) => <OfferCard key={o.id} offer={o} width={cardW} />)}
      </ScrollView>
      {many && (
        <View style={{ flexDirection: "row", justifyContent: "center", gap: 5 }}>
          {offers.map((o, i) => (
            <View key={o.id} style={{ width: i === at ? 16 : 6, height: 6, borderRadius: 3, backgroundColor: i === at ? c.primary : c.border }} />
          ))}
        </View>
      )}
    </View>
  );
}

/** What the round badge says: "10%", "5+1", "Free". */
function sealWords(o: GroceryOffer, free: string): string {
  if (o.kind === "price") return `${Math.round(o.pct ?? 0)}%`;
  if (o.kind === "bogo") return `${o.buy_qty ?? 1}+${o.free_qty ?? 1}`;
  if (o.kind === "free_gift") return free;
  return `${Math.round(o.pct ?? 0)}%`;
}

/** Three soft looks, so a row of offers is not one colour: cream, latte, peach. All light, all with brown writing. */
const LOOKS = {
  cream: { bg: ["#FFFAF3", "#F3E3D1"], wave: "#E9D2BA", ink: "#3B2114", sub: "#7B6657" },
  latte: { bg: ["#FBF1E6", "#EBD5BF"], wave: "#DFC2A5", ink: "#3B2114", sub: "#7B6657" },
  peach: { bg: ["#FFF6EC", "#F8DFC6"], wave: "#F1CDA9", ink: "#3B2114", sub: "#7B6657" },
} as const;
type Look = (typeof LOOKS)[keyof typeof LOOKS];
const lookOf = (o: GroceryOffer): Look => (o.kind === "bogo" ? LOOKS.latte : o.kind === "free_gift" ? LOOKS.peach : LOOKS.cream);

/** One gentle curve sweeping down the right side of the card, with a fainter one behind it. */
function Wave({ width, height, color }: { width: number; height: number; color: string }) {
  const w = width, h = height;
  const back = `M${w * 0.5} 0C${w * 0.4} ${h * 0.4} ${w * 0.62} ${h * 0.7} ${w * 0.46} ${h}H${w}V0Z`;
  const front = `M${w * 0.64} 0C${w * 0.54} ${h * 0.38} ${w * 0.74} ${h * 0.66} ${w * 0.6} ${h}H${w}V0Z`;
  return (
    <Svg pointerEvents="none" width={w} height={h} style={{ position: "absolute", top: 0, left: 0 }}>
      <Path d={back} fill={color} opacity={0.35} />
      <Path d={front} fill={color} opacity={0.7} />
    </Svg>
  );
}

function OfferCard({ offer: o, width }: { offer: GroceryOffer; width: number }) {
  const { c } = useTheme();
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const words = useOfferWords()(o);
  const look = lookOf(o);
  const many = offerIsMany(o);
  // The offer's own picture first; else the product's photo.
  const img = groceryThumb(o.banner_path) ?? groceryThumb(o.image_path);
  const name = o.name ? `${localName({ name: o.name, name_ta: o.name_ta })}${o.pack_size ? ` (${o.pack_size})` : ""}` : "";
  const sub =
    many ? words.cover
    : o.kind === "price" || o.kind === "bogo" ? name
    : o.kind === "free_gift" ? t("go_giftSub", { name, n: o.free_qty ?? 1 })
    : t("go_nextSub", { min: o.min_order ?? 0, max: o.max_discount ?? 0 });
  const days = Math.ceil((new Date(o.ends_at).getTime() - Date.now()) / 86_400_000);
  const opens = many || (o.kind !== "next_order" && !!o.master_product_id);
  const H = 132;
  const artW = Math.round(width * 0.34);
  const seal = sealWords(o, t("free"));
  const disc = 84;
  return (
    // The outer view carries the light shadow; the inner one clips the gradient and the curve.
    <View style={{ width, height: H, borderRadius: 22, backgroundColor: look.bg[0], shadowColor: "#6B3A1E", shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 2 }}>
      <Pressable
        disabled={!opens}
        onPress={() => router.push(many ? `/bakery/list?offer=${o.id}` : `/bakery/item/${o.master_product_id}`)}
        accessibilityRole={opens ? "button" : "text"}
        accessibilityLabel={`${words.headline}. ${sub}`}
        style={({ pressed }) => ({ flex: 1, borderRadius: 22, overflow: "hidden", borderWidth: 1, borderColor: "rgba(107,58,30,0.08)", opacity: pressed ? 0.93 : 1 })}
      >
        <LinearGradient colors={[...look.bg]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, flexDirection: "row" }}>
          <Wave width={width} height={H} color={look.wave} />
          <View style={{ flex: 1, minWidth: 0, paddingLeft: 18, paddingVertical: 15, justifyContent: "space-between" }}>
            <View style={{ gap: 3 }}>
              <AppText variant="title" color={look.ink} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65} style={{ fontSize: 21, lineHeight: 26 }}>{words.headline}</AppText>
              {sub ? <AppText variant="label" color={look.sub} numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 16 }}>{sub}</AppText> : null}
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
              {opens ? (
                <View style={{ height: 30, paddingHorizontal: 14, borderRadius: 15, backgroundColor: c.primary, justifyContent: "center" }}>
                  <AppText variant="label" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 12 }}>{t("go_shop")}</AppText>
                </View>
              ) : null}
              {o.kind === "price" && o.price != null ? (
                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 5 }}>
                  <AppText variant="price" color={c.price} style={{ fontSize: 16, lineHeight: 20 }}>₹{o.price}</AppText>
                  {o.was_price != null && o.was_price > o.price ? <AppText variant="caption" color={look.sub} style={{ fontSize: 11, textDecorationLine: "line-through" }}>₹{o.was_price}</AppText> : null}
                </View>
              ) : null}
              <AppText variant="caption" color={look.sub} numberOfLines={1} style={{ fontSize: 10.5, flexShrink: 1 }}>{days <= 1 ? t("go_endsToday") : t("go_endsIn", { n: days })}</AppText>
            </View>
          </View>

          {/* A white disc with a soft shadow: the product's photo, or the offer in a word. */}
          <View style={{ width: artW, height: H, alignItems: "center", justifyContent: "center" }}>
            <View style={{ width: disc, height: disc, borderRadius: disc / 2, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", shadowColor: "#6B3A1E", shadowOpacity: 0.16, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
              {img ? (
                <View style={{ width: disc - 8, height: disc - 8, borderRadius: disc / 2, overflow: "hidden" }}>
                  <ProductPhoto source={img} width={disc} inset={0.1} />
                </View>
              ) : (
                <AppText variant="title" color={c.primary} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ fontSize: 24, lineHeight: 29, maxWidth: disc - 20, textAlign: "center" }}>{seal}</AppText>
              )}
            </View>
            {img ? (
              <View style={{ position: "absolute", right: 14, top: 16, height: 22, paddingHorizontal: 9, borderRadius: 11, backgroundColor: c.primary, justifyContent: "center" }}>
                <AppText variant="label" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 11 }}>{seal}</AppText>
              </View>
            ) : null}
          </View>
        </LinearGradient>
      </Pressable>
    </View>
  );
}
