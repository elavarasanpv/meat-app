import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCantDo, useClosedDay, type InHandOrder } from "@/hooks/useDealer";
import { useT, type TKey } from "@/i18n";
import { Btn, Chip, Txt, useC } from "@/ui";
import { Icon } from "./Icon";
import { clock } from "./OrderCard";

const IST = 5.5 * 3600_000;
/** The India date (YYYY-MM-DD) `add` days from today. */
export const shopDay = (add = 0) => new Date(Date.now() + IST + add * 86_400_000).toISOString().slice(0, 10);
/** "Sat, 5 Dec" */
export const dayName = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
};

/** What the admin reads, so these stay in English whatever the app language. */
const REASONS: { key: TKey; text: string }[] = [
  { key: "clsReasonEarly", text: "Shop closing early" },
  { key: "clsReasonStock", text: "No stock" },
  { key: "clsReasonPersonal", text: "Personal work" },
];
const KIND: Record<InHandOrder["kind"], TKey> = { accepted: "clsKindAccepted", offered: "clsKindOffered", coming: "clsKindComing" };

/** Days the date lists show, from today on. */
const PICK_DAYS = 30;

/**
 * Closing the shop: first which day (today, tomorrow, a date or a run of
 * dates from a first to a last day), then, when
 * the shop already has orders for that day, which of them it will still do.
 * The ones it cannot do go to Thanjoz Mart with the reason.
 */
