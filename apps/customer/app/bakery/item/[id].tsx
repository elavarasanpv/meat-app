import * as Haptics from "expo-haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, View, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { parseSize } from "@thanjozmart/shared";
import { AppText } from "@/components/AppText";
import { BakeryRow, VegMark } from "@/components/BakeryBits";
import { Button } from "@/components/Button";
import { Icon, type IconName } from "@/components/Icon";
import { Photo } from "@/components/Photo";
import { ProductPhoto } from "@/components/ProductPhoto";
import { sourceIsCutout } from "@/lib/photo";
import { ErrorState, Skeleton } from "@/components/States";
import { alsoNeed, clock, comboView, fromShelf, groupProducts, makeMinutes, maxQtyOf, prepWords, priceOf, productOf, useBakeryCatalog, useBakeryCategories, useBakeryTags, type BakeryItem, useBakeryShops, byWeight, weightText } from "@/hooks/useBakery";
import { SoldBy } from "@/components/BakeryShops";
import { useBakeryBasket } from "@/hooks/useBakeryBasket";
import { useGroceryItem } from "@/hooks/useGrocery";
import { useKeyboardHeight } from "@/hooks/useKeyboard";
import { useHomePincode } from "@/hooks/useOffers";
import { useLang, useLocalName, useT } from "@/i18n";
import { groceryImage } from "@/lib/images";
import { lineTotal } from "@/store/cart";
import { Accent, fonts, radius, useTheme, withAccent } from "@/theme";

const LONG_DESC = 180;

/** Kilos kept to the gram, so steps of 50 g never drift. */
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Days of notice a size needs because of its weight ("above 2 kg: 1 day"), 0 when none. */
function noticeDays(r: BakeryItem): number {
  if (r.weight_kg == null) return 0;
  return (r.weight_notice ?? []).filter((w) => r.weight_kg! > Number(w.above_kg)).reduce((d, w) => Math.max(d, Number(w.days)), 0);
}

/**
 * One bakery product. Photos swipe across the top (one to three). Under them:
 * the veg mark and name, when it can be ready, then what the customer picks:
 * the size ("Select weight"), one choice in each group the product has
 * (flavour, bread…), egg or eggless, and the message for the cake. The bar at
 * the bottom holds the quantity and adds it to the bakery basket; a product
 * already there opens with its picks, and the button saves the change.
 */
