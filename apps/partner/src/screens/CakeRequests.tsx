import { useEffect, useRef, useState } from "react";
import { Image, Keyboard, Modal, Pressable, ScrollView, Switch, View } from "react-native";
import { keyRoom } from "@/hooks/useKeyboardScroll";
import { useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { defaultCakeAdvance } from "@thanjozmart/shared";
import { AskSheet } from "@/components/AskSheet";
import { Icon, type IconName } from "@/components/Icon";
import { useCakeRequest, useCakeRequests, useCakeSettings, useCakeShopActions, type CakeEvent, type CakeRequest, type CakeSlot, type CakeState } from "@/hooks/useCake";
import { useDealerMe } from "@/hooks/useDealer";
import { useT, type TKey } from "@/i18n";
import { Box, Label } from "@/screens/BakeryProduct";
import { Btn, Chip, Txt, useC } from "@/ui";

const rs = (n: number | null | undefined) => `₹${Math.round(Number(n ?? 0)).toLocaleString("en-IN")}`;
const digits = (s: string) => s.replace(/[^0-9]/g, "");
const IST = "Asia/Kolkata";
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: IST });
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: IST }).replace(":00", "").toUpperCase();
/** "Sat, 19 Dec · 4 PM – 6 PM" */
const when = (w: { startsAt: string; endsAt: string }) => `${dayOf(w.startsAt)} · ${clock(w.startsAt)} – ${clock(w.endsAt)}`;
const stamp = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: IST });

const STATE_KEY: Record<CakeState, TKey> = {
  sent: "ckSSent", quoted: "ckSQuoted", accepted: "ckSAccepted", paid: "ckSPaid", confirmed: "ckSConfirmed", declined: "ckSDeclined", cancelled: "ckSCancelled", expired: "ckSExpired",
};
const EVENT_KEY: Record<string, TKey> = {
  sent: "ckESent", quoted: "ckEQuoted", change: "ckEChange", accepted: "ckEAccepted", advance_sent: "ckEAdvanceSent", advance_ok: "ckEAdvanceOk", advance_missing: "ckEAdvanceMissing", reminder: "ckEReminder", declined: "ckEDeclined", cancelled: "ckECancelled", expired: "ckEExpired",
};

/** The bakery acts on "sent" and "paid" (warm); it waits on the customer otherwise (blue); done is green, closed grey. */
function useLook() {
  const c = useC();
  return (s: CakeState): { bg: string; fg: string; icon: IconName } =>
    s === "sent" || s === "paid" ? { bg: c.warningBg, fg: c.warning, icon: "bell" }
    : s === "quoted" || s === "accepted" ? { bg: c.infoBg, fg: c.info, icon: "hourglass" }
    : s === "confirmed" ? { bg: c.successBg, fg: c.success, icon: "check" }
    : { bg: c.surface2, fg: c.muted, icon: "x" };
}

function StatePill({ status }: { status: CakeState }) {
  const t = useT();
  const look = useLook()(status);
  return (
    <View style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, minHeight: 26, borderRadius: 13, backgroundColor: look.bg }}>
      <Icon name={look.icon} color={look.fg} size={13} strokeWidth={2.6} />
      <Txt bold size={12} color={look.fg}>{t(STATE_KEY[status])}</Txt>
    </View>
  );
}

function TopBar({ title, right }: { title: string; right?: string }) {
  const c = useC();
  const router = useRouter();
  return (
    <SafeAreaView edges={["top"]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingTop: 6, paddingBottom: 6 }}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/orders"))} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <Icon name="chevronLeft" color={c.ink} size={26} />
        </Pressable>
        <Txt bold size={21} style={{ flex: 1 }} numberOfLines={1}>{title}</Txt>
        {right ? <Txt size={13} muted style={{ marginRight: 8 }}>{right}</Txt> : null}
      </View>
    </SafeAreaView>
  );
}

function useKeys() {
  const [keys, setKeys] = useState(0);
  useEffect(() => {
    const up = Keyboard.addListener("keyboardDidShow", (e) => setKeys(keyRoom(e)));
    const down = Keyboard.addListener("keyboardDidHide", () => setKeys(0));
    return () => {
      up.remove();
      down.remove();
    };
  }, []);
  return keys;
}

