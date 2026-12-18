import { View } from "react-native";
import * as Haptics from "expo-haptics";
import { amountDue, useAcceptOffer, useRejectOffer, type OfferJob, isTwoShop } from "@/hooks/useRider";
import { useLang, useT } from "@/i18n";
import { Btn, Txt, useC } from "@/ui";
import { Icon } from "./Icon";
import { KIND, KindTag, kindOf } from "./KindTag";

function clock(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
}

/**
 * One order (or one slot trip) waiting for a rider, in the Tasks list: the
 * rider sees every open order at once and takes the one they want. Accept
 * races the other riders; Skip moves it to "Orders you skipped" on Home.
 * `note` says what accepting means while the rider already holds orders (it waits, or goes with them).
 */
export function OfferCard({ job, note }: { job: OfferJob; note?: string | null }) {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const accept = useAcceptOffer();
  const reject = useRejectOffer();
  const o = job.first;
  const kind = kindOf(o);
  const k = KIND[kind];
  const two = isTwoShop(job.orders);
  const trip = job.orders.length > 1 && !two;
  const shops = two ? job.orders.map((x) => x.dealers?.shop_name).filter(Boolean).join(" + ") : o.dealers?.shop_name ?? "";
  const cash = job.orders.filter((x) => x.payment_mode !== "prepaid_upi").reduce((sum, x) => sum + amountDue(x), 0);
  const far = job.orders.reduce((m, x) => Math.max(m, x.drop_km ?? 0), 0);
  const items = o.order_items.map((it) => (lang === "ta" && it.products.name_ta ? it.products.name_ta : it.products.name)).join(", ");
  const slot = o.delivery_slots && !o.is_quick ? `${clock(o.delivery_slots.starts_at)} – ${clock(o.delivery_slots.ends_at)}` : null;

  return (
    <View style={{ borderRadius: 20, backgroundColor: c.surface, borderWidth: 1.5, borderColor: k.color, padding: 14, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: k.bg, alignItems: "center", justifyContent: "center" }}>
          <Icon name="shop" color={k.color} size={22} />
        </View>
        <View style={{ flex: 1 }}>
          <Txt bold size={16}>{shops}</Txt>
          <Txt size={13} muted>{two ? t("twoShopTitle") : trip ? `${t("slotTrip")} · ${job.orders.length} ${t("deliveries")}` : o.display_id}</Txt>
        </View>
        <View style={{ alignItems: "flex-end", gap: 4 }}>
          <KindTag kind={kind} />
          {o.is_quick ? (
            <View style={{ paddingHorizontal: 10, minHeight: 22, borderRadius: 11, backgroundColor: c.warningBg, justifyContent: "center" }}>
              <Txt bold size={12} color={c.warning}>{t("quick")}</Txt>
            </View>
          ) : null}
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {slot ? <Pill label={`${t("deliverBy")} ${slot}`} icon /> : null}
        <Pill label={`${o.distance_km ?? "–"} km ${t("toShop")}`} />
        <Pill label={trip ? `${t("farthestDrop")} ${far} km` : `${o.drop_km ?? "–"} km ${t("drop")}`} />
        <Pill label={cash > 0 ? `${t("collect")} ₹${cash}` : t("paidOnline")} strong />
      </View>
      <Txt size={13} muted numberOfLines={2}>{two ? t("twoShopNote") : trip ? t("slotTripNote") : items}</Txt>
      {note ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 12, backgroundColor: c.infoBg }}>
          <Icon name="hourglass" color={c.info} size={16} />
          <Txt size={12} color={c.info} style={{ flex: 1 }}>{note}</Txt>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Btn label={t("skip")} icon="x" kind="outlineDanger" loading={reject.isPending} onPress={() => reject.mutate(o.id)} style={{ flex: 1 }} />
        <Btn
          label={two ? t("twoShopAccept") : trip ? `${t("acceptAll")} (${job.orders.length})` : t("accept")}
          icon="check"
          kind="success"
          loading={accept.isPending}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
            accept.mutate(o.id);
          }}
          style={{ flex: 1.4 }}
        />
      </View>
    </View>
  );
}

function Pill({ label, strong, icon }: { label: string; strong?: boolean; icon?: boolean }) {
  const c = useC();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, minHeight: 28, borderRadius: 14, backgroundColor: strong ? c.tint : c.surface2 }}>
      {icon ? <Icon name="clock" color={c.ink} size={14} strokeWidth={2.4} /> : null}
      <Txt bold size={12} color={strong ? c.primary : c.ink}>{label}</Txt>
    </View>
  );
}
