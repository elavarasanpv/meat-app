import { useState } from "react";
import { ScrollView, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Header } from "@/components/Header";
import { Icon } from "@/components/Icon";
import { StopCard } from "@/components/StopCard";
import { usePullRefreshKeys } from "@/hooks/usePullRefresh";
import { DeliverBanner } from "@/components/DeliverBanner";
import { OfferCard } from "@/components/OfferCard";
import { ComingUp } from "@/components/ComingUp";
import { amountDue, offerJobs, useOffers, usePickup, useRiderMe, useTasks, type RiderOrder } from "@/hooks/useRider";
import { navigateTo } from "@/lib/maps";
import { useT } from "@/i18n";
import { Btn, Txt, useC } from "@/ui";

/**
 * The rider's work, top to bottom (above it all: the time left to deliver,
 * and every order still waiting for a rider, so none hides behind another):
 *  1. orders accepted but not yet collected → "At the shop" card with Picked up;
 *  2. the open trip → one StopCard per customer in sequence;
 *  3. failed stops → Return to shop once the other stops are done.
 */
export default function TasksScreen() {
  const c = useC();
  const t = useT();
  const refresh = usePullRefreshKeys([["rider"]]);
  const me = useRiderMe();
  const tasks = useTasks(me.data?.id);
  const pickup = usePickup();
  const offers = useOffers(me.data?.isOnline);
  const jobs = me.data?.isOnline ? offerJobs(offers.data ?? []) : [];
  const [picking, setPicking] = useState<Set<string>>(new Set());

  const orders = tasks.data?.orders ?? [];
  const trip = tasks.data?.trip ?? null;
  const toCollect = orders.filter((o) => o.status === "RIDER_ASSIGNED");
  const stopOf = (o: RiderOrder) => trip?.trip_stops.find((s) => s.order_id === o.id);
  const onTrip = orders.filter((o) => o.status !== "RIDER_ASSIGNED" && stopOf(o)).sort((a, b) => (stopOf(a)!.seq ?? 0) - (stopOf(b)!.seq ?? 0));
  // Failed packets from a trip that has already closed still have to go back to the shop.
  const toReturn = orders.filter((o) => o.status === "DELIVERY_FAILED" && !stopOf(o));
  const openStops = onTrip.filter((o) => o.status === "OUT_FOR_DELIVERY").length;
  // Failed packets go back only after every other stop is handled.
  const canReturn = openStops === 0;

  // Cash to take at the doors for everything collected here.
  const cashAll = toCollect.filter((o) => o.payment_mode !== "prepaid_upi").reduce((sum, o) => sum + amountDue(o), 0);
  // Stops still to drop, in trip order: Google Maps gets them all as one route.
  const ahead = onTrip.filter((o) => o.status === "OUT_FOR_DELIVERY");
  const openRoute = () => {
    const pts = ahead.map((o) => ({ lat: o.addresses?.lat, lng: o.addresses?.lng }));
    if (pts.length) navigateTo(pts[pts.length - 1], pts.slice(0, -1));
  };
  // Slot orders go out together: the rider sees the time the customers were promised.
  const slotOrder = toCollect.find((o) => o.delivery_slots);
  const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
  const slotText = slotOrder?.delivery_slots ? `${clock(slotOrder.delivery_slots.starts_at)} – ${clock(slotOrder.delivery_slots.ends_at)}` : null;
  const selected = toCollect.filter((o) => picking.size === 0 || picking.has(o.id));
  const shop = toCollect[0]?.dealers;

  async function onPickup() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    await pickup.mutateAsync(selected.map((o) => o.id));
    setPicking(new Set());
  }

  const empty = !toCollect.length && !onTrip.length && !toReturn.length && !jobs.length;

  return (
    <View style={{ flex: 1 }}>
      <Header title={t("tabTasks")} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 }} refreshControl={refresh}>
        <DeliverBanner orders={orders} />

        {jobs.length ? (
          <View style={{ gap: 10 }}>
            <View>
              <Txt bold size={17}>{t("openOffersTitle")} ({jobs.length})</Txt>
              <Txt size={12} muted>{t("openOffersHint")}</Txt>
            </View>
            {jobs.map((j) => (
              <OfferCard key={j.key} job={j} />
            ))}
          </View>
        ) : null}

        <ComingUp online={me.data?.isOnline} />

        {toCollect.length ? (
          <View style={{ borderRadius: 22, borderWidth: 2, borderColor: c.primary, backgroundColor: c.surface, padding: 16, gap: 12 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
                <Icon name="shop" color={c.primary} size={22} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt bold size={17}>{shop?.shop_name ?? t("atShop")}</Txt>
                <Txt size={13} muted>{t("pickupHint")}</Txt>
                {slotText ? <Txt bold size={13} color={c.primary}>{t("deliverBy")} {slotText}</Txt> : null}
              </View>
              <Btn label={t("navigate")} icon="navigate" kind="soft" onPress={() => navigateTo({ lat: shop?.lat, lng: shop?.lng })} />
            </View>
            <View style={{ gap: 6 }}>
              {toCollect.map((o) => {
                const on = picking.size === 0 || picking.has(o.id);
                return (
                  <View key={o.id} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 10, borderRadius: 14, backgroundColor: on ? c.tintSoft : c.surface2 }}>
                    <View style={{ marginTop: 1 }}>
                      <Icon name="box" color={on ? c.primary : c.muted} size={20} filled={on} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <Txt bold size={14}>{o.display_id}</Txt>
                        {o.is_quick ? (
                          <View style={{ paddingHorizontal: 8, minHeight: 20, borderRadius: 10, backgroundColor: c.warningBg, justifyContent: "center" }}>
                            <Txt bold size={11} color={c.warning}>{t("quick")}</Txt>
                          </View>
                        ) : null}
                      </View>
                      {o.addresses ? <Txt size={13} muted>{o.addresses.label ? `${o.addresses.label} · ` : ""}{o.addresses.address_text}</Txt> : null}
                    </View>
                    <Txt size={13} muted style={{ textAlign: "right" }}>
                      {o.order_items.length} {t(o.order_items.length === 1 ? "item" : "items")}
                      {"\n"}
                      {o.payment_mode === "prepaid_upi" ? t("paidOnline") : `₹${amountDue(o)}`}
                    </Txt>
                  </View>
                );
              })}
            </View>
            {toCollect.length > 1 ? (
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10, paddingHorizontal: 4 }}>
                <Txt size={14} muted style={{ flex: 1 }}>{toCollect.length} {t("deliveries")}</Txt>
                <Txt bold size={14} color={c.primary}>{cashAll > 0 ? `${t("collectAll")} ₹${cashAll}` : t("paidOnline")}</Txt>
              </View>
            ) : null}
            <Btn
              label={selected.length > 1 ? t("pickedUpN").replace("{n}", String(selected.length)) : t("pickedUp")}
              icon="check"
              kind="success"
              big
              onPress={onPickup}
              loading={pickup.isPending}
              disabled={!!trip || selected.length === 0}
            />
            {trip ? <Txt size={12} muted style={{ textAlign: "center" }}>{t("tripDone")} → {t("pickedUp")}</Txt> : null}
          </View>
        ) : null}

        {ahead.length > 1 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 20, backgroundColor: c.infoBg }}>
            <Icon name="navigate" color={c.info} size={22} />
            <View style={{ flex: 1 }}>
              <Txt bold size={15} color={c.info}>{t("routeStopsLeft").replace("{n}", String(ahead.length))}</Txt>
              <Txt size={12} color={c.info}>{t("routeHint")}</Txt>
            </View>
            <Btn label={t("fullRoute")} icon="navigate" kind="soft" onPress={openRoute} />
          </View>
        ) : null}

        {onTrip.map((o) => (
          <StopCard
            key={o.id}
            o={o}
            stop={stopOf(o)}
            canReturn={canReturn}
            isNext={o.status !== "OUT_FOR_DELIVERY" || o.id === onTrip.find((x) => x.status === "OUT_FOR_DELIVERY")?.id}
          />
        ))}

        {toReturn.map((o) => (
          <StopCard key={o.id} o={o} canReturn />
        ))}

        {empty ? (
          <View style={{ padding: 28, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, alignItems: "center", gap: 8, marginTop: 40 }}>
            <Icon name="rider" color={c.muted} size={48} />
            <Txt muted style={{ textAlign: "center" }}>{t("noTask")}</Txt>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
