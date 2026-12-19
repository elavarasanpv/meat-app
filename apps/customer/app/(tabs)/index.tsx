import { useCallback, useEffect, useRef, useState } from "react";
import { CakeStrip } from "@/components/CakeBits";
import { useRouter } from "expo-router";
import { Animated, Easing, Image, Pressable, StyleSheet, ScrollView, View, useWindowDimensions } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "@/components/AppText";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { LangToggle } from "@/components/LangToggle";
import { ProductCard } from "@/components/ProductCard";
import { ProductSheet } from "@/components/ProductSheet";
import { SearchHint } from "@/components/SearchHint";
import { SubcategoryCard } from "@/components/SubcategoryCard";
import { CakeHelper } from "@/components/CakeHelper";
import { CartBar, CART_BAR_SPACE } from "@/components/CartBar";
import { OrderBar, ORDER_BAR_SPACE } from "@/components/OrderBar";
import { ForYou } from "@/components/ForYou";
import { ShopClosedNote } from "@/components/ShopClosedNote";
import { SpecialsHero, SpecialsStrip } from "@/components/SpecialsBanner";
import { ClosedSign } from "@/components/ClosedSign";
import { PULL_ZONE, PullGap, usePullRefresh } from "@/components/PullRefresh";
const INGREDIENTS = require("@thanjozmart/assets/images/doodle-ingredients.webp");
const GROCERY_DOODLE = require("@thanjozmart/assets/images/doodle-grocery.webp");
const BAKERY_DOODLE = require("@thanjozmart/assets/images/doodle-bakery.webp");
import { offerTag, useOfferForProduct } from "@/hooks/useOffers";
import { ErrorState, ProductGridSkeleton, Skeleton } from "@/components/States";
import { byPopularity, useCategories, useProductStats, useProducts, useSubcategories, type Subcategory } from "@/hooks/useCatalog";
import { useLiveOrders, useShopDays, useSelectedAddress, useSlots } from "@/hooks/useOrders";
import { useGroceryArea, useGroceryClosed } from "@/hooks/useGrocery";
import { GroceryHome } from "@/components/GroceryHome";
import { BakeryHome } from "@/components/BakeryHome";
import { useBakeryArea } from "@/hooks/useBakery";
import { VerticalStrip } from "@/components/VerticalStrip";
import { useVertical } from "@/store/vertical";
import { useCart } from "@/store/cart";
import { categoryImage, productImage, subcategoryImage } from "@/lib/images";
import { useLocalName, useT, type TKey } from "@/i18n";
import { Accent, BAKERY_HEADER, radius, useTheme, withAccent } from "@/theme";
import { queryState } from "@/lib/network";
import { prefetchPhotos } from "@/lib/photo";
import { dayLabel } from "@/lib/format";

function greetingKey(): TKey {
  const h = new Date().getHours();
  return h < 12 ? "greetingMorning" : h < 17 ? "greetingAfternoon" : "greetingEvening";
}

const GAP = 12;
/** How long the header takes to turn from one section's colour to the other's. */
const SECTION_FADE_MS = 320;
/** How far the specials hero slides up under the search block: the page gap plus the block's corner radius. */
const HERO_TUCK = 34;

/** Header backdrop: the meat wash with the grocery wash fading in over it, so a section switch never snaps. */
function HeaderWash({ mix, mixB }: { mix: Animated.Value; /** Bakery's wash, over the other two. */ mixB: Animated.Value }) {
  const { tone, dark } = useTheme();
  return (
    <>
      <LinearGradient pointerEvents="none" colors={[...tone.header]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: mix }]}>
        <LinearGradient colors={[...tone.groceryHeader]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: mixB }]}>
        <LinearGradient colors={[...BAKERY_HEADER[dark ? "dark" : "light"]]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
    </>
  );
}

