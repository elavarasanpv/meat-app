import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, View } from "react-native";
import { useRouter, type Href } from "expo-router";
import * as Haptics from "expo-haptics";
import { DEALER_REJECT_REASONS, slotSendAt } from "@thanjozmart/shared";
import { useAccept, usePacked, useReject, useStartCutting, type DealerOrder, type DealerOrderItem } from "@/hooks/useDealer";
import { useLang, useT, type TKey } from "@/i18n";
import { Btn, Chip, Txt, useC } from "@/ui";
import { BakeryLineInfo } from "./BakeryLineInfo";
import { Icon } from "./Icon";
import { ProofRow } from "./ProofRow";
import { ReadyBy, readyState } from "./ReadyBy";

const READY_CHOICES = [15, 30, 45, 60];

export function clock(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
}

/** The slot with its day: "Tomorrow 7:00 am–9:00 am". The shop must see at a glance that an order is not for now. */
export function useSlotLabel() {
  const t = useT();
  return (slot: { starts_at: string; ends_at: string }) => {
    const start = new Date(slot.starts_at);
    const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((midnight(start) - midnight(new Date())) / 86_400_000);
    const day = days === 0 ? t("today") : days === 1 ? t("tomorrow") : start.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
    return `${day} · ${clock(slot.starts_at)} – ${clock(slot.ends_at)}`;
  };
}

/**
 * The slot the customer chose, with one line on what the shop should do about
 * it now. Blue while there is nothing to do yet, amber once it must be packed.
 */
function SlotBox({ slot, calm, note, children }: { slot: string; calm: boolean; note: string; children?: React.ReactNode }) {
  const c = useC();
  const t = useT();
  const fg = calm ? c.info : c.warning;
  return (
    <View style={{ flexDirection: "row", gap: 10, padding: 12, borderRadius: 16, backgroundColor: calm ? c.infoBg : c.warningBg }}>
      <View style={{ marginTop: 2 }}>
        <Icon name="clock" color={fg} size={20} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt size={12} color={fg}>{t("customerSlot")}</Txt>
        <Txt bold size={16} color={fg}>{slot}</Txt>
        {children}
        <Txt size={13} color={fg} style={{ marginTop: 2 }}>{note}</Txt>
      </View>
    </View>
  );
}

/** Live countdown to the accept deadline ("4:32"); turns red under a minute. */
/** The shop is expected to answer within this many minutes of the offer. */
const ACCEPT_MARK_MIN = 5;

export function Countdown({ deadline }: { deadline: string }) {
  const c = useC();
  const t = useT();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, []);
  const left = Math.max(0, Math.floor((new Date(deadline).getTime() - now) / 1000));
  const mm = Math.floor(left / 60);
  const ss = String(left % 60).padStart(2, "0");
  // Past the mark the order stays here; show how long the customer has waited.
  if (left === 0) {
    const waited = Math.max(ACCEPT_MARK_MIN, Math.floor((now - new Date(deadline).getTime()) / 60_000) + ACCEPT_MARK_MIN);
    return (
      <View style={{ paddingHorizontal: 12, minHeight: 32, paddingVertical: 4, borderRadius: 16, backgroundColor: c.danger, alignItems: "center", justifyContent: "center" }}>
        <Txt bold size={14} color="#FFFFFF">{t("waitingFor")} {waited < 60 ? `${waited} ${t("min")}` : `${Math.floor(waited / 60)} ${t("hr")} ${waited % 60} ${t("min")}`}</Txt>
      </View>
    );
  }
  return (
    <View style={{ paddingHorizontal: 12, height: 32, borderRadius: 16, backgroundColor: left < 60 ? c.danger : c.warning, alignItems: "center", justifyContent: "center" }}>
      <Txt bold size={14} color="#FFFFFF">{t("acceptIn")} {mm}:{ss}</Txt>
    </View>
  );
}

/** Product name in the app language (Tamil when set and available). */
function useItemName() {
  const lang = useLang((s) => s.lang);
  return (it: DealerOrderItem) => (lang === "ta" && it.products.name_ta ? it.products.name_ta : it.products.name);
}

