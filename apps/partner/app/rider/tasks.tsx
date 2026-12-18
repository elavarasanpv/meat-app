import { useState } from "react";
import { ScrollView, View } from "react-native";
import * as Haptics from "expo-haptics";
import { RIDER_MAX_ACTIVE_ORDERS } from "@thanjozmart/shared";
import { Header } from "@/components/Header";
import { Icon } from "@/components/Icon";
import { StopCard } from "@/components/StopCard";
import { PickupCheckSheet } from "@/components/PickupCheckSheet";
import { TwoShopCard, twoShopPending } from "@/components/TwoShopCard";
import { usePullRefreshKeys } from "@/hooks/usePullRefresh";
import { DeliverBanner } from "@/components/DeliverBanner";
import { OfferCard } from "@/components/OfferCard";
import { ComingUp } from "@/components/ComingUp";
import { KIND, KindHeader, KindTag, kindOf, type Kind } from "@/components/KindTag";
import { amountDue, collectGroups, offerJobs, useOffers, usePickup, useRiderMe, useTasks, type CollectGroup, type OfferJob, type RiderOrder } from "@/hooks/useRider";
import { navigateTo } from "@/lib/maps";
import { useKeyboardScroll } from "@/hooks/useKeyboardScroll";
import { useT } from "@/i18n";
import { Btn, Txt, useC } from "@/ui";

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });

