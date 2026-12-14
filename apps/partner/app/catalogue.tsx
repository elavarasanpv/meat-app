import { useState } from "react";
import { Image, Pressable, ScrollView, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Icon } from "@/components/Icon";
import { useBakeryCatalogue, type CatalogueItem } from "@/hooks/useDealer";
import { usePullRefreshKeys } from "@/hooks/usePullRefresh";
import { useLang, useT } from "@/i18n";
import { productImage } from "@/lib/images";
import { Txt, useC } from "@/ui";

/**
 * The Thanjozmart bakery catalogue: products the admin made for every bakery,
 * under their categories. Opening one shows the usual price form; the sizes
 * given a price go on sale at this bakery, the others are not sold here.
 */
export default function CatalogueScreen() {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const router = useRouter();
  const list = useBakeryCatalogue();
  const refresh = usePullRefreshKeys([["dealer", "bakeryCatalogue"]]);
  const [query, setQuery] = useState("");
  const local = (x: { name: string; name_ta: string | null }) => (lang === "ta" && x.name_ta ? x.name_ta : x.name);

  const q = query.trim().toLowerCase();
  const items = (list.data ?? []).filter((p) => !q || [p.name, p.name_ta, p.category?.name, p.category?.name_ta].some((v) => v?.toLowerCase().includes(q)));
  const sections = new Map<string, { title: string; items: CatalogueItem[] }>();
  for (const p of items) {
    const key = p.category?.id ?? "";
    const sec = sections.get(key) ?? { title: p.category ? local(p.category) : "", items: [] };
    sec.items.push(p);
    sections.set(key, sec);
  }
  const back = () => (router.canGoBack() ? router.back() : router.replace("/stock"));

  return (
    <View style={{ flex: 1, backgroundColor: c.ground }}>
      <SafeAreaView edges={["top"]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingTop: 6, paddingBottom: 6 }}>
          <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Icon name="chevronLeft" color={c.ink} size={26} />
          </Pressable>
          <Txt bold size={22} style={{ flex: 1 }}>{t("catTitle")}</Txt>
        </View>
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }} refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={{ padding: 14, borderRadius: 16, backgroundColor: c.infoBg }}>
          <Txt size={14} color={c.info}>{t("catNote")}</Txt>
        </View>
        {(list.data ?? []).length > 6 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, height: 50, borderRadius: 16, borderWidth: 1.5, borderColor: c.border, backgroundColor: c.surface }}>
            <Icon name="search" color={c.muted} size={20} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={t("catSearch")}
              placeholderTextColor={c.muted}
              autoCorrect={false}
              autoCapitalize="none"
              allowFontScaling={false}
              style={{ flex: 1, height: 50, padding: 0, fontFamily: "Manrope_500Medium", fontSize: 15, color: c.ink }}
            />
            {query ? (
              <Pressable onPress={() => setQuery("")} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear">
                <Icon name="x" color={c.muted} size={18} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {list.isError ? <Txt muted style={{ textAlign: "center", marginTop: 24 }}>{t("error")}</Txt> : null}
        {list.data && !list.data.length ? <Txt muted style={{ textAlign: "center", marginTop: 24 }}>{t("catEmpty")}</Txt> : null}
        {list.data && list.data.length && q && !items.length ? <Txt muted style={{ textAlign: "center", marginTop: 24 }}>{t("stockNoMatch")}</Txt> : null}
        {[...sections.entries()].map(([key, sec]) => (
          <View key={key} style={{ gap: 10 }}>
            {sec.title ? <Txt bold size={18} style={{ paddingHorizontal: 4 }}>{sec.title}</Txt> : null}
            <View style={{ borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
              {sec.items.map((p, i) => {
                const img = productImage(p.name, p.image_path);
                const all = p.selling > 0 && p.selling >= p.size_count;
                return (
                  <Pressable key={p.id} onPress={() => router.push(`/product/${p.id}`)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderTopWidth: i ? 1 : 0, borderTopColor: c.border, backgroundColor: pressed ? c.surface2 : c.surface })}>
                    <View style={{ width: 56, height: 56, borderRadius: 14, backgroundColor: c.surface2, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
                      {img ? <Image source={img} resizeMode="cover" style={{ width: 56, height: 56 }} /> : <Txt bold muted>{p.name.charAt(0)}</Txt>}
                    </View>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Txt bold size={15}>{local(p)}</Txt>
                      {p.sizes.length ? <Txt size={13} muted>{p.sizes.join(" · ")}</Txt> : null}
                      {p.selling > 0 ? (
                        <Txt bold size={12} color={c.success}>
                          {all ? t("catSelling") : t("catSellingSome").replace("{n}", String(p.selling)).replace("{m}", String(p.size_count))}
                        </Txt>
                      ) : null}
                    </View>
                    {p.selling > 0 ? (
                      <Icon name="chevronRight" color={c.muted} size={20} />
                    ) : (
                      <View style={{ minHeight: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1.5, borderColor: c.primary, flexDirection: "row", alignItems: "center", gap: 4 }}>
                        <Txt bold size={13} color={c.primary}>{t("catAdd")}</Txt>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
