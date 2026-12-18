import { replyKey, useCakeSeen } from "@/store/cakeSeen";
import { useEffect, useState } from "react";
import { Linking, Pressable, ScrollView, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { CakePhoto, CakePhotoSheet, cakeLook, kilo, rupee, useWhen } from "@/components/CakeBits";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { Icon } from "@/components/Icon";
import { ErrorState, ListSkeleton } from "@/components/States";
import { upiLink, useCakeActions, useCakeRequest, type CakeRequest } from "@/hooks/useCake";
import { useKeyboardHeight } from "@/hooks/useKeyboard";
import { useT, type TKey } from "@/i18n";
import { dateTime } from "@/lib/format";
import { Accent, radius, useTheme } from "@/theme";

/**
 * One custom cake request: where it stands, what to do next (agree, ask for a
 * change, pay the advance and attach the screenshot), the bakery's reply and
 * the cake that was asked for.
 */
/** In bakery's own colours, like the rest of the bakery pages. */
export default function CakeRequestScreen() {
  return (
    <Accent value="bakery">
      <CakeRequestScreenBody />
    </Accent>
  );
}

function CakeRequestScreenBody() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const keys = useKeyboardHeight();
  const when = useWhen();
  const q = useCakeRequest(id);
  const act = useCakeActions(id);
  const [changing, setChanging] = useState(false);
  const [changeNote, setChangeNote] = useState("");
  const [shot, setShot] = useState<{ base64: string; uri: string } | null>(null);
  const [noApp, setNoApp] = useState(false);
  const r = q.data;
  // Opening the request is reading the bakery's reply: it is no longer "new".
  const markSeen = useCakeSeen((x) => x.mark);
  useEffect(() => {
    if (r) markSeen(r.id, replyKey(r));
  }, [r?.id, r?.status, r?.price, r?.advance, r?.deliver?.startsAt]);

  // What went wrong is shown on the page itself, and questions are asked in the app's own sheets.
  const [err, setErr] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const fail = (e: unknown) => setErr((e as Error).message === "timeout" ? t("retry") : (e as Error).message);
  const card = { borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, padding: 14, gap: 10 };

  async function cancel() {
    setErr(null);
    try {
      await act.cancel.mutateAsync();
    } catch (e) {
      fail(e);
    }
    setCancelling(false);
  }
  async function sendChange() {
    if (changeNote.trim().length < 3) return;
    try {
      await act.change.mutateAsync({ note: changeNote.trim() });
      setChanging(false);
      setChangeNote("");
    } catch (e) {
      fail(e);
    }
  }
  async function pay(link: string) {
    setNoApp(false);
    try {
      await Linking.openURL(link);
    } catch {
      setNoApp(true);
    }
  }
  async function sendProof() {
    if (!shot) return;
    try {
      await act.advance.mutateAsync(shot.base64);
      setShot(null);
    } catch (e) {
      fail(e);
    }
  }

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 10 }}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="back" color={c.ink} size={20} />
        </Pressable>
        <AppText variant="title" style={{ flex: 1 }}>{t("ck_newTitle")}</AppText>
        {r ? <AppText variant="caption" muted>{r.displayId}</AppText> : null}
      </View>

      {q.isLoading ? (
        <View style={{ padding: 16 }}><ListSkeleton rows={3} height={120} /></View>
      ) : !r ? (
        <View style={{ padding: 16 }}><ErrorState onRetry={() => q.refetch()} /></View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, gap: 14, paddingBottom: 28 + insets.bottom + keys }} keyboardShouldPersistTaps="handled">
          <Banner r={r} />
          {err ? (
            <View style={{ borderRadius: 14, backgroundColor: c.warningBg, padding: 12 }}>
              <AppText variant="bodyBold" color={c.warningText} style={{ fontSize: 13 }}>{err}</AppText>
            </View>
          ) : null}

          {/* The bakery's reply: what it costs, what is paid now and what at the door, and when it comes */}
          {r.price != null && r.status !== "sent" ? (
            <View style={card}>
              <AppText variant="subtitle">{t("ck_reply")}</AppText>
              <View style={{ gap: 6 }}>
                <Line label={t("ck_cakePrice")} value={rupee(r.price)} />
                <Line label={t("deliveryFee")} value={r.deliveryFee ? rupee(r.deliveryFee) : t("free")} good={!r.deliveryFee} />
                <View style={{ height: 1, backgroundColor: c.border, marginVertical: 2 }} />
                <Line label={t("ck_total")} value={rupee(r.total)} strong />
              </View>
              {r.advance ? (
                <View style={{ borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint, padding: 12, gap: 6 }}>
                  <Line label={t("ck_advanceNow")} value={rupee(r.advance)} strong />
                  <Line label={t("ck_atDoor")} value={rupee(r.balance)} />
                </View>
              ) : null}
              <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
                <Icon name="truck" color={r.deliver ? c.warningText : c.successText} size={17} />
                <View style={{ flex: 1 }}>
                  <AppText variant="caption" muted>{t("ck_canDeliver")}</AppText>
                  <AppText variant="bodyBold" style={{ fontSize: 14.5 }}>{when(r.deliver ?? r.need)}</AppText>
                  {r.deliver ? <AppText variant="caption" color={c.warningText}>{t("ck_timeChanged")} ({when(r.need)})</AppText> : null}
                </View>
              </View>
              {r.shopNote ? (
                <View style={{ borderRadius: 14, backgroundColor: c.surface2, padding: 12, gap: 2 }}>
                  <AppText variant="caption" muted>{t("ck_shopSays")}</AppText>
                  <AppText variant="body" style={{ lineHeight: 20 }}>{r.shopNote}</AppText>
                </View>
              ) : null}

              {r.status === "quoted" && !changing ? (
                <View style={{ gap: 8, marginTop: 2 }}>
                  <Button label={t(r.advance ? "ck_agree" : "ck_agreeNoAdv")} loading={act.accept.isPending} onPress={() => act.accept.mutateAsync().catch(fail)} />
                  {r.roundsLeft > 0 ? <Button label={t("ck_askChange")} variant="outline" size="sm" onPress={() => setChanging(true)} /> : null}
                </View>
              ) : null}
            </View>
          ) : null}

          {/* Ask for a change */}
          {changing && (r.status === "quoted" || r.status === "accepted") ? (
            <View style={card}>
              <AppText variant="subtitle">{t("ck_askChange")}</AppText>
              <TextInput value={changeNote} onChangeText={setChangeNote} multiline autoFocus maxLength={500} placeholder={t("ck_changeHint")} placeholderTextColor={c.muted} style={{ minHeight: 84, textAlignVertical: "top", backgroundColor: c.ground, borderRadius: radius.input, borderWidth: 1, borderColor: c.border, padding: 12, color: c.ink, fontSize: 15 }} />
              <AppText variant="caption" muted>{t("ck_changesLeft", { n: r.roundsLeft })}</AppText>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button label={t("cancel")} variant="outline" size="sm" style={{ flex: 1 }} onPress={() => setChanging(false)} />
                <Button label={t("ck_sendChange")} size="sm" style={{ flex: 1.4 }} loading={act.change.isPending} disabled={changeNote.trim().length < 3} onPress={sendChange} />
              </View>
            </View>
          ) : null}

          {/* Pay the advance to the bakery's UPI, then attach the screenshot */}
          {r.status === "accepted" && r.advance ? (
            <View style={[card, { borderColor: c.primary, borderWidth: 1.5 }]}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <AppText variant="subtitle" style={{ flex: 1 }}>{t("ck_payTitle")}</AppText>
                <AppText variant="title" color={c.price}>{rupee(r.advance)}</AppText>
              </View>
              {r.advanceProblem ? (
                <View style={{ borderRadius: 14, backgroundColor: c.warningBg, padding: 12, gap: 2 }}>
                  <AppText variant="bodyBold" color={c.warningText} style={{ fontSize: 13 }}>{t("ck_problem")}</AppText>
                  <AppText variant="caption" color={c.warningText} style={{ lineHeight: 17 }}>{r.advanceProblem}</AppText>
                </View>
              ) : null}
              <View style={{ borderRadius: 14, backgroundColor: c.surface2, padding: 12, gap: 6 }}>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <AppText variant="caption" muted style={{ width: 62 }}>{t("ck_payTo")}</AppText>
                  <AppText variant="bodyBold" style={{ flex: 1, fontSize: 14 }}>{r.shop.upiName ?? r.shop.name}</AppText>
                </View>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <AppText variant="caption" muted style={{ width: 62 }}>{t("ck_upiId")}</AppText>
                  <AppText variant="bodyBold" selectable style={{ flex: 1, fontSize: 15 }}>{r.shop.upiId}</AppText>
                </View>
              </View>
              {upiLink(r) ? <Button label={t("ck_payApp", { amt: rupee(r.advance) })} onPress={() => pay(upiLink(r)!)} /> : null}
              <AppText variant="caption" color={noApp ? c.warningText : c.muted} style={{ lineHeight: 17 }}>{noApp ? t("ck_noUpiApp") : t("ck_payManual", { amt: rupee(r.advance) })}</AppText>

              <View style={{ height: 1, backgroundColor: c.border }} />
              <AppText variant="subtitle">{t("ck_attach")}</AppText>
              {shot ? (
                <View style={{ gap: 10 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <Image source={{ uri: shot.uri }} style={{ width: 84, height: 120, borderRadius: 12, backgroundColor: c.surface2 }} contentFit="cover" />
                    <Button label={t("ck_changeShot")} variant="outline" size="sm" onPress={() => setPicking(true)} />
                  </View>
                  <Button label={t("ck_sendProof")} loading={act.advance.isPending} onPress={sendProof} />
                </View>
              ) : (
                <Pressable onPress={() => setPicking(true)} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 14, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.primary, backgroundColor: c.tintSoft, padding: 14 }}>
                  <Icon name="camera" color={c.primary} size={22} />
                  <AppText variant="caption" style={{ flex: 1, lineHeight: 17 }}>{t("ck_attachHint")}</AppText>
                </Pressable>
              )}
              <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t("ck_refundRule")}</AppText>
              {!changing && r.roundsLeft > 0 ? (
                <Pressable onPress={() => setChanging(true)} hitSlop={8} style={{ alignSelf: "center", paddingVertical: 4 }}>
                  <AppText variant="label" color={c.primary}>{t("ck_askChange")}</AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {r.status === "paid" && r.advanceProof ? (
            <View style={[card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
              <CakePhoto uri={r.advanceProof} size={64} radius={12} />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="bodyBold">{t("ck_e_advance_sent")}</AppText>
                <AppText variant="caption" muted>{rupee(r.advance)} · {r.shop.name}</AppText>
              </View>
            </View>
          ) : null}

          {r.status === "confirmed" && r.order ? <Button label={`${t("ck_trackOrder")} · ${r.order.displayId}`} onPress={() => router.push(`/order/${r.order!.id}`)} /> : null}
          {r.canReroute ? (
            <View style={{ gap: 6 }}>
              <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t("ck_rerouteSub")}</AppText>
              <Button label={t("ck_reroute")} loading={act.reroute.isPending} onPress={() => act.reroute.mutateAsync().catch((e) => setErr((e as Error).message))} />
            </View>
          ) : null}
          {["declined", "cancelled", "expired"].includes(r.status) ? <Button label={t("ck_newAgain")} variant="outline" onPress={() => router.replace("/bakery/custom/new")} /> : null}

          {/* What was asked for */}
          <View style={card}>
            <AppText variant="subtitle">{t("ck_yourCake")}</AppText>
            <View style={{ flexDirection: "row", gap: 10 }}>
              {r.photos.map((p) => <CakePhoto key={p} uri={p} size={104} />)}
            </View>
            <AppText variant="bodyBold" style={{ fontSize: 15 }}>{r.flavour} · {kilo(r.weightKg)} · {t(r.eggChoice === "eggless" ? "bk_eggless" : "ck_egg")}{r.shape ? ` · ${r.shape}` : ""}</AppText>
            {r.cakeMessage ? <Fact label={t("bk_messageOnCake")} value={`“${r.cakeMessage}”`} /> : null}
            {r.note ? <Fact label={t("ck_note")} value={r.note} /> : null}
            <Fact label={t("ck_needed")} value={when(r.need)} />
            <Fact label={t("ck_bakery")} value={r.shop.name} />
            {r.changeNote && r.status === "sent" ? <Fact label={t("ck_youAsked")} value={r.changeNote} /> : null}
          </View>

          {/* What happened, newest last */}
          <View style={card}>
            <AppText variant="subtitle">{t("ck_history")}</AppText>
            {r.events.map((e, i) => (
              <View key={e.id} style={{ flexDirection: "row", gap: 10 }}>
                <View style={{ alignItems: "center", width: 14 }}>
                  <View style={{ width: 10, height: 10, borderRadius: 5, marginTop: 5, backgroundColor: i === r.events.length - 1 ? c.primary : c.border }} />
                  {i < r.events.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: c.border, marginTop: 2 }} /> : null}
                </View>
                <View style={{ flex: 1, paddingBottom: 8 }}>
                  <AppText variant="bodyBold" style={{ fontSize: 13.5 }}>{t(`ck_e_${e.kind}` as TKey) || e.kind}</AppText>
                  {e.kind === "quoted" && e.data?.price ? <AppText variant="caption" muted>{rupee(Number(e.data.price))}{e.data.advance ? ` · ${t("ck_advanceNow")}: ${rupee(Number(e.data.advance))}` : ""}</AppText> : null}
                  {e.note ? <AppText variant="caption" muted style={{ lineHeight: 17 }}>{e.note}</AppText> : null}
                  <AppText variant="caption" muted style={{ fontSize: 11 }}>{dateTime(e.created_at)}</AppText>
                </View>
              </View>
            ))}
          </View>

          {["sent", "quoted", "accepted"].includes(r.status) ? (
            <Pressable onPress={() => setCancelling(true)} hitSlop={8} disabled={act.cancel.isPending} style={{ alignSelf: "center", paddingVertical: 6 }}>
              <AppText variant="label" color={c.danger}>{t("ck_cancel")}</AppText>
            </Pressable>
          ) : null}
        </ScrollView>
      )}
      <CakePhotoSheet visible={picking} title={t("ck_shotTitle")} onPicked={setShot} onClose={() => setPicking(false)} />
      <ConfirmSheet
        visible={cancelling}
        title={t("ck_cancelAsk")}
        message={t("ck_cancelBody")}
        confirmLabel={t("ck_cancelYes")}
        cancelLabel={t("ck_cancelNo")}
        icon="close"
        busy={act.cancel.isPending}
        onConfirm={cancel}
        onClose={() => setCancelling(false)}
      />
    </SafeAreaView>
  );
}

