import { useMemo, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CAKE_WEIGHTS } from "@thanjozmart/shared";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { CakePhotoSheet, CakeTimes, kilo } from "@/components/CakeBits";
import { Icon } from "@/components/Icon";
import { ErrorState, ListSkeleton } from "@/components/States";
import { useBakeryTags, type BakerySlot } from "@/hooks/useBakery";
import { useCakeActions, useCakeShops, useCakeTimes } from "@/hooks/useCake";
import { useKeyboardHeight } from "@/hooks/useKeyboard";
import { useSelectedAddress } from "@/hooks/useOrders";
import { useLocalName, useT, type TKey } from "@/i18n";
import { Accent, radius, useTheme } from "@/theme";

const SHAPES = [
  { key: "ck_shapeAny", value: null },
  { key: "ck_round", value: "Round" },
  { key: "ck_square", value: "Square" },
  { key: "ck_heart", value: "Heart" },
] as const;
type Shot = { base64: string; uri: string };

/**
 * Ask a bakery for a custom cake: one or two pictures of the design, flavour,
 * weight, egg or eggless, the words on it and when it is needed. Nothing is
 * paid here: the bakery replies with its price first.
 */
/** In bakery's own colours, like the rest of the bakery pages. */
export default function NewCakeScreen() {
  return (
    <Accent value="bakery">
      <NewCakeScreenBody />
    </Accent>
  );
}