function ItemRow({ it }: { it: DealerOrderItem }) {
  const t = useT();
  const name = useItemName()(it);
  const qty = it.products.unit === "kg" ? `${it.requested_kg} ${t("kg")}` : `${Math.round(it.requested_kg)} ${t("pieces")}`;
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
        <Txt bold size={15} style={{ flex: 1 }}>{name}{it.is_free ? <Txt bold size={12} color="#1F8A4C">  {t("offerFreeLine")}</Txt> : null}</Txt>
        <Txt bold size={15}>{qty}{it.size ? ` · ${t(`size_${it.size}` as TKey)}` : ""}</Txt>
      </View>
      {it.products.pack_size ? <Txt size={13} muted>{[it.products.brand, it.products.pack_size].filter(Boolean).join(" · ")}</Txt> : null}
      {it.notes ? <Txt size={13} muted numberOfLines={2}>{t("customerNote")}: {it.notes}</Txt> : null}
      <BakeryLineInfo it={it} />
    </View>
  );
}

/** "45 min", "2 hr", "2 hr 30 min". */
function prepLabel(minutes: number, hr: string, min: string) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} ${hr}` : "", m ? `${m} ${min}` : ""].filter(Boolean).join(" ");
}

/** Status pill: colour says what stage the order is in at a glance. */
function StagePill({ status, waiting, grocery, bakery }: { status: DealerOrder["status"]; waiting?: boolean; grocery?: boolean; bakery?: boolean }) {
  const c = useC();
  const t = useT();
  if (waiting) {
    return (
      <View style={{ paddingHorizontal: 10, minHeight: 26, borderRadius: 13, backgroundColor: c.surface2, justifyContent: "center" }}>
        <Txt bold size={12} color={c.ink}>{t("scheduled")}</Txt>
      </View>
    );
  }
  const map: Record<DealerOrder["status"], { key: TKey; bg: string; fg: string }> = {
    DEALER_ASSIGNED: { key: "newOrder", bg: c.tint, fg: c.primary },
    ACCEPTED: { key: bakery ? "bkStageTodo" : "preparing", bg: c.infoBg, fg: c.info },
    PACKING: { key: bakery ? "bkStageMaking" : grocery ? "packingStage" : "cutting", bg: c.warningBg, fg: c.warning },
    PACKED: { key: "ready", bg: c.successBg, fg: c.success },
    RIDER_ASSIGNED: { key: "riderComing", bg: c.infoBg, fg: c.info },
  };
  const m = map[status];
  return (
    <View style={{ paddingHorizontal: 10, height: 26, borderRadius: 13, backgroundColor: m.bg, justifyContent: "center" }}>
      <Txt bold size={12} color={m.fg}>{t(m.key)}</Txt>
    </View>
  );
}

/** One order with the right actions for its stage. `compact` hides the item list; `noDetails` hides the "View details" row (the details screen itself). */
export function OrderCard({ o, compact, noDetails }: { o: DealerOrder; compact?: boolean; noDetails?: boolean }) {
  const router = useRouter();
  const c = useC();
  const t = useT();
  const accept = useAccept();
  const reject = useReject();
  const cutting = useStartCutting();
  const packed = usePacked();
  const slotLabel = useSlotLabel();
  const [mode, setMode] = useState<"none" | "ready" | "reject">("none");
  const [readyPick, setReadyPick] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(h);
  }, []);

  const slotStart = o.delivery_slots ? new Date(o.delivery_slots.starts_at).getTime() : null;
  const meat = o.vertical_type !== "grocery";
  // A bakery order is made for a delivery time: start preparing, then "ready". Nothing is weighed,
  // and once ready it waits at the shop until the rider is called for that time.
  const bakery = o.vertical_type === "bakery";
  // A meat slot order comes here just before its slot and is packed by a set
  // time ("Pack by"), so the shop never says how many minutes it needs.
  const meatSlot = meat && !bakery && !o.is_quick && slotStart != null;
  // Bakery, ready before its time: riders are called just before the delivery time (the shop's trip for it).
  const riderCallAt = bakery && o.batch_id && o.delivery_slots ? slotSendAt(o.delivery_slots.starts_at).getTime() : null;
  // A cake ordered days ahead: the countdown only makes sense on the day.
  const nearReady = !!o.ready_by && new Date(o.ready_by).getTime() - now < 3 * 3600_000;
  const callLabel = (at: number) => {
    const d = new Date(at);
    const sameDay = d.toDateString() === new Date(now).toDateString();
    return `${sameDay ? "" : `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, `}${clock(d.toISOString())}`;
  };
  // Sent ahead of its time (by Thanjoz Mart): accept now, cut when reminded.
  const remindAt = meatSlot ? slotSendAt(o.delivery_slots!.starts_at).getTime() : null;
  const forLater = remindAt != null && now < remindAt;
  // A grocery slot order goes with the slot's other orders: accepted with one tap, no ready-in minutes.
  const grocerySlot = !meat && !o.is_quick && slotStart != null;
  const waiting = o.status === "ACCEPTED" && forLater;
  // Meat and grocery slot orders both have a set "Pack by" time.
  const dueLabel = meatSlot || grocerySlot ? t("packBy") : undefined;

  const items = o.order_items.filter((i) => !i.unavailable);
  const itemsTotal = items.reduce((s, i) => s + Math.round(i.shop_price_per_kg * i.requested_kg), 0);
  // The app charge comes off what the shop gets; the customer pays the same.
  const appCharge = Math.min(Number(o.app_charge ?? 0), itemsTotal);
  // A next-order coupon the shop gave earlier, used on this order.
  const offerDiscount = Math.min(Number(o.offer_discount ?? 0), itemsTotal - appCharge);
  const shopTotal = itemsTotal - appCharge - offerDiscount;
  // A custom cake: the customer already paid this much straight to the shop's UPI.
  const advance = o.cake_request_id ? Math.min(Math.round(Number(o.advance_paid ?? 0)), shopTotal) : 0;
  const isNew = o.status === "DEALER_ASSIGNED";
  const late = !!o.ready_by && (o.status === "ACCEPTED" || o.status === "PACKING") && readyState(o.ready_by, Date.now()).phase === "late";
  const tap = () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  // Once accepted the shop lands on the order's own page with "Order accepted",
  // so the card is never mistaken for a new order still waiting.
  const acceptOrder = (readyMinutes?: number) =>
    accept
      .mutateAsync({ orderId: o.id, readyMinutes })
      .then(() => (noDetails ? router.setParams({ accepted: "1" }) : router.push(`/order/${o.id}?accepted=1` as Href)))
      .catch(() => {});

  return (
    <View style={{ borderRadius: 22, borderWidth: isNew || late ? 2 : 1, borderColor: isNew ? c.primary : late ? c.danger : c.border, backgroundColor: c.surface, padding: 16, gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Txt bold size={17}>{o.display_id}</Txt>
          {o.delivery_slots && (!meat || bakery) ? <Txt size={13} muted>{slotLabel(o.delivery_slots)}</Txt> : null}
        </View>
        {isNew && o.accept_deadline ? <Countdown deadline={o.accept_deadline} /> : <StagePill status={o.status} waiting={waiting} grocery={!meat} bakery={bakery} />}
      </View>

      {/* A custom cake: not from the list. The design, the agreed price and the advance are on its request. */}
      {o.cake_request_id ? (
        <Pressable onPress={() => router.push(`/cake/${o.cake_request_id}` as Href)} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 14, backgroundColor: c.tint, borderWidth: 1.5, borderColor: c.primary }}>
          <View style={{ paddingHorizontal: 8, height: 24, borderRadius: 12, backgroundColor: c.primary, justifyContent: "center" }}>
            <Txt bold size={12} color="#FFFFFF">{t("ckCustom")}</Txt>
          </View>
          <View style={{ flex: 1 }}>
            <Txt bold size={14} color={c.primary}>{t("ckSeeDesign")}</Txt>
            {o.advance_paid ? <Txt size={12} muted>{t("ckAdvanceGot")}: ₹{Math.round(o.advance_paid)}</Txt> : null}
          </View>
          <Icon name="chevronRight" color={c.primary} size={18} />
        </Pressable>
      ) : null}

      {o.is_quick ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: c.warningBg }}>
          <Icon name="scooter" color={c.warning} size={16} />
          <Txt bold size={12} color={c.warning} style={{ flexShrink: 1 }}>{t("quickBadge")}</Txt>
        </View>
      ) : null}

      {o.items_added_at ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: c.infoBg }}>
          <Icon name="bell" color={c.info} size={13} />
          <Txt bold size={12} color={c.info}>{t("customerAdded")} · {clock(o.items_added_at)}</Txt>
        </View>
      ) : null}
      <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 10 }}>
        {compact ? null : items.map((it) => <ItemRow key={it.id} it={it} />)}
        {/* Grocery and bakery orders always say what goes to the app, even when it is nothing */}
        {!meat || (bakery && !o.cake_request_id) ? (
          <View style={{ gap: 4 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
              <Txt size={13} muted style={{ flex: 1 }}>{t("itemsYourPrice")}</Txt>
              <Txt size={13}>₹{itemsTotal}</Txt>
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
              <Txt size={13} muted style={{ flex: 1 }}>{t("appCharge")}{o.app_charge_basis ? ` (${o.app_charge_basis})` : ""}</Txt>
              <Txt size={13}>{appCharge > 0 ? `− ₹${appCharge}` : "₹0"}</Txt>
            </View>
            {offerDiscount > 0 ? (
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
                <Txt size={13} muted style={{ flex: 1 }}>{t("offerCoupon")}</Txt>
                <Txt size={13}>− ₹{offerDiscount}</Txt>
              </View>
            ) : null}
          </View>
        ) : null}
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <Txt size={13} muted>{items.length} {t(items.length === 1 ? "item" : "items")}</Txt>
          <Txt bold size={16} color={c.primary} style={{ flexShrink: 1, textAlign: "right" }}>{t("yourAmount")} ₹{shopTotal}</Txt>
        </View>
        {/* Custom cake: the price is the shop's in full; the advance is already with it */}
        {advance > 0 ? (
          <View style={{ gap: 4, padding: 10, borderRadius: 14, backgroundColor: c.surface2 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
              <Txt size={13} muted style={{ flex: 1 }}>{t("ckAdvanceGot")}</Txt>
              <Txt size={13}>− ₹{advance}</Txt>
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10 }}>
              <Txt bold size={14} style={{ flex: 1 }}>{t("bkStillToGet")}</Txt>
              <Txt bold size={14}>₹{shopTotal - advance}</Txt>
            </View>
          </View>
        ) : null}
        {noDetails ? null : (
          <Pressable
            onPress={() => router.push(`/order/${o.id}` as Href)}
            accessibilityRole="button"
            style={({ pressed }) => ({ minHeight: 46, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: c.surface2, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, opacity: pressed ? 0.8 : 1 })}
          >
            <Txt bold size={15} style={{ flexShrink: 1, textAlign: "center" }}>{t("viewDetails")}</Txt>
            <Icon name="chevronRight" color={c.ink} size={18} />
          </Pressable>
        )}
      </View>

      {isNew ? (
        mode === "ready" ? (
          <View style={{ gap: 10 }}>
            <Txt bold size={15}>{t("readyIn")}</Txt>
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              {READY_CHOICES.map((m) => (
                <Chip
                  key={m}
                  label={`${m} ${t("min")}`}
                  selected={accept.isPending && readyPick === m}
                  onPress={() => {
                    // One tap is enough; further taps while it sends are ignored.
                    if (accept.isPending) return;
                    tap();
                    setReadyPick(m);
                    acceptOrder(m);
                  }}
                />
              ))}
              {accept.isPending ? <ActivityIndicator color={c.primary} /> : null}
            </View>
          </View>
        ) : mode === "reject" ? (
          <View style={{ gap: 10 }}>
            <Txt bold size={15}>{t("rejectWhy")}</Txt>
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              {DEALER_REJECT_REASONS.map((r) => (
                <Chip key={r} label={t(`r_${r}` as TKey)} onPress={() => { tap(); reject.mutate({ orderId: o.id, reason: r }); }} />
              ))}
              <Chip label={t("back")} onPress={() => setMode("none")} />
            </View>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {meatSlot ? <SlotBox slot={slotLabel(o.delivery_slots!)} calm={forLater} note={t(forLater ? "forLaterNew" : "slotNew")} /> : null}
            {bakery && o.delivery_slots ? (
              <SlotBox slot={slotLabel(o.delivery_slots)} calm note={t("bkNewNote")}>
                {o.prep_minutes ? <Txt bold size={13} color={c.info}>{t("bkNeeds").replace("{v}", prepLabel(o.prep_minutes, t("hr"), t("min")))}</Txt> : null}
              </SlotBox>
            ) : null}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Btn label={t("reject")} icon="x" kind="outlineDanger" big onPress={() => setMode("reject")} style={{ flex: 1 }} />
              <Btn
                label={t("accept")}
                icon="check"
                kind="success"
                big
                onPress={() => {
                  // Only a grocery quick order asks for minutes. Meat is accepted with one tap.
                  if (!meat && !grocerySlot) return setMode("ready");
                  tap();
                  acceptOrder();
                }}
                style={{ flex: 1 }}
                loading={accept.isPending}
              />
            </View>
          </View>
        )
      ) : null}

      {waiting && o.delivery_slots ? (
        <SlotBox slot={slotLabel(o.delivery_slots)} calm note={t("forLaterWait")}>
          <Txt bold size={13} color={c.info}>{t("remindAt")} {clock(new Date(remindAt!).toISOString())}</Txt>
        </SlotBox>
      ) : o.status === "ACCEPTED" && bakery ? (
        <View style={{ gap: 8 }}>
          {o.delivery_slots ? <SlotBox slot={slotLabel(o.delivery_slots)} calm note={t("bkMakeFor")} /> : null}
          {nearReady ? <ReadyBy readyBy={o.ready_by!} label={t("bkReadyBy")} /> : null}
          <Btn label={t("bkStart")} big onPress={() => { tap(); cutting.mutate(o.id); }} loading={cutting.isPending} />
        </View>
      ) : o.status === "ACCEPTED" ? (
        <View style={{ gap: 8 }}>
          {meatSlot ? <SlotBox slot={slotLabel(o.delivery_slots!)} calm={false} note={t("slotPack")} /> : null}
          {o.ready_by ? <ReadyBy readyBy={o.ready_by} label={dueLabel} /> : null}
          <Btn label={t("startCutting")} big onPress={() => { tap(); cutting.mutate(o.id); }} loading={cutting.isPending} />
        </View>
      ) : null}

      {o.status === "PACKING" && bakery ? (
        <View style={{ gap: 10 }}>
          {o.delivery_slots ? <SlotBox slot={slotLabel(o.delivery_slots)} calm={false} note={t("bkReadyNote")} /> : null}
          {nearReady ? <ReadyBy readyBy={o.ready_by!} label={t("bkReadyBy")} /> : null}
          <Btn label={t("bkReady")} icon="check" kind="success" big onPress={() => { tap(); packed.mutate(o.id); }} loading={packed.isPending} />
        </View>
      ) : o.status === "PACKING" && !meat ? (
        <View style={{ gap: 10 }}>
          {o.delivery_slots && !o.is_quick ? <SlotBox slot={slotLabel(o.delivery_slots)} calm={false} note={t("slotPackGrocery")} /> : null}
          {o.ready_by ? <ReadyBy readyBy={o.ready_by} label={dueLabel} /> : null}
          <Btn label={t("markPacked")} icon="check" kind="success" big onPress={() => { tap(); packed.mutate(o.id); }} loading={packed.isPending} />
        </View>
      ) : o.status === "PACKING" ? (
        <View style={{ gap: 10 }}>
          {meatSlot ? <SlotBox slot={slotLabel(o.delivery_slots!)} calm={false} note={t("slotPack")} /> : null}
          {o.ready_by ? <ReadyBy readyBy={o.ready_by} label={dueLabel} /> : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Icon name="camera" color={c.muted} size={16} />
            <Txt size={13} muted style={{ flex: 1 }}>{t("weighNote")}</Txt>
          </View>
          {items.map((it) => <ProofRow key={it.id} orderId={o.id} item={it} />)}
          {(() => {
            const left = items.filter((i) => !i.photo_path).length;
            return (
              <Btn
                label={left ? `${left} ${t(left === 1 ? "photoLeft" : "photosLeft")}` : t("markPacked")}
                icon={left ? "camera" : "check"}
                kind="success"
                big
                onPress={() => { tap(); packed.mutate(o.id); }}
                loading={packed.isPending}
                disabled={left > 0}
              />
            );
          })()}
        </View>
      ) : null}

      {o.status === "PACKED" ? (
        <View style={{ minHeight: 52, paddingHorizontal: 14, borderRadius: 26, backgroundColor: c.successBg, flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center" }}>
          <Icon name="scooter" color={c.success} size={30} />
          <Txt bold size={15} color={c.success} style={{ flexShrink: 1 }}>
            {riderCallAt != null && now < riderCallAt
              ? t("bkReadyWait").replace("{v}", callLabel(riderCallAt))
              : t(bakery ? (o.batch_id ? "bkReadyTrip" : "waitingRider") : meat ? "waitingRider" : o.is_quick ? "packGrocery" : o.batch_id ? "slotPackedWait" : "waitingRider")}
          </Txt>
        </View>
      ) : null}

      {o.status === "RIDER_ASSIGNED" && o.rider ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 18, backgroundColor: c.infoBg }}>
          <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
            <Icon name="scooter" color={c.info} size={34} />
          </View>
          <View style={{ flex: 1 }}>
            <Txt size={12} color={c.info}>{t("riderComing")}</Txt>
            <Txt bold size={16} numberOfLines={1}>{o.rider.name ?? t("rider")}</Txt>
            {o.rider.vehicle ? <Txt size={12} muted numberOfLines={1}>{o.rider.vehicle}</Txt> : null}
          </View>
          {o.rider.phone ? (
            <Btn label={t("call")} icon="phone" kind="soft" onPress={() => Linking.openURL(`tel:${o.rider!.phone}`)} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