/** A picture that opens full screen when tapped. */
function Zoom({ uri, width, height }: { uri: string; width: number; height: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="imagebutton">
        <Image source={{ uri }} resizeMode="cover" style={{ width, height, borderRadius: 16, backgroundColor: "#00000010" }} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: "#000000EE", alignItems: "center", justifyContent: "center" }}>
          <Image source={{ uri }} resizeMode="contain" style={{ width: "100%", height: "82%" }} />
        </Pressable>
      </Modal>
    </>
  );
}

// ───────────────────────── the list, with the bakery's settings ─────────────────────────

/** Custom cake requests: what needs an answer first, and the switch and UPI ID that make them possible. */
export function CakeInbox() {
  const c = useC();
  const t = useT();
  const router = useRouter();
  const keys = useKeys();
  const insets = useSafeAreaInsets();
  const settings = useCakeSettings(true);
  const list = useCakeRequests(true);
  const act = useCakeShopActions();
  const s = settings.data;
  const [edit, setEdit] = useState(false);
  const [on, setOn] = useState(false);
  const [upi, setUpi] = useState("");
  const [upiName, setUpiName] = useState("");
  const [notice, setNotice] = useState("24");
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => {
    if (!s) return;
    setOn(s.customCakes);
    setUpi(s.upiId ?? "");
    setUpiName(s.upiName ?? "");
    setNotice(String(s.noticeHours));
    if (!s.upiId) setEdit(true);
  }, [s]);
  const card = { padding: 14, gap: 12, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border } as const;

  async function save() {
    setBad(null);
    const id = upi.trim();
    if (on && !/^[A-Za-z0-9._-]{2,}@[A-Za-z0-9.-]{2,}$/.test(id)) return setBad(t("ckErrUpi"));
    try {
      await act.saveSettings.mutateAsync({ customCakes: on, upiId: id || null, upiName: upiName.trim() || null, noticeHours: Math.min(240, Math.max(2, Number(notice) || 24)) });
      setEdit(false);
    } catch (e) {
      setBad((e as Error).message);
    }
  }

  const rows = list.data?.requests ?? [];
  return (
    <View style={{ flex: 1, backgroundColor: c.ground }}>
      <TopBar title={t("ckTitle")} />
      <View style={{ flex: 1, paddingBottom: keys }}>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 28 + insets.bottom }} keyboardShouldPersistTaps="handled">
          {/* settings */}
          {s ? (
            <View style={card}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt bold size={16}>{t("ckSettings")}</Txt>
                  {!edit ? <Txt size={13} muted numberOfLines={1}>{s.customCakes ? `UPI: ${s.upiId}` : t("ckOnHint")}</Txt> : null}
                </View>
                {!edit ? (
                  <>
                    <View style={{ paddingHorizontal: 10, minHeight: 26, borderRadius: 13, justifyContent: "center", backgroundColor: s.customCakes ? c.successBg : c.surface2 }}>
                      <Txt bold size={12} color={s.customCakes ? c.success : c.muted}>{s.customCakes ? "ON" : "OFF"}</Txt>
                    </View>
                    <Pressable onPress={() => setEdit(true)} hitSlop={10} accessibilityRole="button"><Txt bold size={14} color={c.primary}>{t("offerChange")}</Txt></Pressable>
                  </>
                ) : null}
              </View>
              {edit ? (
                <>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Txt bold size={15}>{t("ckOn")}</Txt>
                      <Txt size={13} muted>{t("ckOnHint")}</Txt>
                    </View>
                    <Switch value={on} onValueChange={setOn} trackColor={{ true: c.primary, false: c.border }} thumbColor="#FFFFFF" />
                  </View>
                  <View style={{ gap: 6 }}>
                    <Label text={t("ckUpi")} />
                    <Box value={upi} onChangeText={setUpi} placeholder="name@okaxis" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" maxLength={80} bad={!!bad} />
                    <Txt size={13} muted>{t("ckUpiHint")}</Txt>
                  </View>
                  <View style={{ gap: 6 }}>
                    <Label text={t("ckUpiName")} optional />
                    <Box value={upiName} onChangeText={setUpiName} maxLength={60} />
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <Txt bold size={14} style={{ flex: 1 }}>{t("ckNotice")}</Txt>
                    <Box small value={notice} onChangeText={(v) => setNotice(digits(v))} keyboardType="number-pad" maxLength={3} style={{ width: 80, textAlign: "center" }} />
                  </View>
                  {bad ? <Txt size={13} color={c.danger}>{bad}</Txt> : null}
                  <Btn label={t("ckSave")} onPress={save} loading={act.saveSettings.isPending} />
                </>
              ) : null}
            </View>
          ) : null}

          {/* requests */}
          {rows.length === 0 && !list.isLoading ? (
            <View style={{ padding: 36, alignItems: "center", gap: 8 }}>
              <Icon name="inbox" color={c.muted} size={30} />
              <Txt muted style={{ textAlign: "center" }}>{t("ckEmpty")}</Txt>
            </View>
          ) : null}
          {rows.map((r) => (
            <Pressable key={r.id} onPress={() => router.push(`/cake/${r.id}`)} accessibilityRole="button" style={{ ...card, flexDirection: "row", borderColor: r.status === "sent" || r.status === "paid" ? c.warning : c.border, borderWidth: r.status === "sent" || r.status === "paid" ? 1.5 : 1 }}>
              <View style={{ width: 84, height: 84, borderRadius: 14, backgroundColor: c.surface2, overflow: "hidden" }}>
                {r.photo ? <Image source={{ uri: r.photo }} resizeMode="cover" style={{ width: "100%", height: "100%" }} /> : null}
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Txt bold size={15} style={{ flex: 1 }} numberOfLines={1}>{r.flavour} · {r.weightKg} kg</Txt>
                  {r.price != null ? <Txt bold size={15} color={c.primary}>{rs(r.price)}</Txt> : null}
                </View>
                <Txt size={13} muted numberOfLines={1}>{r.customerName} · {r.displayId}</Txt>
                <Txt size={13} muted numberOfLines={1}>{when(r.deliver ?? r.need)}</Txt>
                <StatePill status={r.status} />
              </View>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

// ───────────────────────── one request ─────────────────────────

/** One request: the design, what is wanted, the bakery's reply, the advance to check. */
export function CakeRequestView({ id }: { id: string }) {
  const c = useC();
  const t = useT();
  const router = useRouter();
  const keys = useKeys();
  const insets = useSafeAreaInsets();
  const q = useCakeRequest(id);
  const act = useCakeShopActions(id);
  const look = useLook();
  const r = q.data;
  const fill = (key: TKey, v: string | number) => t(key).replace("{v}", String(v));

  const [price, setPrice] = useState("");
  const [advance, setAdvance] = useState("");
  const [advanceTouched, setAdvanceTouched] = useState(false);
  const [otherTime, setOtherTime] = useState(false);
  const [slot, setSlot] = useState<CakeSlot | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  // After a reply goes, the form folds away: what was sent shows instead, with a way to change it.
  const [editing, setEditing] = useState(false);
  const [justSent, setJustSent] = useState(false);
  const scroll = useRef<ScrollView>(null);
  // Fill the form with the last reply when the request (or its round) changes.
  useEffect(() => {
    if (!r) return;
    const key = `${r.id}:${r.rounds}:${r.status}`;
    if (loadedFor === key) return;
    setLoadedFor(key);
    setPrice(r.price != null ? String(Math.round(r.price)) : "");
    setAdvance(r.advance != null ? String(Math.round(r.advance)) : "");
    setAdvanceTouched(r.advance != null);
    setNote(r.shopNote ?? "");
    const kept = r.deliver ? r.slots.find((s) => s.startsAt === r.deliver!.startsAt) ?? null : null;
    setOtherTime(!!kept);
    setSlot(kept);
    setDay(kept?.date ?? null);
    setTried(false);
  }, [r, loadedFor]);

  const priceN = Number(price) || 0;
  const advanceN = advanceTouched ? Number(advance) || 0 : defaultCakeAdvance(priceN);
  const errPrice = priceN < 50;
  const errAdvance = advanceN > priceN;
  const errTime = otherTime && !slot;
  // "Are you sure?" for the three steps that tell the customer something: asked in a sheet of the app's own.
  const [ask, setAsk] = useState<"received" | "missing" | "decline" | "reject" | null>(null);
  // Asked, not taken yet: Yes or No first, against a clock; the price form comes after Yes.
  const waiting = r?.status === "sent" && r.taken === false;
  const [nowMs, setNowMs] = useState(Date.now());
  useEffect(() => {
    if (!waiting) return;
    const h = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(h);
  }, [waiting]);
  const leftSec = waiting && r?.offerUntil ? Math.max(0, Math.floor((Date.parse(r.offerUntil) - nowMs) / 1000)) : null;
  const leftText = leftSec == null ? "" : leftSec >= 3600 ? `${Math.floor(leftSec / 3600)}:${String(Math.floor((leftSec % 3600) / 60)).padStart(2, "0")}:${String(leftSec % 60).padStart(2, "0")}` : `${Math.floor(leftSec / 60)}:${String(leftSec % 60).padStart(2, "0")}`;
  const [takeErr, setTakeErr] = useState<string | null>(null);
  async function take() {
    setTakeErr(null);
    try {
      await act.take.mutateAsync();
    } catch (e) {
      setTakeErr((e as Error).message);
    }
  }
  const [askErr, setAskErr] = useState<string | null>(null);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const open = (what: "received" | "missing" | "decline" | "reject") => {
    setAskErr(null);
    setAsk(what);
  };
  const card = { padding: 14, gap: 12, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border } as const;

  async function send() {
    setTried(true);
    if (errPrice || errAdvance || errTime) return;
    setSendErr(null);
    try {
      await act.quote.mutateAsync({ price: priceN, advance: advanceN, slot: otherTime && slot ? { startsAt: slot.startsAt, endsAt: slot.endsAt } : null, note: note.trim() || null });
      Keyboard.dismiss();
      setEditing(false);
      setJustSent(true);
      scroll.current?.scrollTo({ y: 0, animated: true });
    } catch (e) {
      setSendErr((e as Error).message);
    }
  }
  async function answer() {
    setAskErr(null);
    try {
      if (ask === "reject") {
        await act.reject.mutateAsync(null);
        setAsk(null);
        return router.canGoBack() ? router.back() : router.replace("/cake");
      }
      if (ask === "decline") await act.decline.mutateAsync(note.trim() || null);
      else await act.advance.mutateAsync({ received: ask === "received" });
      setAsk(null);
    } catch (e) {
      setAskErr((e as Error).message);
    }
  }
  const asking = act.decline.isPending || act.advance.isPending || act.reject.isPending;

  const canReply = r?.status === "sent" || r?.status === "quoted";
  // The form shows for a new request, or when the shop chose to change a reply it already sent.
  const showForm = (r?.status === "sent" && !waiting) || (r?.status === "quoted" && editing);
  const dates = r ? [...new Set(r.slots.map((s) => s.date))] : [];
  const shownDay = day && dates.includes(day) ? day : dates[0];

  return (
    <View style={{ flex: 1, backgroundColor: c.ground }}>
      <TopBar title={t("ckTitle")} right={r?.displayId} />
      {q.isError ? (
        <Txt muted style={{ textAlign: "center", margin: 32 }}>{t("error")}</Txt>
      ) : !r ? null : (
        <View style={{ flex: 1, paddingBottom: keys }}>
          <ScrollView ref={scroll} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 28 + insets.bottom }} keyboardShouldPersistTaps="handled">
            {/* just sent: a clear "it went", with what went */}
            {justSent && r.status === "quoted" ? (
              <View style={{ padding: 14, borderRadius: 18, backgroundColor: c.successBg, borderWidth: 1.5, borderColor: c.success, gap: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.success, alignItems: "center", justifyContent: "center" }}>
                    <Icon name="check" color="#FFFFFF" size={20} strokeWidth={3} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Txt bold size={16} color={c.success}>{t("ckSentTitle")}</Txt>
                    <Txt size={13} color={c.success}>{t("ckSentSub")}</Txt>
                  </View>
                </View>
                <Txt bold size={15}>{fill("ckSentLine", `${rs(r.price)} · ${t("ckAdvance")} ${rs(r.advance)}`)}</Txt>
                <Txt size={13} muted>{when(r.deliver ?? r.need)}</Txt>
                {r.shopNote ? <Txt size={13} muted>“{r.shopNote}”</Txt> : null}
              </View>
            ) : null}
            {/* where it stands */}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 18, backgroundColor: look(r.status).bg }}>
              <Icon name={look(r.status).icon} color={look(r.status).fg} size={22} strokeWidth={2.6} />
              <View style={{ flex: 1, gap: 2 }}>
                <Txt bold size={16} color={look(r.status).fg}>{t(STATE_KEY[r.status])}</Txt>
                {r.status === "sent" && r.replyBy ? <Txt size={13} color={look(r.status).fg}>{fill("ckReplyBy", stamp(r.replyBy))}</Txt> : null}
                {r.status === "quoted" ? <Txt size={13} color={look(r.status).fg}>{t("ckWaitCustomer")}</Txt> : null}
                {r.status === "accepted" ? <Txt size={13} color={look(r.status).fg}>{fill("ckWaitAdvance", rs(r.advance))}</Txt> : null}
                {r.status === "confirmed" ? <Txt size={13} color={look(r.status).fg}>{t("ckOrderPlaced")}</Txt> : null}
              </View>
            </View>

            {/* the payment to check */}
            {r.status === "paid" ? (
              <View style={{ ...card, borderColor: c.warning, borderWidth: 1.5 }}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Txt bold size={17} style={{ flex: 1 }}>{t("ckCheckTitle")}</Txt>
                  <Txt bold size={20} color={c.primary}>{rs(r.advance)}</Txt>
                </View>
                <Txt size={14} muted>{fill("ckCheckHint", rs(r.advance))}</Txt>
                {r.advanceProof ? <View style={{ alignItems: "center" }}><Zoom uri={r.advanceProof} width={190} height={300} /></View> : null}
                <Btn big kind="success" icon="check" label={t("ckReceived")} onPress={() => open("received")} />
                <Btn kind="outlineDanger" label={t("ckNotReceived")} onPress={() => open("missing")} />
              </View>
            ) : null}

            {/* the order it became */}
            {r.status === "confirmed" ? (
              <View style={card}>
                <Row label={t("ckPrice")} value={rs(r.price)} />
                <Row label={t("ckAdvanceGot")} value={rs(r.advance)} good />
                <Row label={t("ckCollect")} value={rs(r.balance)} />
                <Row label={t("ckTime")} value={when(r.deliver ?? r.need)} />
                <Row label={t("ckCustomer")} value={[r.customer.name, r.customer.phone].filter(Boolean).join(" · ")} />
                {r.address.text ? <Txt size={13} muted>{[r.address.text, r.address.landmark, r.address.pincode].filter(Boolean).join(", ")}</Txt> : null}
                {r.order ? <Btn kind="outline" label={r.order.displayId} icon="box" onPress={() => router.push(`/order/${r.order!.id}`)} /> : null}
              </View>
            ) : null}

            {/* the design and what is wanted */}
            <View style={card}>
              <Txt bold size={16}>{t("ckWanted")}</Txt>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                {r.photos.map((p) => <Zoom key={p} uri={p} width={r.photos.length > 1 ? 200 : 280} height={220} />)}
              </ScrollView>
              {r.changeNote && r.status === "sent" ? (
                <View style={{ padding: 12, borderRadius: 14, backgroundColor: c.warningBg, gap: 2 }}>
                  <Txt bold size={13} color={c.warning}>{t("ckChangeAsked")}</Txt>
                  <Txt size={15}>{r.changeNote}</Txt>
                </View>
              ) : null}
              <Row label={t("ckFlavour")} value={r.flavour} />
              <Row label={t("ckWeight")} value={`${r.weightKg} kg`} />
              <Row label={t("ckShape")} value={r.shape ?? t("ckShapeAny")} />
              <Row label={t("bpEgg")} value={t(r.eggChoice === "eggless" ? "ckEggless" : "ckEgg")} />
              {r.cakeMessage ? <Row label={t("ckMessage")} value={`“${r.cakeMessage}”`} /> : null}
              <Row label={t("ckNeeded")} value={when(r.need)} strong />
              <Row label={t("ckArea")} value={[r.customer.name, r.address.pincode].filter(Boolean).join(" · ")} />
              {r.note ? (
                <View style={{ padding: 12, borderRadius: 14, backgroundColor: c.surface2, gap: 2 }}>
                  <Txt bold size={13} muted>{t("ckNote")}</Txt>
                  <Txt size={15}>{r.note}</Txt>
                </View>
              ) : null}
            </View>

            {/* what the bakery said, once it can no longer change it */}
            {(!canReply || (r.status === "quoted" && !editing)) && r.price != null && r.status !== "confirmed" ? (
              <View style={card}>
                <Txt bold size={16}>{t("ckYouSaid")}</Txt>
                <Row label={t("ckPrice")} value={rs(r.price)} />
                <Row label={t("ckAdvance")} value={rs(r.advance)} />
                <Row label={t("ckTime")} value={when(r.deliver ?? r.need)} />
                {r.shopNote ? <Txt size={14} muted>{r.shopNote}</Txt> : null}
                {r.status === "quoted" ? (
                  <>
                    <Btn kind="outline" label={t("ckChangeReply")} onPress={() => { setJustSent(false); setEditing(true); }} />
                    <Btn kind="outlineDanger" label={t("ckDecline")} onPress={() => open("decline")} />
                  </>
                ) : null}
              </View>
            ) : null}

            {/* asked: can you make it? Yes opens the price form; No sends it to another bakery */}
            {waiting ? (
              <View style={{ ...card, borderColor: c.primary, borderWidth: 1.5 }}>
                <Txt bold size={18}>{t("ckTakeTitle")}</Txt>
                <Txt size={14} muted>{t("ckTakeBody")}</Txt>
                {leftSec != null ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 12, backgroundColor: leftSec < 300 ? c.tintSoft : c.infoBg }}>
                    <Icon name="clock" color={leftSec < 300 ? c.danger : c.info} size={18} />
                    <Txt bold size={14} color={leftSec < 300 ? c.danger : c.info} style={{ flex: 1 }}>{fill("ckTakeLeft", leftText)}</Txt>
                  </View>
                ) : null}
                {takeErr ? <Txt size={13} color={c.danger}>{takeErr}</Txt> : null}
                <Btn big kind="success" icon="check" label={t("ckTakeYes")} loading={act.take.isPending} onPress={take} />
                <Btn kind="outlineDanger" label={t("ckTakeNo")} onPress={() => open("reject")} />
              </View>
            ) : null}

            {/* the reply */}
            {showForm ? (
              <View style={{ ...card, borderColor: r.status === "sent" ? c.primary : c.border, borderWidth: r.status === "sent" ? 1.5 : 1 }}>
                <Txt bold size={17}>{t("ckYourReply")}</Txt>
                <View style={{ gap: 6 }}>
                  <Label text={t("ckPrice")} />
                  <Box value={price} onChangeText={(v) => setPrice(digits(v))} keyboardType="number-pad" maxLength={6} placeholder="1200" bad={tried && errPrice} style={{ fontSize: 20 }} />
                  <Txt size={13} color={tried && errPrice ? c.danger : c.muted}>{tried && errPrice ? t("ckErrPrice") : t("ckPriceHint")}</Txt>
                </View>
                <View style={{ gap: 6 }}>
                  <Label text={t("ckAdvance")} />
                  <Box value={advanceTouched ? advance : priceN ? String(advanceN) : ""} onChangeText={(v) => { setAdvanceTouched(true); setAdvance(digits(v)); }} keyboardType="number-pad" maxLength={6} placeholder="600" bad={tried && errAdvance} style={{ fontSize: 20 }} />
                  <Txt size={13} color={tried && errAdvance ? c.danger : c.muted}>{tried && errAdvance ? t("ckErrAdvance") : t("ckAdvanceHint")}</Txt>
                </View>
                <View style={{ gap: 8 }}>
                  <Label text={t("ckTime")} />
                  <Pressable onPress={() => setOtherTime(false)} accessibilityRole="radio" accessibilityState={{ selected: !otherTime }} style={{ padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: !otherTime ? c.primary : c.border, backgroundColor: !otherTime ? c.tint : c.surface, gap: 2 }}>
                    <Txt bold size={14} color={!otherTime ? c.primary : c.ink}>{t("ckTimeAsked")}</Txt>
                    <Txt size={14}>{when(r.need)}</Txt>
                  </Pressable>
                  <Pressable onPress={() => setOtherTime(true)} accessibilityRole="radio" accessibilityState={{ selected: otherTime }} style={{ padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: otherTime ? c.primary : tried && errTime ? c.danger : c.border, backgroundColor: otherTime ? c.tint : c.surface, gap: 2 }}>
                    <Txt bold size={14} color={otherTime ? c.primary : c.ink}>{t("ckTimeOther")}</Txt>
                    {otherTime && slot ? <Txt size={14}>{when(slot)}</Txt> : null}
                  </Pressable>
                  {otherTime ? (
                    <View style={{ gap: 8 }}>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                        {dates.map((d) => <Chip key={d} label={dayOf(`${d}T12:00:00+05:30`)} selected={d === shownDay} onPress={() => setDay(d)} />)}
                      </ScrollView>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                        {r.slots.filter((s) => s.date === shownDay).map((s) => (
                          <Chip key={s.startsAt} label={`${clock(s.startsAt)} – ${clock(s.endsAt)}`} selected={slot?.startsAt === s.startsAt} onPress={() => setSlot(s)} />
                        ))}
                      </View>
                    </View>
                  ) : null}
                </View>
                <View style={{ gap: 6 }}>
                  <Label text={t("ckReplyNote")} optional />
                  <Box value={note} onChangeText={setNote} multiline maxLength={500} placeholder={t("ckReplyNoteHint")} />
                </View>
                <Btn big label={t(r.status === "quoted" ? "ckResend" : "ckSend")} loading={act.quote.isPending} onPress={send} />
                {sendErr ? <Txt size={13} color={c.danger} style={{ textAlign: "center" }}>{sendErr}</Txt> : null}
                <Btn kind="outlineDanger" label={t("ckDecline")} onPress={() => open("decline")} />
              </View>
            ) : null}

            <History events={r.events} />
          </ScrollView>
        </View>
      )}
      <AskSheet
        visible={ask === "received"}
        icon="wallet"
        figure={rs(r?.advance)}
        title={t("ckConfirmTitle")}
        message={t("ckConfirmBody")}
        yesLabel={t("ckConfirmYes")}
        noLabel={t("ckNotYet")}
        busy={asking}
        error={askErr}
        onYes={answer}
        onClose={() => setAsk(null)}
      />
      <AskSheet
        visible={ask === "missing"}
        tone="danger"
        icon="x"
        title={t("ckMissingTitle")}
        message={t("ckMissingBody")}
        yesLabel={t("ckMissingYes")}
        noLabel={t("ckGoBack")}
        busy={asking}
        error={askErr}
        onYes={answer}
        onClose={() => setAsk(null)}
      />
      <AskSheet
        visible={ask === "reject"}
        tone="danger"
        icon="x"
        title={t("ckRejectTitle")}
        message={t("ckRejectBody")}
        yesLabel={t("ckRejectYes")}
        noLabel={t("ckGoBack")}
        busy={asking}
        error={askErr}
        onYes={answer}
        onClose={() => setAsk(null)}
      />
      <AskSheet
        visible={ask === "decline"}
        tone="danger"
        icon="x"
        title={t("ckDeclineTitle")}
        message={t("ckDeclineBody")}
        yesLabel={t("ckDeclineYes")}
        noLabel={t("ckGoBack")}
        busy={asking}
        error={askErr}
        onYes={answer}
        onClose={() => setAsk(null)}
      />
    </View>
  );
}

