import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText } from "@/components/AppText";
import { BakeryRow, SoldOutRibbon } from "@/components/BakeryBits";
import { BakerySlotCard } from "@/components/BakerySlotCard";
import { useBill } from "@/components/BillSummary";
import { Button } from "@/components/Button";
import { DeliverTo } from "@/components/DeliverTo";
import { EmptyCart } from "@/components/EmptyCart";
import { ShopLogo } from "@/components/BakeryShops";
import { GlassDock } from "@/components/GlassDock";
import { BasketPerks, FreeLines } from "@/components/GroceryOffers";
import { Icon } from "@/components/Icon";
import { ProductPhoto } from "@/components/ProductPhoto";
import { alsoNeed, weightText, useBakeryCatalog, useBakeryCategories, useBakeryChosenSlot, useBakeryTags } from "@/hooks/useBakery";
import { useBakeryBasket } from "@/hooks/useBakeryBasket";
import { useHomePincode } from "@/hooks/useOffers";
import { useSelectedAddress } from "@/hooks/useOrders";
import { useLocalName, useT } from "@/i18n";
import { groceryThumb } from "@/lib/images";
import { useAppCoupon } from "@/store/shopAsk";
import { lineTotal, unitPrice, useCart, type CartItem, type ShopPart } from "@/store/cart";
import { useVertical } from "@/store/vertical";
import { Accent, radius, useTheme, withAccent } from "@/theme";

/**
 * The bakery basket, full screen. Each line says what was picked (size,
 * flavour, egg or eggless, the words for the cake); tapping it opens the
 * product to change them. Under the lines: things that go with the order
 * ("You might also need"), the delivery time (only times the basket can be
 * ready for) and the bill. The button goes to checkout, where the address and
 * payment are confirmed and a large or bulk order's cancel rule is agreed to.
 */
