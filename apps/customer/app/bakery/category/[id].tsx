import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { FlashList } from "@shopify/flash-list";
import { AppText } from "@/components/AppText";
import { BakeryCard } from "@/components/BakeryBits";
import { CartBar, CART_BAR_SPACE } from "@/components/CartBar";
import { FlavourPicker } from "@/components/FlavourPicker";
import { Icon } from "@/components/Icon";
import { Photo } from "@/components/Photo";
import { ErrorState, ListSkeleton } from "@/components/States";
import { groupProducts, useBakeryCatalog, useBakeryCategories, useBakeryTags } from "@/hooks/useBakery";
import { useBakeryBasket } from "@/hooks/useBakeryBasket";
import { useHomePincode } from "@/hooks/useOffers";
import { useLocalName, useT } from "@/i18n";
import { groceryImage } from "@/lib/images";
import { queryState } from "@/lib/network";
import { Accent, radius, useTheme, withAccent } from "@/theme";

const GAP = 12;

/**
 * One bakery category. The other categories sit as chips across the top; a
 * category with flavours (Cakes) shows them as a row of round pictures, and
 * "All flavours" opens them as a full screen of big tiles. Under that the
 * products, one card each with all its sizes behind it.
 */
export default function BakeryCategoryScreen() {
  const theme = useTheme();
  const c = withAccent(theme.c, "bakery", theme.dark);
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const cardWidth = Math.floor((width - 40 - GAP) / 2);
  const params = useLocalSearchParams<{ id: string; tag?: string }>();
  const tag = params.tag;
  // The category switches in place: the chips keep where they were scrolled to, and the chosen one slides into view.
  const [id, setId] = useState(params.id);
  useEffect(() => setId(params.id), [params.id]);
  const chips = useRef<ScrollView>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const list = useRef<any>(null);
  const chipAt = useRef(new Map<string, { x: number; w: number }>());
  const placed = useRef(false);
  const showChip = (cid: string, animated: boolean) => {
    const at = chipAt.current.get(cid);
    if (!at) return;
    chips.current?.scrollTo({ x: Math.max(0, at.x - (width - at.w) / 2), animated });
  };
  const pick = (cid: string) => {
    setId(cid);
    setFlavour(null);
    router.setParams({ id: cid, tag: undefined });
    // A new category starts at its first products.
    list.current?.scrollToOffset?.({ offset: 0, animated: false });
    showChip(cid, true);
  };
  const pincode = useHomePincode();
  const cats = useBakeryCategories();
  const tags = useBakeryTags();
  const catalog = useBakeryCatalog(pincode);
  const basket = useBakeryBasket();
  // The phone's own Back/Home bar sits over the bottom of the screen: the list ends above it.
  const insets = useSafeAreaInsets();
  const cs = queryState(catalog);
  const [flavour, setFlavour] = useState<string | null>(tag ?? null);
  const [picking, setPicking] = useState(false);

  const me = cats.data?.find((x) => x.id === id);
  const siblings = useMemo(() => {
    const has = new Set((catalog.data ?? []).map((r) => r.category_id));
    return (cats.data ?? []).filter((x) => has.has(x.id) || x.id === id);
  }, [cats.data, catalog.data, id]);
  const all = useMemo(() => groupProducts((catalog.data ?? []).filter((r) => r.category_id === id)), [catalog.data, id]);
  // The flavours of this category that have something to show, with how many.
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of all) for (const tid of new Set(p.sizes.flatMap((s) => s.tag_ids ?? []))) m.set(tid, (m.get(tid) ?? 0) + 1);
    return m;
  }, [all]);
  // A flavour without a picture of its own (one a bakery added) shows a photo of one of its products.
  const flavourPhoto = (tid: string) => all.find((p) => p.lead.image_path && p.sizes.some((s) => s.tag_ids?.includes(tid)))?.lead.image_path ?? null;
  const flavours = (tags.data ?? []).filter((x) => x.kind === "taste" && x.category_id === id && counts.has(x.id)).map((x) => (x.image_path ? x : { ...x, image_path: flavourPhoto(x.id) }));
  const on = flavour && flavours.some((f) => f.id === flavour) ? flavour : null;
  const rows = on ? all.filter((p) => p.sizes.some((s) => s.tag_ids?.includes(on))) : all;

  return (
    <Accent value="bakery">
      <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, height: 52 }}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
            <Icon name="back" color={c.ink} size={18} />
          </Pressable>
          <AppText variant="title" numberOfLines={1} style={{ flex: 1 }}>{me ? localName(me) : ""}</AppText>
          <Pressable onPress={() => router.push("/search")} hitSlop={10} accessibilityRole="search" accessibilityLabel={t("bk_search")} style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
            <Icon name="search" color={c.ink} size={18} />
          </Pressable>
        </View>

        {siblings.length > 1 && (
          <ScrollView ref={chips} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingBottom: 10 }} style={{ flexGrow: 0 }}>
            {siblings.map((s) => {
              const sel = s.id === id;
              return (
                <Pressable
                  key={s.id}
                  onLayout={(e) => {
                    chipAt.current.set(s.id, { x: e.nativeEvent.layout.x, w: e.nativeEvent.layout.width });
                    // Opened on a category further along: show its chip at once.
                    if (sel && !placed.current) {
                      placed.current = true;
                      requestAnimationFrame(() => showChip(s.id, false));
                    }
                  }}
                  onPress={() => !sel && pick(s.id)} accessibilityRole="button" accessibilityState={{ selected: sel }} style={{ height: 34, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: sel ? c.tint : c.surface, borderWidth: 1.5, borderColor: sel ? c.primary : c.border, justifyContent: "center" }}>
                  <AppText variant="label" color={sel ? c.primary : c.ink} numberOfLines={1}>{localName(s)}</AppText>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {flavours.length > 0 && (
          <View style={{ paddingBottom: 10, gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 20 }}>
              <AppText variant="subtitle" style={{ flex: 1 }}>{t("bk_flavours")}</AppText>
              <Pressable onPress={() => setPicking(true)} hitSlop={10} accessibilityRole="button" style={{ paddingHorizontal: 12, height: 30, borderRadius: 15, backgroundColor: c.tint, justifyContent: "center" }}>
                <AppText variant="label" color={c.primary}>{t("bk_allFlavours")}</AppText>
              </Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
              {flavours.map((f) => {
                const sel = f.id === on;
                const img = groceryImage(f.image_path);
                return (
                  <Pressable key={f.id} onPress={() => setFlavour(sel ? null : f.id)} accessibilityRole="button" accessibilityState={{ selected: sel }} style={{ width: 84, alignItems: "center", gap: 5 }}>
                    <View style={{ width: 78, height: 78, borderRadius: 20, backgroundColor: c.tint, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                      {img ? <Photo source={img} width={78} contentFit="cover" style={{ width: "100%", height: "100%" }} /> : <AppText variant="title" color={c.primary} style={{ fontSize: 24, opacity: 0.6 }}>{f.name.charAt(0)}</AppText>}
                      {/* The ring is drawn over the photo: a border on the box itself would shrink the photo and make it load again on every tap. */}
                      {sel ? <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: 20, borderWidth: 2.5, borderColor: c.primary }} /> : null}
                    </View>
                    <AppText variant="label" color={sel ? c.primary : c.ink} numberOfLines={2} style={{ fontSize: 11.5, lineHeight: 15, textAlign: "center" }}>{localName(f)}</AppText>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}

        {cs.loading || cs.failed || rows.length === 0 ? (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 + insets.bottom }}>
            {cs.loading ? <ListSkeleton rows={4} height={cardWidth * 1.2} /> : cs.failed ? <ErrorState onRetry={() => catalog.refetch()} /> : <ErrorState icon="cart" title={t("noItems")} compact onRetry={() => catalog.refetch()} />}
          </ScrollView>
        ) : (
          <FlashList
            ref={list}
            data={rows}
            numColumns={2}
            keyExtractor={(p) => p.key}
            extraData={basket.items}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: (basket.items.length ? CART_BAR_SPACE + 20 : 24) + insets.bottom }}
            ItemSeparatorComponent={Gap}
            renderItem={({ item: p, index }) => (
              <View style={{ flex: 1, alignItems: index % 2 ? "flex-end" : "flex-start" }}>
                <BakeryCard product={p} width={cardWidth} basket={basket} />
              </View>
            )}
          />
        )}

        <CartBar />
        <FlavourPicker visible={picking} title={me ? localName(me) : ""} flavours={flavours} counts={counts} picked={on} onPick={(f) => { setFlavour(f); setPicking(false); }} onClose={() => setPicking(false)} />
      </SafeAreaView>
    </Accent>
  );
}

const Gap = () => <View style={{ height: GAP }} />;
