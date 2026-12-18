import { useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useRouter } from "expo-router";
import Svg, { Circle, Path } from "react-native-svg";
import { AppText } from "@/components/AppText";
import { useOfferWords } from "@/components/GroceryOffers";
import { Photo } from "@/components/Photo";
import { offerIsMany, useGroceryOffers, type GroceryOffer } from "@/hooks/useGrocery";
import { useLocalName, useT } from "@/i18n";
import { groceryImage } from "@/lib/images";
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

/** Three deep bakery colours, so a row of offers is not one colour: chocolate, caramel, cocoa. */
const LOOKS = {
  chocolate: { panel: "#6B3A1E", side: "#F6EADB", splash: "#8A5230" },
  caramel: { panel: "#A0582A", side: "#FBEFDF", splash: "#BE7440" },
  cocoa: { panel: "#4A2614", side: "#F3E6D8", splash: "#6B3A1E" },
} as const;
type Look = (typeof LOOKS)[keyof typeof LOOKS];
const lookOf = (o: GroceryOffer): Look => (o.kind === "bogo" ? LOOKS.caramel : o.kind === "free_gift" ? LOOKS.cocoa : LOOKS.chocolate);

/**
 * The coloured panel: it covers the left of the card and ends in a soft, painted wave,
 * with a few drops splashed past its edge, as if brushed on.
 */
function Panel({ width, height, color, drops }: { width: number; height: number; color: string; drops: string }) {
  const w = width, h = height;
  const x = w * 0.56; // where the wave sits
  const d = `M0 0H${x + w * 0.02}C${x + w * 0.09} ${h * 0.12} ${x - w * 0.05} ${h * 0.3} ${x + w * 0.03} ${h * 0.46}C${x + w * 0.1} ${h * 0.62} ${x - w * 0.02} ${h * 0.8} ${x + w * 0.06} ${h}H0Z`;
  return (
    <Svg pointerEvents="none" width={w} height={h} style={{ position: "absolute", top: 0, left: 0 }}>
      <Path d={d} fill={color} />
      <Circle cx={x + w * 0.1} cy={h * 0.2} r={5} fill={drops} />
      <Circle cx={x + w * 0.125} cy={h * 0.32} r={2.6} fill={drops} />
      <Circle cx={x + w * 0.11} cy={h * 0.82} r={3.6} fill={drops} />
      <Circle cx={w * 0.08} cy={h * 1.02} r={30} fill="#FFFFFF" opacity={0.06} />
      <Circle cx={w * 0.4} cy={-h * 0.08} r={22} fill="#FFFFFF" opacity={0.05} />
    </Svg>
  );
}

/**
 * A bakery offer: a deep-coloured panel with the offer in white on the left, and the
 * product's photo as a big round plate on the cream right side, with the offer on a seal.
 */