/** Soft white bubbles and the faint line drawing behind the header content: ingredients for meat, a basket for grocery, a cake and bread for bakery. */
function HeaderDecor({ mix, mixB }: { mix: Animated.Value; /** Bakery's drawing fades in as the other two fade out. */ mixB: Animated.Value }) {
  const { glow } = useTheme();
  const doodle = { width: 250, height: 160, transform: [{ rotate: "-6deg" }] };
  return (
    <>
      <View pointerEvents="none" style={{ position: "absolute", right: -70, top: -40, width: 230, height: 230, borderRadius: 115, backgroundColor: glow(0.45) }} />
      <View pointerEvents="none" style={{ position: "absolute", left: -50, bottom: -90, width: 170, height: 170, borderRadius: 85, backgroundColor: glow(0.35) }} />
      <Animated.View pointerEvents="none" style={{ position: "absolute", right: -24, top: 6, opacity: mixB.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }}>
        <Animated.Image source={INGREDIENTS} resizeMode="contain" style={[doodle, { opacity: mix.interpolate({ inputRange: [0, 1], outputRange: [0.16, 0] }) }]} />
        <Animated.Image source={GROCERY_DOODLE} resizeMode="contain" style={[doodle, { position: "absolute", opacity: mix.interpolate({ inputRange: [0, 1], outputRange: [0, 0.22] }) }]} />
      </Animated.View>
      <Animated.View pointerEvents="none" style={{ position: "absolute", right: -24, top: 6, opacity: mixB.interpolate({ inputRange: [0, 1], outputRange: [0, 0.22] }) }}>
        <Image source={BAKERY_DOODLE} resizeMode="contain" style={doodle} />
      </Animated.View>
    </>
  );
}

/**
 * Price to show on a sub-category card: the "normal" cut (curry cut / with skin)
 * if there is one, otherwise the cheapest product inside.
 */
function headlinePrice(items: { name: string; base_price_per_kg: number }[]): number | undefined {
  if (items.length === 0) return undefined;
  const normal = items.find((p) => /curry cut|with skin/i.test(p.name) && !/skinless/i.test(p.name));
  const pick = normal ?? items.reduce((a, b) => (Number(b.base_price_per_kg) < Number(a.base_price_per_kg) ? b : a));
  return Number(pick.base_price_per_kg);
}