export default function BakeryCartScreen() {
  const theme = useTheme();
  const c = withAccent(theme.c, "bakery", theme.dark);
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const [dockH, setDockH] = useState(150);
  const pincode = useHomePincode();
  const address = useSelectedAddress();
  const basket = useBakeryBasket();
  const items = basket.items;
  const setVertical = useVertical((s) => s.set);
  const active = useCart((s) => s.active);
  const clear = useCart((s) => s.clear);
  const setAppCoupon = useAppCoupon((s) => s.set);
  const remove = useCart((s) => s.remove);
  // The bill and the clear button work on the basket in front: that is this one while the page is in front.
  // Only while it is in front: left open under Home (after an order), it must not pull Home back to Bakery
  // when the customer picks Meat & fish or Grocery.
  useFocusEffect(
    useCallback(() => {
      if (active !== "bakery") setVertical("bakery");
    }, [active]),
  );
  const bill = useBill(pincode);
  const { query, slots, slot, timing, setSlot } = useBakeryChosenSlot();
  const catalog = useBakeryCatalog(pincode);
  const cats = useBakeryCategories();
  const tags = useBakeryTags();

  // The photo a product has now: a line added before its photo was changed (or added) still shows the right one.
  const photoNow = useMemo(() => new Map((catalog.data ?? []).flatMap((r) => [[r.master_product_id, r.image_path], [r.id, r.image_path]] as const)), [catalog.data]);
  // Suggestions come from the bakeries already in the cart, so none of them starts another order.
  const need = useMemo(() => alsoNeed(catalog.data, cats.data, tags.data, items.map((i) => i.tagIds), new Set(items.map((i) => i.productId)), 10, new Set(items.map((i) => i.dealerId).filter((d): d is string => !!d))), [catalog.data, cats.data, tags.data, items]);

  const back = () => {
    setVertical("bakery");
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  };
  // An empty basket has nothing to show here. Only once this page is in front.
  useFocusEffect(
    useCallback(() => {
      if (items.length === 0) back();
    }, [items.length]),
  );
  if (items.length === 0) return <Accent value="bakery"><EmptyCart onBrowse={back} /></Accent>;
  // The moment before the bakery basket is the one in front.
  if (active !== "bakery") return <View style={{ flex: 1, backgroundColor: c.ground }} />;

  const parts = bill.parts;
  const short = parts.find((p) => p.belowMin);
  const freeAbove = bill.freeAbove;
  const remaining = freeAbove != null ? Math.max(0, freeAbove - bill.itemTotal) : 0;
  const box = { borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border } as const;
  const picks = (i: CartItem) => [i.packSize, ...(i.choiceLines ?? []).map((l) => localName({ name: l.choice, name_ta: l.choiceTa }) + (l.extra ? ` (+₹${l.extra})` : "")), i.eggChoice ? t(i.eggChoice === "eggless" ? "bk_eggless" : "bk_withEgg") : null].filter(Boolean).join(" · ");
  // Which minimum is not met: the basket's, or (with two bakeries) one bakery's part.
  const minWords = short && parts.length > 1 ? t("bk_shopMin", { name: short.dealerName, n: bill.minOrder - short.itemTotal, min: bill.minOrder }) : t("addMoreToOrder", { n: bill.minOrder - bill.itemTotal, min: bill.minOrder });
  const ready = !!slot && !timing?.blocked;
  // Lines that are sold out for today and come from the next batch.
  const later = new Set((timing?.laterItems ?? []).map((l) => l.masterProductId));

  return (
    <Accent value="bakery">
      <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 8, height: 52 }}>
          <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}>
            <Icon name="back" color={c.ink} size={18} />
          </Pressable>
          <AppText variant="title" numberOfLines={1} style={{ flex: 1 }}>{t("tabCart")}</AppText>
          <Pressable onPress={clear} hitSlop={8} accessibilityRole="button">
            <AppText variant="label" color={c.danger} numberOfLines={1}>{t("clearAll")}</AppText>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={{ paddingVertical: 16, paddingTop: 4, gap: 12, paddingBottom: dockH + 16 }} showsVerticalScrollIndicator={false}>
          {/* Lines */}
          {/* Lines: bakery by bakery when the cart has two, each an order of its own with its own delivery charge */}
          {parts.length > 1 ? (
            <View style={{ marginHorizontal: 16, flexDirection: "row", gap: 9, padding: 12, borderRadius: 16, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
              <Icon name="store" color={c.primary} size={20} />
              <AppText variant="caption" style={{ flex: 1, lineHeight: 18 }}>{t("bk_twoShopsNote", { a: parts[0].dealerName, b: parts[1].dealerName })}</AppText>
            </View>
          ) : null}
          {(parts.length > 0 ? parts.map((p) => ({ key: p.dealerId, part: p as ShopPart | null, list: p.items })) : [{ key: "all", part: null as ShopPart | null, list: items }]).map((g, gi, all) => (
          <View key={g.key} style={{ ...box, marginHorizontal: 16 }}>
            {g.part ? (
              <Pressable onPress={() => router.push(`/bakery/shop/${g.part!.dealerId}` as Href)} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: c.surface2 }}>
                <ShopLogo dealerId={g.part.dealerId} size={40} />
                <View style={{ flex: 1 }}>
                  <AppText variant="bodyBold" numberOfLines={1} style={{ fontSize: 16.5, lineHeight: 22 }}>{g.part.dealerName}</AppText>
                  {all.length > 1 ? <AppText variant="caption" muted style={{ fontSize: 12.5 }}>{t("bk_partOf", { n: gi + 1, of: all.length })}</AppText> : null}
                </View>
                <Icon name="chevronRight" color={c.muted} size={15} />
              </Pressable>
            ) : null}
            {g.list.map((item, i) => {
              const img = groceryThumb((photoNow.get(item.productId) ?? photoNow.get(item.masterId ?? "")) ?? item.imagePath);
              const bulk = unitPrice(item) - (item.eggExtra ?? 0) - (item.choiceExtra ?? 0) < item.price;
              return (
                <View key={item.productId} style={{ flexDirection: "row", gap: 12, padding: 12, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: c.surface2 }}>
                  <Pressable onPress={() => router.push(`/bakery/item/${item.productId}`)} accessibilityRole="button" accessibilityLabel={item.name} style={{ width: 68, height: 68, borderRadius: 14, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                    {img ? <ProductPhoto source={img} width={68} /> : <AppText variant="title" color={c.primary}>{item.name.charAt(0)}</AppText>}
                    {later.has(item.masterId ?? item.productId) ? <SoldOutRibbon side={68} /> : null}
                  </Pressable>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Pressable onPress={() => router.push(`/bakery/item/${item.productId}`)} accessibilityRole="button">
                      <AppText variant="bodyBold" numberOfLines={2} style={{ fontSize: 14, lineHeight: 18 }}>{localName({ name: item.name, name_ta: item.nameTa })}</AppText>
                      {picks(item) ? <AppText variant="caption" muted numberOfLines={2} style={{ lineHeight: 16 }}>{picks(item)}</AppText> : null}
                      {item.cakeMessage ? <AppText variant="caption" color={c.price} numberOfLines={1} style={{ lineHeight: 16 }}>{t("bk_messageOnCake")}: “{item.cakeMessage}”</AppText> : null}
                      {later.has(item.masterId ?? item.productId) ? <AppText variant="caption" color={c.primary} numberOfLines={2} style={{ lineHeight: 16 }}>{t("bk_cartLater")}</AppText> : null}
                    </Pressable>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", height: 32, borderRadius: radius.pill, backgroundColor: c.primary }}>
                        <Pressable onPress={() => basket.step(item.productId, -1)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${t("remove")} ${item.name}`} style={{ width: 30, height: 32, alignItems: "center", justifyContent: "center" }}>
                          <AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 16, lineHeight: 18 }}>−</AppText>
                        </Pressable>
                        <AppText variant="bodyBold" color="#FFFFFF" numberOfLines={1} style={{ minWidth: 24, textAlign: "center", fontSize: 12.5 }}>{item.unit === "kg" ? weightText(item.qty) : item.qty}</AppText>
                        <Pressable onPress={() => basket.step(item.productId, 1)} disabled={item.qty >= (item.maxQty ?? 99) - 0.0005} hitSlop={6} accessibilityRole="button" accessibilityLabel={`+ ${item.name}`} style={{ width: 30, height: 32, alignItems: "center", justifyContent: "center", opacity: item.qty >= (item.maxQty ?? 99) ? 0.4 : 1 }}>
                          <AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 16, lineHeight: 18 }}>+</AppText>
                        </Pressable>
                      </View>
                      <AppText variant="caption" muted numberOfLines={1} style={{ flex: 1, fontSize: 11.5 }}>₹{unitPrice(item)}{item.unit === "kg" ? `/${t("unitKg")}` : ` ${t("bk_each")}`}{bulk ? ` · ${t("bk_bulkOn")}` : ""}</AppText>
                    </View>
                  </View>
                  <View style={{ alignItems: "flex-end", justifyContent: "space-between" }}>
                    <AppText variant="bodyBold" color={c.primary} style={{ fontSize: 14.5 }}>₹{lineTotal(item)}</AppText>
                    <Pressable onPress={() => remove(item.productId)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`${t("remove")} ${item.name}`} style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}>
                      <Icon name="trash" color={c.danger} size={14} />
                    </Pressable>
                  </View>
                </View>
              );
            })}
            {/* With two bakeries: what this bakery's part comes to */}
            {g.part && all.length > 1 ? (
              <View style={{ paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: c.surface2, gap: 4 }}>
                <Row label={t("itemTotal")} value={`₹${g.part.itemTotal}`} />
                <Row label={t("deliveryFee")} value={g.part.delivery === 0 ? t("free") : `₹${g.part.delivery}`} />
                {g.part.belowMin ? <AppText variant="caption" color={c.danger} style={{ fontSize: 11.5, lineHeight: 16 }}>{t("bk_shopMin", { name: g.part.dealerName, n: bill.minOrder - g.part.itemTotal, min: bill.minOrder })}</AppText> : null}
              </View>
            ) : null}
            {gi === all.length - 1 ? (
              <>
                <FreeLines quote={bill.shopOffers} />
                <Pressable onPress={() => { setVertical("bakery"); router.push("/(tabs)"); }} accessibilityRole="button" style={{ padding: 10, borderTopWidth: 1, borderTopColor: c.surface2, alignItems: "center" }}>
                  <AppText variant="label" numberOfLines={1} style={{ fontSize: 13 }}>
                    {t("addMoreTitle")} <AppText variant="label" color={c.primary} style={{ fontSize: 13 }}>{t("addMoreItems")}</AppText>
                  </AppText>
                </Pressable>
              </>
            ) : null}
          </View>
          ))}

          <BakeryRow title={t("bk_alsoNeed")} products={need} basket={basket} inset={16} />

          <View style={{ marginHorizontal: 16, gap: 12 }}>
            <BasketPerks quote={bill.shopOffers} />

            <BakerySlotCard slots={slots} slot={slot} timing={timing} loading={query.isLoading} onPick={setSlot} />
            {query.isError ? <AppText variant="caption" color={c.danger}>{t("bk_timesFailed")}</AppText> : null}
            {timing && (timing.large || timing.bulk) && !timing.blocked ? (
              <View style={{ flexDirection: "row", gap: 8, padding: 12, borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
                <Icon name="bell" color={c.primary} size={16} />
                <AppText variant="caption" style={{ flex: 1, lineHeight: 18 }}>{t("bk_largeNote")}</AppText>
              </View>
            ) : null}

            {/* Bill */}
            <View style={{ ...box, padding: 14, paddingHorizontal: 16, gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Icon name="receipt" color={c.ink} size={18} />
                <AppText variant="subtitle">{t("billSummary")}</AppText>
              </View>
              <Row label={t("itemTotal")} value={`₹${bill.itemTotal}`} />
              {bill.shopOffers?.coupons?.length ? (
                bill.shopOffers.coupons.map((cp) => {
                  const canMove = cp.paidBy === "app" && (bill.shopOffers?.appChoices?.length ?? 0) > 1;
                  const other = canMove ? bill.shopOffers!.appChoices!.find((x) => x.dealerId !== cp.dealerId) : undefined;
                  return (
                    <View key={cp.id} style={{ gap: 2 }}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
                        <AppText variant="caption" color={c.successText} style={{ fontSize: 13, flex: 1 }}>{cp.paidBy === "app" ? t("bk_offerApp", { n: cp.pct }) : t("bk_offerShop", { name: cp.shopName, n: cp.pct })}</AppText>
                        <AppText variant="caption" color={c.successText} style={{ fontSize: 13 }}>− ₹{cp.discount}</AppText>
                      </View>
                      {cp.paidBy === "app" && parts.length > 1 ? (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <AppText variant="caption" muted style={{ fontSize: 11.5, flexShrink: 1 }}>{t("bk_offerOn", { name: cp.shopName })}</AppText>
                          {other ? (
                            <Pressable onPress={() => setAppCoupon(other.dealerId)} hitSlop={8} accessibilityRole="button">
                              <AppText variant="label" color={c.primary} style={{ fontSize: 11.5 }}>{t("bk_offerMove", { name: other.shopName })}</AppText>
                            </Pressable>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })
              ) : bill.discount > 0 && bill.shopOffers?.coupon ? (
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
                  <AppText variant="caption" color={c.successText} style={{ fontSize: 13, flex: 1 }}>{t("go_couponLine", { n: bill.shopOffers.coupon.pct })}</AppText>
                  <AppText variant="caption" color={c.successText} style={{ fontSize: 13 }}>− ₹{bill.discount}</AppText>
                </View>
              ) : null}
              {parts.length > 1 ? parts.map((p) => <Row key={p.dealerId} label={`${t("deliveryFee")} · ${p.dealerName}`} value={p.delivery === 0 ? t("free") : `₹${p.delivery}`} />) : <Row label={t("deliveryFee")} value={bill.delivery === 0 ? t("free") : `₹${bill.delivery}`} />}
              {parts.length > 1 ? null : bill.firstFree ? (
                <AppText variant="caption" color={c.primary} style={{ marginTop: -4, fontSize: 11.5 }}>{t("firstOrderFree")}</AppText>
              ) : bill.delivery > 0 && freeAbove != null && remaining > 0 ? (
                <AppText variant="caption" color={c.primary} style={{ marginTop: -4, fontSize: 11.5 }}>{t("freeAbove", { n: freeAbove })} · {t("addNMore", { n: remaining })}</AppText>
              ) : null}
              {bill.belowMin ? <AppText variant="caption" color={c.danger} style={{ fontSize: 11.5 }}>{minWords}</AppText> : null}
              <View style={{ height: 1, backgroundColor: c.border }} />
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <AppText variant="bodyBold">{t("toPay")}</AppText>
                <AppText variant="price" color={c.primary} style={{ fontSize: 22, lineHeight: 26 }}>₹ {bill.toPay}</AppText>
              </View>
              <AppText variant="caption" muted style={{ fontSize: 11, lineHeight: 15 }}>{t("bk_billNote")}</AppText>
            </View>
          </View>
        </ScrollView>

        <GlassDock onHeight={setDockH}>
          <DeliverTo address={address} onChange={() => router.push("/checkout")} color={c.primary} />
          {/* Why the button is grey, said right above it. */}
          {bill.belowMin ? (
            <AppText variant="label" color={c.danger} style={{ textAlign: "center", fontSize: 12.5 }}>{minWords}</AppText>
          ) : !ready && !timing?.blocked ? (
            <AppText variant="label" color={c.danger} style={{ textAlign: "center", fontSize: 12.5 }}>{t("bk_pickTime")}</AppText>
          ) : null}
          <Button label={`${t("bk_continue")} · ₹ ${bill.toPay}`} onPress={() => router.push("/checkout")} disabled={bill.belowMin || !ready} />
        </GlassDock>
      </SafeAreaView>
    </Accent>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      <AppText variant="caption" muted style={{ fontSize: 13 }}>{label}</AppText>
      <AppText variant="caption" color={c.ink} style={{ fontSize: 13 }}>{value}</AppText>
    </View>
  );
}