function OfferCard({ offer: o, width }: { offer: GroceryOffer; width: number }) {
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const words = useOfferWords()(o);
  const look = lookOf(o);
  const many = offerIsMany(o);
  // The offer's own picture first; else the product's photo.
  const img = groceryImage(o.banner_path) ?? groceryImage(o.image_path);
  const name = o.name ? `${localName({ name: o.name, name_ta: o.name_ta })}${o.pack_size ? ` (${o.pack_size})` : ""}` : "";
  const sub =
    many ? words.cover
    : o.kind === "price" || o.kind === "bogo" ? name
    : o.kind === "free_gift" ? t("go_giftSub", { name, n: o.free_qty ?? 1 })
    : t("go_nextSub", { min: o.min_order ?? 0, max: o.max_discount ?? 0 });
  const days = Math.ceil((new Date(o.ends_at).getTime() - Date.now()) / 86_400_000);
  const opens = many || (o.kind !== "next_order" && !!o.master_product_id);
  // Whose offer: Thanjozmart's (it pays), or the bakery's own.
  const giver = o.paid_by === "app" ? t("bk_offerByApp") : o.dealer_name ? t("bk_offerBy", { name: o.dealer_name }) : null;
  const H = 150;
  const seal = sealWords(o, t("free"));
  const plate = H - 18;
  const showOff = o.kind === "price" || o.kind === "next_order";
  return (
    <View style={{ width, height: H, borderRadius: 22, backgroundColor: look.side, shadowColor: "#4A2614", shadowOpacity: 0.16, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 3 }}>
      <Pressable
        disabled={!opens}
        onPress={() => router.push(many ? `/bakery/list?offer=${o.id}` : `/bakery/item/${o.master_product_id}${o.dealer_id ? `_${o.dealer_id}` : ""}`)}
        accessibilityRole={opens ? "button" : "text"}
        accessibilityLabel={`${words.headline}. ${sub}`}
        style={({ pressed }) => ({ flex: 1, borderRadius: 22, overflow: "hidden", backgroundColor: look.side, opacity: pressed ? 0.94 : 1 })}
      >
        <Panel width={width} height={H} color={look.panel} drops={look.splash} />

        {/* The photo on a round white plate, on the cream side; or, without one, the offer in a word. */}
        <View style={{ position: "absolute", right: 10, top: (H - plate) / 2, width: plate, height: plate, borderRadius: plate / 2, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", shadowColor: "#4A2614", shadowOpacity: 0.28, shadowRadius: 9, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}>
          {img ? (
            <View style={{ width: plate - 10, height: plate - 10, borderRadius: (plate - 10) / 2, overflow: "hidden" }}>
              <Photo source={img} width={plate} contentFit="cover" style={{ width: "100%", height: "100%" }} />
            </View>
          ) : (
            <AppText variant="title" color={look.panel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ fontSize: 30, lineHeight: 36, maxWidth: plate - 24, textAlign: "center" }}>{seal}</AppText>
          )}
        </View>
        {img ? (
          <View style={{ position: "absolute", right: plate - 30, top: 8, width: 50, height: 50, borderRadius: 25, backgroundColor: "#F2B84B", borderWidth: 3, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center", transform: [{ rotate: "-10deg" }], shadowColor: "#4A2614", shadowOpacity: 0.25, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 7 }}>
            <AppText variant="title" color="#4A2614" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ fontSize: 15, lineHeight: 17, maxWidth: 40, textAlign: "center" }}>{seal}</AppText>
            {showOff ? <AppText variant="label" color="#4A2614" style={{ fontSize: 8.5, lineHeight: 10, letterSpacing: 0.6 }}>OFF</AppText> : null}
          </View>
        ) : null}

        {/* The offer in white, on the coloured panel. */}
        <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: width * 0.56, paddingLeft: 18, paddingRight: 8, paddingVertical: 15, justifyContent: "space-between" }}>
          <View style={{ gap: 2 }}>
            <AppText variant="title" color="#FFFFFF" numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7} style={{ fontSize: 21, lineHeight: 25 }}>{words.headline}</AppText>
            {sub ? <AppText variant="label" color="rgba(255,255,255,0.85)" numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 16 }}>{sub}</AppText> : null}
            <AppText variant="caption" color="rgba(255,255,255,0.65)" numberOfLines={1} style={{ fontSize: 10.5, lineHeight: 14 }}>{giver ? `${giver} · ` : ""}{days <= 1 ? t("go_endsToday") : t("go_endsIn", { n: days })}</AppText>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
            {opens ? (
              <View style={{ height: 32, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "#FFFFFF", justifyContent: "center" }}>
                <AppText variant="label" color={look.panel} numberOfLines={1} style={{ fontSize: 12.5 }}>{t("go_shop")}</AppText>
              </View>
            ) : null}
            {o.kind === "price" && o.price != null ? (
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 5 }}>
                <AppText variant="price" color="#FFFFFF" style={{ fontSize: 16, lineHeight: 20 }}>₹{o.price}</AppText>
                {o.was_price != null && o.was_price > o.price ? <AppText variant="caption" color="rgba(255,255,255,0.65)" style={{ fontSize: 11, textDecorationLine: "line-through" }}>₹{o.was_price}</AppText> : null}
              </View>
            ) : null}
          </View>
        </View>
      </Pressable>
    </View>
  );
}