/**
 * The rider's work, top to bottom (above it all: the time left to deliver).
 * Meat, grocery and bakery never mix: every order carries its kind in its own
 * colour, and the rider always sees what to do now and what waits.
 *  1. orders waiting for a rider, grouped by kind, each saying what accepting
 *     means while the rider already holds orders;
 *  2. the trip the rider is on → one StopCard per customer in sequence;
 *  3. accepted orders still at the shops, one card per shop (a trip collects
 *     from one shop): the first is "Collect now" with Picked up, the rest wait;
 *  4. failed stops → Return to shop once the other stops are done.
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
  // The shop the rider chose to collect first; otherwise the shop of the oldest order.
  const [firstShop, setFirstShop] = useState<string | null>(null);
  const [pickFailed, setPickFailed] = useState<{ key: string; text: string } | null>(null);

  const keys = useKeyboardScroll();
  const orders = tasks.data?.orders ?? [];
  const trip = tasks.data?.trip ?? null;
  // A two-bakery order with a part still at its bakery: shown as ONE card (both pickups, then the delivery), not as separate pieces.
  const twoShop = twoShopPending(orders);
  const inTwoShop = new Set(twoShop.flat().map((o) => o.id));
  const pickups = collectGroups(orders.filter((o) => !inTwoShop.has(o.id)), firstShop);
  const stopOf = (o: RiderOrder) => trip?.trip_stops.find((s) => s.order_id === o.id);
  const onTrip = orders.filter((o) => o.status !== "RIDER_ASSIGNED" && stopOf(o)).sort((a, b) => (stopOf(a)!.seq ?? 0) - (stopOf(b)!.seq ?? 0));
  // Failed packets from a trip that has already closed still have to go back to the shop.
  const toReturn = orders.filter((o) => o.status === "DELIVERY_FAILED" && !stopOf(o));
  const openStops = onTrip.filter((o) => o.status === "OUT_FOR_DELIVERY").length;
  // Failed packets go back only after every other stop is handled.
  const canReturn = openStops === 0;

  // Stops still to drop, in trip order: Google Maps gets them all as one route.
  // The two parts of a two-bakery order are one stop: count and route them once.
  const ahead = onTrip.filter((o, i, all) => o.status === "OUT_FOR_DELIVERY" && (!o.group_id || all.findIndex((x) => x.group_id === o.group_id && x.status === "OUT_FOR_DELIVERY") === i));
  const openRoute = () => {
    const pts = ahead.map((o) => ({ lat: o.addresses?.lat, lng: o.addresses?.lng }));
    if (pts.length) navigateTo(pts[pts.length - 1], pts.slice(0, -1));
  };

  // The pickup the rider is showing to the shop for a number check.
  const [check, setCheck] = useState<CollectGroup | null>(null);
  async function onPickup(g: CollectGroup) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    setPickFailed(null);
    try {
      await pickup.mutateAsync(g.orders.map((o) => o.id));
      setFirstShop(null);
    } catch (e) {
      // Never silent: the rider must know the tap did not go through.
      setPickFailed({ key: g.key, text: e instanceof Error && e.message ? e.message : t("error") });
    }
  }

  // What accepting an offer means while the rider already holds orders.
  const offerNote = (j: OfferJob) => {
    if (!orders.length) return null;
    if (orders.length >= RIDER_MAX_ACTIVE_ORDERS) return t("offerFull").replace("{n}", String(orders.length));
    if (j.orders.length > 1) return t("offerTripBusy");
    const sameShop = !trip && !!j.first.dealer_id && pickups.some((g) => g.orders[0].dealer_id === j.first.dealer_id);
    return t(sameShop ? "offerSameShop" : "offerWaits");
  };
  // A two-bakery order: its parts on the trip show as one stop; a part still at its bakery is collected before any delivery.
  const groupOn = (o: RiderOrder) => (o.group_id ? onTrip.filter((x) => x.id !== o.id && x.group_id === o.group_id) : []);
  const shown = onTrip.filter((o) => !inTwoShop.has(o.id) && (!o.group_id || onTrip.find((x) => x.group_id === o.group_id)!.id === o.id));
  const stillAtShop = (o: RiderOrder) => (o.group_id ? orders.find((x) => x.status === "RIDER_ASSIGNED" && x.group_id === o.group_id)?.dealers?.shop_name ?? null : null);
  /** This pickup is the second bakery of an order whose first part is already on the trip. */
  const joinsTrip = (g: CollectGroup) => !!trip && g.orders.every((o) => !!o.group_id && onTrip.some((x) => x.group_id === o.group_id && x.status === "OUT_FOR_DELIVERY"));
  const otherShop = (g: CollectGroup) => {
    const gid = g.orders.find((o) => o.group_id)?.group_id;
    return gid ? orders.find((x) => x.group_id === gid && !g.orders.includes(x))?.dealers?.shop_name ?? null : null;
  };
  const offerKinds = [...new Set(jobs.map((j) => kindOf(j.first)))] as Kind[];
  const tripKind = onTrip.length ? kindOf(onTrip[0]) : null;

  const empty = !pickups.length && !onTrip.length && !toReturn.length && !jobs.length && !twoShop.length;

  return (
    <View style={{ flex: 1 }}>
      <Header title={t("tabTasks")} />
      <ScrollView ref={keys.ref} onScroll={keys.onScroll} scrollEventThrottle={32} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 32 + keys.pad }} refreshControl={refresh}>
        <DeliverBanner orders={orders} />

        {jobs.length ? (
          <View style={{ gap: 10 }}>
            <View>
              <Txt bold size={17}>{t("openOffersTitle")} ({jobs.length})</Txt>
              <Txt size={12} muted>{t("openOffersHint")}</Txt>
            </View>
            {offerKinds.map((kind) => {
              const list = jobs.filter((j) => kindOf(j.first) === kind);
              return (
                <View key={kind} style={{ gap: 10 }}>
                  <KindHeader kind={kind} count={list.length} />
                  {list.map((j) => (
                    <OfferCard key={j.key} job={j} note={offerNote(j)} />
                  ))}
                </View>
              );
            })}
          </View>
        ) : null}

        <ComingUp online={me.data?.isOnline} />

        {onTrip.length && tripKind ? (
          <StepStrip step={1} label={t("deliveringNow")} sub={[...new Set(onTrip.map((o) => o.dealers?.shop_name).filter(Boolean))].join(" + ")} kind={tripKind} on />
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

        {twoShop.map((parts) => (
          <TwoShopCard key={parts[0].group_id} parts={parts} />
        ))}

        {shown.map((o) => (
          <StopCard
            key={o.id}
            o={o}
            also={groupOn(o).filter((x) => x.status === o.status)}
            waitFor={o.status === "OUT_FOR_DELIVERY" ? stillAtShop(o) : null}
            stop={stopOf(o)}
            canReturn={canReturn}
            isNext={o.status !== "OUT_FOR_DELIVERY" || o.id === onTrip.find((x) => x.status === "OUT_FOR_DELIVERY")?.id}
          />
        ))}

        {pickups.length ? (
          <View style={{ gap: 10 }}>
            {pickups.length > 1 || trip ? (
              <View>
                <Txt bold size={17}>{t("toCollectTitle")} ({pickups.length})</Txt>
                <Txt size={12} muted>{t("toCollectHint")}</Txt>
              </View>
            ) : null}
            {pickups.map((g, i) => (
              <CollectCard
                key={g.key}
                g={g}
                step={i + (onTrip.length ? 2 : 1)}
                state={joinsTrip(g) ? "now" : trip ? "afterTrip" : i === 0 ? "now" : "next"}
                together={otherShop(g)}
                joins={joinsTrip(g)}
                loading={pickup.isPending}
                failed={pickFailed?.key === g.key ? pickFailed.text : null}
                onPickup={() => setCheck(g)}
                onFirst={() => setFirstShop(g.key)}
              />
            ))}
          </View>
        ) : null}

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
      <PickupCheckSheet
        orders={check?.orders ?? null}
        onClose={() => setCheck(null)}
        onConfirm={() => {
          const g = check;
          setCheck(null);
          if (g) void onPickup(g);
        }}
      />
    </View>
  );
}