function Row({ label, value, strong, good }: { label: string; value: string; strong?: boolean; good?: boolean }) {
  const c = useC();
  return (
    <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
      <Txt size={14} muted style={{ width: 118 }}>{label}</Txt>
      <Txt bold size={strong ? 16 : 15} color={good ? c.success : c.ink} style={{ flex: 1 }}>{value}</Txt>
    </View>
  );
}

function History({ events }: { events: CakeEvent[] }) {
  const c = useC();
  const t = useT();
  return (
    <View style={{ padding: 14, gap: 10, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
      <Txt bold size={16}>{t("ckHistory")}</Txt>
      {events.map((e, i) => (
        <View key={e.id} style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ width: 10, height: 10, borderRadius: 5, marginTop: 6, backgroundColor: i === events.length - 1 ? c.primary : c.border }} />
          <View style={{ flex: 1 }}>
            <Txt bold size={14}>{EVENT_KEY[e.kind] ? t(EVENT_KEY[e.kind]) : e.kind}</Txt>
            {e.kind === "quoted" && e.data?.price ? <Txt size={13} muted>{t("ckEQuoteLine").replace("{p}", rs(Number(e.data.price))).replace("{a}", rs(Number(e.data.advance ?? 0)))}</Txt> : null}
            {e.note ? <Txt size={13} muted>{e.note}</Txt> : null}
            <Txt size={12} muted>{stamp(e.created_at)}</Txt>
          </View>
        </View>
      ))}
    </View>
  );
}

