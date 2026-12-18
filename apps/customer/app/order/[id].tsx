import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { ARRIVING_KM, ORDER_STATUSES, customerCanCancel, isHeldSlotOrder, etaMinutesRange, haversineKm, roadKmLeft, supportClosesAt, type OrderStatus } from "@thanjozmart/shared";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { CakeArt } from "@/components/CakeBits";
import { Icon } from "@/components/Icon";
import { StatusBadge } from "@/components/StatusBadge";
import { ErrorState, Skeleton } from "@/components/States";
import { ARRIVED_OVERLAP, ArrivedPanel } from "@/components/ArrivedPanel";
import { CancelSheet } from "@/components/CancelSheet";
import { DeliveryInfoCard } from "@/components/DeliveryInfoCard";
import { OrderJourney } from "@/components/OrderJourney";
import { GroceryTracker } from "@/components/GroceryTracker";
import { RiderStrip } from "@/components/RiderStrip";
import { AddMoreSheet } from "@/components/AddMoreSheet";
import { DeliveredCard } from "@/components/DeliveredCard";
import { DeliveredHero } from "@/components/DeliveredHero";
import { TrackingMap } from "@/components/TrackingMap";
import { useRiderLocation } from "@/hooks/useTracking";
import { PriceChangeCard } from "@/components/PriceChangeCard";
import { useCancelOrder, useOrder, useOrderOtp, useOrderRoute, useRiderContact, useRiderQueue, useOrderParts } from "@/hooks/useOrders";
import { OrderParts } from "@/components/OrderParts";
import { usePullRefresh } from "@/hooks/usePullRefresh";
import { dateTime, dayLabel, slotWindow } from "@/lib/format";
import { useLocalName, useT, type TKey } from "@/i18n";
import { Accent, fonts, useTheme, withAccent } from "@/theme";
import { queryState } from "@/lib/network";
import { playArrived } from "@/lib/sounds";

/** Orders whose arrival jingle already played in this app session. */
const arrivedPlayed = new Set<string>();

/** The happy path shown as a timeline; side exits (cancelled etc.) are shown as a badge only. */
const rank = (s: OrderStatus) => ORDER_STATUSES.indexOf(s);
/** Map takes over once the rider has the parcel; before that the journey shows "rider picking up". */
const TRACKABLE: OrderStatus[] = ["PICKED_UP", "OUT_FOR_DELIVERY"];
const STALE_MS = 3 * 60_000;

