import { useMemo, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { FlashList } from "@shopify/flash-list";
import { AppText } from "@/components/AppText";
import { CartBar, CART_BAR_SPACE } from "@/components/CartBar";
import { BasketConfirm, GroceryCard } from "@/components/GroceryHome";
import { BrandMark } from "@/components/BrandMark";
import { Icon } from "@/components/Icon";
import { ErrorState, ListSkeleton } from "@/components/States";
import { brandKey, useGroceryCatalog, useGroceryCategories } from "@/hooks/useGrocery";
import { useGroceryBasket } from "@/hooks/useGroceryBasket";
import { useHomePincode } from "@/hooks/useOffers";
import { useLocalName, useT } from "@/i18n";
import { queryState } from "@/lib/network";
import { Accent, radius, useTheme, withAccent } from "@/theme";

const GAP = 12;

/**
 * Every product of one brand ("Aachi", "Gold Winner"), opened from a product's
 * brand card. In-stock first; when the brand spans several shelves, chips
 * across the top narrow it to one ("Masala", "Oil").
 */
export default function GroceryBrandScreen() {
  const theme = useTheme();
  const c = withAccent(theme.c, "grocery", theme.dark);
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const cardWidth = Math.floor((width - 40 - GAP) / 2);
  const { name } = useLocalSearchParams<{ name: string }>();
  const pincode = useHomePincode();
  const cats = useGroceryCategories();
  const catalog = useGroceryCatalog(pincode);
  const basket = useGroceryBasket(pincode);
  const cs = queryState(catalog);
  const [shelf, setShelf] = useState<string | null>(null);

  const key = brandKey(name);
  const all = useMemo(
    () => (catalog.data ?? []).filter((r) => brandKey(r.brand) === key).sort((a, b) => Number(b.in_stock) - Number(a.in_stock)),
    [catalog.data, key],
  );
  // The brand as the products spell it, not as it came in the link.
  const title = all[0]?.brand ?? name ?? "";
  const shelves = useMemo(() => {
    const ids = [...new Set(all.map((r) => r.category_id).filter((x): x is string => !!x))];
    return ids.map((id) => cats.data?.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
  }, [all, cats.data]);
  const rows = shelf ? all.filter((r) => r.category_id === shelf) : all;

  const chip = (label: string, on: boolean, onPress: () => void, k: string) => (
    <Pressable key={k} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} style={{ height: 34, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: on ? c.tint : c.surface, borderWidth: 1.5, borderColor: on ? c.primary : c.border, justifyContent: "center" }}>
      <AppText variant="label" color={on ? c.primary : c.ink} numberOfLines={1}>{label}</AppText>
    </Pressable>
  );

  return (
    <Accent value="grocery">
      <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, minHeight: 56 }}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
            <Icon name="back" color={c.ink} size={18} />
          </Pressable>
          <BrandMark brand={title} size={40} />
          <View style={{ flex: 1 }}>
            <AppText variant="title" numberOfLines={2}>{title}</AppText>
            {all.length ? <AppText variant="caption" muted>{t(all.length === 1 ? "brandOne" : "brandCount", { n: all.length })}</AppText> : null}
          </View>
        </View>

        {shelves.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 8, paddingBottom: 10 }} style={{ flexGrow: 0 }}>
            {chip(t("brandAllShelves"), shelf === null, () => setShelf(null), "all")}
            {shelves.map((s) => chip(localName(s), shelf === s.id, () => setShelf(s.id), s.id))}
          </ScrollView>
        )}

        {cs.loading || cs.failed || rows.length === 0 ? (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}>
            {cs.loading ? (
              <ListSkeleton rows={4} height={cardWidth * 1.2} />
            ) : cs.failed ? (
              <ErrorState onRetry={() => catalog.refetch()} />
            ) : (
              <ErrorState icon="cart" title={t("brandNone")} compact onRetry={() => catalog.refetch()} />
            )}
          </ScrollView>
        ) : (
          <FlashList
            data={rows}
            numColumns={2}
            keyExtractor={(r) => r.master_product_id}
            extraData={basket.items}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: basket.items.length ? CART_BAR_SPACE + 20 : 24 }}
            ItemSeparatorComponent={Gap}
            renderItem={({ item: r, index }) => (
              <View style={{ flex: 1, alignItems: index % 2 ? "flex-end" : "flex-start" }}>
                <GroceryCard item={r} width={cardWidth} qty={basket.qtyOf(r.master_product_id)} onAdd={() => basket.add(r)} onStep={(d) => basket.step(r, d)} onOpen={() => router.push(`/grocery/item/${r.master_product_id}`)} />
              </View>
            )}
          />
        )}

        <CartBar />
        <BasketConfirm basket={basket} />
      </SafeAreaView>
    </Accent>
  );
}

const Gap = () => <View style={{ height: GAP }} />;
