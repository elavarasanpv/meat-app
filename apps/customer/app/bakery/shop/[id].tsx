import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, TextInput, View, useWindowDimensions } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter, type Href } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Line } from "react-native-svg";
import { AppText } from "@/components/AppText";
import { BakeryCard, VegMark } from "@/components/BakeryBits";
import { useOfferWords } from "@/components/GroceryOffers";
import { useShopClosedWords, useShopFacts } from "@/components/BakeryShops";
import { CartBar, CART_BAR_SPACE } from "@/components/CartBar";
import { Icon } from "@/components/Icon";
import { Photo } from "@/components/Photo";
import { ErrorState, ListSkeleton } from "@/components/States";
import { groupProducts, type BakeryItem, useBakeryCatalog, useBakeryCategories, useBakeryShops } from "@/hooks/useBakery";
import { offerBadge, offerIsMany, useGroceryOffers, type GroceryOffer } from "@/hooks/useGrocery";
import { useBakeryBasket } from "@/hooks/useBakeryBasket";
import { useHomePincode } from "@/hooks/useOffers";
import { useLocalName, useT } from "@/i18n";
import { groceryImage } from "@/lib/images";
import { queryState } from "@/lib/network";
import { Accent, radius, useTheme, withAccent } from "@/theme";

const GAP = 12;

/**
 * One bakery. A short cover with a card over it: the bakery's picture, name,
 * whether it is open, and its own offers turning one after another. Under it
 * the way to ask for a custom cake (or a kind "sorry" with a bakery that does
 * take them), a search box and filters for its products, photos of cakes it
 * made, and everything it sells.
 */