/** For the Orders tab of a bakery: the way in, with how many need an answer. Nothing for other shops. */
export function CakeInboxLink() {
  const c = useC();
  const t = useT();
  const router = useRouter();
  const isBakery = useDealerMe().data?.store_type === "bakery";
  const settings = useCakeSettings(isBakery);
  const list = useCakeRequests(isBakery);
  if (!isBakery) return null;
  const todo = list.data?.todo ?? 0;
  return (
    <Pressable onPress={() => router.push("/cake")} accessibilityRole="button" style={{ marginHorizontal: 16, marginTop: 10, padding: 12, borderRadius: 18, flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: todo ? c.warningBg : c.surface, borderWidth: 1, borderColor: todo ? c.warning : c.border }}>
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
        <Icon name="camera" color={todo ? c.warning : c.primary} size={20} />
      </View>
      <View style={{ flex: 1 }}>
        <Txt bold size={15}>{t("ckTitle")}</Txt>
        <Txt size={13} muted numberOfLines={1}>{settings.data?.customCakes ? t("ckSub") : t("ckOnHint")}</Txt>
      </View>
      {todo ? (
        <View style={{ paddingHorizontal: 10, minHeight: 26, borderRadius: 13, backgroundColor: c.warning, justifyContent: "center" }}>
          <Txt bold size={12} color="#FFFFFF">{t("ckTodo").replace("{v}", String(todo))}</Txt>
        </View>
      ) : null}
      <Icon name="chevronRight" color={c.muted} size={18} />
    </Pressable>
  );
}

