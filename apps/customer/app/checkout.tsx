import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { PriceNoteSheet } from "@/components/PriceNoteSheet";
import { Icon } from "@/components/Icon";
import { ErrorState, Skeleton } from "@/components/States";
import { useAddresses, useDeleteAddress, usePlaceBakeryOrder, usePlaceGroceryOrder, usePlaceOrder, useQuick, useChosenSlot, useSelectedAddress, type Slot } from "@/hooks/useOrders";
import { useBakeryChosenSlot } from "@/hooks/useBakery";
import { BakerySlotCard, NoCancelAgree } from "@/components/BakerySlotCard";
import { ApiError } from "@/lib/api";
import { useChosenAddress } from "@/store/address";
import { useT } from "@/i18n";
import { ShopClosedNote } from "@/components/ShopClosedNote";
import { orderErrorMessage, queryState } from "@/lib/network";
import { cartVertical, useCart } from "@/store/cart";
import { useAppCoupon } from "@/store/shopAsk";
import { BillSummary, useBill } from "@/components/BillSummary";
import { Accent, radius, useTheme, withAccent } from "@/theme";

type Payment = "cod" | "upi_on_delivery";

export default function CheckoutScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const t = useT();
  const router = useRouter();
  const items = useCart((s) => s.items);
  const clearCart = useCart((s) => s.clear);
  // A bakery basket: its own delivery times (what the basket can be ready for), no quick delivery, and the cancel rule of a large or bulk order.
  const bakery = cartVertical(items) === "bakery";
  const c = bakery ? withAccent(theme.c, "bakery", theme.dark) : theme.c;
  const placeBakery = usePlaceBakeryOrder();
  const bk = useBakeryChosenSlot(bakery);
  const needAgree = bakery && !!bk.timing && (bk.timing.large || bk.timing.bulk);
  const [agreed, setAgreed] = useState(false);

  const addresses = useAddresses();
  const removeAddress = useDeleteAddress();
  const place = usePlaceOrder();
  const placeGrocery = usePlaceGroceryOrder();
  const vertical = cartVertical(items);
  // The time picked in the cart; changing it here changes it there too.
  const { slots, slot, setSlot } = useChosenSlot(vertical === "grocery" ? "grocery" : "meat");

  // Starts on the chosen delivery address; picking another one here changes it everywhere.
  const chosen = useSelectedAddress();
  const addressId = chosen?.id ?? null;
  const setAddressId = useChosenAddress((s) => s.set);
  // Quick delivery: now instead of a slot, for an extra charge. Only when the admin has it on.
  const quickOn = useQuick(vertical === "grocery" ? "grocery" : "meat");
  const quickTerms = bakery ? null : quickOn;
  const [wantQuick, setWantQuick] = useState(false);
  const quick = wantQuick ? quickTerms : null;
  const [payment, setPayment] = useState<Payment>("cod");
  const [error, setError] = useState<string | null>(null);

  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [priceNote, setPriceNote] = useState(false);
  const confirmDelete = (id: string) => setDeleteId(id);
  async function doDelete() {
    if (!deleteId) return;
    await removeAddress.mutateAsync(deleteId).catch(() => {});
    setDeleteId(null);
  }
  // No slot left but quick delivery is on: start on quick.
  useEffect(() => {
    if (quickTerms && slots.data && slots.data.length === 0) setWantQuick(true);
  }, [quickTerms?.enabled, slots.data]);

  const pincode = (addresses.data ?? []).find((a) => a.id === addressId)?.pincode;
  const base = useBill(pincode, addressId ?? undefined);
  const bill = quick ? { ...base, quickFee: quick.fee, toPay: base.toPay + quick.fee } : base;
  const { toPay } = bill;
  const coupon = useCart((s) => s.coupon);
  const appCouponAt = useAppCoupon((s) => s.dealerId);

  // A meat order for tomorrow is placed at today's price: say so before it goes in.
  const meatForLater = vertical === "meat" && !quick && !!slot && slot.day !== "today";
  const canPlace = bakery
    ? items.length > 0 && !!addressId && !!bk.slot && !bk.timing?.blocked && (!needAgree || agreed) && !bill.belowMin && !placeBakery.isPending
    : items.length > 0 && !!addressId && (!!slot || !!quick) && !bill.belowMin && !place.isPending && !placeGrocery.isPending;

  async function placeBakeryOrder() {
    if (!addressId || !bk.slot) return;
    setError(null);
    try {
      const result = await placeBakery.mutateAsync({
        addressId,
        slot: { startsAt: bk.slot.startsAt, endsAt: bk.slot.endsAt },
        paymentMode: payment,
        items: items.map((i) => ({ masterProductId: i.masterId ?? i.productId.split("_")[0], ...(i.dealerId ? { dealerId: i.dealerId } : {}), qty: i.qty, notes: i.notes, choices: i.choices, eggChoice: i.eggChoice, cakeMessage: i.cakeMessage })),
        ...(needAgree ? { agreeNoCancel: true } : {}),
        ...(appCouponAt ? { appCouponDealerId: appCouponAt } : {}),
      });
      clearCart();
      router.replace({ pathname: "/placed/[id]", params: { id: result.orderId, displayId: result.displayId, amount: String(result.estAmount), vertical: "bakery" } });
    } catch (e) {
      // The server says plainly why (a time too soon, something left to choose, the minimum order): show its words.
      setError(e instanceof ApiError && e.status < 500 && e.message ? e.message : orderErrorMessage(e, t));
      void bk.query.refetch();
    }
  }

  async function placeOrder() {
    if (bakery) return placeBakeryOrder();
    if (!addressId || (!slot && !quick)) return;
    setError(null);
    const when = quick ? { quick: true } : { slot: { startsAt: slot!.startsAt, endsAt: slot!.endsAt } };
    try {
      const result =
        vertical === "grocery"
          ? await placeGrocery.mutateAsync({
              addressId,
              ...when,
              paymentMode: payment,
              items: items.map((i) => ({ masterProductId: i.productId, qty: i.qty, notes: i.notes })),
            })
          : await place.mutateAsync({
              addressId,
              ...when,
              paymentMode: payment,
              items: items.map((i) => ({ productId: i.productId, qty: i.qty, size: i.size, notes: i.notes })),
              couponCode: coupon ?? undefined,
            });
      clearCart();
      router.replace({ pathname: "/placed/[id]", params: { id: result.orderId, displayId: result.displayId, amount: String(result.estAmount), vertical: vertical === "grocery" ? "grocery" : "meat" } });
    } catch (e) {
      setError(orderErrorMessage(e, t));
    }
  }

  const card = { padding: 14, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, gap: 10 } as const;
  const chip = (selected: boolean) => ({
    height: 46,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: selected ? c.primary : c.border,
    backgroundColor: selected ? c.tint : c.surface,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  });

  const byDay = (day: Slot["day"]) => (slots.data ?? []).filter((s) => s.day === day);

  return (
    // Bakery's own colours for everything inside; meat and grocery keep the default, as before.
    <Accent value={bakery ? "bakery" : "meat"}>
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 8, gap: 12 }}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="back" color={c.ink} />
        </Pressable>
        <AppText variant="title" numberOfLines={1}>{t("checkout")}</AppText>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        {/* Address */}
        <View style={card}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", height: 28 }}>
            <AppText variant="subtitle" numberOfLines={1}>{t("deliverToLabel")}</AppText>
            <Pressable onPress={() => router.push("/address/location")} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <AppText variant="label" color={c.price} numberOfLines={1}>+ {t("addAddress")}</AppText>
            </Pressable>
          </View>
          {addresses.data?.length ? (
            addresses.data.map((a) => {
              const selected = a.id === addressId;
              return (
                <Pressable
                  key={a.id}
                  onPress={() => setAddressId(a.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  style={{ flexDirection: "row", gap: 12, padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: selected ? c.primary : c.border, backgroundColor: selected ? c.tintSoft : c.surface }}
                >
                  <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: selected ? c.primary : c.border, alignItems: "center", justifyContent: "center", marginTop: 1 }}>
                    {selected ? <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: c.primary }} /> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText variant="bodyBold" numberOfLines={1}>{a.label} · {a.pincode}</AppText>
                    <AppText variant="caption" muted numberOfLines={2}>{a.address_text}{a.landmark ? ` · ${a.landmark}` : ""}</AppText>
                    {a.receiver_phone ? <AppText variant="caption" style={{ marginTop: 2 }}>{t("deliverToPerson")}: {a.receiver_name} · +91 {a.receiver_phone.replace(/^91/, "")}</AppText> : null}
                    {a.lat != null && a.lng != null ? (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 }}>
                        <Icon name="pin" color={c.successText} size={12} strokeWidth={2.6} />
                        <AppText variant="caption" color={c.successText} numberOfLines={1}>{t("locationSet")}</AppText>
                      </View>
                    ) : (
                      <Pressable
                        onPress={() => router.push({ pathname: "/address/location", params: { id: a.id } })}
                        accessibilityRole="button"
                        style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4, alignSelf: "flex-start" }}
                      >
                        <Icon name="pin" color={c.price} size={12} strokeWidth={2.6} />
                        <AppText variant="label" color={c.price} numberOfLines={1}>{t("setLocation")} · {t("locationMissing")}</AppText>
                      </Pressable>
                    )}
                  </View>
                  <View style={{ gap: 6 }}>
                    <Pressable
                      onPress={() => router.push({ pathname: "/address/new", params: { id: a.id } })}
                      accessibilityRole="button"
                      accessibilityLabel={t("editAddress")}
                      hitSlop={6}
                      style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}
                    >
                      <Icon name="edit" color={c.ink} size={16} />
                    </Pressable>
                    <Pressable
                      onPress={() => confirmDelete(a.id)}
                      accessibilityRole="button"
                      accessibilityLabel={t("deleteAddress")}
                      hitSlop={6}
                      style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}
                    >
                      <Icon name="trash" color={c.danger} size={16} />
                    </Pressable>
                  </View>
                </Pressable>
              );
            })
          ) : (
            queryState(addresses).loading ? (
              <Skeleton style={{ height: 70, borderRadius: 14 }} />
            ) : queryState(addresses).failed ? (
              <ErrorState compact onRetry={() => addresses.refetch()} />
            ) : (
              <AppText muted numberOfLines={2}>{t("noAddress")}</AppText>
            )
          )}
        </View>

        {/* Bakery: the days and times this basket can be ready for, then the cancel rule when it has one */}
        {bakery ? (
          <>
            <BakerySlotCard slots={bk.slots} slot={bk.slot} timing={bk.timing} loading={bk.query.isLoading} onPick={bk.setSlot} />
            <NoCancelAgree timing={bk.timing} agreed={agreed} onToggle={() => setAgreed((v) => !v)} />
          </>
        ) : null}

        {/* Slot */}
        {bakery ? null : <View style={card}>
          <AppText variant="subtitle" numberOfLines={1} style={{ height: 24 }}>{t("deliverySlot")}</AppText>
          {quickTerms ? (
            <Pressable
              onPress={() => setWantQuick(!wantQuick)}
              accessibilityRole="radio"
              accessibilityState={{ selected: wantQuick }}
              style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: wantQuick ? c.primary : c.border, backgroundColor: wantQuick ? c.tintSoft : c.surface }}
            >
              <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
                <Icon name="scooter" color={c.primary} size={24} />
              </View>
              <View style={{ flex: 1 }}>
                <AppText variant="bodyBold">{t("quickDelivery")}</AppText>
                <AppText variant="caption" muted style={{ lineHeight: 16 }}>
                  {t("quickWithin", { n: quickTerms.minutes })} · {quickTerms.fee > 0 ? t("quickExtra", { amt: quickTerms.fee }) : t("quickNoExtra")}
                </AppText>
              </View>
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: wantQuick ? c.primary : c.border, alignItems: "center", justifyContent: "center" }}>
                {wantQuick ? <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: c.primary }} /> : null}
              </View>
            </Pressable>
          ) : null}
          {quickTerms ? <AppText variant="label" muted>{t("quickOrPick")}</AppText> : null}
          {queryState(slots).loading ? (
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Skeleton style={{ width: 90, height: 46, borderRadius: 23 }} />
              <Skeleton style={{ width: 90, height: 46, borderRadius: 23 }} />
              <Skeleton style={{ width: 90, height: 46, borderRadius: 23 }} />
            </View>
          ) : queryState(slots).failed ? (
            <ErrorState compact onRetry={() => slots.refetch()} />
          ) : slots.data && slots.data.length === 0 ? (
            <AppText muted>{t(quickTerms ? "noSlotsQuick" : "noSlots")}</AppText>
          ) : (
            (["today", "tomorrow"] as const).map((day) =>
              byDay(day).length ? (
                <View key={day} style={{ gap: 8 }}>
                  <AppText variant="label" muted numberOfLines={1}>{t(day)}</AppText>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {byDay(day).map((s) => {
                      const selected = !wantQuick && slot?.startsAt === s.startsAt;
                      return (
                        <Pressable key={s.startsAt} onPress={() => (setSlot(s), setWantQuick(false))} accessibilityRole="button" style={chip(selected)}>
                          <AppText variant="bodyBold" color={selected ? c.price : c.ink} numberOfLines={1} style={{ fontSize: 13 }}>{s.label}</AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null,
            )
          )}
        </View>}

        {/* Payment */}
        <View style={card}>
          <AppText variant="subtitle" numberOfLines={1} style={{ height: 24 }}>{t("payment")}</AppText>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {(
              [
                ["cod", "payCod"],
                ["upi_on_delivery", "payUpi"],
              ] as const
            ).map(([mode, key]) => (
              <Pressable key={mode} onPress={() => setPayment(mode)} accessibilityRole="button" style={[chip(payment === mode), { flex: 1 }]}>
                <AppText variant="bodyBold" color={payment === mode ? c.price : c.ink} numberOfLines={1} style={{ fontSize: 13 }}>{t(key)}</AppText>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Bill with offers and coupon */}
        <BillSummary bill={bill} />

      </ScrollView>

      <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 12 + insets.bottom, backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.border }}>
        {/* Next to the button, so a refused order is seen without scrolling. */}
        {bakery ? null : <ShopClosedNote vertical={vertical === "grocery" ? "grocery" : "meat"} productIds={vertical === "meat" ? items.map((i) => i.productId) : undefined} style={{ marginBottom: 10 }} />}
        {needAgree && !agreed ? <AppText variant="caption" muted style={{ marginBottom: 10 }}>{t("bk_agreeFirst")}</AppText> : null}
        {error ? <AppText variant="caption" color={c.danger} style={{ marginBottom: 10 }}>{error}</AppText> : null}
        <Button label={`${t("placeOrder")} · ₹ ${toPay}`} onPress={meatForLater ? () => setPriceNote(true) : placeOrder} disabled={!canPlace} loading={place.isPending || placeGrocery.isPending || placeBakery.isPending} />
      </View>

      <ConfirmSheet
        visible={deleteId !== null}
        title={t("deleteConfirm")}
        message={t("deleteSub")}
        confirmLabel={t("delete")}
        busy={removeAddress.isPending}
        onConfirm={doDelete}
        onClose={() => setDeleteId(null)}
      />
      <PriceNoteSheet visible={priceNote} amount={toPay} onConfirm={() => { setPriceNote(false); void placeOrder(); }} onClose={() => setPriceNote(false)} />
    </SafeAreaView>
    </Accent>
  );
}
