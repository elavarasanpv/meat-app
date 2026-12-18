import { useEffect, useRef, useState } from "react";
import { say } from "@/components/AppDialog";
import { Image, Keyboard, Pressable, ScrollView, Switch, View } from "react-native";
import { keyRoom } from "@/hooks/useKeyboardScroll";
import { useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "@/components/Icon";
import { useBakeryActions, useBakeryCombos, type ComboChoice } from "@/hooks/useDealer";
import { useLang, useT } from "@/i18n";
import { productImage } from "@/lib/images";
import { PhotoError, pickProductPhoto, type PickedPhoto } from "@/lib/productPhoto";
import { Box, Label } from "@/screens/BakeryProduct";
import { Btn, Txt, useC } from "@/ui";

/** A combo may have up to three photos of its own (none is fine: customers then see the items' photos). */
const MAX_PHOTOS = 3;

const decimal = (s: string) => s.replace(/[^0-9.]/g, "");
const num = (s: string) => {
  const n = Number(s.replace(",", ".").trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};
const rupees = (n: number) => String(Math.round(n * 100) / 100);
const MAX_EACH = 100;
const MAX_ITEMS = 12;

/** − n + for one item of the combo; a plain "+" until it is added. */
function Stepper({ qty, onStep }: { qty: number; onStep: (by: number) => void }) {
  const c = useC();
  if (!qty) {
    return (
      <Pressable onPress={() => onStep(1)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Add" style={{ width: 44, height: 40, borderRadius: 14, borderWidth: 1.5, borderColor: c.primary, alignItems: "center", justifyContent: "center" }}>
        <Txt bold size={20} color={c.primary} style={{ lineHeight: 22 }}>+</Txt>
      </Pressable>
    );
  }
  return (
    <View style={{ flexDirection: "row", alignItems: "center", height: 40, borderRadius: 14, backgroundColor: c.primary }}>
      <Pressable onPress={() => onStep(-1)} hitSlop={6} accessibilityRole="button" accessibilityLabel="Less" style={{ width: 36, height: 40, alignItems: "center", justifyContent: "center" }}>
        <Txt bold size={20} color="#FFFFFF" style={{ lineHeight: 22 }}>−</Txt>
      </Pressable>
      <Txt bold size={15} color="#FFFFFF" style={{ minWidth: 22, textAlign: "center" }}>{qty}</Txt>
      <Pressable onPress={() => onStep(1)} hitSlop={6} accessibilityRole="button" accessibilityLabel="More" style={{ width: 36, height: 40, alignItems: "center", justifyContent: "center" }}>
        <Txt bold size={20} color="#FFFFFF" style={{ lineHeight: 22 }}>+</Txt>
      </Pressable>
    </View>
  );
}

/**
 * A bakery building a combo: items it sells, from any category and in any
 * number, sold together at one price. The combo is on sale as soon as it is
 * saved and shows to customers only while every item in it is in stock.
 */
export function BakeryComboForm({ id }: { id: string }) {
  const c = useC();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const lang = useLang((s) => s.lang);
  const isNew = id === "new";
  const data = useBakeryCombos(true);
  const act = useBakeryActions();
  const combo = isNew ? undefined : data.data?.combos.find((x) => x.id === id);
  const local = (g: { name: string; name_ta: string | null }) => (lang === "ta" && g.name_ta ? g.name_ta : g.name);
  const fill = (key: Parameters<typeof t>[0], v: string | number) => t(key).replace("{v}", String(v));

  const [name, setName] = useState("");
  const [nameTa, setNameTa] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [price, setPrice] = useState("");
  const [eggless, setEggless] = useState("");
  const [active, setActive] = useState(true);
  // The combo's own photos (up to three): saved ones keep their place number, new ones are just picked.
  const [photos, setPhotos] = useState<({ old: number; path: string } | { file: PickedPhoto })[]>([]);
  // Places of saved photos taken off on this screen: removed (or swapped for a new one) on save.
  const gone = useRef<number[]>([]);
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState(isNew);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [cakeNote, setCakeNote] = useState(false);
  const [keys, setKeys] = useState(0);
  useEffect(() => {
    const up = Keyboard.addListener("keyboardDidShow", (e) => setKeys(keyRoom(e)));
    const down = Keyboard.addListener("keyboardDidHide", () => setKeys(0));
    return () => {
      up.remove();
      down.remove();
    };
  }, []);
  useEffect(() => {
    if (loaded || !combo) return;
    setName(combo.name);
    setNameTa(combo.name_ta ?? "");
    setQty(Object.fromEntries(combo.parts.map((p) => [p.id, p.qty])));
    setPrice(rupees(combo.price));
    setEggless(combo.eggless_extra ? rupees(combo.eggless_extra) : "");
    setActive(combo.is_active);
    setPhotos(combo.photos.map((path, i) => ({ old: i, path })));
    setLoaded(true);
  }, [combo, loaded]);

  const all = data.data?.parts ?? [];
  // Items already in the combo stay listed even if the shop has since hidden them.
  const known = new Map<string, ComboChoice>(all.map((p) => [p.id, p]));
  for (const p of combo?.parts ?? []) {
    if (!known.has(p.id)) known.set(p.id, { id: p.id, name: p.name, name_ta: p.name_ta, pack_size: p.pack_size, image_path: p.image_path, price: p.price ?? 0, in_stock: p.in_stock, has_choices: false, egg_both: false, category: null, category_ta: null });
  }
  const picked = [...known.values()].filter((p) => (qty[p.id] ?? 0) > 0);
  const pieces = picked.reduce((n, p) => n + qty[p.id], 0);
  const apart = picked.reduce((n, p) => n + p.price * qty[p.id], 0);
  const cake = picked.find((p) => p.has_choices);
  const eggBoth = !!cake?.egg_both;
  const priceN = num(price);
  const saves = priceN != null ? Math.round((apart - priceN) * 100) / 100 : 0;

  const step = (p: ComboChoice, by: number) => {
    const cur = qty[p.id] ?? 0;
    if (by > 0 && !cur) {
      if (p.has_choices && cake && cake.id !== p.id) return setCakeNote(true);
      if (picked.length >= MAX_ITEMS) return;
    }
    setCakeNote(false);
    setQty({ ...qty, [p.id]: Math.max(0, Math.min(MAX_EACH, cur + by)) });
  };

  const q = query.trim().toLowerCase();
  const shown = !q ? all : all.filter((p) => [p.name, p.name_ta, p.pack_size, p.category, p.category_ta].some((v) => v?.toLowerCase().includes(q)));
  const groups = new Map<string, ComboChoice[]>();
  for (const p of shown) {
    const k = (lang === "ta" && p.category_ta ? p.category_ta : p.category) ?? "";
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }

  const pick = async (from: "camera" | "gallery") => {
    setPicking(true);
    try {
      const p = await pickProductPhoto(from);
      if (p) setPhotos((list) => (list.length < MAX_PHOTOS ? [...list, { file: p }] : list));
    } catch (e) {
      say(t(e instanceof PhotoError && e.code === "denied" ? "cameraDenied" : e instanceof PhotoError ? "pErrPhotoBig" : "error"));
    } finally {
      setPicking(false);
    }
  };

  const dropPhoto = (i: number) =>
    setPhotos((list) => {
      const p = list[i];
      if (p && "old" in p) gone.current.push(p.old);
      return list.filter((_, at) => at !== i);
    });

  const back = () => (router.canGoBack() ? router.back() : router.replace("/stock"));
  const errName = name.trim().length < 2;
  const errItems = pieces < 2;
  const errPrice = priceN == null;

  const save = async () => {
    setTried(true);
    if (errName || errItems || errPrice) return setFailed(t("pFix"));
    setBusy(true);
    setFailed(null);
    try {
      const body = { name: name.trim(), nameTa: nameTa.trim() || null, parts: picked.map((p) => ({ masterProductId: p.id, qty: qty[p.id] })), price: priceN!, egglessExtra: eggBoth ? num(eggless) : null, isActive: active };
      const cid = isNew ? (await act.createCombo(body)).id : (await act.updateCombo(id, body)).id;
      // New photos take the place of removed ones first, then the removed places left over go (highest first,
      // so the places still to remove do not move), then the rest of the new ones are added.
      const news = photos.flatMap((p) => ("file" in p ? [p.file] : []));
      const out = [...gone.current].sort((a, b) => a - b);
      while (out.length && news.length) await act.replacePhoto(cid, out.shift()!, news.shift()!);
      for (const i of out.sort((a, b) => b - a)) await act.removePhoto(cid, i);
      for (const f of news) await act.addPhoto(cid, f);
      gone.current = [];
      await act.done();
      back();
    } catch (e) {
      setFailed(e instanceof Error && e.message ? e.message : t("error"));
    } finally {
      setBusy(false);
    }
  };

  const remove = () =>
    say(t("cbRemove"), t("cbRemoveAsk"), [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("cbRemove"),
        style: "destructive",
        onPress: async () => {
          setBusy(true);
          try {
            await act.removeCombo(id);
            await act.done();
            back();
          } catch (e) {
            setFailed(e instanceof Error && e.message ? e.message : t("error"));
            setBusy(false);
          }
        },
      },
    ]);

  const missing = !isNew && data.isSuccess && !combo && !loaded;
  const card = { padding: 14, gap: 12, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border } as const;

  return (
    <View style={{ flex: 1, backgroundColor: c.ground }}>
      <SafeAreaView edges={["top"]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingTop: 6, paddingBottom: 6 }}>
          <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Icon name="chevronLeft" color={c.ink} size={26} />
          </Pressable>
          <Txt bold size={22} style={{ flex: 1 }}>{t(isNew ? "cbBuild" : "cbEdit")}</Txt>
        </View>
      </SafeAreaView>
      {missing ? (
        <Txt muted style={{ textAlign: "center", margin: 32 }}>{t("stockNoMatch")}</Txt>
      ) : data.isError ? (
        <Txt muted style={{ textAlign: "center", margin: 32 }}>{t("error")}</Txt>
      ) : !loaded || !data.data ? null : (
        <View style={{ flex: 1, paddingBottom: keys }}>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
            <View style={{ padding: 14, borderRadius: 16, backgroundColor: c.infoBg }}>
              <Txt size={14} color={c.info}>{t(combo?.taken_off ? "cbTakenOff" : "cbIntro")}</Txt>
            </View>

            <View style={{ gap: 8 }}>
              <Label text={t("cbName")} />
              <Box value={name} onChangeText={setName} placeholder={t("cbNameHint")} bad={tried && errName} maxLength={120} />
              {tried && errName ? <Txt size={13} color={c.danger}>{t("cbErrName")}</Txt> : null}
            </View>
            <View style={{ gap: 8 }}>
              <Label text={t("pNameTa")} optional />
              <Box value={nameTa} onChangeText={setNameTa} maxLength={120} />
            </View>

            {/* what is inside */}
            <View style={card}>
              <View style={{ gap: 2 }}>
                <Txt bold size={16}>{t("cbItems")}</Txt>
                <Txt size={13} muted>{t("cbItemsHint")}</Txt>
              </View>

              <View style={{ gap: 6, padding: 12, borderRadius: 16, backgroundColor: picked.length ? c.successBg : c.surface2 }}>
                <Txt bold size={13} color={picked.length ? c.success : c.muted}>{t("cbInside")}</Txt>
                {picked.length ? (
                  picked.map((p) => (
                    <View key={p.id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Txt bold size={15} style={{ minWidth: 34 }}>{qty[p.id]} ×</Txt>
                      <Txt size={15} style={{ flex: 1 }} numberOfLines={2}>{local(p)}{p.pack_size ? ` · ${p.pack_size}` : ""}</Txt>
                      <Txt size={14} muted>₹{rupees(p.price * qty[p.id])}</Txt>
                    </View>
                  ))
                ) : (
                  <Txt size={14} muted>{t("cbNothing")}</Txt>
                )}
              </View>
              {tried && errItems ? <Txt size={13} color={c.danger}>{t("cbErrItems")}</Txt> : null}
              {cakeNote ? <Txt size={13} color={c.danger}>{t("cbOneCake")}</Txt> : null}

              {all.length > 8 ? <Box small value={query} onChangeText={setQuery} placeholder={t("cbSearch")} autoCorrect={false} autoCapitalize="none" returnKeyType="search" /> : null}
              {q && !shown.length ? <Txt muted style={{ textAlign: "center", marginVertical: 12 }}>{t("stockNoMatch")}</Txt> : null}
              {[...groups.entries()].map(([title, rows]) => (
                <View key={title} style={{ gap: 2 }}>
                  {title ? <Txt bold size={13} muted style={{ marginTop: 6, marginBottom: 2, textTransform: "uppercase", letterSpacing: 0.4 }}>{title}</Txt> : null}
                  {rows.map((p) => {
                    const n = qty[p.id] ?? 0;
                    const img = productImage(p.name, p.image_path);
                    return (
                      <View key={p.id} style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 7, paddingHorizontal: 6, borderRadius: 14, backgroundColor: n ? c.tintSoft : "transparent" }}>
                        <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: c.surface2, overflow: "hidden" }}>
                          {img ? <Image source={img} resizeMode="cover" style={{ width: "100%", height: "100%" }} /> : null}
                        </View>
                        <View style={{ flex: 1 }}>
                          <Txt bold size={15} numberOfLines={2}>{local(p)}</Txt>
                          <Txt size={13} muted numberOfLines={1}>
                            {p.pack_size ? `${p.pack_size} · ` : ""}₹{rupees(p.price)}
                            {!p.in_stock ? <Txt size={13} color={c.danger}>  {t("cbOut")}</Txt> : null}
                          </Txt>
                        </View>
                        <Stepper qty={n} onStep={(by) => step(p, by)} />
                      </View>
                    );
                  })}
                </View>
              ))}
            </View>

            {/* one price for all of it */}
            <View style={card}>
              <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
                <View style={{ flex: 1, gap: 6 }}>
                  <Txt bold size={16}>{t("cbPrice")}</Txt>
                  <Box value={price} onChangeText={(v) => setPrice(decimal(v).slice(0, 8))} keyboardType="decimal-pad" placeholder={apart ? rupees(apart) : "₹"} bad={tried && errPrice} />
                </View>
                {eggBoth ? (
                  <View style={{ flex: 1, gap: 6 }}>
                    <Txt size={13} muted>{t("cbEggless")}</Txt>
                    <Box value={eggless} onChangeText={(v) => setEggless(decimal(v).slice(0, 6))} keyboardType="decimal-pad" placeholder="0" />
                  </View>
                ) : null}
              </View>
              {tried && errPrice ? <Txt size={13} color={c.danger}>{t("cbErrPrice")}</Txt> : null}
              {apart > 0 ? <Txt size={14} muted>{fill("cbApart", rupees(apart))}</Txt> : null}
              {apart > 0 && priceN != null ? (
                saves > 0 ? (
                  <View style={{ alignSelf: "flex-start", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, backgroundColor: c.successBg }}>
                    <Txt bold size={14} color={c.success}>{fill("cbSave", rupees(saves))}</Txt>
                  </View>
                ) : (
                  <Txt size={14} color={c.danger}>{fill("cbNoSave", rupees(apart))}</Txt>
                )
              ) : null}
            </View>

            {/* photos */}
            <View style={{ gap: 10 }}>
              <Label text={t("cbPhotos")} optional />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {photos.map((p, i) => {
                  const src = "file" in p ? { uri: p.file.uri } : productImage(name, p.path);
                  return (
                    <View key={"file" in p ? p.file.uri : p.path} style={{ width: 96, height: 96, borderRadius: 18, borderWidth: 1.5, borderColor: i === 0 ? c.primary : c.border, backgroundColor: c.surface, overflow: "hidden" }}>
                      {src ? <Image source={src} resizeMode="cover" style={{ width: "100%", height: "100%" }} /> : null}
                      <Pressable onPress={() => dropPhoto(i)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("bpRemove")} style={{ position: "absolute", top: 4, right: 4, width: 28, height: 28, borderRadius: 14, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" }}>
                        <Icon name="x" color="#FFFFFF" size={14} strokeWidth={3} />
                      </Pressable>
                    </View>
                  );
                })}
                {!photos.length ? (
                  <View style={{ width: 96, height: 96, borderRadius: 18, borderWidth: 1.5, borderColor: c.border, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
                    <Icon name="camera" color={c.muted} size={26} />
                  </View>
                ) : null}
              </View>
              {photos.length < MAX_PHOTOS ? (
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Btn label={t("pCamera")} icon="camera" kind="outline" onPress={() => pick("camera")} disabled={picking || busy} style={{ flex: 1 }} />
                  <Btn label={t("pGallery")} kind="soft" onPress={() => pick("gallery")} disabled={picking || busy} style={{ flex: 1 }} />
                </View>
              ) : null}
              <Txt size={13} muted>{t("cbPhotoHint")}</Txt>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
              <View style={{ flex: 1 }}>
                <Txt bold size={15}>{t("cbShow")}</Txt>
                <Txt size={13} muted>{t("cbShowHint")}</Txt>
              </View>
              <Switch value={active} onValueChange={setActive} trackColor={{ true: c.success, false: c.border }} thumbColor="#FFFFFF" />
            </View>

            {!isNew ? <Btn label={t("cbRemove")} kind="outlineDanger" onPress={remove} disabled={busy} /> : null}
          </ScrollView>
          {/* Save stays in reach while typing too: a slimmer bar sits just above the keys. */}
          <View style={{ paddingHorizontal: 16, paddingTop: keys > 0 ? 6 : 10, paddingBottom: keys > 0 ? 6 : Math.max(insets.bottom, 12), gap: 8, backgroundColor: c.ground, borderTopWidth: 1, borderTopColor: c.border }}>
            {/* The list is long: what has been added so far stays in view down here. */}
            {pieces > 0 && keys === 0 ? <Txt size={13.5} muted style={{ textAlign: "center" }}>{fill("cbItemsCount", pieces)} · {fill("cbApart", rupees(apart))}</Txt> : null}
            {failed ? <Txt size={14} color={c.danger} style={{ textAlign: "center" }}>{failed}</Txt> : null}
            <Btn label={t("save")} big={keys === 0} kind="success" onPress={() => { Keyboard.dismiss(); save(); }} loading={busy} />
          </View>
        </View>
      )}
    </View>
  );
}