/** The numbered band that says what a block is: in the kind's colour for the one to do now, grey for one that waits. */
function StepStrip({ step, label, sub, kind, on, inCard }: { step: number; label: string; sub?: string | null; kind: Kind; on: boolean; inCard?: boolean }) {
  const c = useC();
  const t = useT();
  const k = KIND[kind];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 9, borderRadius: inCard ? 0 : 16, backgroundColor: on ? k.color : c.surface2 }}>
      <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: on ? "#FFFFFF" : c.muted, alignItems: "center", justifyContent: "center" }}>
        <Txt bold size={13} color={on ? k.color : "#FFFFFF"}>{step}</Txt>
      </View>
      <View style={{ flex: 1 }}>
        <Txt bold size={14} color={on ? "#FFFFFF" : c.muted}>{label}</Txt>
        {sub ? <Txt size={12} color={on ? "#FFFFFF" : c.muted} numberOfLines={1}>{sub}</Txt> : null}
      </View>
      {on ? (
        <View style={{ paddingHorizontal: 10, minHeight: 24, borderRadius: 12, backgroundColor: "#FFFFFF", justifyContent: "center" }}>
          <Txt bold size={12} color={k.color}>{t(k.label)}</Txt>
        </View>
      ) : (
        <Icon name="hourglass" color={c.muted} size={18} />
      )}
    </View>
  );
}

/**
 * One shop's accepted orders, still at the shop.
 *  now       → the pickup to do: Picked up starts the trip;
 *  next      → waits for the pickup above; the rider may choose to collect it first;
 *  afterTrip → waits until the trip the rider is on is finished.
 */
function CollectCard({
  g,
  step,
  state,
  loading,
  failed,
  onPickup,
  onFirst,
  together,
  joins,
}: {
  /** The other bakery of the same order, when this pickup is one half of a two-bakery order. */
  together?: string | null;
  /** The other half is already collected: this one is collected now, before delivering. */
  joins?: boolean;
  g: CollectGroup;
  step: number;
  state: "now" | "next" | "afterTrip";
  loading: boolean;
  failed: string | null;
  onPickup: () => void;
  onFirst: () => void;
}) {
  const c = useC();
  const t = useT();
  const k = KIND[g.kind];
  const now = state === "now";
  // Cash to take at the doors for everything collected here.
  const cash = g.orders.filter((o) => o.payment_mode !== "prepaid_upi").reduce((sum, o) => sum + amountDue(o), 0);
  // Slot orders go out together: the rider sees the time the customers were promised.
  const slot = g.orders.find((o) => o.delivery_slots)?.delivery_slots;
  const slotText = slot ? `${clock(slot.starts_at)} – ${clock(slot.ends_at)}` : null;

  return (
    <View style={{ borderRadius: 22, borderWidth: now ? 2 : 1.5, borderColor: now ? k.color : c.border, backgroundColor: c.surface, overflow: "hidden" }}>
      <StepStrip step={step} label={joins ? t("twoShopCollectNow") : now ? t("collectNow") : `${t("collectWaiting")} · ${t(state === "afterTrip" ? "collectAfterCurrent" : "collectNext")}`} kind={g.kind} on={now} inCard />
      <View style={{ padding: 16, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: k.bg, alignItems: "center", justifyContent: "center" }}>
            <Icon name="shop" color={k.color} size={22} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt bold size={17}>{g.shop?.shop_name ?? t("atShop")}</Txt>
            {now ? <Txt size={13} muted>{t("pickupHint")}</Txt> : <KindTag kind={g.kind} small />}
            {slotText ? <Txt bold size={13} color={k.color}>{t("deliverBy")} {slotText}</Txt> : null}
          </View>
          <Btn label={t("navigate")} icon="navigate" kind="soft" onPress={() => navigateTo({ lat: g.shop?.lat, lng: g.shop?.lng })} />
        </View>
        {together ? (
          <View style={{ borderRadius: 14, backgroundColor: c.infoBg, padding: 10 }}>
            <Txt bold size={13} color={c.info}>{t("twoShopSame").replace("{shop}", together)}</Txt>
          </View>
        ) : null}
        <View style={{ gap: 6 }}>
          {g.orders.map((o) => (
            <View key={o.id} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 10, borderRadius: 14, backgroundColor: now ? k.soft : c.surface2 }}>
              <View style={{ marginTop: 1 }}>
                <Icon name="box" color={now ? k.color : c.muted} size={20} filled={now} />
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
          ))}
        </View>
        {g.orders.length > 1 ? (
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10, paddingHorizontal: 4 }}>
            <Txt size={14} muted style={{ flex: 1 }}>{g.orders.length} {t("deliveries")}</Txt>
            <Txt bold size={14} color={now ? k.color : c.muted}>{cash > 0 ? `${t("collectAll")} ₹${cash}` : t("paidOnline")}</Txt>
          </View>
        ) : null}
        {now ? (
          <Btn
            label={g.orders.length > 1 ? t("pickedUpN").replace("{n}", String(g.orders.length)) : t("pickedUp")}
            icon="check"
            kind="success"
            big
            onPress={onPickup}
            loading={loading}
          />
        ) : state === "next" ? (
          <Btn label={t("collectFirst")} icon="shop" kind="soft" onPress={onFirst} />
        ) : null}
        {failed ? <Txt size={13} color={c.danger} style={{ textAlign: "center" }}>{t("pickupFailed")} ({failed})</Txt> : null}
      </View>
    </View>
  );
}