export default function OrderDetailScreen() {
  const theme = useTheme();
  const refresh = usePullRefresh([["orders"]]);
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: screenH } = useWindowDimensions();
  const { id, placed } = useLocalSearchParams<{ id: string; placed?: string }>();
  const order = useOrder(id);
  const group = useOrderParts(order.data);
  const otp = useOrderOtp(id);
  const queue = useRiderQueue(id, order.data?.status === "OUT_FOR_DELIVERY");
  const riderContact = useRiderContact(id, !!order.data?.rider_id);
  // Rider reached the door while this screen is open: the happy "parcel is here" jingle, once.
  useEffect(() => {
    const od = order.data;
    if (od?.arrived_at && od.status === "OUT_FOR_DELIVERY" && !arrivedPlayed.has(od.id)) {
      arrivedPlayed.add(od.id);
      playArrived();
    }
  }, [order.data?.arrived_at, order.data?.status]);
  const o = order.data;
  // Grocery orders use the green/yellow accent on every control of this screen.
  const c = withAccent(theme.c, o?.vertical_type, theme.dark);
  const tracking = useRiderLocation(id, o?.rider_id);
  const rider = tracking.data;
  const showTracking = !!o?.rider_id && TRACKABLE.includes(o.status);
  const route = useOrderRoute(id, showTracking);
  const arrived = showTracking && !!o?.arrived_at && o.status === "OUT_FOR_DELIVERY";

  const cancel = useCancelOrder();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // Until the shop accepts; a large or bulk bakery order until the shop starts preparing it.
  const canCancel = !!o && customerCanCancel(o.status, o.cancel_until);
  const bakeryOrder = o?.vertical_type === "bakery";
  // A custom cake: the advance is already with the bakery, so only the rest is paid at the door.
  const advance = Number(o?.advance_paid ?? 0);
  const due = o ? Math.max(0, Number(o.final_amount ?? o.est_amount) - advance) : 0;
  // What is paid at the door: one order bought at two bakeries is paid in one go, both parts together.
  const doorDue = group.parts.length > 1 ? group.total : due;
  // Adding to a placed order (add_order_items) is meat-only; a grocery basket is one shop's listing.
  const canAddMore = canCancel && o?.vertical_type !== "grocery" && !bakeryOrder;
  const groceryOrder = o?.vertical_type === "grocery";
  const accent = c.primary;
  const accentText = c.price;
  const accentTint = c.tint;
  // "Forgot something?": offered right after checkout, and from a card while the shop hasn't accepted.
  const [addOpen, setAddOpen] = useState(false);
  const offered = useRef(false);
  useEffect(() => {
    if (placed !== "1" || !canAddMore || offered.current) return;
    offered.current = true;
    const h = setTimeout(() => setAddOpen(true), 500);
    return () => clearTimeout(h);
  }, [placed, canAddMore]);
  const isCancelled = o?.status === "CANCELLED";
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const idv = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(idv);
  }, []);

  const pickup = o && o.pickup_lat != null && o.pickup_lng != null ? { lat: o.pickup_lat, lng: o.pickup_lng } : null;
  const home = o?.addresses?.lat != null && o?.addresses?.lng != null ? { lat: o.addresses.lat, lng: o.addresses.lng } : null;
  const straightKm = rider && home ? haversineKm(rider, home) : null;
  // The road still ahead when the route is known; the straight line otherwise.
  const roadKm = rider && route.data?.points ? roadKmLeft(rider, route.data.points) : null;
  const remainingKm = straightKm !== null ? roadKm ?? straightKm : null;
  const eta = straightKm !== null ? etaMinutesRange(straightKm, roadKm) : null;
  const arriving = straightKm !== null && straightKm <= ARRIVING_KM;
  const stale = rider ? now - new Date(rider.updated_at).getTime() > STALE_MS : false;
  const agoSec = rider ? Math.max(0, Math.round((now - new Date(rider.updated_at).getTime()) / 1000)) : 0;

  const SIDE_EXITS: OrderStatus[] = ["CANCELLED", "DELIVERY_FAILED", "RETURNED", "REFUNDED"];
  // Side exits sort after DELIVERED, so for them only steps recorded in history count as done.
  const reached = (s: OrderStatus) =>
    !o ? false : SIDE_EXITS.includes(o.status) ? o.order_status_history.some((h) => h.to_status === s) : rank(o.status) >= rank(s);
  const delivered = o?.status === "DELIVERED";
  // The full timeline only matters before dispatch; during delivery the map + ETA say it all.
  const showTimeline = !!o && !showTracking && !delivered;
  const pickedUpAt = o?.order_status_history.find((h) => h.to_status === "PICKED_UP" || h.to_status === "OUT_FOR_DELIVERY")?.created_at;
  // Help on an order stays open for a day after it closes; after that, general questions go via the Help tab.
  const helpClosesAt = o ? supportClosesAt(o.status, o.order_status_history) : null;
  const helpOpen = !helpClosesAt || helpClosesAt.getTime() > Date.now();
  const showOtp = !!o && !arrived && !["DELIVERED", "CANCELLED", "RETURNED", "REFUNDED"].includes(o.status) && !!otp.data;
  const card = { padding: 16, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, gap: 10 } as const;
  const mapH = Math.round(screenH * (arrived ? 0.34 : 0.42));

  const back = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/orders"));

  return (
    <Accent value={o?.vertical_type === "grocery" ? "grocery" : bakeryOrder ? "bakery" : "meat"}>
    <View style={{ flex: 1, backgroundColor: c.ground }}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 32 + insets.bottom }}
        stickyHeaderIndices={showTracking ? undefined : [0]}
        // No pull on the live map: dragging the map would trigger it. The map screen refreshes itself.
        refreshControl={showTracking ? undefined : refresh}
      >
        {showTracking && o ? (
          <>
            {/* Map hero with floating controls */}
            <View>
              <TrackingMap rider={rider} pickup={pickup} home={home} route={route.data?.points} height={mapH} topInset={insets.top + 52} overlap={arrived ? ARRIVED_OVERLAP : 36} />
              <View style={{ position: "absolute", top: insets.top + 8, left: 16, right: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Pressable
                  onPress={back}
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                  style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.surface, alignItems: "center", justifyContent: "center", elevation: 4, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } }}
                >
                  <Icon name="back" color={c.ink} />
                </Pressable>
                <View style={{ paddingHorizontal: 12, height: 36, borderRadius: 18, backgroundColor: c.surface, justifyContent: "center", elevation: 4, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } }}>
                  <AppText variant="label" numberOfLines={1}>{o.display_id}</AppText>
                </View>
              </View>
            </View>

            {arrived ? (
              <ArrivedPanel amount={doorDue} paymentMode={o.payment_mode} otp={otp.data ?? null} riderPhone={riderContact.data?.phone ?? undefined} />
            ) : (
            <View style={{ marginTop: -36, marginHorizontal: 16, padding: 18, borderRadius: 24, backgroundColor: c.surface, elevation: 8, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, gap: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: stale ? c.muted : c.success }} />
                <AppText variant="label" color={stale ? c.muted : c.successText} numberOfLines={1} style={{ flex: 1 }}>
                  {stale ? t("liveLost") : t("liveTracking")}
                </AppText>
                {rider ? (
                  <AppText variant="caption" muted numberOfLines={1}>
                    {agoSec < 60 ? t("updatedSecs", { n: agoSec }) : t("updatedMins", { n: Math.round(agoSec / 60) })}
                  </AppText>
                ) : null}
              </View>

              <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
                <View style={{ flex: 1 }}>
                  <AppText variant="caption" muted numberOfLines={1}>{t(arriving ? "arrivingNow" : rider ? "arrivesIn" : "waitingRider")}</AppText>
                  {rider && eta && !arriving ? (
                    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
                      <AppText style={{ fontFamily: fonts.display, fontSize: 38, lineHeight: 44 }} color={c.ink}>{eta[0]}–{eta[1]}</AppText>
                      <AppText variant="subtitle" muted>{t("minutes")}</AppText>
                    </View>
                  ) : (
                    <AppText style={{ fontFamily: fonts.display, fontSize: 28, lineHeight: 44 }} color={c.ink} numberOfLines={1}>
                      {arriving ? "🎉" : "…"}
                    </AppText>
                  )}
                </View>
                {remainingKm !== null ? (
                  <View style={{ alignItems: "flex-end" }}>
                    <AppText variant="caption" muted numberOfLines={1}>{t("distance")}</AppText>
                    <AppText variant="title" numberOfLines={1}>{remainingKm.toFixed(1)} km</AppText>
                  </View>
                ) : null}
              </View>

              {/* What to keep ready at the door */}
              {o.payment_mode !== "prepaid_upi" ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16, backgroundColor: accentTint }}>
                  <Icon name="receipt" color={accent} size={20} />
                  <View style={{ flex: 1 }}>
                    <AppText variant="bodyBold" numberOfLines={1} style={{ fontSize: 14 }}>
                      {t(o.payment_mode === "cod" ? "keepCashReady" : "payUpiAtDoor", { amount: Math.round(doorDue) })}
                    </AppText>
                    <AppText variant="caption" muted numberOfLines={1}>{t(o.payment_mode === "cod" ? "payCod" : "payUpi")}</AppText>
                  </View>
                </View>
              ) : null}

              {/* Rider strip */}
              <View style={{ paddingTop: 12, borderTopWidth: 1, borderTopColor: c.border }}>
                <RiderStrip
                  name={riderContact.data?.name}
                  phone={riderContact.data?.phone} photoPath={riderContact.data?.photoPath}
                  sub={
                    queue.data && queue.data.position > 1
                      ? t("stopOf").replace("{n}", String(queue.data.position)).replace("{total}", String(queue.data.total)).replace("{before}", String(queue.data.position - 1))
                      : t(`st_${o.status}` as TKey)
                  }
                />
              </View>
            </View>
            )}
          </>
        ) : delivered && o ? (
          <DeliveredHero displayId={o.display_id} placedAt={o.created_at} history={o.order_status_history} slotStart={o.delivery_slots?.starts_at ?? null} slotEnd={o.delivery_slots?.ends_at ?? null} onBack={back} />
        ) : (
          /* Plain header when there is nothing to track yet */
          <SafeAreaView edges={["top"]} style={{ backgroundColor: c.ground }}>
            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 6, gap: 12 }}>
              <Pressable
                onPress={back}
                accessibilityRole="button"
                accessibilityLabel="Back"
                style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="back" color={c.ink} />
              </Pressable>
              <AppText variant="title" numberOfLines={1} style={{ flex: 1 }}>{o?.display_id ?? "…"}</AppText>
              {o ? <StatusBadge status={o.status} vertical={o.vertical_type} /> : null}
            </View>
          </SafeAreaView>
        )}

        <View style={{ padding: 16, gap: 14 }}>
          {!o && queryState(order).loading ? (
            <>
              <Skeleton style={{ height: 96, borderRadius: 22 }} />
              <Skeleton style={{ height: 220, borderRadius: 22 }} />
              <Skeleton style={{ height: 120, borderRadius: 22 }} />
            </>
          ) : null}
          {/* Bought at two bakeries: one order for the customer, and where each bakery's part is */}
          {o ? <OrderParts parts={group.parts} total={group.total} current={o.id} onOpen={(pid) => router.setParams({ id: pid })} /> : null}
          {!o && !queryState(order).loading ? (
            <ErrorState title={queryState(order).failed ? undefined : t("orderNotFound")} onRetry={queryState(order).failed ? () => order.refetch() : undefined} />
          ) : null}

          {showTimeline && o ? (
            o.vertical_type === "grocery" || bakeryOrder ? (
              isCancelled ? null : (
                <GroceryTracker
                  bakery={bakeryOrder}
                  status={o.status}
                  held={isHeldSlotOrder({ vertical: o.vertical_type, quick: o.is_quick, status: o.status, slotStart: o.delivery_slots?.starts_at })}
                  window={o.delivery_slots ? `${dayLabel(o.delivery_slots.starts_at, { today: t("today"), tomorrow: t("tomorrow") })} · ${slotWindow(o.delivery_slots.starts_at, o.delivery_slots.ends_at)}` : null}
                />
              )
            ) : (
              (() => {
                // A slot order is kept until just before the slot, so it is cut fresh.
                const held = isHeldSlotOrder({ vertical: o.vertical_type, quick: o.is_quick, status: o.status, slotStart: o.delivery_slots?.starts_at });
                return <OrderJourney status={o.status} waitingShop={!held && o.status === "PLACED" && !o.dealer_id} forLater={held} />;
              })()
            )
          ) : null}

          {/* Ordered for a later day: price may change; when it went up, keep or cancel free */}
          {o && o.vertical_type !== "grocery" && !bakeryOrder && !isCancelled && (o.price_state || o.price_change) ? (
            <PriceChangeCard orderId={o.id} state={o.price_state ?? null} change={o.price_change ?? null} />
          ) : null}

          {/* A rider has taken the order and is on the way to collect it */}
          {o && o.status === "RIDER_ASSIGNED" && o.rider_id ? (
            <View style={card}>
              <RiderStrip name={riderContact.data?.name} phone={riderContact.data?.phone} photoPath={riderContact.data?.photoPath} sub={t("riderCollecting")} />
            </View>
          ) : null}

          {showOtp ? (
            <View style={{ padding: 16, borderRadius: 22, backgroundColor: accentTint, borderWidth: 1.5, borderColor: accent, flexDirection: "row", alignItems: "center", gap: 14 }}>
              <View style={{ flex: 1 }}>
                <AppText variant="label" color={accentText} numberOfLines={1}>{t("yourOtp")}</AppText>
                <AppText variant="caption" muted numberOfLines={2}>{t("shareOtp")}</AppText>
              </View>
              <View style={{ paddingHorizontal: 14, height: 56, borderRadius: 16, backgroundColor: c.surface, justifyContent: "center" }}>
                <AppText style={{ fontFamily: fonts.display, fontSize: 30, lineHeight: 36, letterSpacing: 6 }} color={c.ink}>{otp.data}</AppText>
              </View>
            </View>
          ) : null}

          {/* Cancelled */}
          {isCancelled && o ? (
            <View style={{ padding: 16, borderRadius: 22, backgroundColor: theme.c.tint, borderWidth: 1, borderColor: theme.c.primary, gap: 4 }}>
              <AppText variant="subtitle" color={theme.c.price} numberOfLines={1}>{t("cancelled")}</AppText>
              {o.cancel_reason ? (
                <AppText variant="caption" muted numberOfLines={2}>
                  {t("cancelReasonLabel")}: {t((`reason_${o.cancel_reason.split(":")[0]}`) as TKey)}
                </AppText>
              ) : null}
            </View>
          ) : null}

          {/* Delivered: quick rating instead of a timeline (the hero above has the times) */}
          {delivered && o ? (
            <DeliveredCard orderId={o.id} hasRider={!!o.rider_id} />
          ) : null}

          {/* Delivery + bill: compact card while tracking, full cards otherwise */}
          {o && showTracking ? (
            <View style={{ marginHorizontal: -16 }}>
              <DeliveryInfoCard order={o} pickedUpAt={pickedUpAt} />
            </View>
          ) : null}

          {o && !showTracking && !delivered ? (
            <View style={card}>
              <AppText variant="subtitle" numberOfLines={1} style={{ height: 24 }}>{t("deliverToLabel")}</AppText>
              {o.delivery_slots ? (
                <AppText variant="bodyBold" numberOfLines={1}>
                  {dayLabel(o.delivery_slots.starts_at, { today: t("today"), tomorrow: t("tomorrow") })} · {slotWindow(o.delivery_slots.starts_at, o.delivery_slots.ends_at)}
                </AppText>
              ) : null}
              {o.addresses ? (
                <AppText variant="caption" muted numberOfLines={3}>
                  {o.addresses.label} · {o.addresses.address_text}{o.addresses.landmark ? ` · ${o.addresses.landmark}` : ""}
                </AppText>
              ) : null}
            </View>
          ) : null}

          {o && !showTracking ? (
            <View style={delivered ? { ...card, gap: 8, paddingVertical: 12 } : card}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, height: 24 }}>
                <AppText variant="subtitle" numberOfLines={1}>{t("bill")}</AppText>
                {delivered && o.delivery_slots ? (
                  <AppText variant="caption" muted numberOfLines={1}>
                    {dayLabel(o.delivery_slots.starts_at, { today: t("today"), tomorrow: t("tomorrow") })} · {slotWindow(o.delivery_slots.starts_at, o.delivery_slots.ends_at)}
                  </AppText>
                ) : null}
              </View>
              {delivered && o.addresses ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: -4 }}>
                  <Icon name="pin" color={c.muted} size={13} />
                  <AppText variant="caption" muted numberOfLines={1} style={{ flex: 1 }}>
                    {o.addresses.label} · {o.addresses.address_text}{o.addresses.landmark ? ` · ${o.addresses.landmark}` : ""}
                  </AppText>
                </View>
              ) : null}
              {o.order_items.map((it) => {
                const unit = it.products?.unit ?? "kg";
                const qty = Number(it.actual_kg ?? it.requested_kg);
                const pack = (it.products as { pack_size?: string | null } | null)?.pack_size;
                return (
                  <View key={it.id} style={{ flexDirection: "row", justifyContent: "space-between", gap: 12, opacity: it.unavailable ? 0.6 : 1 }}>
                    <View style={{ flex: 1 }}>
                      <AppText variant="bodyBold" style={{ fontSize: 13, textDecorationLine: it.unavailable ? "line-through" : "none" }}>
                        {it.products ? localName(it.products) : "—"}
                      </AppText>
                      {/* The shop could not supply it: it is off the bill */}
                      {it.unavailable ? <AppText variant="caption" color={c.price}>{t("itemTakenOff")}</AppText> : null}
                      <AppText variant="caption" muted>
                        {unit === "kg" ? (bakeryOrder && qty < 1 ? `${Math.round(qty * 1000)} g` : `${qty} kg`) : `${qty} × `}
                        {unit === "kg" ? "" : pack || t("perPiece").replace("/", "")}
                        {it.size ? ` · ${t(it.size === "small" ? "sizeSmall" : it.size === "medium" ? "sizeMedium" : "sizeLarge")}` : ""}
                      </AppText>
                      {/* Bakery: what was picked, and the words for the cake */}
                      {it.choices?.length || it.egg_choice ? (
                        <AppText variant="caption" muted>
                          {[...(it.choices ?? []).map((ch) => localName({ name: ch.choice, name_ta: ch.choice_ta }) + (ch.extra ? ` (+₹${ch.extra})` : "")), it.egg_choice ? t(it.egg_choice === "eggless" ? "bk_eggless" : "bk_withEgg") : null].filter(Boolean).join(" · ")}
                        </AppText>
                      ) : null}
                      {it.cake_message ? <AppText variant="caption" color={c.price}>{t("bk_messageOnCake")}: “{it.cake_message}”</AppText> : null}
                    </View>
                    <AppText variant="bodyBold" numberOfLines={1} color={it.is_free ? c.successText : undefined} style={{ fontSize: 13 }}>{it.unavailable ? "₹ 0" : it.is_free ? t("free") : `₹ ${Math.round(Number(it.unit_price_per_kg) * qty)}`}</AppText>
                  </View>
                );
              })}
              {o.delivery_fee != null ? (
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
                  <AppText variant="caption" muted>{t("deliveryFee")}</AppText>
                  <AppText variant="bodyBold" style={{ fontSize: 13 }}>{Number(o.delivery_fee) > 0 ? `₹ ${Number(o.delivery_fee)}` : t("freeDeliveryShort")}</AppText>
                </View>
              ) : null}
              {Number(o.discount_amount ?? 0) > 0 ? (
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
                  <AppText variant="caption" color={c.successText}>{t("go_saved")}</AppText>
                  <AppText variant="bodyBold" color={c.successText} style={{ fontSize: 13 }}>− ₹ {Number(o.discount_amount)}</AppText>
                </View>
              ) : null}
              {advance > 0 ? (
                <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
                  <AppText variant="caption" color={c.successText}>{t("ck_advancePaid")}</AppText>
                  <AppText variant="bodyBold" color={c.successText} style={{ fontSize: 13 }}>− ₹ {advance}</AppText>
                </View>
              ) : null}
              <View style={{ height: 1, backgroundColor: c.border }} />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <AppText variant="bodyBold" style={{ flex: 1 }}>{t("toPay")} · {t(o.payment_mode === "cod" ? "payCod" : "payUpi")}</AppText>
                <AppText variant="price" color={c.price} style={{ fontSize: 20, lineHeight: 25 }}>₹ {due}</AppText>
              </View>
            </View>
          ) : null}

          {o?.cake_request_id ? (
            <Pressable onPress={() => router.push(`/bakery/custom/${o.cake_request_id}`)} accessibilityRole="button" style={{ ...card, flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: c.tintSoft, borderColor: c.tint }}>
              <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
                <CakeArt size={32} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="subtitle" numberOfLines={1}>{t("ck_customBadge")}</AppText>
                <AppText variant="caption" muted numberOfLines={2}>{t("ck_seeDesign")}</AppText>
              </View>
              <Icon name="chevronRight" color={c.muted} size={16} />
            </Pressable>
          ) : null}

          {canAddMore ? (
            <View style={{ ...card, flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: c.tintSoft, borderColor: c.tint }}>
              <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
                <Icon name="cart" color={c.primary} size={22} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="subtitle" numberOfLines={1}>{t("addMoreTitle")}</AppText>
                <AppText variant="caption" muted numberOfLines={3}>{t("addMoreCard")}</AppText>
              </View>
              <Button label={t("add")} size="sm" onPress={() => setAddOpen(true)} />
            </View>
          ) : null}

          {placed === "1" ? <Button label={t("backHome")} variant="outline" icon="home" onPress={() => router.replace("/(tabs)")} /> : null}

          {helpOpen ? (
            <View style={{ gap: 6, alignItems: "center" }}>
              <Button label={t("getHelp")} variant="outline" icon="chat" onPress={() => router.push(`/support/new?orderId=${id}`)} style={{ alignSelf: "stretch" }} />
              {helpClosesAt ? <AppText variant="caption" muted numberOfLines={1}>{t("helpUntil", { when: dateTime(helpClosesAt.toISOString()) })}</AppText> : null}
            </View>
          ) : (
            <AppText variant="caption" muted style={{ textAlign: "center", lineHeight: 17, paddingHorizontal: 12 }}>{t("helpClosed")}</AppText>
          )}

          {/* A large or bulk bakery order the shop has started on: say why there is no cancel button */}
          {o && bakeryOrder && o.cancel_until === "prepare" && !canCancel && ["PACKING", "PACKED", "RIDER_ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY"].includes(o.status) ? (
            <AppText variant="caption" muted style={{ textAlign: "center", lineHeight: 17, paddingHorizontal: 12 }}>{t("bk_noCancelNow")}</AppText>
          ) : null}

          {/* A custom cake is made for this customer alone: cancelling goes through support */}
          {o?.cake_request_id && !["DELIVERED", "CANCELLED", "REFUNDED", "RETURNED"].includes(o.status) ? (
            <AppText variant="caption" muted style={{ textAlign: "center", lineHeight: 17, paddingHorizontal: 12 }}>{t("ck_cancelCustom")}</AppText>
          ) : null}

          {canCancel ? (
            <View style={{ gap: 6, alignItems: "center" }}>
              <Button label={t("cancelOrder")} variant="outline" danger onPress={() => { setCancelError(null); setCancelOpen(true); }} style={{ alignSelf: "stretch" }} />
              <AppText variant="caption" muted numberOfLines={2} style={{ textAlign: "center" }}>{t(o?.cancel_until === "prepare" ? "bk_cancelUntilPrepare" : "cancelUntil")}</AppText>
            </View>
          ) : null}
        </View>
      </ScrollView>

      <CancelSheet
        visible={cancelOpen}
        busy={cancel.isPending}
        error={cancelError}
        onClose={() => setCancelOpen(false)}
        onConfirm={async (reason) => {
          setCancelError(null);
          try {
            await cancel.mutateAsync({ orderId: id!, reason });
            setCancelOpen(false);
          } catch (e) {
            setCancelError(`${t("cancelFailed")} (${(e as Error).message})`);
          }
        }}
      />

      {o ? <AddMoreSheet orderId={o.id} status={o.status} visible={addOpen} onClose={() => setAddOpen(false)} /> : null}
    </View>
    </Accent>
  );
}
