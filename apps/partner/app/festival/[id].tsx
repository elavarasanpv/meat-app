import { useRef, useState } from "react";
import { Image, Pressable, ScrollView, TextInput, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { say } from "@/components/AppDialog";
import { FestivalLeaf } from "@/components/FestivalCards";
import { Icon } from "@/components/Icon";
import { useBakeryFestivals, useDealerMe, useSetFestivalPick, useStock, type StockRow } from "@/hooks/useDealer";
import { usePullRefreshKeys } from "@/hooks/usePullRefresh";
import { useLang, useT } from "@/i18n";
import { festivalDayText, festivalFrom, festivalLook } from "@/lib/festival";
import { productImage } from "@/lib/images";
import { Txt, useC } from "@/ui";

/**
 * One festival card (Thanjozmart made it): the bakery ticks which of its own products go on it.
 * A tick shows to customers at once, under this bakery's name; products Thanjozmart put on the
 * card for every bakery are shown ticked and can't be taken off here.
 */
export default function FestivalScreen() {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const me = useDealerMe();
  const festivals = useBakeryFestivals();
  const stock = useStock(me.data?.id);
  const pick = useSetFestivalPick();
  const refresh = usePullRefreshKeys([["dealer", "bakeryFestivals"], ["dealer", "stock"]]);
  const [query, setQuery] = useState("");
  const back = () => (router.canGoBack() ? router.back() : router.replace("/stock"));

  const f = festivals.data?.find((x) => x.id === id);
  const L = festivalLook(f?.theme);
  const name = f ? (lang === "ta" && f.name_ta ? f.name_ta : f.name) : "";
  const local = (x: { name: string; name_ta: string | null }) => (lang === "ta" && x.name_ta ? x.name_ta : x.name);

  // One line per product: its sizes together, in the order of the stock list.
  const groups = new Map<string, StockRow[]>();
  for (const r of stock.data ?? []) groups.set(r.group ?? r.product_id, [...(groups.get(r.group ?? r.product_id) ?? []), r]);
  const q = query.trim().toLowerCase();
  const products = [...groups.entries()].filter(([, rows]) => !q || [rows[0].name, rows[0].name_ta, rows[0].category.name, rows[0].category.name_ta].some((v) => v?.toLowerCase().includes(q)));
  const mine = new Set(f?.mine ?? []);
  const ours = new Set(f?.ours ?? []);
  // What was on the card when the page opened comes first, so the shop sees it without scrolling.
  // The order is kept while ticking: a row never moves under the finger.
  const first = useRef<Set<string> | null>(null);
  if (!first.current && f) first.current = new Set([...f.mine, ...f.ours]);
  const was = first.current ?? new Set<string>();
  const ordered = q ? products : [...products].sort((a, b) => Number(was.has(b[0])) - Number(was.has(a[0])));

  const toggle = (key: string, rows: StockRow[]) => {
    if (!f) return;
    pick.mutate({ tagId: f.id, productId: rows[0].product_id, key, on: !mine.has(key) }, { onError: (e) => say(t("fsFailed"), e instanceof Error ? e.message : undefined) });
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.ground }}>
      <SafeAreaView edges={["top"]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingTop: 6, paddingBottom: 6 }}>
          <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Icon name="chevronLeft" color={c.ink} size={26} />
          </Pressable>
          <Txt bold size={22} style={{ flex: 1 }} numberOfLines={1}>{name || t("fsTitle")}</Txt>
        </View>
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 + insets.bottom }} refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {festivals.data && !f ? <Txt muted style={{ textAlign: "center", marginTop: 24 }}>{t("fsGone")}</Txt> : null}
        {f ? (
          <View style={{ borderRadius: 20, overflow: "hidden", borderWidth: 1, borderColor: L.border }}>
            <LinearGradient colors={[...L.bg]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ padding: 14, gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <FestivalLeaf day={f.festival_day} theme={f.theme} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt bold size={17} color={L.ink} numberOfLines={1}>{name}</Txt>
                  <Txt size={12.5} color={L.sub}>{t("fsShows").replace("{from}", festivalDayText(festivalFrom(f), lang)).replace("{day}", festivalDayText(f.festival_day, lang))}</Txt>
                </View>
                <View style={{ minHeight: 30, paddingHorizontal: 11, borderRadius: 15, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: L.border, justifyContent: "center" }}>
                  <Txt bold size={12.5} color={L.ink}>{t("fsCount").replace("{n}", String(mine.size))}</Txt>
                </View>
              </View>
              <Txt size={13.5} color={L.ink} style={{ lineHeight: 19 }}>{t("fsNote").split("{name}").join(name)}</Txt>
            </LinearGradient>
          </View>
        ) : null}
        {f && (stock.data ?? []).length > 8 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, height: 50, borderRadius: 16, borderWidth: 1.5, borderColor: c.border, backgroundColor: c.surface }}>
            <Icon name="search" color={c.muted} size={20} />
            <TextInput value={query} onChangeText={setQuery} placeholder={t("stockSearch")} placeholderTextColor={c.muted} autoCorrect={false} autoCapitalize="none" allowFontScaling={false} style={{ flex: 1, height: 50, padding: 0, fontFamily: "Manrope_500Medium", fontSize: 15, color: c.ink }} />
            {query ? (
              <Pressable onPress={() => setQuery("")} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear">
                <Icon name="x" color={c.muted} size={18} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {f && stock.data && !stock.data.length ? <Txt muted style={{ textAlign: "center", marginTop: 12 }}>{t("fsEmpty")}</Txt> : null}
        {f && q && !ordered.length ? <Txt muted style={{ textAlign: "center", marginTop: 12 }}>{t("stockNoMatch")}</Txt> : null}
        {f && ordered.length ? (
          <View style={{ borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
            {ordered.map(([key, rows], i) => {
              const lead = rows[0];
              const img = productImage(lead.name, rows.find((r) => r.image_path)?.image_path ?? null);
              const fromUs = ours.has(key);
              const on = fromUs || mine.has(key);
              const sizes = rows.map((r) => r.size).filter(Boolean).join(" · ");
              return (
                <Pressable key={key} onPress={fromUs ? undefined : () => toggle(key, rows)} disabled={fromUs} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: fromUs }} accessibilityLabel={local(lead)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderTopWidth: i ? 1 : 0, borderTopColor: c.border, backgroundColor: pressed ? c.surface2 : "transparent" })}>
                  <View style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: c.tintSoft, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
                    {img ? <Image source={img} resizeMode="cover" style={{ width: 52, height: 52 }} /> : <Txt bold muted>{lead.name.charAt(0)}</Txt>}
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Txt bold size={15} numberOfLines={2}>{local(lead)}</Txt>
                    {fromUs ? <Txt bold size={12} color={c.success} numberOfLines={1}>{t("fsOurs")}</Txt> : sizes ? <Txt size={12.5} muted numberOfLines={1}>{sizes}</Txt> : <Txt size={12.5} muted numberOfLines={1}>{local(lead.category)}</Txt>}
                  </View>
                  <View style={{ width: 28, height: 28, borderRadius: 9, borderWidth: on ? 0 : 2, borderColor: c.border, backgroundColor: on ? (fromUs ? c.muted : c.primary) : "transparent", alignItems: "center", justifyContent: "center" }}>
                    {on ? <Icon name="check" color="#FFFFFF" size={18} strokeWidth={3} /> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
