import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Circle, Defs, Ellipse, LinearGradient as Shade, Path, Rect, Stop } from "react-native-svg";
import { AppText } from "./AppText";
import { CakeChip, NewReply, kilo, rupee } from "./CakeBits";
import { Icon } from "./Icon";
import { useCakeShops, useMyCakeRequests, type CakeCard } from "@/hooks/useCake";
import { useT, type TKey } from "@/i18n";
import { isNewReply, useCakeSeen } from "@/store/cakeSeen";
import { useTheme } from "@/theme";

/** The questions the helper answers. Custom cakes only: nothing is typed, a question is tapped. */
const ASKS = [
  { q: "ck_botHow", a: null },
  { q: "ck_botPay", a: "ck_botPayA" },
  { q: "ck_botChange", a: "ck_botChangeA" },
] as const satisfies readonly { q: TKey; a: TKey | null }[];

/**
 * The baker bot: a small robot in a baker's hat with a cherry on top, in the bakery's browns.
 * `bubble` puts it inside a speech bubble (the floating button); without it, just the bot (the chat's header).
 */
export function BakerBot({ size = 64, bubble = false }: { size?: number; bubble?: boolean }) {
  return (
    <Svg width={size} height={(size * 70) / 64} viewBox="0 0 64 70">
      <Defs>
        <Shade id="botBubble" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#D19259" />
          <Stop offset="1" stopColor="#9C5626" />
        </Shade>
      </Defs>
      {bubble ? (
        <>
          <Ellipse cx="32" cy="66.5" rx="17" ry="2.6" fill="#000000" opacity={0.14} />
          <Path d="M16 50 C15.5 56.5 13 61 10 63.6 C8.9 64.6 9.6 66 11 65.8 C16 65.1 21 63 25.5 59.5 Z" fill="#9C5626" stroke="#9C5626" strokeWidth={1.6} strokeLinejoin="round" />
          <Circle cx="32" cy="38" r="25" fill="url(#botBubble)" />
          <Circle cx="22" cy="24" r="12" fill="#FFFFFF" opacity={0.1} />
        </>
      ) : null}
      {/* Baker's hat, and the cherry that is its antenna */}
      <Circle cx="32" cy="6.5" r="3" fill="#E4461F" />
      <Circle cx="31" cy="5.5" r="0.9" fill="#FFFFFF" opacity={0.85} />
      <Circle cx="25" cy="19" r="6" fill="#FFFFFF" stroke="#E6D3BF" strokeWidth={0.8} />
      <Circle cx="39" cy="19" r="6" fill="#FFFFFF" stroke="#E6D3BF" strokeWidth={0.8} />
      <Circle cx="32" cy="15.5" r="7.5" fill="#FFFFFF" stroke="#E6D3BF" strokeWidth={0.8} />
      <Rect x="22" y="20" width="20" height="10" rx="2.5" fill="#FFFFFF" />
      <Path d="M22.4 27.500 H41.6" stroke="#E6D3BF" strokeWidth={0.8} />
      {/* Head, with pink ear pieces */}
      <Rect x="12.5" y="36" width="6" height="10" rx="3" fill="#F2A2B4" />
      <Rect x="45.5" y="36" width="6" height="10" rx="3" fill="#F2A2B4" />
      <Rect x="16" y="28.5" width="32" height="24.5" rx="11" fill="#FFF6EA" stroke={bubble ? "none" : "#E6D3BF"} strokeWidth={0.8} />
      {/* Visor and eyes */}
      <Rect x="20.5" y="33" width="23" height="10.5" rx="5.25" fill="#4A2A16" />
      <Circle cx="27" cy="38.25" r="2.7" fill="#FFD48A" />
      <Circle cx="37" cy="38.25" r="2.7" fill="#FFD48A" />
      <Circle cx="27.9" cy="37.3" r="0.9" fill="#FFFFFF" />
      <Circle cx="37.9" cy="37.3" r="0.9" fill="#FFFFFF" />
      {/* Smile and cheeks */}
      <Path d="M28 46.8 Q32 50 36 46.8" stroke="#4A2A16" strokeWidth={1.8} strokeLinecap="round" fill="none" />
      <Circle cx="22.5" cy="47" r="1.7" fill="#F2A2B4" opacity={0.8} />
      <Circle cx="41.5" cy="47" r="1.7" fill="#F2A2B4" opacity={0.8} />
    </Svg>
  );
}

/** Requests still going on: the ones worth showing in the chat. */
const LIVE = ["sent", "quoted", "accepted", "paid"];