/**
 * Bakery Home: custom cake requests apart from the normal orders, since they are talked over first.
 * The one that most needs the shop (a new request to price, or an advance to check) is shown with its
 * design photo and what to do; the others are counted. Nothing when there is no open request.
 */
export function CakeHomeCard() {
  const c = useC();
  const t = useT();
  const router = useRouter();
  const isBakery = useDealerMe().data?.store_type === "bakery";
  const list = useCakeRequests(isBakery);
  if (!isBakery) return null;
  const open = (list.data?.requests ?? []).filter((r) => r.status === "sent" || r.status === "paid" || r.status === "quoted" || r.status === "accepted");
  if (!open.length) return null;
  const rank = (st: CakeState) => (st === "paid" ? 0 : st === "sent" ? 1 : st === "accepted" ? 2 : 3);
  const top = [...open].sort((a, b) => rank(a.status) - rank(b.status))[0];
  const todo = list.data?.todo ?? 0;
  const urgent = top.status === "sent" || top.status === "paid";
  const action: TKey = top.status === "paid" ? "ckHomeCheck" : top.status === "sent" ? (top.taken === false ? "ckHomeTake" : "ckHomeReply") : top.status === "accepted" ? "ckHomeWaitPay" : "ckHomeWaitYes";
  const more = open.length - 1;
  return (
    <Pressable onPress={() => router.push(`/cake/${top.id}`)} accessibilityRole="button" style={({ pressed }) => ({ borderRadius: 22, overflow: "hidden", borderWidth: 1.5, borderColor: urgent ? "#E8A0B4" : c.border, backgroundColor: "#FFF4F6", opacity: pressed ? 0.94 : 1 })}>
      {/* the heading: what this is, apart from orders */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 10, backgroundColor: "#FCE4EA" }}>
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
          <Txt size={18}>🎂</Txt>
        </View>
        <View style={{ flex: 1 }}>
          <Txt bold size={15} color="#8A2E4A">{t("ckTitle")}</Txt>
          <Txt size={12} color="#A0566E">{t("ckHomeSub")}</Txt>
        </View>
        {todo ? (
          <View style={{ paddingHorizontal: 10, minHeight: 24, borderRadius: 12, backgroundColor: "#C2416A", justifyContent: "center" }}>
            <Txt bold size={12} color="#FFFFFF">{t("ckTodo").replace("{v}", String(todo))}</Txt>
          </View>
        ) : null}
      </View>
      {/* the one that needs the shop most */}
      <View style={{ flexDirection: "row", gap: 12, padding: 12 }}>
        <View style={{ width: 70, height: 70, borderRadius: 14, backgroundColor: "#FCE4EA", overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
          {top.photo ? <Image source={{ uri: top.photo }} resizeMode="cover" style={{ width: "100%", height: "100%" }} /> : <Txt size={28}>🎂</Txt>}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt bold size={15} numberOfLines={1}>{top.flavour} · {top.weightKg} kg</Txt>
          <Txt size={13} muted numberOfLines={1}>{top.customerName} · {top.displayId}</Txt>
          <Txt size={13} muted numberOfLines={1}>{when(top.deliver ?? top.need)}</Txt>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, minHeight: 30, borderRadius: 15, backgroundColor: urgent ? "#C2416A" : "#FFFFFF", borderWidth: urgent ? 0 : 1, borderColor: "#E8A0B4" }}>
              <Txt bold size={13} color={urgent ? "#FFFFFF" : "#8A2E4A"}>{t(action)}</Txt>
              {urgent ? <Icon name="chevronRight" color="#FFFFFF" size={15} strokeWidth={2.6} /> : null}
            </View>
          </View>
        </View>
      </View>
      {more > 0 ? (
        <Pressable onPress={() => router.push("/cake")} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: "#F6D3DD" }}>
          <Txt bold size={13} color="#8A2E4A" style={{ flex: 1 }}>{t("ckHomeMore").replace("{v}", String(more))}</Txt>
          <Icon name="chevronRight" color="#8A2E4A" size={16} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}