export default function BakeryShopScreen() {
  const theme = useTheme();
  const c = withAccent(theme.c, "bakery", theme.dark);
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const cardWidth = Math.floor((width - 32 - GAP) / 2);
  const { id } = useLocalSearchParams<{ id: string }>();
  const pincode = useHomePincode();
  const shops = useBakeryShops(pincode);
  const catalog = useBakeryCatalog(pincode);
  const cats = useBakeryCategories();
  const basket = useBakeryBasket();
  const facts = useShopFacts();
  const closedWords = useShopClosedWords();
  const [cat, setCat] = useState<string | null>(null);

  const shop = shops.data?.find((s) => s.dealer_id === id);
  const mine = useMemo(() => (catalog.data ?? []).filter((r) => r.dealer_id === id), [catalog.data, id]);
  const myCats = useMemo(() => {
    const has = new Set(mine.map((r) => r.category_id));
    return (cats.data ?? []).filter((x) => has.has(x.id));
  }, [cats.data, mine]);
  const on = cat && myCats.some((x) => x.id === cat) ? cat : null;
  const [query, setQuery] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [offerOnly, setOfferOnly] = useState(false);
  const hasVeg = mine.some((r) => r.food_type === "veg") && mine.some((r) => r.food_type !== "veg");
  const onOffer = (r: BakeryItem) => !!offerBadge(r) || (!!r.mrp && r.mrp > r.selling_price);
  const hasOffer = mine.some(onOffer);
  const products = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groupProducts(mine.filter((r) => !on || r.category_id === on)).filter(
      (p) =>
        (!q || p.sizes.some((z) => z.name.toLowerCase().includes(q) || (z.name_ta ?? "").toLowerCase().includes(q))) &&
        (!vegOnly || p.sizes.every((z) => z.food_type === "veg")) &&
        (!offerOnly || p.sizes.some(onOffer)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, on, query, vegOnly, offerOnly]);
  // This bakery's own offers (the ones it gives, and Thanjozmart's on its products).
  const offers = (useGroceryOffers(pincode, "bakery").data ?? []).filter((o) => o.dealer_id === id);
  // A bakery that takes no custom cakes: the first one in the admin's order that does, and is not this one.
  const instead = shop && !shop.custom_cakes ? shops.data?.find((s) => s.custom_cakes && s.dealer_id !== id) : undefined;
  const cs = queryState(catalog);
  const loading = shops.isLoading || cs.loading;
  // The round sign is the bakery's brand logo; behind the card, a cake it made (else a warm wash).
  const logo = groceryImage(shop?.cover_path);
  const back1 = groceryImage(shop?.photos?.[0]);
  // With a logo the cover is a little taller: the logo sits in the row of the back button, above the card.
  const LOGO = 72;
  const coverH = insets.top + (logo ? 124 : 104);
  // Scrolled past the card: a bar comes down with the search box and the filters.
  const [stuck, setStuck] = useState(false);
  const [barFocus, setBarFocus] = useState(false);

  const back = (
    <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ position: "absolute", left: 16, top: insets.top + 8, width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
      <Icon name="back" color={c.ink} size={18} />
    </Pressable>
  );

  if (!loading && !shop) {
    return (
      <Accent value="bakery">
        <View style={{ flex: 1, backgroundColor: c.ground, paddingTop: insets.top + 60, paddingHorizontal: 20 }}>
          <ErrorState icon="shop" title={t("bk_shopGone")} onRetry={() => shops.refetch()} />
          {back}
        </View>
      </Accent>
    );
  }

  const chip = (key: string, label: string, sel: boolean, onPress: () => void, mark?: React.ReactNode) => (
    <Pressable key={key} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: sel }} style={{ height: 34, paddingHorizontal: 13, borderRadius: radius.pill, backgroundColor: sel ? c.tint : c.surface, borderWidth: 1.5, borderColor: sel ? c.primary : c.border, flexDirection: "row", alignItems: "center", gap: 6 }}>
      {mark}
      <AppText variant="label" color={sel ? c.primary : c.ink} numberOfLines={1}>{label}</AppText>
    </Pressable>
  );

  const filtersRow = hasVeg || hasOffer || myCats.length > 1 ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, gap: 8, alignItems: "center" }}>
                    {hasVeg ? chip("veg", t("bk_fVeg"), vegOnly, () => setVegOnly((v) => !v), <VegMark type="veg" size={14} />) : null}
                    {hasOffer ? chip("offer", t("bk_fOffer"), offerOnly, () => setOfferOnly((v) => !v), <Icon name="tag" color={offerOnly ? c.primary : c.muted} size={14} />) : null}
                    {(hasVeg || hasOffer) && myCats.length > 1 ? <View style={{ width: 1, height: 20, backgroundColor: c.border }} /> : null}
                    {myCats.length > 1 ? [{ id: null as string | null, label: t("bk_shopAll") }, ...myCats.map((x) => ({ id: x.id as string | null, label: localName(x) }))].map((x) => chip(x.id ?? "all", x.label, x.id === on, () => setCat(x.id))) : null}
                  </ScrollView>
                ) : null;

  const showBar = (stuck || barFocus) && !!shop && mine.length > 0;

  return (
    <Accent value="bakery">
      <View style={{ flex: 1, backgroundColor: c.ground }}>
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" scrollEventThrottle={32} onScroll={(e) => { const past = e.nativeEvent.contentOffset.y > coverH + 70; if (past !== stuck) setStuck(past); }} contentContainerStyle={{ paddingBottom: (basket.items.length ? CART_BAR_SPACE : 0) + 28 + insets.bottom }}>
          {/* A short cover: a photo of its cakes, or a warm wash with a few sparkles */}
          <View style={{ height: coverH, backgroundColor: "#2A150B", overflow: "hidden" }}>
            {/* Dark chocolate, deeper towards the foot */}
            <LinearGradient colors={["#6B3D22", "#47250F", "#24110A"]} locations={[0, 0.5, 1]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
            {back1 ? (
              <>
                <Photo source={back1} width={width} contentFit="cover" style={{ width: "100%", height: "100%", opacity: 0.35 }} />
                <LinearGradient colors={["rgba(71,37,15,0.55)", "rgba(36,17,10,0.85)"]} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
              </>
            ) : null}
            {/* Glass: a soft warm glow behind the logo, a slanted sheen across, a bright hairline along the top of the pane */}
            <View pointerEvents="none" style={{ position: "absolute", alignSelf: "center", top: insets.top - 70, width: 260, height: 260, borderRadius: 130, backgroundColor: "rgba(255,214,170,0.10)" }} />
            <View pointerEvents="none" style={{ position: "absolute", alignSelf: "center", top: insets.top - 20, width: 150, height: 150, borderRadius: 75, backgroundColor: "rgba(255,226,190,0.10)" }} />
            <LinearGradient pointerEvents="none" colors={["rgba(255,255,255,0.16)", "rgba(255,255,255,0.03)", "rgba(255,255,255,0)"]} locations={[0, 0.45, 1]} start={{ x: 0, y: 0 }} end={{ x: 0.75, y: 1 }} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
            <LinearGradient pointerEvents="none" colors={["rgba(255,255,255,0)", "rgba(255,255,255,0.09)", "rgba(255,255,255,0)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: "absolute", left: width * 0.55, top: -20, width: 70, height: coverH + 40, transform: [{ rotate: "22deg" }] }} />
            <LinearGradient pointerEvents="none" colors={["rgba(255,255,255,0)", "rgba(255,255,255,0.06)", "rgba(255,255,255,0)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: "absolute", left: width * 0.72, top: -20, width: 28, height: coverH + 40, transform: [{ rotate: "22deg" }] }} />
            {/* The brand logo, large, in the row of the back button: as it is, on the dark glass */}
            {logo ? (
              <View pointerEvents="none" style={{ position: "absolute", alignSelf: "center", top: insets.top + 4, width: LOGO, height: LOGO, borderRadius: 18, overflow: "hidden" }}>
                <Photo source={logo} width={300} contentFit="contain" style={{ width: "100%", height: "100%" }} />
              </View>
            ) : null}
          </View>

          <View style={{ marginTop: -46, gap: 14 }}>
            {/* The bakery's card: its round sign, the name and what it is, whether it is open, and its offers as a coupon at the foot */}
            {shop ? (
              <View style={{ marginHorizontal: 16, borderRadius: 24, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, shadowColor: "#6B3A1E", shadowOpacity: 0.16, shadowRadius: 16, shadowOffset: { width: 0, height: 7 }, elevation: 5 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14 }}>
                  {logo ? null : (
                    <View style={{ width: 54, height: 54, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
                      <LinearGradient colors={["#FFF1DE", "#F3CFA6"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
                      <Icon name="store" color="#6B3A1E" size={28} />
                    </View>
                  )}
                  <View style={{ flex: 1, gap: 5 }}>
                    <AppText variant="title" numberOfLines={2} style={{ fontSize: 20, lineHeight: 25 }}>{shop.name}</AppText>
                    {/* what it is, as small tags */}
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                      {[shop.ratings > 0 && shop.stars != null ? `★ ${shop.stars.toFixed(1)}` : t("bk_shopNew"), shop.km != null ? t("bk_km", { n: shop.km }) : null, shop.items > 0 ? t(shop.items === 1 ? "bk_nItem" : "bk_nItems", { n: shop.items }) : null].filter(Boolean).map((x, k) => (
                        <View key={k} style={{ paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: k === 0 ? c.tint : c.tintSoft, justifyContent: "center" }}>
                          <AppText variant="label" color={k === 0 ? c.primary : c.muted} numberOfLines={1} style={{ fontSize: 11, lineHeight: 14 }}>{x}</AppText>
                        </View>
                      ))}
                    </View>
                  </View>
                  <View style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, height: 24, borderRadius: 12, backgroundColor: shop.open ? c.successBg : c.surface2 }}>
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: shop.open ? c.success : c.muted }} />
                    <AppText variant="label" color={shop.open ? c.successText : c.ink} numberOfLines={1} style={{ fontSize: 11 }}>{shop.open ? t("bk_shopOpenNow") : closedWords(shop)}</AppText>
                  </View>
                </View>
                {shop.about || !shop.open ? (
                  <View style={{ paddingHorizontal: 14, paddingBottom: 12, marginTop: -4, gap: 4 }}>
                    {shop.about ? <AppText variant="caption" muted numberOfLines={2} style={{ lineHeight: 17 }}>{shop.about}</AppText> : null}
                    {!shop.open ? <AppText variant="caption" color={c.primary} style={{ lineHeight: 17 }}>{t("bk_shopClosedNote")}</AppText> : null}
                  </View>
                ) : null}
                <ShopOffers offers={offers} width={width - 32} />
              </View>
            ) : null}

            {/* Custom cakes: ask this bakery, or be told who does take them */}
            {shop?.custom_cakes ? (
              <Pressable onPress={() => router.push(`/bakery/custom/new?dealerId=${shop.dealer_id}` as Href)} accessibilityRole="button" style={({ pressed }) => ({ marginHorizontal: 16, borderRadius: 18, overflow: "hidden", opacity: pressed ? 0.93 : 1 })}>
                <LinearGradient colors={["#C8854F", "#A5602D"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 9 }}>
                  <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" }}>
                    <AppText style={{ fontSize: 17, lineHeight: 22 }}>🎂</AppText>
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText variant="bodyBold" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 14, lineHeight: 19 }}>{t("bk_shopAskCake")}</AppText>
                    <AppText variant="caption" color="rgba(255,255,255,0.86)" numberOfLines={1} style={{ fontSize: 11, lineHeight: 15 }}>{t("bk_shopAskCakeShort")}</AppText>
                  </View>
                  <Icon name="chevronRight" color="#FFFFFF" size={17} strokeWidth={2.4} />
                </LinearGradient>
              </Pressable>
            ) : shop ? (
              <View style={{ marginHorizontal: 16, padding: 12, borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, gap: 9 }}>
                <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t("bk_shopNoCustom")}</AppText>
                {instead ? (
                  <Pressable onPress={() => router.push(`/bakery/shop/${instead.dealer_id}` as Href)} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 14, backgroundColor: c.tintSoft }}>
                    <AppText style={{ fontSize: 16, lineHeight: 20 }}>🎂</AppText>
                    <AppText variant="bodyBold" color={c.primary} style={{ flex: 1, fontSize: 12.5, lineHeight: 17 }}>{t("bk_shopTry", { name: instead.name })}</AppText>
                    <Icon name="chevronRight" color={c.primary} size={15} strokeWidth={2.4} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {/* Cakes it made */}
            {shop?.photos?.length ? (
              <View style={{ gap: 8 }}>
                <AppText variant="title" style={{ fontSize: 16.5, paddingHorizontal: 16 }}>{t("bk_shopCakes")}</AppText>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
                  {shop.photos.map((p) => (
                    <View key={p} style={{ width: 104, height: 104, borderRadius: 16, overflow: "hidden", backgroundColor: c.tint }}>
                      <Photo source={groceryImage(p)} width={104} contentFit="cover" style={{ width: "100%", height: "100%" }} />
                    </View>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            {/* What it sells */}
            {loading ? (
              <View style={{ paddingHorizontal: 16 }}><ListSkeleton rows={3} height={cardWidth * 1.1} /></View>
            ) : cs.failed ? (
              <View style={{ paddingHorizontal: 16 }}><ErrorState onRetry={() => catalog.refetch()} /></View>
            ) : mine.length === 0 ? (
              <View style={{ marginHorizontal: 16, padding: 14, borderRadius: 18, backgroundColor: c.tintSoft }}>
                <AppText variant="caption" style={{ lineHeight: 18 }}>{t(shop?.custom_cakes ? "bk_shopOnlyCustom" : shop && !shop.open ? "bk_shopClosedNote" : "noItems")}</AppText>
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                {/* Search inside this bakery */}
                <View style={{ marginHorizontal: 16, height: 46, borderRadius: 23, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.border, flexDirection: "row", alignItems: "center", gap: 9, paddingLeft: 15, paddingRight: 8 }}>
                  <Icon name="search" color={c.muted} size={19} />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder={t("bk_shopSearch", { name: shop?.name ?? "" })}
                    placeholderTextColor={c.muted}
                    autoCorrect={false}
                    autoCapitalize="none"
                    returnKeyType="search"
                    allowFontScaling={false}
                    style={{ flex: 1, height: 44, padding: 0, fontFamily: "Manrope_600SemiBold", fontSize: 14.5, color: c.ink }}
                  />
                  {query ? (
                    <Pressable onPress={() => setQuery("")} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear" style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
                      <Icon name="close" color={c.muted} size={14} />
                    </Pressable>
                  ) : null}
                </View>
                {/* Filters, then its categories */}
                {filtersRow}
                {products.length === 0 ? (
                  <View style={{ marginHorizontal: 16, paddingVertical: 28, alignItems: "center", gap: 10 }}>
                    <AppText variant="caption" muted>{t("bk_shopNoMatch")}</AppText>
                    <Pressable onPress={() => { setQuery(""); setVegOnly(false); setOfferOnly(false); setCat(null); }} accessibilityRole="button" style={{ height: 34, paddingHorizontal: 16, borderRadius: 17, backgroundColor: c.tint, justifyContent: "center" }}>
                      <AppText variant="label" color={c.primary}>{t("bk_shopShowAll")}</AppText>
                    </Pressable>
                  </View>
                ) : (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: GAP, paddingHorizontal: 16 }}>
                    {products.map((p) => <BakeryCard key={p.key} product={p} width={cardWidth} basket={basket} hideShop />)}
                  </View>
                )}
              </View>
            )}
          </View>
        </ScrollView>
        {showBar ? (
          <View style={{ position: "absolute", left: 0, right: 0, top: 0, paddingTop: insets.top + 6, paddingBottom: 10, gap: 9, backgroundColor: c.ground, borderBottomWidth: 1, borderBottomColor: c.border, shadowColor: "#2B1A10", shadowOpacity: 0.1, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8 }}>
            <View style={{ marginHorizontal: 16, height: 46, borderRadius: 23, backgroundColor: c.surface, borderWidth: 1.5, borderColor: barFocus ? c.primary : c.border, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 6, paddingRight: 8 }}>
              <Pressable onPress={() => router.back()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" }}>
                <Icon name="back" color={c.ink} size={18} />
              </Pressable>
              <TextInput
                value={query}
                onChangeText={setQuery}
                onFocus={() => setBarFocus(true)}
                onBlur={() => setBarFocus(false)}
                placeholder={t("bk_shopSearch", { name: shop?.name ?? "" })}
                placeholderTextColor={c.muted}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
                allowFontScaling={false}
                style={{ flex: 1, height: 44, padding: 0, fontFamily: "Manrope_600SemiBold", fontSize: 14.5, color: c.ink }}
              />
              {query ? (
                <Pressable onPress={() => setQuery("")} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear" style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
                  <Icon name="close" color={c.muted} size={14} />
                </Pressable>
              ) : (
                <View style={{ width: 30, alignItems: "center" }}><Icon name="search" color={c.muted} size={18} /></View>
              )}
            </View>
            {filtersRow}
          </View>
        ) : (
          back
        )}
        <CartBar />
      </View>
    </Accent>
  );
}

/**
 * The bakery's offers at the foot of its card, one line at a time: they turn
 * by themselves every few seconds, with dots to show how many there are.
 * Tapping one opens what it is on.
 */
function ShopOffers({ offers, width }: { offers: GroceryOffer[]; /** The card it sits in. */ width: number }) {
  const { c } = useTheme();
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const words = useOfferWords();
  const [at, setAt] = useState(0);
  const n = offers.length;
  useEffect(() => {
    if (n < 2) return;
    const id = setInterval(() => setAt((i) => (i + 1) % n), 3500);
    return () => clearInterval(id);
  }, [n]);
  if (n === 0) return null;
  const o = offers[Math.min(at, n - 1)];
  const w = words(o);
  const many = offerIsMany(o);
  const on = many ? w.cover : o.name ? `${localName({ name: o.name, name_ta: o.name_ta })}${o.pack_size ? ` (${o.pack_size})` : ""}` : "";
  const opens = many || (o.kind !== "next_order" && !!o.master_product_id);
  return (
    <Pressable
      disabled={!opens}
      onPress={() => router.push((many ? `/bakery/list?offer=${o.id}` : `/bakery/item/${o.master_product_id}${o.dealer_id ? `_${o.dealer_id}` : ""}`) as Href)}
      accessibilityRole="button"
      style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 11 }}
    >
      {/* torn like a coupon: a dashed line, and a bite out of each side */}
      <Svg pointerEvents="none" width={width} height={2} style={{ position: "absolute", left: 0, top: 0 }}>
        <Line x1={14} y1={1} x2={width - 14} y2={1} stroke={c.border} strokeWidth={1.5} strokeDasharray="5 5" />
      </Svg>
      <View pointerEvents="none" style={{ position: "absolute", left: -10, top: -9, width: 18, height: 18, borderRadius: 9, backgroundColor: c.ground, borderWidth: 1, borderColor: c.border }} />
      <View pointerEvents="none" style={{ position: "absolute", right: -10, top: -9, width: 18, height: 18, borderRadius: 9, backgroundColor: c.ground, borderWidth: 1, borderColor: c.border }} />
      <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
        <Icon name="tag" color={c.primary} size={17} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText variant="bodyBold" color={c.primary} numberOfLines={1} style={{ fontSize: 14, lineHeight: 18 }}>{w.headline}</AppText>
        <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 11.5, lineHeight: 15 }}>{[on, o.paid_by === "app" ? t("bk_offerByApp") : null].filter(Boolean).join(" · ") || t("bk_specialOffers")}</AppText>
      </View>
      {n > 1 ? (
        <View style={{ alignItems: "flex-end", gap: 4 }}>
          <AppText variant="label" color={c.primary} style={{ fontSize: 11, lineHeight: 14 }}>{at + 1}/{n}</AppText>
          <View style={{ flexDirection: "row", gap: 3 }}>
            {offers.map((x, i) => <View key={x.id} style={{ width: i === at ? 10 : 4, height: 4, borderRadius: 2, backgroundColor: i === at ? c.primary : c.border }} />)}
          </View>
        </View>
      ) : opens ? (
        <Icon name="chevronRight" color={c.primary} size={15} strokeWidth={2.4} />
      ) : null}
    </Pressable>
  );
}