/**
 * The cake helper: a round button that floats over the Bakery home. A bakery's reply
 * shows on it at once (a red count and a short line beside it), wherever the page is
 * scrolled. Tapping opens a small chat about custom cakes: the customer's requests
 * with the reply on top, the way to ask for a cake, and a few questions with answers.
 */
export function CakeHelper({ addressId, bottom }: { addressId?: string | null; bottom: number }) {
  const { c, tone } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const shops = useCakeShops(addressId);
  const mine = useMyCakeRequests(!!addressId);
  const seen = useCakeSeen((x) => x.seen);
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState<number[]>([]);
  const talk = useRef<ScrollView>(null);
  const pulse = useRef(new Animated.Value(0)).current;
  // The bot bobs a little, so it reads as alive and is noticed.
  const bob = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(bob, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(bob, { toValue: 0, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, []);

  const list = mine.data ?? [];
  const offered = (shops.data ?? []).length > 0;
  const fresh = list.filter((r) => isNewReply(r, seen));
  const news = fresh.length;
  // The reply first, then what is still going on; a short list, the rest is behind "My cake requests".
  const shown: CakeCard[] = [...fresh, ...list.filter((r) => !fresh.includes(r) && LIVE.includes(r.status))].slice(0, 4);

  useEffect(() => {
    if (!news) return pulse.setValue(0);
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 900, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 0, useNativeDriver: true }),
      Animated.delay(500),
    ]));
    loop.start();
    return () => loop.stop();
  }, [news]);
  useEffect(() => { if (open) setAsked([]); }, [open]);
  // A cake already on its way: no "want a cake?", but a nudge to finish it (agree, pay the advance) or a word that it is in hand.
  const needsYou = list.find((r) => r.status === "quoted" || r.status === "accepted");
  const inHand = list.some((r) => r.status === "sent" || r.status === "paid");
  const nudge: TKey = needsYou ? (needsYou.status === "quoted" ? "ck_botNudgeAgree" : "ck_botNudgePay") : inHand ? "ck_botNudgeWait" : offered ? "ck_botAsk" : "ck_none";

  if (!offered && list.length === 0) return null;

  const go = (path: string) => { setOpen(false); router.push(path as never); };
  const bot = { alignSelf: "flex-start" as const, maxWidth: "86%" as const, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 18, borderTopLeftRadius: 6, paddingHorizontal: 12, paddingVertical: 9 };
  const me = { alignSelf: "flex-end" as const, maxWidth: "86%" as const, backgroundColor: c.primary, borderRadius: 18, borderTopRightRadius: 6, paddingHorizontal: 12, paddingVertical: 9 };
  const chip = { height: 38, paddingHorizontal: 14, borderRadius: 19, borderWidth: 1.5, borderColor: c.primary, backgroundColor: c.surface, alignItems: "center" as const, justifyContent: "center" as const };

  return (
    <>
      <View pointerEvents="box-none" style={{ position: "absolute", right: 16, bottom, flexDirection: "row", alignItems: "center", gap: 8 }}>
        {news > 0 ? (
          <Pressable onPress={() => setOpen(true)} accessibilityRole="button" style={{ maxWidth: 220, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderBottomRightRadius: 5, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, shadowColor: "#000", shadowOpacity: 0.16, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 5 }}>
            <AppText variant="bodyBold" numberOfLines={2} style={{ fontSize: 12.5, lineHeight: 16 }}>{t("ck_botReplied")}</AppText>
          </Pressable>
        ) : null}
        <View>
          {news > 0 ? (
            <Animated.View pointerEvents="none" style={{ position: "absolute", left: 9, top: 17, width: 50, height: 50, borderRadius: 25, backgroundColor: "#E4461F", opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }] }} />
          ) : null}
          <Pressable onPress={() => setOpen(true)} hitSlop={6} accessibilityRole="button" accessibilityLabel={t("ck_bot")} style={({ pressed }) => ({ opacity: pressed ? 0.88 : 1 })}>
            <Animated.View style={{ transform: [{ translateY: bob.interpolate({ inputRange: [0, 1], outputRange: [0, -3] }) }] }}>
              <BakerBot size={68} bubble />
            </Animated.View>
          </Pressable>
          {news > 0 ? (
            <View pointerEvents="none" style={{ position: "absolute", right: -2, top: 8, minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 5, backgroundColor: "#E4461F", borderWidth: 2, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
              <AppText variant="label" color="#FFFFFF" style={{ fontSize: 11 }}>{news}</AppText>
            </View>
          ) : null}
        </View>
      </View>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: tone.scrim }} accessibilityLabel={t("close")} />
        <View style={{ height: "74%", marginTop: -28, backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: "hidden" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: c.border, backgroundColor: c.surface }}>
            {/* The bot on the bakery brown, as on the floating button: its cream face and white hat stand out */}
            <View style={{ width: 46, height: 46, borderRadius: 23, overflow: "hidden", alignItems: "center", justifyContent: "flex-end" }}>
              <LinearGradient colors={["#D19259", "#9C5626"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
              <BakerBot size={38} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText variant="subtitle">{t("ck_bot")}</AppText>
              <AppText variant="caption" muted numberOfLines={1}>{t("ck_botSub")}</AppText>
            </View>
            <Pressable onPress={() => setOpen(false)} hitSlop={10} accessibilityRole="button" accessibilityLabel={t("close")}>
              <Icon name="close" color={c.ink} size={18} />
            </Pressable>
          </View>

          <ScrollView ref={talk} onContentSizeChange={() => asked.length && talk.current?.scrollToEnd({ animated: true })} contentContainerStyle={{ padding: 14, gap: 10 }}>
            <View style={bot}><AppText variant="body" style={{ fontSize: 14 }}>{t("ck_botHi")}</AppText></View>
            {shown.length > 0 ? <View style={bot}><AppText variant="body" style={{ fontSize: 14 }}>{t(news > 0 ? "ck_botRepliedHere" : "ck_botYours")}</AppText></View> : null}
            {shown.map((r) => {
              const isNew = fresh.includes(r);
              return (
                <Pressable key={r.id} onPress={() => go(`/bakery/custom/${r.id}`)} accessibilityRole="button" style={[bot, { gap: 6, width: "86%", borderColor: isNew ? "#E4461F" : c.border, borderWidth: isNew ? 1.5 : 1 }]}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <AppText variant="bodyBold" numberOfLines={1} style={{ flex: 1, fontSize: 14 }}>{r.flavour} · {kilo(r.weightKg)}</AppText>
                    {r.price != null ? <AppText variant="bodyBold" color={c.price} style={{ fontSize: 14 }}>{rupee(r.price)}</AppText> : null}
                  </View>
                  <AppText variant="caption" muted numberOfLines={1}>{r.shopName} · {r.displayId}</AppText>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <CakeChip status={r.status} />
                    {isNew ? <NewReply /> : null}
                  </View>
                  <View style={{ alignSelf: "flex-start", marginTop: 2, height: 32, paddingHorizontal: 14, borderRadius: 16, backgroundColor: c.primary, flexDirection: "row", alignItems: "center", gap: 3 }}>
                    <AppText variant="label" color={c.onPrimary} style={{ fontSize: 12.5 }}>{t(isNew ? "ck_botSeeReply" : "ck_botOpen")}</AppText>
                    <Icon name="chevronRight" color={c.onPrimary} size={13} strokeWidth={2.6} />
                  </View>
                </Pressable>
              );
            })}
            <View style={bot}><AppText variant="body" style={{ fontSize: 14, lineHeight: 20 }}>{t(nudge)}</AppText></View>
            {asked.map((i, n) => {
              const ask = ASKS[i];
              return (
                <View key={n} style={{ gap: 10 }}>
                  <View style={me}><AppText variant="body" color={c.onPrimary} style={{ fontSize: 14 }}>{t(ask.q)}</AppText></View>
                  <View style={bot}>
                    <AppText variant="body" style={{ fontSize: 14, lineHeight: 20 }}>
                      {ask.a ? t(ask.a) : (["ck_step1", "ck_step2", "ck_step3"] as TKey[]).map((k, j) => `${j + 1}. ${t(k)}`).join("\n")}
                    </AppText>
                  </View>
                </View>
              );
            })}
          </ScrollView>

          {/* What can be said next: tapped, never typed */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 12 + insets.bottom, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.surface }}>
            {offered ? (
              <Pressable onPress={() => go("/bakery/custom/new")} accessibilityRole="button" style={needsYou ? chip : [chip, { backgroundColor: c.primary }]}>
                <AppText variant="bodyBold" color={needsYou ? c.primary : c.onPrimary} style={{ fontSize: 13 }}>{t(needsYou || inHand ? "ck_botAnother" : "ck_botYes")}</AppText>
              </Pressable>
            ) : null}
            {list.length > 0 ? (
              <Pressable onPress={() => go("/bakery/custom")} accessibilityRole="button" style={chip}>
                <AppText variant="bodyBold" color={c.primary} style={{ fontSize: 13 }}>{t("ck_myRequests")}</AppText>
              </Pressable>
            ) : null}
            {ASKS.map((a, i) => (
              <Pressable key={a.q} onPress={() => setAsked((all) => [...all, i])} accessibilityRole="button" style={chip}>
                <AppText variant="bodyBold" color={c.primary} style={{ fontSize: 13 }}>{t(a.q)}</AppText>
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </>
  );
}