export default function BakeryItemScreen() {
  const theme = useTheme();
  const c = withAccent(theme.c, "bakery", theme.dark);
  const t = useT();
  const lang = useLang((s) => s.lang);
  const localName = useLocalName();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const pincode = useHomePincode();
  const catalog = useBakeryCatalog(pincode);
  const cats = useBakeryCategories();
  const tags = useBakeryTags();
  const basket = useBakeryBasket();
  const shops = useBakeryShops(pincode);
  const product = useMemo(() => productOf(catalog.data, id), [catalog.data, id]);

  // The size in front: the one the page was opened for while it is in stock, else the first that is.
  const [sizeId, setSizeId] = useState<string | null>(null);
  const size = product?.sizes.find((s) => s.id === sizeId) ?? (product ? (product.sizes.find((s) => (s.id === id || s.master_product_id === id) && s.in_stock) ?? product.sizes.find((s) => s.in_stock) ?? product.lead) : undefined);
  const detail = useGroceryItem(size?.master_product_id);
  const line = size ? basket.inCart.get(size.id) : undefined;

  const [choices, setChoices] = useState<Record<string, string>>({});
  const [egg, setEgg] = useState<"egg" | "eggless" | undefined>(undefined);
  const [message, setMessage] = useState("");
  // Sold by weight: the quantity is kilos, from the smallest order up in the product's steps. Else pieces.
  const kg = !!size && byWeight(size);
  const minQty = kg ? size!.min_qty || size!.qty_step || 0.05 : 1;
  const stepQty = kg ? size!.qty_step || 0.05 : 1;
  const [qty, setQty] = useState(minQty);
  const [missing, setMissing] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [photo, setPhoto] = useState(0);
  const page = useRef<ScrollView>(null);
  const hero = useRef<ScrollView>(null);
  // The photo a tap on the strip is sliding to. While that slide runs, the positions it passes through are
  // not shown in the counter, or it would jump back to the photo being left before settling ("2/2, 1/2, 2/2").
  // Up here with the other hooks: the page returns early while the product is loading or gone.
  const slidingTo = useRef<number | null>(null);

  // Opening a size that is already in the basket shows what was picked for it; a new size keeps the picks made so far.
  const sizeKey = size?.id;
  useEffect(() => {
    if (!line) return void setQty(minQty);
    setChoices(line.choices ?? {});
    setEgg(line.eggChoice);
    setMessage(line.cakeMessage ?? "");
    setQty(line.qty);
  }, [sizeKey, !!line]);

  const others = useMemo(() => {
    if (!product || !catalog.data) return { need: [], alike: [] };
    const skip = new Set([...basket.items.map((i) => i.productId), ...product.sizes.map((s) => s.id)]);
    // "You might also need" comes from this product's own bakery, so adding one never starts another order.
    const need = alsoNeed(catalog.data, cats.data, tags.data, [product.lead.tag_ids, ...basket.items.map((i) => i.tagIds)], skip, 10, product.lead.dealer_id ? new Set([product.lead.dealer_id]) : undefined);
    const shown = new Set(need.map((p) => p.key));
    const alike = groupProducts(catalog.data.filter((r) => r.category_id && r.category_id === product.lead.category_id && r.in_stock)).filter((p) => p.key !== product.key && !shown.has(p.key)).slice(0, 10);
    return { need, alike };
  }, [catalog.data, cats.data, tags.data, product, basket.items]);

  if (!product || !size) {
    return (
      <Accent value="bakery">
        <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground, padding: 20 }}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}>
            <Icon name="back" color={c.ink} />
          </Pressable>
          <View style={{ marginTop: 20 }}>{catalog.isLoading ? <Skeleton style={{ height: 300, borderRadius: 24 }} /> : <ErrorState icon="cart" title={t("bk_notAvailable")} onRetry={() => catalog.refetch()} />}</View>
        </SafeAreaView>
      </Accent>
    );
  }

  const o = size.options;
  const groups = (o?.groups ?? []).filter((g) => g.choices.length > 0);
  const bothEgg = o?.egg === "both";
  const msgMax = Math.min(o?.message_max ?? 0, 30);
  const max = maxQtyOf(size);
  const each = priceOf(size, qty, egg, choices);
  // Made to order or from the shelf: a bakery can have some pieces of a size ready today. A ready piece is the
  // standard one (the first choice of every group, with egg), so a pick like a heart shape puts the making time back.
  // A combo takes as long as the slowest item in it.
  const combo = size.is_combo ? comboView(catalog.data, size) : null;
  const timed = combo ? { ...size, prep_minutes: combo.minutes } : size;
  const madeToOrder = (timed.prep_minutes ?? 0) > 0;
  // Sold in a limited number per day: what is left today, and whether today's are gone but the next batch can be ordered.
  const left = size.stock_left ?? null;
  const later = !!size.stock_later && size.in_stock;
  const shelf = (madeToOrder || (left != null && left > 0)) && fromShelf(size, qty, { choices, eggChoice: egg });
  const makeMin = makeMinutes(timed, qty, { choices, eggChoice: egg });
  const onShelf = madeToOrder && !size.is_combo && Number(size.ready_qty ?? 0) > 0;
  const total = Math.round(each * qty);
  // Weights to pick with one tap: the smallest order, then the usual ones it allows.
  const weights = kg ? [...new Set([minQty, 0.25, 0.5, 0.75, 1, 1.5, 2].filter((w) => w >= minQty - 0.0005 && w <= max && Math.abs(w / stepQty - Math.round(w / stepQty)) < 0.001))].slice(0, 6) : [];
  const hasMrp = size.mrp != null && size.mrp > size.selling_price;
  const off = hasMrp ? Math.round(((size.mrp! - size.selling_price) / size.mrp!) * 100) : 0;
  const ownPhotos = [size.image_path, ...(size.more_images ?? [])].filter((p): p is string => !!p).slice(0, 3);
  // A combo without a photo of its own shows the photos of what is in it.
  const photos = ownPhotos.length || !combo ? ownPhotos : [...new Set(combo.parts.map((p) => p.image_path).filter((p): p is string => !!p))].slice(0, 4);
  const heroH = Math.round(Math.min(width * 0.86, 380));
  const allWeights = product.sizes.every((s) => { const u = parseSize(s.pack_size)?.unit; return u === "g" || u === "kg"; });
  const descText = lang === "ta" ? detail.data?.description_ta || detail.data?.description : detail.data?.description;
  const longDesc = (descText?.length ?? 0) > LONG_DESC;
  const hourWords = { min: t("bk_min"), hour: t("bk_hour"), hours: t("bk_hours") };
  const days = noticeDays(size);
  const large = size.weight_kg != null && size.large_above_kg != null && size.weight_kg > size.large_above_kg;
  const bulkOn = size.bulk_price != null && size.bulk_from_qty != null && size.bulk_price < size.selling_price;
  const basketTotal = basket.items.reduce((sum, i) => sum + lineTotal(i), 0);

  // What the basket holds for this size is what the page shows: nothing to save.
  const same = !!line && Math.abs(line.qty - qty) < 0.0005 && (line.eggChoice ?? undefined) === (bothEgg ? egg : undefined) && (line.cakeMessage ?? "") === message.trim() && groups.every((g) => line.choices?.[g.name] === choices[g.name]);

  function addToCart() {
    const gap = groups.find((g) => !choices[g.name]);
    if (gap) return setMissing(t("bk_pleaseChoose", { name: localName(gap).toLowerCase() }));
    if (bothEgg && !egg) return setMissing(t("bk_pleaseEgg"));
    setMissing(null);
    basket.add(size!, qty, { choices, eggChoice: egg, cakeMessage: msgMax > 0 ? message : undefined });
    // Back to where they were shopping, as meat does: the cart bar there confirms the add and they
    // can add more, instead of being walked on to the cart.
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  }

  const onPhotoScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const at = Math.max(0, Math.min(photos.length - 1, Math.round(e.nativeEvent.contentOffset.x / width)));
    if (slidingTo.current !== null) {
      if (at === slidingTo.current) slidingTo.current = null;
      return;
    }
    setPhoto(at);
  };
  const photoHandsOn = () => { slidingTo.current = null; };
  /** Show this photo: a tap on its small picture under the big one. */
  const goPhoto = (i: number, animated = true) => {
    slidingTo.current = animated && i !== photo ? i : null;
    setPhoto(i);
    hero.current?.scrollTo({ x: i * width, animated });
  };
  const round = { width: 44, height: 44, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" } as const;
  const chip = (sel: boolean, disabled = false) => ({ minHeight: 44, paddingHorizontal: 14, paddingVertical: 6, borderRadius: 22, borderWidth: 1.5, borderColor: sel ? c.primary : c.border, backgroundColor: sel ? c.primary : c.surface, alignItems: "center" as const, justifyContent: "center" as const, opacity: disabled ? 0.45 : 1 });

  return (
    <Accent value="bakery">
      <View style={{ flex: 1, backgroundColor: c.ground }}>
        <ScrollView ref={page} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 28 + keyboard }}>
          {/* Photos: swipe sideways; a counter on the photo, and their small pictures in a strip under it */}
          {/* The box runs to the very top of the screen: a photo with its own background fills it behind the
              status bar (no strip of our colour above it), a cut-out keeps clear of the status bar and the sheet. */}
          <View style={{ height: heroH + insets.top, backgroundColor: c.tintSoft }}>
            {photos.length > 0 ? (
              <ScrollView ref={hero} horizontal pagingEnabled nestedScrollEnabled showsHorizontalScrollIndicator={false} onScroll={onPhotoScroll} onScrollBeginDrag={photoHandsOn} onMomentumScrollEnd={photoHandsOn} scrollEventThrottle={32}>
                {photos.map((p, i) => (
                  <View key={p} style={{ width, height: heroH + insets.top, opacity: size.in_stock ? 1 : 0.5 }}>
                    <ProductPhoto source={groceryImage(p)} width={width} inset={0.07} priority={i === 0 ? "high" : "normal"} keepClear={{ top: insets.top, bottom: 24 }} />
                  </View>
                ))}
              </ScrollView>
            ) : (
              <View style={{ flex: 1, paddingTop: insets.top, alignItems: "center", justifyContent: "center" }}><AppText style={{ fontSize: 88, lineHeight: 96 }} color={c.primary}>{size.name.charAt(0)}</AppText></View>
            )}
            {/* Over a full photo: a soft fade at the top, so the clock and battery stay readable on any picture. */}
            {photos[photo] && sourceIsCutout(groceryImage(photos[photo])) !== true ? (
              <LinearGradient pointerEvents="none" colors={theme.dark ? ["rgba(0,0,0,0.5)", "rgba(0,0,0,0)"] : ["rgba(255,255,255,0.7)", "rgba(255,255,255,0)"]} style={{ position: "absolute", top: 0, left: 0, right: 0, height: insets.top + 26 }} />
            ) : null}
            {photos.length > 1 ? (
              <View pointerEvents="none" style={{ position: "absolute", right: 16, bottom: 36, paddingHorizontal: 11, height: 26, borderRadius: 13, backgroundColor: "rgba(43,26,16,0.62)", justifyContent: "center" }}>
                <AppText variant="label" color="#FFFFFF" style={{ fontSize: 12 }}>{photo + 1} / {photos.length}</AppText>
              </View>
            ) : null}
            {off > 0 ? (
              <View style={{ position: "absolute", left: 16, bottom: 36, paddingHorizontal: 12, height: 28, borderRadius: 14, backgroundColor: c.primary, justifyContent: "center" }}>
                <AppText variant="label" color="#FFFFFF">{t("percentOff", { n: off })}</AppText>
              </View>
            ) : null}
          </View>

          <View style={{ marginTop: -24, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: c.ground, paddingTop: 16, gap: 18 }}>
            {photos.length > 1 ? (
              <View style={{ flexDirection: "row", justifyContent: "center", gap: 10, marginBottom: -4 }}>
                {photos.map((p, i) => {
                  const sel = i === photo;
                  return (
                    <Pressable key={p} onPress={() => goPhoto(i)} hitSlop={4} accessibilityRole="button" accessibilityLabel={`${i + 1} / ${photos.length}`} accessibilityState={{ selected: sel }} style={{ width: 58, height: 58, borderRadius: 16, backgroundColor: c.tintSoft, overflow: "hidden", opacity: sel ? 1 : 0.6 }}>
                      <ProductPhoto source={groceryImage(p)} width={58} />
                      {/* The ring sits over the picture, so choosing one never makes it load again. */}
                      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: 16, borderWidth: sel ? 2.5 : 1, borderColor: sel ? c.primary : c.border }} />
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <View style={{ paddingHorizontal: 16, gap: 14 }}>
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <VegMark type={size.food_type} />
                  {size.food_type ? <AppText variant="label" muted>{t(size.food_type === "veg" ? "bk_veg" : size.food_type === "egg" ? "bk_hasEgg" : "bk_nonveg")}</AppText> : null}
                  {!size.in_stock ? <Pill text={t("outOfStock")} bg={c.border} fg={c.ink} /> : null}
                </View>
                <AppText variant="title" style={{ fontSize: 23, lineHeight: 29 }}>{localName(size)}</AppText>
                <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 10 }}>
                  <AppText variant="price" color={c.primary} style={{ fontSize: 28, lineHeight: 34 }}>₹{each}</AppText>
                  {hasMrp && each === size.selling_price ? <AppText variant="body" muted style={{ textDecorationLine: "line-through" }}>₹{size.mrp}</AppText> : null}
                  {kg ? <AppText variant="caption" muted>/ 1 {t("unitKg")}</AppText> : size.pack_size || size.unit === "pack" ? <AppText variant="caption" muted>/ {size.pack_size ?? t("bk_packet")}</AppText> : null}
                </View>
              </View>

              {/* Whose it is */}
              {size.dealer_id && size.dealer_name ? <SoldBy dealerId={size.dealer_id} name={size.dealer_name} shop={shops.data?.find((s) => s.dealer_id === size.dealer_id)} /> : null}

              {/* When it can be ready */}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {later ? <Pill text={t("bk_soldOutToday")} bg={c.tint} fg={c.primary} /> : null}
                {later ? <Pill icon="clock" text={t("bk_orderTomorrow")} bg={c.surface2} fg={c.ink} /> : null}
                {!later && left != null && left > 0 && left <= 10 ? <Pill text={t("bk_onlyLeft", { n: left })} bg={c.tint} fg={c.primary} /> : null}
                {later ? null : shelf ? <Pill icon="check" text={t("bk_readyNow")} bg={c.successBg} fg={c.successText} /> : makeMin > 0 ? <Pill icon="clock" text={t("bk_readyIn", { time: prepWords(makeMin, hourWords) })} bg={c.tint} fg={c.primary} /> : null}
                {!shelf && size.same_day_until && clock(size.same_day_until) ? <Pill text={t("bk_orderBy", { time: clock(size.same_day_until)! })} bg={c.surface2} fg={c.ink} /> : null}
                {size.sell_from && size.sell_until ? <Pill text={t("bk_soldBetween", { from: clock(size.sell_from)!, until: clock(size.sell_until)! })} bg={c.surface2} fg={c.ink} /> : null}
                {!shelf && days > 0 ? <Pill text={t(days === 1 ? "bk_noticeDay" : "bk_noticeDays", { n: days })} bg={c.surface2} fg={c.ink} /> : null}
              </View>
              {later ? <AppText variant="caption" muted style={{ lineHeight: 17, marginTop: -8 }}>{t("bk_laterNote")}</AppText> : null}
              {/* Some are ready, but not the way this one is picked: say which one is, so the wait is no surprise. */}
              {onShelf && !shelf && left == null ? (
                <AppText variant="caption" muted style={{ lineHeight: 17, marginTop: -8 }}>
                  {Number(size.ready_qty) < qty
                    ? t("bk_readyOnlyN", { n: Number(size.ready_qty) })
                    : t("bk_readyOnlyAs", { what: [...groups.map((g) => localName(g.choices[0])), ...(bothEgg ? [t("bk_withEgg")] : [])].join(", ") })}
                </AppText>
              ) : null}

              {/* What a combo holds: said first, before anything is chosen */}
              {combo && combo.parts.length ? (
                <View style={{ gap: 10, padding: 12, borderRadius: 16, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
                  <AppText variant="subtitle">{t("bk_comboHas")}</AppText>
                  {/* Each item as a tile: its photo, big, with how many on a badge, then its name and size. */}
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                    {combo.parts.map((part) => {
                      const img = groceryImage(part.image_path);
                      // Two to a row: the page and box padding, their borders and the gap between, with a little to spare.
                      const tile = Math.floor((width - 32 - 26 - 10 - 4) / 2);
                      return (
                        <View key={part.master_product_id} style={{ width: tile, borderRadius: 14, backgroundColor: c.ground, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
                          <View style={{ width: tile, height: Math.round(tile * 0.66), backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center" }}>
                            {img ? <Photo source={img} width={tile} contentFit="cover" style={{ width: "100%", height: "100%" }} /> : <AppText variant="title" color={c.primary} style={{ fontSize: 30, lineHeight: 36, opacity: 0.6 }}>{part.name.charAt(0)}</AppText>}
                            <View style={{ position: "absolute", left: 8, top: 8, minWidth: 34, height: 24, paddingHorizontal: 8, borderRadius: 12, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" }}>
                              <AppText variant="label" color="#FFFFFF" style={{ fontSize: 12.5 }}>{part.qty} ×</AppText>
                            </View>
                          </View>
                          <View style={{ padding: 8, gap: 1 }}>
                            <AppText variant="bodyBold" numberOfLines={2} style={{ fontSize: 13, lineHeight: 17 }}>{localName(part)}</AppText>
                            <View style={{ flexDirection: "row", alignItems: "center" }}>
                              <AppText variant="caption" muted numberOfLines={1} style={{ flex: 1 }}>{part.pack_size ?? ""}</AppText>
                              {part.price != null ? <AppText variant="caption" muted>₹{Math.round(part.price * part.qty * 100) / 100}</AppText> : null}
                            </View>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                  {combo.saves > 0 ? (
                    <View style={{ gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: c.border }}>
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <AppText variant="body" muted style={{ flex: 1 }}>{t("bk_comboApart")}</AppText>
                        <AppText variant="body" muted style={{ textDecorationLine: "line-through" }}>₹{combo.apart}</AppText>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <AppText variant="bodyBold" style={{ flex: 1 }}>{t("bk_comboPrice")}</AppText>
                        <AppText variant="bodyBold" color={c.price}>₹{size.selling_price}</AppText>
                      </View>
                      <View style={{ alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: c.successBg }}>
                        <AppText variant="label" color={c.successText}>{t("bk_comboSaves", { n: combo.saves })}</AppText>
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}

              {/* Sizes */}
              {product.sizes.length > 1 ? (
                <View style={{ gap: 8 }}>
                  <AppText variant="subtitle">{t(allWeights ? "bk_selectWeight" : "bk_selectSize")}</AppText>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {product.sizes.map((s) => {
                      const sel = s.id === size.id;
                      return (
                        <Pressable key={s.id} onPress={() => { setSizeId(s.id); goPhoto(0, false); }} disabled={!s.in_stock} accessibilityRole="radio" accessibilityState={{ selected: sel, disabled: !s.in_stock }} style={[chip(sel, !s.in_stock), { minWidth: 76 }]}>
                          <AppText variant="bodyBold" color={sel ? "#FFFFFF" : c.ink} style={{ fontSize: 14 }}>{s.pack_size ?? s.name}</AppText>
                          <AppText variant="caption" muted={!sel} color={sel ? "rgba(255,255,255,0.85)" : undefined} style={{ fontSize: 11.5, lineHeight: 15 }}>{s.in_stock ? `₹${s.selling_price}` : t("outOfStock")}</AppText>
                          {s.in_stock && !s.is_combo && (s.prep_minutes ?? 0) > 0 && Number(s.ready_qty ?? 0) > 0 ? (
                            <AppText variant="label" color={sel ? "#FFFFFF" : c.successText} numberOfLines={1} style={{ fontSize: 10.5, lineHeight: 14 }}>{t("bk_readyNow")}</AppText>
                          ) : null}
                          {basket.qtyOf(s.id) > 0 ? (
                            <View style={{ position: "absolute", top: -7, right: -7, minWidth: 20, height: 20, paddingHorizontal: 4, borderRadius: 10, borderWidth: 1.5, borderColor: c.surface, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" }}>
                              <AppText variant="label" color="#FFFFFF" style={{ fontSize: 10, lineHeight: 13 }}>{basket.qtyOf(s.id)}</AppText>
                            </View>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
              {/* Sold by weight: how much */}
              {kg ? (
                <View style={{ gap: 8 }}>
                  <View style={{ gap: 2 }}>
                    <AppText variant="subtitle">{t("bk_howMuch")}</AppText>
                    <AppText variant="caption" muted>{t("bk_weightHint", { price: each, v: weightText(minQty) })}</AppText>
                  </View>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {weights.map((w) => {
                      const sel = Math.abs(w - qty) < 0.0005;
                      return (
                        <Pressable key={w} onPress={() => setQty(w)} accessibilityRole="radio" accessibilityState={{ selected: sel }} style={[chip(sel, false), { minWidth: 76 }]}>
                          <AppText variant="bodyBold" color={sel ? "#FFFFFF" : c.ink} style={{ fontSize: 14 }}>{weightText(w)}</AppText>
                          <AppText variant="caption" muted={!sel} color={sel ? "rgba(255,255,255,0.85)" : undefined} style={{ fontSize: 11.5, lineHeight: 15 }}>₹{Math.round(priceOf(size, w, egg, choices) * w)}</AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
              {large ? (
                <View style={{ flexDirection: "row", gap: 8, padding: 12, borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
                  <Icon name="bell" color={c.primary} size={16} />
                  <AppText variant="caption" style={{ flex: 1, lineHeight: 18 }}>{t("bk_largeNote")}</AppText>
                </View>
              ) : null}

              {/* One choice in each group */}
              {groups.map((g) => (
                <View key={g.name} style={{ gap: 8 }}>
                  <AppText variant="subtitle">{localName(g)}</AppText>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {g.choices.map((ch) => {
                      const sel = choices[g.name] === ch.name;
                      // What the choice adds: "+₹50 · +1 hour".
                      const adds = [Number(ch.extra_price ?? 0) > 0 ? `+₹${Number(ch.extra_price)}` : null, Number(ch.extra_minutes ?? 0) > 0 ? `+${prepWords(Number(ch.extra_minutes), hourWords)}` : null].filter(Boolean).join(" · ");
                      return (
                        <Pressable key={ch.name} onPress={() => { setChoices((x) => ({ ...x, [g.name]: ch.name })); setMissing(null); }} accessibilityRole="radio" accessibilityState={{ selected: sel }} style={chip(sel)}>
                          <AppText variant="bodyBold" color={sel ? "#FFFFFF" : c.ink} style={{ fontSize: 13.5 }}>{localName(ch)}</AppText>
                          {adds ? <AppText variant="caption" muted={!sel} color={sel ? "rgba(255,255,255,0.85)" : undefined} numberOfLines={1} style={{ fontSize: 11, lineHeight: 14 }}>{adds}</AppText> : null}
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}

              {/* Egg or eggless */}
              {bothEgg ? (
                <View style={{ gap: 8 }}>
                  <AppText variant="subtitle">{t("bk_eggTitle")}</AppText>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    {(["egg", "eggless"] as const).map((k) => {
                      const sel = egg === k;
                      const extra = k === "eggless" && (size.eggless_extra ?? 0) > 0 ? ` (+₹${size.eggless_extra})` : "";
                      return (
                        <Pressable key={k} onPress={() => { setEgg(k); setMissing(null); }} accessibilityRole="radio" accessibilityState={{ selected: sel }} style={[chip(sel), { flex: 1, flexDirection: "row", gap: 8 }]}>
                          <VegMark type={k === "egg" ? "egg" : "veg"} size={14} />
                          <AppText variant="bodyBold" color={sel ? "#FFFFFF" : c.ink} style={{ fontSize: 13.5 }}>{t(k === "egg" ? "bk_withEgg" : "bk_eggless")}{extra}</AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : o?.egg === "eggless" ? (
                <View style={{ flexDirection: "row" }}><Pill text={t("bk_eggless")} bg={c.surface2} fg={c.ink} /></View>
              ) : null}

              {/* The message on the cake */}
              {msgMax > 0 ? (
                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline" }}>
                    <AppText variant="subtitle" style={{ flex: 1 }}>{t("bk_messageTitle")}</AppText>
                    <AppText variant="caption" muted>{message.length}/{msgMax}</AppText>
                  </View>
                  <TextInput
                    value={message}
                    onChangeText={(v) => setMessage(v.slice(0, msgMax))}
                    maxLength={msgMax}
                    placeholder={t("bk_messageHint")}
                    placeholderTextColor={c.muted}
                    onFocus={() => setTimeout(() => page.current?.scrollToEnd({ animated: true }), 250)}
                    style={{ height: 50, paddingHorizontal: 14, borderRadius: radius.input, borderWidth: 1.5, borderColor: c.border, backgroundColor: c.surface, fontFamily: lang === "ta" ? fonts.tamil : fonts.bodySemi, fontSize: 15, color: c.ink }}
                  />
                </View>
              ) : null}

              {bulkOn ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: "#FFF1DC" }}>
                  <Icon name="tag" color="#A85A00" size={16} />
                  <AppText variant="label" color="#A85A00" style={{ flex: 1 }}>{t("bk_bulkLine", { price: size.bulk_price!, n: size.bulk_from_qty! })}</AppText>
                </View>
              ) : null}


              {descText ? (
                <View style={{ gap: 4 }}>
                  <AppText variant="subtitle">{t("aboutItem")}</AppText>
                  <AppText variant="body" muted numberOfLines={longDesc && !open ? 4 : undefined}>{descText}</AppText>
                  {longDesc ? (
                    <Pressable onPress={() => setOpen((v) => !v)} hitSlop={10} accessibilityRole="button" style={{ alignSelf: "flex-start", paddingVertical: 2 }}>
                      <AppText variant="label" color={c.primary}>{t(open ? "pdShowLess" : "pdReadMore")}</AppText>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>

            <BakeryRow title={t("bk_alsoNeed")} products={others.need} basket={basket} inset={16} />
            <BakeryRow title={t("pdSimilar")} products={others.alike} basket={basket} inset={16} onAll={product.lead.category_id ? () => router.push(`/bakery/category/${product.lead.category_id}`) : undefined} />
          </View>
        </ScrollView>

        {/* Back and cart, over the photo */}
        <View pointerEvents="box-none" style={{ position: "absolute", top: insets.top + 8, left: 16, right: 16, flexDirection: "row", justifyContent: "space-between" }}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={round}>
            <Icon name="back" color={c.ink} />
          </Pressable>
          <Pressable onPress={() => router.push("/bakery/cart")} hitSlop={10} accessibilityRole="button" accessibilityLabel={t("viewCart")} style={round}>
            <Icon name="cart" color={c.ink} size={20} />
            {basket.items.length > 0 && <View style={{ position: "absolute", top: -2, right: -2, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: c.primary, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: c.surface }}><AppText variant="label" color="#FFFFFF" style={{ fontSize: 9, lineHeight: 12 }}>{basket.items.length}</AppText></View>}
          </Pressable>
        </View>

        {/* Pinned bar: quantity, then add / save / view cart */}
        {keyboard > 0 ? null : (
          <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: insets.bottom + 12, backgroundColor: c.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, borderTopWidth: 1, borderColor: c.border, elevation: 16, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: -4 }, gap: 8 }}>
            {missing ? <AppText variant="caption" color={c.danger} style={{ textAlign: "center" }}>{missing}</AppText> : null}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", height: 52, borderRadius: 26, borderWidth: 1.5, borderColor: c.primary, backgroundColor: c.surface }}>
                <Pressable onPress={() => setQty((q) => Math.max(minQty, r3(q - stepQty)))} disabled={qty <= minQty + 0.0005} hitSlop={6} accessibilityRole="button" accessibilityLabel="Less" style={{ width: 44, height: 52, alignItems: "center", justifyContent: "center", opacity: qty <= minQty + 0.0005 ? 0.35 : 1 }}>
                  <AppText variant="bodyBold" color={c.primary} style={{ fontSize: 22, lineHeight: 24 }}>−</AppText>
                </Pressable>
                <AppText variant="bodyBold" numberOfLines={1} style={{ minWidth: kg ? 62 : 28, textAlign: "center", fontSize: 16 }}>{kg ? weightText(qty) : qty}</AppText>
                <Pressable onPress={() => setQty((q) => Math.min(max, r3(q + stepQty)))} disabled={qty >= max} hitSlop={6} accessibilityRole="button" accessibilityLabel="More" style={{ width: 44, height: 52, alignItems: "center", justifyContent: "center", opacity: qty >= max ? 0.35 : 1 }}>
                  <AppText variant="bodyBold" color={c.primary} style={{ fontSize: 22, lineHeight: 24 }}>+</AppText>
                </Pressable>
              </View>
              <View style={{ flex: 1 }}>
                {same ? (
                  <Button label={`${t("viewCart")} · ₹ ${basketTotal}`} icon="cart" onPress={() => router.push("/bakery/cart")} />
                ) : (
                  <Button label={size.in_stock ? `${t(line ? "bk_updateCart" : "addToCart")} · ₹ ${total}` : t(left === 0 ? "bk_soldOutToday" : "outOfStock")} icon="cart" disabled={!size.in_stock} onPress={addToCart} />
                )}
              </View>
            </View>
            {qty >= max ? <AppText variant="caption" muted style={{ textAlign: "center" }}>{t("bk_maxQty", { n: kg ? `${max} ${t("unitKg")}` : max })}</AppText> : null}
          </View>
        )}
      </View>
    </Accent>
  );
}

function Pill({ icon, text, bg, fg }: { icon?: IconName; text: string; bg: string; fg: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, minHeight: 28, borderRadius: 14, backgroundColor: bg, flexShrink: 1 }}>
      {icon ? <Icon name={icon} color={fg} size={14} /> : null}
      <AppText variant="label" color={fg} style={{ flexShrink: 1 }}>{text}</AppText>
    </View>
  );
}