export function CloseShopSheet({ visible, closed, onClose }: { visible: boolean; closed: string[]; onClose: () => void }) {
  const c = useC();
  const t = useT();
  const insets = useSafeAreaInsets();
  const closeDay = useClosedDay();
  const cantDo = useCantDo();
  const [day, setDay] = useState(shopDay());
  const [more, setMore] = useState(false);
  /** Range mode: `day` is the first day once `from` is set, `until` the last (null until picked). */
  const [range, setRange] = useState(false);
  const [from, setFrom] = useState(false);
  const [until, setUntil] = useState<string | null>(null);
  const [orders, setOrders] = useState<InHandOrder[] | null>(null);
  const [cant, setCant] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [told, setTold] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setDay(shopDay());
    setMore(false);
    setRange(false);
    setFrom(false);
    setUntil(null);
    setOrders(null);
    setCant(new Set());
    setReason(null);
    setOther("");
    setTold(null);
    setFailed(false);
  }, [visible]);

  const dayLabel = (d: string) => (d === shopDay() ? t("today") : d === shopDay(1) ? t("tomorrow") : dayName(d));
  const why = reason === "other" ? other.trim() : reason;
  const last = range ? until : day;
  const when = range && until && until !== day ? `${dayLabel(day)} – ${dayLabel(until)}` : dayLabel(day);
  const nDays = last ? Math.round((Date.parse(last) - Date.parse(day)) / 86_400_000) + 1 : 0;
  const already = !!last && (!range || from) && Array.from({ length: nDays }, (_, i) => new Date(Date.parse(day) + i * 86_400_000).toISOString().slice(0, 10)).every((d) => closed.includes(d));
  const pickRange = (d: string) => {
    // First tap: first day. Second tap on or after it: last day. Another tap starts again.
    if (!from || until || d < day) {
      setDay(d);
      setFrom(true);
      setUntil(null);
    } else setUntil(d);
  };

  const confirmDay = () => {
    setFailed(false);
    closeDay.mutate(
      { day, until: range && until ? until : undefined, closed: true },
      {
        onSuccess: (r) => (r.orders.length ? setOrders(r.orders) : onClose()),
        onError: () => setFailed(true),
      },
    );
  };
  const send = () => {
    if (!cant.size) return onClose();
    if (!why || why.length < 2) return;
    setFailed(false);
    cantDo.mutate({ orderIds: [...cant], reason: why }, { onSuccess: (r) => setTold(r.sent), onError: () => setFailed(true) });
  };
  const flip = (id: string, no: boolean) =>
    setCant((s) => {
      const n = new Set(s);
      if (no) n.add(id);
      else n.delete(id);
      return n;
    });

  const whenStep = (
    <>
      <Txt bold size={20}>{t("clsWhen")}</Txt>
      <Txt size={13} muted>{t("clsWhenHint")}</Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
        {[0, 1].map((n) => (
          <Chip key={n} label={n ? t("tomorrow") : t("today")} selected={!more && !range && day === shopDay(n)} onPress={() => { setDay(shopDay(n)); setMore(false); setRange(false); }} />
        ))}
        <Chip label={more && day > shopDay(1) ? dayName(day) : t("clsPickDate")} selected={more} onPress={() => { setMore(true); setRange(false); if (day <= shopDay(1)) setDay(shopDay(2)); }} />
        <Chip label={t("clsPickRange")} selected={range} onPress={() => { setRange(true); setMore(false); setFrom(false); setUntil(null); }} />
      </View>
      {more ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
          {Array.from({ length: PICK_DAYS - 2 }, (_, i) => shopDay(i + 2)).map((d) => (
            <Chip key={d} label={dayName(d)} selected={day === d} onPress={() => setDay(d)} />
          ))}
        </ScrollView>
      ) : null}
      {range ? (
        <View style={{ gap: 8 }}>
          <Txt size={13} muted>{until ? `${dayLabel(day)} – ${dayLabel(until)} · ${t("clsRangeDays").replace("{n}", String(nDays))}` : from ? t("clsRangeHint").replace("{day}", dayLabel(day)) : t("clsRangeFirst")}</Txt>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
            {Array.from({ length: PICK_DAYS }, (_, i) => shopDay(i)).map((d) => (
              <Chip key={d} label={dayName(d)} selected={from && (d === day || (!!until && d > day && d <= until))} onPress={() => pickRange(d)} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      {already ? <Txt size={13} color={c.warning}>{t(nDays > 1 ? "clsAlreadyAll" : "clsAlready")}</Txt> : null}
      {failed ? <Txt size={13} color={c.danger}>{t("error")}</Txt> : null}
      <Btn big kind="danger" label={range && !from ? t("clsPickFirst") : range && !until ? t("clsPickLast") : `${t("clsCloseBtn")} · ${when}`} disabled={range && !until} loading={closeDay.isPending} onPress={confirmDay} style={{ marginTop: 6 }} />
      <Btn kind="soft" label={t("cancel")} onPress={onClose} />
    </>
  );

  const ordersStep = orders ? (
    <>
      <Txt bold size={20}>{t(orders.length === 1 ? "clsOrdersOne" : "clsOrdersN").replace("{n}", String(orders.length)).replace("{day}", when)}</Txt>
      <Txt size={13} muted>{t("clsOrdersHint")}</Txt>
      <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
        {orders.map((o) => {
          const no = cant.has(o.id);
          return (
            <View key={o.id} style={{ padding: 12, borderRadius: 16, borderWidth: 1.5, borderColor: no ? c.danger : c.border, backgroundColor: c.surface, gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Txt bold size={16} style={{ flex: 1 }} numberOfLines={1}>#{o.displayId}</Txt>
                <Txt size={12} muted numberOfLines={1}>{t(KIND[o.kind])}</Txt>
              </View>
              <Txt size={13} muted>{`${nDays > 1 && o.day ? `${dayLabel(o.day)} · ` : ""}${o.slot ? `${clock(o.slot.startsAt)} – ${clock(o.slot.endsAt)}` : t("quick")}`}</Txt>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Chip label={t("clsWillDo")} selected={!no} onPress={() => flip(o.id, false)} style={{ flex: 1, height: 40 }} />
                <Pressable onPress={() => flip(o.id, true)} accessibilityRole="button" accessibilityState={{ selected: no }} style={{ flex: 1, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: no ? c.danger : c.border, backgroundColor: no ? c.danger : c.surface }}>
                  <Txt bold size={14} color={no ? "#FFFFFF" : c.ink} numberOfLines={1}>{t("clsCantDo")}</Txt>
                </Pressable>
              </View>
            </View>
          );
        })}
      </ScrollView>
      {cant.size ? (
        <View style={{ gap: 8 }}>
          <Txt bold size={14}>{t("clsReason")}</Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {REASONS.map((r) => (
              <Chip key={r.key} label={t(r.key)} selected={reason === r.text} onPress={() => setReason(r.text)} style={{ height: 40 }} />
            ))}
            <Chip label={t("clsReasonOther")} selected={reason === "other"} onPress={() => setReason("other")} style={{ height: 40 }} />
          </View>
          {reason === "other" ? (
            <TextInput
              value={other}
              onChangeText={(v) => setOther(v.slice(0, 200))}
              placeholder={t("clsReasonWrite")}
              placeholderTextColor={c.muted}
              style={{ minHeight: 48, borderRadius: 14, borderWidth: 1.5, borderColor: c.border, paddingHorizontal: 14, paddingVertical: 10, color: c.ink, fontSize: 15, backgroundColor: c.surface }}
            />
          ) : null}
        </View>
      ) : null}
      {failed ? <Txt size={13} color={c.danger}>{t("error")}</Txt> : null}
      <Btn big kind={cant.size ? "primary" : "success"} label={cant.size ? t("clsTell") : t("clsDoAll")} loading={cantDo.isPending} disabled={!!cant.size && (!why || why.length < 2)} onPress={send} style={{ marginTop: 4 }} />
    </>
  ) : null;

  const toldStep = (
    <View style={{ alignItems: "center", gap: 10, paddingVertical: 8 }}>
      <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: c.successBg, alignItems: "center", justifyContent: "center" }}>
        <Icon name="check" color={c.success} size={30} strokeWidth={2.8} />
      </View>
      <Txt bold size={19} style={{ textAlign: "center" }}>{t(told === 1 ? "clsToldOne" : "clsToldN").replace("{n}", String(told ?? 0))}</Txt>
      <Txt size={13} muted style={{ textAlign: "center" }}>{t("clsToldHint")}</Txt>
      <Btn big label={t("clsOk")} onPress={onClose} style={{ alignSelf: "stretch", marginTop: 6 }} />
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, justifyContent: "flex-end" }}>
        <Pressable onPress={orders ? undefined : onClose} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.45)" }} />
        <View style={{ backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: insets.bottom + 18, gap: 12 }}>
          <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: c.border, marginBottom: 4 }} />
          {told != null ? toldStep : orders ? ordersStep : whenStep}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
