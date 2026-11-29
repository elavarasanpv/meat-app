import { useMemo, useState } from "react";
import { FlatList, Pressable, TextInput, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "@/components/AppText";
import { CartBar, CART_BAR_SPACE } from "@/components/CartBar";
import { BasketConfirm, MiniCard } from "@/components/GroceryHome";
import { Icon } from "@/components/Icon";
import { ErrorState, ListSkeleton } from "@/components/States";
import { useGroceryBought, useGroceryCatalog, type GroceryItem } from "@/hooks/useGrocery";
import { useGroceryBasket } from "@/hooks/useGroceryBasket";
import { useHomePincode } from "@/hooks/useOffers";
import { useT } from "@/i18n";
import { Accent, radius, useTheme, withAccent } from "@/theme";

/** Everything this customer has bought before: the same cards as on the home page, three to a row, with search. */
export default function BoughtBeforeScreen() {
  const theme = useTheme();
  const c = withAccent(theme.c, "grocery", theme.dark);
  const t = useT();
  const router = useRouter();
  const pincode = useHomePincode();
  const catalog = useGroceryCatalog(pincode);
  const bought = useGroceryBought();
  const basket = useGroceryBasket(pincode);
  const [q, setQ] = useState("");
  const { width: screenWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // same size as the home page cards: 20 side padding, 10 between
  const cardW = Math.floor((screenWidth - 40 - 2 * 10) / 3);

  const byId = useMemo(() => new Map((catalog.data ?? []).map((r) => [r.master_product_id, r])), [catalog.data]);
  const needle = q.trim().toLowerCase();
  const rows = useMemo(() => (bought.data ?? []).map((id) => byId.get(id)).filter((r): r is GroceryItem => !!r).filter((r) => !needle || [r.name, r.name_ta, r.brand].some((s) => s?.toLowerCase().includes(needle))), [bought.data, byId, needle]);

  return (
    <Accent value="grocery">
      <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, height: 52 }}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
            <Icon name="back" color={c.ink} size={18} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <AppText variant="title" numberOfLines={1}>{t("boughtBefore")}</AppText>
            <AppText variant="caption" muted numberOfLines={1}>{t("itemsCount", { n: (bought.data ?? []).length })}</AppText>
          </View>
        </View>
        <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 44, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
            <Icon name="search" color={c.muted} size={18} />
            <TextInput value={q} onChangeText={setQ} placeholder={t("searchGrocery")} placeholderTextColor={c.muted} style={{ flex: 1, color: c.ink, fontSize: 14, paddingVertical: 0 }} />
            {q ? <Pressable onPress={() => setQ("")} hitSlop={8} accessibilityRole="button"><Icon name="close" color={c.muted} size={16} /></Pressable> : null}
          </View>
        </View>

        {bought.isLoading || catalog.isLoading ? (
          <View style={{ paddingHorizontal: 20 }}><ListSkeleton rows={6} height={84} /></View>
        ) : (
          <FlatList
            style={{ flex: 1 }}
            data={rows}
            keyExtractor={(r) => r.master_product_id}
            numColumns={3}
            columnWrapperStyle={{ gap: 10 }}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, gap: 10, paddingBottom: insets.bottom + (basket.items.length ? CART_BAR_SPACE + 20 : 24) }}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<ErrorState icon="cart" title={t("noItems")} compact />}
            renderItem={({ item: r }) => (
              <MiniCard item={r} width={cardW} qty={basket.qtyOf(r.master_product_id)} onAdd={() => basket.add(r)} onStep={(d) => basket.step(r, d)} onOpen={() => router.push(`/grocery/item/${r.master_product_id}`)} />
            )}
          />
        )}

        <CartBar />
        <BasketConfirm basket={basket} />
      </SafeAreaView>
    </Accent>
  );
}