/** Where the request stands, in one coloured card. */
function Banner({ r }: { r: CakeRequest }) {
  const { c } = useTheme();
  const t = useT();
  const look = cakeLook(c, r.status);
  const sub =
    r.status === "sent" && r.taken === false ? t(r.route === "priority" ? "ck_s_findingSub" : "ck_s_askingSub", { shop: r.shop.name })
    : r.status === "sent" ? t("ck_s_sentSub", { shop: r.shop.name })
    : r.status === "quoted" ? t("ck_s_quotedSub")
    : r.status === "accepted" ? t("ck_s_acceptedSub", { amt: rupee(r.advance) })
    : r.status === "paid" ? t("ck_s_paidSub")
    : r.status === "confirmed" ? t("ck_s_confirmedSub")
    : r.status === "declined" ? [r.closedReason && r.closedReason !== "declined" ? `“${r.closedReason}”` : null, t("ck_s_declinedSub")].filter(Boolean).join(" ")
    : r.status === "expired" ? t(r.closedReason === "no_reply" ? "ck_s_noReply" : "ck_s_tooLate")
    : r.closedReason?.startsWith("support: ") ? r.closedReason.slice(9) : "";
  return (
    <View style={{ borderRadius: 20, backgroundColor: look.bg, padding: 14, flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
        <Icon name={look.icon} color={look.fg} size={18} strokeWidth={2.4} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="subtitle" color={look.fg} style={{ lineHeight: 21 }}>{t(`ck_s_${r.status}` as TKey)}</AppText>
        {sub ? <AppText variant="caption" color={look.fg} style={{ lineHeight: 17 }}>{sub}</AppText> : null}
      </View>
    </View>
  );
}

function Line({ label, value, strong, good }: { label: string; value: string; strong?: boolean; good?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <AppText variant={strong ? "bodyBold" : "body"} style={{ flex: 1, fontSize: strong ? 14.5 : 13.5 }}>{label}</AppText>
      <AppText variant="bodyBold" color={good ? c.successText : strong ? c.price : c.ink} style={{ fontSize: strong ? 16 : 14 }}>{value}</AppText>
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 1 }}>
      <AppText variant="caption" muted>{label}</AppText>
      <AppText variant="body" style={{ lineHeight: 20 }}>{value}</AppText>
    </View>
  );
}