export default function HomeScreen() {
  const offerFor = useOfferForProduct();
  const router = useRouter();
  const { c, tone, glow, dark } = useTheme();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const cardWidth = Math.floor((screenWidth - 40 - GAP) / 2);
  const t = useT();
  // The chosen delivery address (newest saved until one is picked). Tapping it opens its edit page.
  const address = useSelectedAddress();
  const hasCart = useCart((s) => s.items.length > 0);
  // Orders on their way: a bar at the bottom says where each is, and the cart bar moves up to sit above it.
  const liveOrders = useLiveOrders();
  const orderRoom = liveOrders.length > 0 ? ORDER_BAR_SPACE : 0;
  const addressLine = address ? `${address.label} · ${address.landmark || address.address_text}` : t("setAddress");
  const openAddress = () => router.push(address ? { pathname: "/address/new", params: { id: address.id } } : "/address/location");
  const localName = useLocalName();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const categories = useCategories();
  const subcategories = useSubcategories();
  const products = useProducts(); // all products once; grouped below
  // On Wi-Fi, fetch every product's big photo now so the product page opens with it already on the phone.
  useEffect(() => {
    if (products.data) prefetchPhotos(products.data.map((p) => (p.image_path ? productImage(p.name, p.image_path) : undefined)), 320);
  }, [products.data]);
  const stats = useProductStats(); // stars + how many customers bought each; most-bought first
  const { live: groceryLive, settled: grocerySettled } = useGroceryArea(); // false until admin switches grocery on, for this address's area
  const vertical = useVertical((s) => s.vertical);
  const { live: bakeryLive, settled: bakerySettled } = useBakeryArea(); // false until admin switches bakery on, for this address's area
  const grocery = groceryLive && vertical === "grocery";
  const bakery = bakeryLive && vertical === "bakery";
  // The header turns green for grocery and chocolate brown for bakery; everything else keeps the brand orange.
  const header = bakery ? BAKERY_HEADER[dark ? "dark" : "light"] : grocery ? tone.groceryHeader : tone.header;
  const green = withAccent(c, "grocery", dark);
  const brown = withAccent(c, "bakery", dark);
  const accent = bakery ? brown.primary : grocery ? green.primary : c.primary;
  // A section switch cross-fades: the header wash and doodle (mix), the accent fills (tint) and the page below (body).
  const mix = useRef(new Animated.Value(grocery ? 1 : 0)).current;
  const tint = useRef(new Animated.Value(grocery ? 1 : 0)).current;
  const mixB = useRef(new Animated.Value(bakery ? 1 : 0)).current;
  const body = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const to = { toValue: grocery ? 1 : 0, duration: SECTION_FADE_MS, easing: Easing.inOut(Easing.quad) };
    body.setValue(0);
    // Each fade runs on its own: with three sections a second switch can land while the first
    // fade is still running, and a group that stops together would freeze the new one half way.
    Animated.parallel([
      Animated.timing(mix, { ...to, useNativeDriver: true }),
      Animated.timing(mixB, { ...to, toValue: bakery ? 1 : 0, useNativeDriver: true }),
      Animated.timing(tint, { ...to, useNativeDriver: false }),
      Animated.timing(body, { toValue: 1, duration: SECTION_FADE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    ], { stopTogether: false }).start();
  }, [grocery, bakery]);
  // In bakery the small fills take its brown at once; between meat and grocery they fade as before.
  const accentFill = bakery ? brown.primary : tint.interpolate({ inputRange: [0, 1], outputRange: [c.primary, green.primary] });
  // Shop closed: the sign goes up over the products. It comes down once the customer chooses
  // to order for the next open day (until the app is opened again).
  const setVertical = useVertical((s) => s.set);
  // Grocery not open at this address (another area, or switched off): the whole app goes back to meat, not just this page.
  useEffect(() => {
    if (grocerySettled && !groceryLive && vertical === "grocery") setVertical("meat");
  }, [grocerySettled, groceryLive, vertical]);
  useEffect(() => {
    if (bakerySettled && !bakeryLive && vertical === "bakery") setVertical("meat");
  }, [bakerySettled, bakeryLive, vertical]);
  const side = grocery ? "grocery" : "meat";
  const shopDays = useShopDays(side);
  const nextSlot = useSlots(side).data?.[0];
  const groceryShop = useGroceryClosed(groceryLive ? address?.pincode : undefined);
  const [orderAhead, setOrderAhead] = useState<Record<string, boolean>>({});
  const names = { today: t("today"), tomorrow: t("tomorrow") };
  const openDay = nextSlot ? dayLabel(nextSlot.startsAt, names) : shopDays.nextOpen ? dayLabel(`${shopDays.nextOpen}T12:00:00+05:30`, names) : null;
  // A grocery shop paused until a time says when; otherwise the next open day.
  const opensAt = grocery && groceryShop.opensAt
    ? t("closedOpensAt", { day: dayLabel(groceryShop.opensAt, names), time: new Date(groceryShop.opensAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) })
    : openDay ? t("shopClosedOpens", { day: openDay }) : t("shopClosedLater");
  const closedNow = grocery ? groceryShop.closed || shopDays.closedToday : shopDays.closedToday;
  // Bakery says "closed" inside its own page (its times are per product), so the big sign is for meat and grocery.
  const sign = !bakery && closedNow && !orderAhead[side];
  const pst = queryState(products);
  const cst = queryState(categories);
  const [openSub, setOpenSub] = useState<Subcategory | null>(null);
  const [scrolled, setScrolled] = useState(false);
  // The specials hero folds into a strip under the pinned search once it is scrolled past
  const [pastHero, setPastHero] = useState(false);
  const [pinnedH, setPinnedH] = useState(0);
  const bodyY = useRef(0);
  const heroH = useRef(0);
  // Bakery: where the custom cake card ends on the page. Scrolled past it, a slim strip under the pinned search stands in.
  const cakeEnd = useRef<number | null>(null);
  const [cakePast, setCakePast] = useState(false);
  const onCakeCard = useCallback((bottom: number | null) => {
    cakeEnd.current = bottom;
    if (bottom == null) setCakePast(false);
  }, []);
  const insets = useSafeAreaInsets();
  const page = useRef<ScrollView>(null);
  const refresh = usePullRefresh(page, (at) => {
    const y = at - PULL_ZONE;
    // greeting row is ~74px tall; past it the search block is pinned → add its shadow
    setScrolled((prev) => (y > insets.top + 74 ? true : y < insets.top + 64 ? false : prev));
    const end = heroH.current ? bodyY.current + heroH.current - HERO_TUCK - pinnedH - 40 : 0;
    setPastHero((prev) => (!end ? false : y > end ? true : y < end - 24 ? false : prev));
    const cake = cakeEnd.current == null ? null : bodyY.current + cakeEnd.current - pinnedH;
    setCakePast((prev) => (cake == null ? false : y > cake ? true : y < cake - 24 ? false : prev));
  });
  // The gap's backdrop carries on from the search block's bottom edge, so no seam shows where they meet.
  const washFrom = (() => { const edge = (pinnedH * pinnedH) / (screenWidth * screenWidth + pinnedH * pinnedH); return -edge / (1 - edge); })();

  // "All" → a section per category; a category → just that one. A section shows
  // sub-category cards when it has them (chicken), otherwise its products directly.
  const sections = (categories.data ?? [])
    .filter((cat) => categoryId === null || cat.id === categoryId)
    .map((cat) => ({
      id: cat.id,
      name: localName(cat),
      // A sub-category card shows only when a shop near the customer lists something in it.
      subs: (subcategories.data ?? []).filter((su) => su.category_id === cat.id && (products.data ?? []).some((p) => p.subcategory_id === su.id)),
      items: byPopularity((products.data ?? []).filter((p) => p.category_id === cat.id), stats.data),
    }))
    .filter((s) => s.subs.length > 0 || s.items.length > 0);

  // A category bubble shows only when a shop near the customer lists something in it,
  // the same rule as the sections: no "Mutton" to tap when there is no mutton to buy.
  const shownCategories = (categories.data ?? []).filter((cat) => !products.data || products.data.some((p) => p.category_id === cat.id));
  const pickedGone = !!categoryId && !!categories.data && !shownCategories.some((cat) => cat.id === categoryId);
  useEffect(() => { if (pickedGone) setCategoryId(null); }, [pickedGone]);

  const sheetProducts = openSub ? byPopularity((products.data ?? []).filter((p) => p.subcategory_id === openSub.id), stats.data) : [];

  return (
    <SafeAreaView edges={[]} style={{ flex: 1, backgroundColor: header[0] }}>
      {/* No RefreshControl: on Android its SwipeRefreshLayout steals fast horizontal
          swipes from the nested product/category rows. The page rests below an
          empty space (PULL_ZONE) instead, and a pull down scrolls into it. The header
          stays where it is meanwhile and a gap with the spinner opens under the search bar. */}
      <Animated.ScrollView
        ref={page}
        style={{ backgroundColor: c.ground }}
        contentContainerStyle={{ paddingBottom: (hasCart ? CART_BAR_SPACE : 24) + orderRoom, gap: 8, minHeight: screenHeight + PULL_ZONE }}
        contentOffset={{ x: 0, y: PULL_ZONE }}
        stickyHeaderIndices={[2]}
        // A fling up the page stops at its top instead of running on into the pull space
        snapToOffsets={[PULL_ZONE]}
        snapToStart={false}
        snapToEnd={false}
        scrollEventThrottle={16}
        onScrollBeginDrag={refresh.onBeginDrag}
        onScrollEndDrag={refresh.onEndDrag}
        onMomentumScrollEnd={refresh.settle}
        onContentSizeChange={refresh.settle}
        onScroll={refresh.onScroll}
      >
        {/* The space a pull-down scrolls into: the header's colour carried upward */}
        <View style={{ height: PULL_ZONE, marginBottom: -8 }}>
          <LinearGradient colors={[...tone.header]} start={{ x: 0, y: 0 }} end={{ x: 1.08, y: 0 }} style={StyleSheet.absoluteFill} />
          <Animated.View style={[StyleSheet.absoluteFill, { opacity: mix }]}>
            <LinearGradient colors={[...tone.groceryHeader]} start={{ x: 0, y: 0 }} end={{ x: 1.08, y: 0 }} style={StyleSheet.absoluteFill} />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, { opacity: mixB }]}>
            <LinearGradient colors={[...BAKERY_HEADER[dark ? "dark" : "light"]]} start={{ x: 0, y: 0 }} end={{ x: 1.08, y: 0 }} style={StyleSheet.absoluteFill} />
          </Animated.View>
        </View>

        {/* Header (scrolls away): brand-orange block with greeting, address and actions */}
        <Animated.View style={{ paddingHorizontal: 20, paddingTop: insets.top + 10, paddingBottom: 6, marginBottom: -8, overflow: "hidden", transform: [{ translateY: refresh.lift }] }}>
          <HeaderWash mix={mix} mixB={mixB} />
          <HeaderDecor mix={mix} mixB={mixB} />
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
              <Animated.View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: accentFill, alignItems: "center", justifyContent: "center" }}>
                <Logo bag="#FFFFFF" mark={accent} size={28} />
              </Animated.View>
              <View style={{ flex: 1, height: 44, justifyContent: "center" }}>
                <AppText variant="subtitle" numberOfLines={1}>{t(greetingKey())}</AppText>
                <Pressable onPress={openAddress} accessibilityRole="button" accessibilityLabel={t("editAddress")} hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 4, height: 18 }}>
                  <Icon name="pin" color={accent} size={13} strokeWidth={2.4} />
                  <AppText variant="caption" muted numberOfLines={1} style={{ flexShrink: 1 }}>{addressLine}</AppText>
                  <Icon name="chevronDown" color={c.muted} size={13} strokeWidth={2.6} />
                </Pressable>
              </View>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <LangToggle />
              <Pressable
                onPress={() => router.push("/profile")}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={t("profileOpen")}
                style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: tone.raised, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="user" color={c.ink} size={19} />
              </Pressable>
            </View>
          </View>
        </Animated.View>

        {/* Search block — sticky (stickyHeaderIndices). Same orange as the header so it
            reads as part of it at rest, and as a compact header once pinned. The sticky
            wrapper takes over its child's style, so the pull's lift sits one level in. */}
        <View onLayout={(e) => setPinnedH(e.nativeEvent.layout.height)}>
        <Animated.View style={[{ backgroundColor: c.ground, borderBottomLeftRadius: 26, borderBottomRightRadius: 26, transform: [{ translateY: refresh.lift }] }, scrolled && { shadowColor: "#000", shadowOpacity: 0.14, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8 }]}>
          <PullGap gap={refresh.gap} lift={refresh.lift} pull={refresh.pull} phase={refresh.phase} color={accent}>
            <LinearGradient colors={[...tone.header]} start={{ x: washFrom, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
            <Animated.View style={[StyleSheet.absoluteFill, { opacity: mix }]}>
              <LinearGradient colors={[...tone.groceryHeader]} start={{ x: washFrom, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, { opacity: mixB }]}>
              <LinearGradient colors={[...BAKERY_HEADER[dark ? "dark" : "light"]]} start={{ x: washFrom, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
            </Animated.View>
          </PullGap>
          <View style={{ paddingHorizontal: 20, paddingTop: scrolled ? insets.top + 8 : 10, paddingBottom: groceryLive || bakeryLive ? 12 : 16, gap: 10, borderBottomLeftRadius: 26, borderBottomRightRadius: 26, overflow: "hidden" }}>
            <HeaderWash mix={mix} mixB={mixB} />
            <View pointerEvents="none" style={{ position: "absolute", right: -40, top: -120, width: 220, height: 220, borderRadius: 110, backgroundColor: glow(0.35) }} />
            <Pressable
              onPress={() => router.push("/search")}
              accessibilityRole="search"
              accessibilityLabel={t("searchPlaceholder")}
              style={{ flexDirection: "row", alignItems: "center", gap: 10, height: 54, paddingLeft: 18, paddingRight: 7, borderRadius: radius.pill, backgroundColor: c.surface, borderWidth: 1.5, borderColor: bakery ? "rgba(107,58,30,0.22)" : grocery ? "rgba(30,138,79,0.22)" : "rgba(228,70,31,0.18)" }}
            >
              <Icon name="search" color={c.muted} size={20} />
              <SearchHint />
              <Pressable
                onPress={() => router.push("/search?voice=1")}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={t("voiceSearch")}
                style={({ pressed }) => ({ borderRadius: 20, opacity: pressed ? 0.85 : 1 })}
              >
                <Animated.View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: accentFill, alignItems: "center", justifyContent: "center" }}>
                  <Icon name="mic" color="#FFFFFF" size={18} />
                </Animated.View>
              </Pressable>
            </Pressable>
            {/* Meat & fish / Grocery — part of the pinned header, as in the design */}
            {(groceryLive || bakeryLive) && <VerticalStrip show={["meat", ...(groceryLive ? ["grocery" as const] : []), ...(bakeryLive ? ["bakery" as const] : [])]} />}
          </View>
        </Animated.View>
        </View>

        {/* While the sign is up the page under it is cut to one screen: nothing to scroll through behind the film. */}
        <Animated.View onLayout={(e) => { bodyY.current = e.nativeEvent.layout.y - PULL_ZONE; }} style={[{ opacity: body }, sign && { height: Math.max(540, screenHeight - 300), overflow: "hidden" }]}>
        {/* Own box, so the cut height above never squeezes the rows inside */}
        <View style={{ gap: 8 }}>
        {bakery ? <Accent value="bakery"><BakeryHome pincode={address?.pincode} onCakeCard={onCakeCard} /></Accent> : grocery ? <Accent value="grocery"><ShopClosedNote vertical="grocery" style={{ marginHorizontal: 20, marginBottom: 6 }} /><GroceryHome pincode={address?.pincode} closed={groceryShop.closed} /></Accent> : <>
        {/* Tucked under the search block's round corners, so it reads as one header */}
        <SpecialsHero tuck={HERO_TUCK} onHeight={(h) => { heroH.current = h; if (!h) setPastHero(false); }} />

        {/* Category bubbles */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, gap: 14 }}>
          {cst.loading || pst.loading
            ? Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} style={{ width: 78, height: 86, borderRadius: 18 }} />)
            : null}
          {(cst.loading || pst.loading ? [] : [{ id: null as string | null, name: t("all") }, ...shownCategories]).map((cat) => {
            const selected = categoryId === cat.id;
            const img = categoryImage(cat.id === null ? null : cat.name);
            return (
              <Pressable
                key={cat.id ?? "all"}
                onPress={() => setCategoryId(cat.id)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={{ alignItems: "center", gap: 6, width: 78 }}
              >
                {/* Rounded rectangle: landscape cut-outs fit better than in a circle */}
                <View
                  style={{
                    width: 78,
                    height: 62,
                    borderRadius: 18,
                    borderWidth: 2,
                    borderColor: selected ? c.primary : c.border,
                    backgroundColor: selected ? c.tint : c.surface,
                    alignItems: "center",
                    justifyContent: "center",
                    overflow: "hidden",
                  }}
                >
                  {img ? (
                    <Image source={img} resizeMode="contain" style={{ width: 66, height: 48 }} />
                  ) : (
                    <AppText variant="title" color={c.price} style={{ fontSize: 20 }}>{(cat.id === null ? cat.name : localName(cat as { name: string; name_ta: string | null })).charAt(0)}</AppText>
                  )}
                </View>
                <AppText variant="label" color={selected ? c.primary : c.ink} numberOfLines={1} style={{ height: 18 }}>
                  {cat.id === null ? cat.name : localName(cat as { name: string; name_ta: string | null })}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>

        <ShopClosedNote style={{ marginHorizontal: 20, marginBottom: 14 }} />

        <ForYou />

        {/* Product sections: one row per category ("All") or just the chosen category */}
        {pst.loading || cst.loading ? (
          <View style={{ gap: 18 }}>
            <ProductGridSkeleton cardWidth={cardWidth} />
            <ProductGridSkeleton cardWidth={cardWidth} />
          </View>
        ) : pst.failed || cst.failed ? (
          <View style={{ paddingHorizontal: 20 }}>
            <ErrorState onRetry={() => { products.refetch(); categories.refetch(); subcategories.refetch(); }} />
          </View>
        ) : sections.length === 0 ? (
          <View style={{ paddingHorizontal: 20 }}>
            <ErrorState icon="cart" title={t("noProducts")} message={categoryId ? t("noItems") : address ? t("meatNotHere") : undefined} onRetry={() => products.refetch()} />
          </View>
        ) : (
          sections.map((section) => (
            <View key={section.id} style={{ gap: 10 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, height: 28 }}>
                <AppText variant="title" numberOfLines={1}>{section.name}</AppText>
                <Pressable onPress={() => setCategoryId(section.id)} accessibilityRole="button">
                  <AppText variant="label" color={c.price} numberOfLines={1}>{t("seeAll")}</AppText>
                </Pressable>
              </View>
              {/* 2-up grid: sub-category cards when the category has them, else products */}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: GAP, paddingHorizontal: 20 }}>
                {section.subs.length > 0
                  ? section.subs.map((sub) => (
                      <SubcategoryCard
                        key={sub.id}
                        width={cardWidth}
                        name={localName(sub)}
                        count={(products.data ?? []).filter((p) => p.subcategory_id === sub.id).length}
                        price={headlinePrice((products.data ?? []).filter((p) => p.subcategory_id === sub.id))}
                        image={subcategoryImage(sub.name, sub.image_path)}
                        onPress={() => setOpenSub(sub)}
                      />
                    ))
                  : section.items.map((item) => (
                      <ProductCard
                        key={item.id}
                        width={cardWidth}
                        name={localName(item)}
                        pricePerKg={Number(item.base_price_per_kg)}
                        wasPrice={item.was_price}
                        unit={item.unit}
                        image={productImage(item.name, item.image_path)}
                        onPress={() => router.push(`/product/${item.id}`)}
                        onAdd={() => router.push(`/product/${item.id}`)}
                        offerTag={(() => {
                          const o = offerFor(item.id);
                          return o ? offerTag(o) : null;
                        })()}
                      />
                    ))}
              </View>
            </View>
          ))
        )}
        </>}
        </View>
        {sign ? (
          <Accent value={grocery ? "grocery" : "meat"}>
            <ClosedSign
              title={t(shopDays.closedToday ? "closedTitle" : "closedTitleNow")}
              opens={opensAt}
              orderLabel={nextSlot && openDay ? t("closedOrderFor", { day: openDay }) : null}
              onOrder={() => setOrderAhead((o) => ({ ...o, [side]: true }))}
              switchLabel={groceryLive ? t(grocery ? "closedTryMeat" : "closedTryGrocery") : null}
              onSwitch={() => setVertical(grocery ? "meat" : "grocery")}
            />
          </Accent>
        ) : null}
        </Animated.View>
      </Animated.ScrollView>

      {/* The folded hero: floats just under the pinned search, outside the scroll so nothing jumps */}
      {pastHero && !grocery && !bakery && !sign && pinnedH ? (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 20, right: 20, top: pinnedH + 8 }}>
          <SpecialsStrip style={{ shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 6, borderRadius: radius.pill }} />
        </View>
      ) : null}
      {bakery && !sign && pinnedH ? (
        <View pointerEvents="box-none" style={{ position: "absolute", left: 20, right: 20, top: pinnedH + 8 }}>
          <CakeStrip show={cakePast} />
        </View>
      ) : null}
      {/* Bakery: the cake helper floats over the page, so a bakery's reply is seen wherever it is scrolled */}
      {bakery && !sign ? <Accent value="bakery"><CakeHelper addressId={address?.id} bottom={16 + orderRoom + (hasCart ? CART_BAR_SPACE : 0)} /></Accent> : null}
      <OrderBar orders={liveOrders} aboveTabBar />
      <CartBar aboveTabBar raise={orderRoom} />

      <ProductSheet
        title={openSub ? localName(openSub) : null}
        products={sheetProducts}
        onClose={() => setOpenSub(null)}
        onAdd={(p) => {
          setOpenSub(null);
          router.push(`/product/${p.id}`);
        }}
      />
    </SafeAreaView>
  );
}