function NewCakeScreenBody() {
  const { c } = useTheme();
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const keys = useKeyboardHeight();
  const address = useSelectedAddress();
  const shops = useCakeShops(address?.id);
  // Opened from a bakery's own page: the request is for that bakery.
  const asked = useLocalSearchParams<{ dealerId?: string }>().dealerId;
  const [shopId, setShopId] = useState<string | null>(asked ?? null);
  // No bakery picked: any bakery, asked one at a time in our order; the times shown are the first one's.
  const picked = (shops.data ?? []).find((s) => s.id === shopId);
  const shop = picked ?? shops.data?.[0];
  // Opened from a bakery's page that turns out not to take custom cakes here: say so, and go on with any bakery.
  const askedGone = !!asked && !!shops.data && !shops.data.some((s) => s.id === asked);
  const times = useCakeTimes(shop?.id);
  const tags = useBakeryTags();
  const { create } = useCakeActions();

  const [photos, setPhotos] = useState<Shot[]>([]);
  const [flavour, setFlavour] = useState<string | null>(null);
  const [other, setOther] = useState(false);
  const [typed, setTyped] = useState("");
  const [weight, setWeight] = useState<number>(1);
  const [egg, setEgg] = useState<"egg" | "eggless">("egg");
  const [shape, setShape] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [slot, setSlot] = useState<BakerySlot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  // The flavours bakeries here already sell, by name, each once.
  const flavours = useMemo(() => {
    const seen = new Map<string, { name: string; name_ta: string | null }>();
    for (const x of tags.data ?? []) if (x.kind === "taste" && !seen.has(x.name.toLowerCase())) seen.set(x.name.toLowerCase(), x);
    return [...seen.values()].slice(0, 12);
  }, [tags.data]);
  const chosenFlavour = other ? typed.trim() : flavour;

  async function send() {
    setError(null);
    if (!address || !shop) return;
    if (photos.length === 0) return setError(t("ck_errPhoto"));
    if (!chosenFlavour || chosenFlavour.length < 2) return setError(t("ck_errFlavour"));
    if (!slot) return setError(t("ck_errTime"));
    try {
      const r = await create.mutateAsync({
        addressId: address.id,
        ...(picked ? { dealerId: picked.id } : {}),
        flavour: chosenFlavour,
        weightKg: weight,
        shape,
        eggChoice: egg,
        cakeMessage: message.trim() || null,
        note: note.trim() || null,
        photos: photos.map((p) => p.base64),
        slot: { startsAt: slot.startsAt, endsAt: slot.endsAt },
      });
      router.replace(`/bakery/custom/${r.id}`);
    } catch (e) {
      setError((e as Error).message === "timeout" ? t("retry") : (e as Error).message);
    }
  }

  const chip = (on: boolean) => ({ paddingHorizontal: 14, height: 38, borderRadius: 19, borderWidth: 1.5, borderColor: on ? c.primary : c.border, backgroundColor: on ? c.tint : c.surface, alignItems: "center" as const, justifyContent: "center" as const });
  const chipText = (on: boolean) => ({ fontSize: 13, color: on ? c.primary : c.ink });
  const input = { backgroundColor: c.surface, borderRadius: radius.input, borderWidth: 1, borderColor: c.border, paddingHorizontal: 12, color: c.ink, fontSize: 15 };
  const card = { borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, padding: 14, gap: 12 };

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 10 }}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="back" color={c.ink} size={20} />
        </Pressable>
        <AppText variant="title" style={{ flex: 1 }}>{t("ck_newTitle")}</AppText>
      </View>

      {shops.isLoading ? (
        <View style={{ padding: 16 }}><ListSkeleton rows={3} height={110} /></View>
      ) : !address ? (
        <View style={{ padding: 16 }}><ErrorState icon="pin" title={t("setAddress")} compact /></View>
      ) : !shop ? (
        <View style={{ padding: 16 }}><ErrorState icon="shop" title={t("ck_none")} onRetry={() => shops.refetch()} /></View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, gap: 14, paddingBottom: 24 + insets.bottom + keys }} keyboardShouldPersistTaps="handled">
          {/* How it works, in three short steps */}
          <View style={{ borderRadius: 18, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint, padding: 12, gap: 8 }}>
            {(["ck_step1", "ck_step2", "ck_step3"] as TKey[]).map((k, i) => (
              <View key={k} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" }}>
                  <AppText variant="label" color={c.onPrimary} style={{ fontSize: 11.5 }}>{i + 1}</AppText>
                </View>
                <AppText variant="bodyBold" style={{ flex: 1, fontSize: 13 }}>{t(k)}</AppText>
              </View>
            ))}
          </View>

          {askedGone ? (
            <View style={{ flexDirection: "row", gap: 8, padding: 12, borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
              <Icon name="store" color={c.primary} size={16} />
              <AppText variant="caption" style={{ flex: 1, lineHeight: 18 }}>{t("ck_shopNoCustom", { name: shop.name })}</AppText>
            </View>
          ) : null}
          {(shops.data ?? []).length > 1 ? (
            <View style={card}>
              <View style={{ gap: 2 }}>
                <AppText variant="subtitle">{t("ck_bakery")}</AppText>
                <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t(picked ? "ck_bakeryOneSub" : "ck_bakeryAnySub")}</AppText>
              </View>
              <View style={{ gap: 8 }}>
                {[null, ...(shops.data ?? [])].map((s) => {
                  const on = s ? s.id === picked?.id : !picked;
                  return (
                    <Pressable key={s?.id ?? "any"} onPress={() => { setShopId(s?.id ?? null); setSlot(null); }} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, minHeight: 46, borderRadius: 14, borderWidth: 1.5, borderColor: on ? c.primary : c.border, backgroundColor: on ? c.tint : c.surface }}>
                      <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: on ? c.primary : c.border, alignItems: "center", justifyContent: "center" }}>
                        {on ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.primary }} /> : null}
                      </View>
                      <AppText variant="bodyBold" numberOfLines={1} style={{ flex: 1, fontSize: 13.5, color: on ? c.primary : c.ink }}>{s ? s.name : t("ck_bakeryAny")}</AppText>
                      {s?.recommended ? (
                        <View style={{ paddingHorizontal: 8, height: 20, borderRadius: 10, backgroundColor: c.successBg, justifyContent: "center" }}>
                          <AppText variant="label" color={c.successText} style={{ fontSize: 10.5 }}>{t("ck_recommended")}</AppText>
                        </View>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 }}>
              <Icon name="store" color={c.muted} size={16} />
              <AppText variant="bodyBold" style={{ flex: 1, fontSize: 13.5 }}>{shop.name}</AppText>
            </View>
          )}

          <View style={card}>
            <View style={{ gap: 2 }}>
              <AppText variant="subtitle">{t("ck_photos")}</AppText>
              <AppText variant="caption" muted>{t("ck_photosHint")}</AppText>
            </View>
            <View style={{ flexDirection: "row", gap: 10 }}>
              {photos.map((p, i) => (
                <View key={p.uri}>
                  <Image source={{ uri: p.uri }} style={{ width: 112, height: 112, borderRadius: 16 }} contentFit="cover" />
                  <Pressable onPress={() => setPhotos((all) => all.filter((_, j) => j !== i))} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove picture" style={{ position: "absolute", top: 6, right: 6, width: 26, height: 26, borderRadius: 13, backgroundColor: "#000000AA", alignItems: "center", justifyContent: "center" }}>
                    <Icon name="close" color="#FFFFFF" size={13} strokeWidth={2.6} />
                  </Pressable>
                </View>
              ))}
              {photos.length < 2 ? (
                <Pressable onPress={() => setPicking(true)} accessibilityRole="button" style={{ width: 112, height: 112, borderRadius: 16, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.primary, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center", gap: 6 }}>
                  <Icon name="camera" color={c.primary} size={22} />
                  <AppText variant="label" color={c.primary} style={{ fontSize: 12 }}>{t("ck_addPhoto")}</AppText>
                </Pressable>
              ) : null}
            </View>
          </View>

          <View style={card}>
            <AppText variant="subtitle">{t("ck_flavour")}</AppText>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {flavours.map((f) => {
                const on = !other && flavour === f.name;
                return (
                  <Pressable key={f.name} onPress={() => { setOther(false); setFlavour(f.name); }} style={chip(on)}>
                    <AppText variant="bodyBold" style={chipText(on)}>{localName(f)}</AppText>
                  </Pressable>
                );
              })}
              <Pressable onPress={() => setOther(true)} style={chip(other)}>
                <AppText variant="bodyBold" style={chipText(other)}>{t("ck_flavourOther")}</AppText>
              </Pressable>
            </View>
            {other ? <TextInput value={typed} onChangeText={setTyped} maxLength={60} autoFocus placeholder={t("ck_flavourHint")} placeholderTextColor={c.muted} style={{ ...input, height: 46 }} /> : null}
          </View>

          <View style={card}>
            <AppText variant="subtitle">{t("ck_weight")}</AppText>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {CAKE_WEIGHTS.map((w) => (
                <Pressable key={w} onPress={() => setWeight(w)} style={chip(weight === w)}>
                  <AppText variant="bodyBold" style={chipText(weight === w)}>{kilo(w)}</AppText>
                </Pressable>
              ))}
            </View>
            <AppText variant="subtitle">{t("bk_eggTitle")}</AppText>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {(["egg", "eggless"] as const).map((e) => (
                <Pressable key={e} onPress={() => setEgg(e)} style={[chip(egg === e), { flex: 1 }]}>
                  <AppText variant="bodyBold" style={chipText(egg === e)}>{t(e === "egg" ? "ck_egg" : "bk_eggless")}</AppText>
                </Pressable>
              ))}
            </View>
            <AppText variant="subtitle">{t("ck_shape")}</AppText>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {SHAPES.map((s) => (
                <Pressable key={s.key} onPress={() => setShape(s.value)} style={chip(shape === s.value)}>
                  <AppText variant="bodyBold" style={chipText(shape === s.value)}>{t(s.key)}</AppText>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={card}>
            <AppText variant="subtitle">{t("bk_messageTitle")}</AppText>
            <TextInput value={message} onChangeText={setMessage} maxLength={30} placeholder={t("ck_messageHint")} placeholderTextColor={c.muted} style={{ ...input, height: 46 }} />
            <AppText variant="subtitle">{t("ck_note")}</AppText>
            <TextInput value={note} onChangeText={setNote} maxLength={500} multiline placeholder={t("ck_noteHint")} placeholderTextColor={c.muted} style={{ ...input, minHeight: 80, paddingVertical: 10, textAlignVertical: "top" }} />
          </View>

          <View style={card}>
            <View style={{ gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Icon name="clock" color={c.ink} size={18} />
                <AppText variant="subtitle" style={{ flex: 1 }}>{t("ck_when")}</AppText>
              </View>
              <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t("ck_notice", { h: times.data?.noticeHours ?? shop.noticeHours })}</AppText>
            </View>
            {times.isLoading ? (
              <View style={{ height: 46, borderRadius: 14, backgroundColor: c.surface2 }} />
            ) : (times.data?.slots ?? []).length === 0 ? (
              <AppText variant="caption" muted style={{ lineHeight: 17 }}>{t("ck_noTimes")}</AppText>
            ) : (
              <CakeTimes slots={times.data!.slots} slot={slot} onPick={setSlot} />
            )}
          </View>

          {error ? (
            <View style={{ padding: 12, borderRadius: 14, backgroundColor: c.warningBg }}>
              <AppText variant="bodyBold" color={c.warningText} style={{ fontSize: 13 }}>{error}</AppText>
            </View>
          ) : null}
          <Button label={t("ck_send")} loading={create.isPending} onPress={send} />
          <AppText variant="caption" muted style={{ textAlign: "center", lineHeight: 17 }}>{t("ck_sendNote")}</AppText>
        </ScrollView>
      )}
      <CakePhotoSheet visible={picking} onPicked={(p) => setPhotos((all) => [...all, p].slice(0, 2))} onClose={() => setPicking(false)} />
    </SafeAreaView>
  );
}
