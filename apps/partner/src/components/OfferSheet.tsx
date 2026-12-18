import { useEffect, useRef, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { amountDue, offerJobs, useAcceptOffer, useOffers, useRejectOffer, useRiderMe, useUnskipOffer, type RiderOrder, isTwoShop } from "@/hooks/useRider";
import { useLang, useT } from "@/i18n";
import { Btn, Txt, useC } from "@/ui";
import { Icon } from "./Icon";
import { KindTag, kindOf } from "./KindTag";
import { playOrderAlert } from "@/lib/sounds";

/**
 * Broadcast offer popup, slid in from the top on any rider screen. Shows the
 * oldest open offer; Accept races the other riders (first tap wins), Skip hides
 * it on this phone only. Buzzes when a new one lands. With more than one
 * waiting it says so and opens Tasks, where every open order is listed (the
 * popup stays away on Tasks itself).
 */
export function OfferSheet() {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const onTasks = usePathname().endsWith("/tasks");
  const me = useRiderMe();
  const offers = useOffers(me.data?.isOnline);
  const accept = useAcceptOffer();
  const reject = useRejectOffer();
  const unskip = useUnskipOffer();
  const [taken, setTaken] = useState<string | null>(null);
  // Just skipped: an Undo stays on screen for a few seconds, for a skip by mistake.
  const [skipped, setSkipped] = useState<{ id: string; label: string } | null>(null);
  useEffect(() => {
    if (!skipped) return;
    const t = setTimeout(() => setSkipped(null), 8000);
    return () => clearTimeout(t);
  }, [skipped?.id]);
  const y = useRef(new Animated.Value(-300)).current;
  const seen = useRef<Set<string>>(new Set());

  // Slot trips first: they must leave by their slot. Otherwise the oldest order first.
  const list = [...(offers.data ?? [])].sort((a, b) => Number((b.batch_size ?? 1) > 1) - Number((a.batch_size ?? 1) > 1));
  const offer: RiderOrder | undefined = list.find((o) => o.id !== taken);
  // A slot trip: all of one shop's orders for the slot come as one offer.
  // Two bakeries, one customer: both parts come as one offer.
  const twoParts = offer?.group_id && (offer.group_size ?? 1) > 1 ? (offers.data ?? []).filter((o) => o.group_id === offer.group_id) : [];
  const two = isTwoShop(twoParts);
  const group = two ? twoParts : offer?.batch_id && (offer.batch_size ?? 1) > 1 ? (offers.data ?? []).filter((o) => o.batch_id === offer.batch_id) : [];
  const trip = group.length > 1;
  const waiting = offerJobs(offers.data ?? []).length;

  useEffect(() => {
    Animated.spring(y, { toValue: (offer || skipped) && !onTasks ? 0 : -300, useNativeDriver: true, friction: 8 }).start();
    if (offer && !seen.current.has(offer.id)) {
      seen.current.add(offer.id);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      playOrderAlert();
    }
  }, [offer?.id, !!skipped, onTasks]);

  if (onTasks || (!offer && !taken && !skipped)) return null;

  const items = (offer?.order_items ?? []).map((it) => (lang === "ta" && it.products.name_ta ? it.products.name_ta : it.products.name)).join(", ");
  const cod = offer?.payment_mode !== "prepaid_upi";
  const tripCash = group.filter((o) => o.payment_mode !== "prepaid_upi").reduce((sum, o) => sum + amountDue(o), 0);
  const tripFar = group.reduce((m, o) => Math.max(m, o.drop_km ?? 0), 0);
  const slotTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });

  async function onAccept() {
    if (!offer) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    const r = await accept.mutateAsync(offer.id);
    if (!r.accepted) {
      setTaken(offer.id);
      setTimeout(() => setTaken(null), 2500);
    }
  }

  return (
    <Animated.View style={{ position: "absolute", top: 0, left: 0, right: 0, paddingTop: insets.top + 8, paddingHorizontal: 12, transform: [{ translateY: y }] }}>
      <View style={{ borderRadius: 24, backgroundColor: c.surface, borderWidth: 2, borderColor: c.primary, padding: 16, gap: 12, elevation: 8, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 6 } }}>
        {skipped && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: offer ? 10 : 0, borderBottomWidth: offer ? 1 : 0, borderBottomColor: c.border }}>
            <Txt size={14} style={{ flex: 1 }}>
              {t("youSkipped")} <Txt bold size={14}>{skipped.label}</Txt>
            </Txt>
            <Btn
              label={t("undo")}
              icon="history"
              kind="soft"
              loading={unskip.isPending}
              onPress={() => unskip.mutate(skipped.id, { onSuccess: () => setSkipped(null) })}
            />
          </View>
        )}
        {taken && !offer ? (
          <Txt bold size={16} muted style={{ textAlign: "center" }}>{t("takenByOther")}</Txt>
        ) : offer ? (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
                <Icon name="rider" color={c.primary} size={30} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt bold size={17}>{two ? t("twoShopTitle") : trip ? `${t("slotTrip")} · ${group.length} ${t("deliveries")}` : t("newOffer")}</Txt>
                <Txt size={13} muted>{two ? group.map((x) => x.dealers?.shop_name).filter(Boolean).join(" + ") : offer.dealers?.shop_name}{trip ? "" : ` · ${offer.display_id}`}</Txt>
                {trip && offer.delivery_slots ? <Txt size={13} muted>{slotTime(offer.delivery_slots.starts_at)} – {slotTime(offer.delivery_slots.ends_at)}</Txt> : null}
              </View>
              <View style={{ alignItems: "flex-end", gap: 4 }}>
                <KindTag kind={kindOf(offer)} />
                {offer.is_quick ? (
                  <View style={{ paddingHorizontal: 10, minHeight: 22, borderRadius: 11, backgroundColor: c.warningBg, justifyContent: "center" }}>
                    <Txt bold size={12} color={c.warning}>{t("quick")}</Txt>
                  </View>
                ) : null}
              </View>
            </View>
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <Pill label={`${offer.distance_km ?? "–"} km ${t("toShop")}`} />
              {two ? <Pill label={`${offer.drop_km ?? "–"} km ${t("drop")}`} /> : trip ? <Pill label={`${t("farthestDrop")} ${tripFar} km`} /> : <Pill label={`${offer.drop_km ?? "–"} km ${t("drop")}`} />}
              {trip ? (
                <Pill label={tripCash > 0 ? `${t("collect")} ₹${tripCash}` : t("paidOnline")} strong />
              ) : (
                <Pill label={cod ? `${t("collect")} ₹${amountDue(offer)}` : t("paidOnline")} strong />
              )}
            </View>
            {two ? <Txt size={13} muted>{t("twoShopNote")}</Txt> : trip ? <Txt size={13} muted>{t("slotTripNote")}</Txt> : <Txt size={13} muted numberOfLines={2}>{items}</Txt>}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Btn label={t("skip")} icon="x" kind="outlineDanger" big onPress={() => {
                  setSkipped({ id: offer.id, label: two ? t("twoShopTitle") : trip ? `${group.length} ${t("deliveries")}` : offer.display_id });
                  reject.mutate(offer.id);
                }} style={{ flex: 1 }} />
              <Btn label={two ? t("twoShopAccept") : trip ? `${t("acceptAll")} (${group.length})` : t("accept")} icon="check" kind="success" big onPress={onAccept} loading={accept.isPending} style={{ flex: 1.4 }} />
            </View>
            {waiting > 1 ? (
              <Pressable onPress={() => router.push("/rider/tasks")} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 2, minHeight: 32 }}>
                <Txt bold size={14} color={c.primary}>{t("viewAllOffers").replace("{n}", String(waiting))}</Txt>
                <Icon name="chevronRight" color={c.primary} size={16} />
              </Pressable>
            ) : null}
          </>
        ) : null}
      </View>
    </Animated.View>
  );
}

function Pill({ label, strong }: { label: string; strong?: boolean }) {
  const c = useC();
  return (
    <View style={{ paddingHorizontal: 10, height: 28, borderRadius: 14, backgroundColor: strong ? c.tint : c.surface2, justifyContent: "center" }}>
      <Txt bold size={12} color={strong ? c.primary : c.ink} numberOfLines={1}>{label}</Txt>
    </View>
  );
}
