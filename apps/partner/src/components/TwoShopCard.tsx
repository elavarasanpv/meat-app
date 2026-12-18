import { useState } from "react";
import { View } from "react-native";
import * as Haptics from "expo-haptics";
import { Icon } from "@/components/Icon";
import { PickupCheckSheet } from "@/components/PickupCheckSheet";
import { KIND } from "@/components/KindTag";
import { amountDue, usePickup, type RiderOrder } from "@/hooks/useRider";
import { navigateTo } from "@/lib/maps";
import { useT } from "@/i18n";
import { Btn, Txt, useC } from "@/ui";

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });

/** Two-bakery orders that still have a part at its bakery: each is shown as one card. */
export function twoShopPending(orders: RiderOrder[]): RiderOrder[][] {
  return [...new Set(orders.filter((o) => o.group_id && o.status === "RIDER_ASSIGNED").map((o) => o.group_id as string))]
    .map((gid) => orders.filter((o) => o.group_id === gid && (o.status === "RIDER_ASSIGNED" || o.status === "OUT_FOR_DELIVERY")))
    .filter((parts) => parts.length > 1);
}

/**
 * One order bought at two bakeries, until both parts are collected: the two
 * pickups, each with its own Navigate and Picked up, and under them where it
 * all goes and what to collect. The delivery itself (one "I've arrived", one
 * code) opens as a single stop once both parts are with the rider.
 */
export function TwoShopCard({ parts }: { parts: RiderOrder[] }) {
  const c = useC();
  const t = useT();
  const pickup = usePickup();
  const [failed, setFailed] = useState<string | null>(null);
  const [check, setCheck] = useState<RiderOrder | null>(null);
  const loading = pickup.isPending;
  async function onPickup(o: RiderOrder) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    setFailed(null);
    try {
      await pickup.mutateAsync([o.id]);
    } catch (e) {
      setFailed(e instanceof Error && e.message ? e.message : t("error"));
    }
  }
  const k = KIND.bakery;
  const got = parts.filter((o) => o.status !== "RIDER_ASSIGNED").length;
  const first = parts[0];
  const names = parts.map((o) => o.dealers?.shop_name ?? "");
  const cash = parts.filter((o) => o.payment_mode !== "prepaid_upi").reduce((sum, o) => sum + amountDue(o), 0);
  const slot = first.delivery_slots;
  // The next one to collect is the first still at its bakery.
  const next = parts.find((o) => o.status === "RIDER_ASSIGNED");
  return (
    <View style={{ borderRadius: 22, borderWidth: 2, borderColor: k.color, backgroundColor: c.surface, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: k.color }}>
        <Icon name="shop" color="#FFFFFF" size={20} />
        <Txt bold size={15} color="#FFFFFF" style={{ flex: 1 }}>{t("twoShopHead")}</Txt>
        <View style={{ paddingHorizontal: 10, minHeight: 24, borderRadius: 12, backgroundColor: "#FFFFFF", justifyContent: "center" }}>
          <Txt bold size={12} color={k.color}>{t("twoShopLeft").replace("{n}", String(got))}</Txt>
        </View>
      </View>
      <View style={{ padding: 16, gap: 12 }}>
        <View style={{ borderRadius: 14, backgroundColor: c.warningBg, padding: 12 }}>
          <Txt bold size={14} color={c.warning}>{t("twoShopMust").replace("{a}", names[0]).replace("{b}", names[1] ?? "")}</Txt>
        </View>

        {parts.map((o, i) => {
          const done = o.status !== "RIDER_ASSIGNED";
          const now = o.id === next?.id;
          return (
            <View key={o.id} style={{ borderRadius: 16, borderWidth: now ? 1.5 : 1, borderColor: done ? c.success : now ? k.color : c.border, backgroundColor: done ? c.successBg : c.surface, padding: 12, gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: done ? c.success : now ? k.color : c.muted, alignItems: "center", justifyContent: "center" }}>
                  {done ? <Icon name="check" color="#FFFFFF" size={17} strokeWidth={3} /> : <Txt bold size={14} color="#FFFFFF">{i + 1}</Txt>}
                </View>
                <View style={{ flex: 1 }}>
                  <Txt bold size={16} numberOfLines={1}>{o.dealers?.shop_name ?? t("atShop")}</Txt>
                  <Txt size={12} muted numberOfLines={1}>
                    {o.display_id} · {o.order_items.length} {t(o.order_items.length === 1 ? "item" : "items")} · {o.payment_mode === "prepaid_upi" ? t("paidOnline") : `₹${amountDue(o)}`}
                  </Txt>
                </View>
                {done ? (
                  <Txt bold size={13} color={c.success}>{t("twoShopCollected")}</Txt>
                ) : (
                  <Btn label={t("navigate")} icon="navigate" kind="soft" onPress={() => navigateTo({ lat: o.dealers?.lat, lng: o.dealers?.lng })} />
                )}
              </View>
              {!done ? <Btn label={t("pickedUp")} icon="check" kind={now ? "success" : "soft"} big={now} onPress={() => setCheck(o)} loading={loading} /> : null}
            </View>
          );
        })}
        {failed ? <Txt size={13} color={c.danger} style={{ textAlign: "center" }}>{t("pickupFailed")} ({failed})</Txt> : null}
        <PickupCheckSheet
          orders={check ? [check] : null}
          onClose={() => setCheck(null)}
          onConfirm={() => {
            const o = check;
            setCheck(null);
            if (o) void onPickup(o);
          }}
        />

        {/* where it all goes: one address, one amount, one code */}
        <View style={{ borderTopWidth: 1, borderTopColor: c.border, paddingTop: 12, gap: 4, opacity: 0.75 }}>
          <Txt size={12} muted>{t("twoShopDeliverTo")}</Txt>
          <Txt bold size={15}>{first.addresses?.label ? `${first.addresses.label} · ` : ""}{first.addresses?.address_text}</Txt>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 2 }}>
            <Txt size={13} muted>{slot ? `${clock(slot.starts_at)} – ${clock(slot.ends_at)}` : ""}</Txt>
            <Txt bold size={16} color={cash > 0 ? c.primary : c.success}>{cash > 0 ? `${t("collect")} ₹${cash}` : t("paidOnline")}</Txt>
          </View>
          <Txt size={12} muted>{t("twoShopAfter")}</Txt>
        </View>
      </View>
    </View>
  );
}
