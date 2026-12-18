import { useMemo } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { FlashList } from "@shopify/flash-list";
import { AppText } from "@/components/AppText";
import { BakeryCard } from "@/components/BakeryBits";
import { CartBar, CART_BAR_SPACE } from "@/components/CartBar";
import { FestivalHero } from "@/components/FestivalHero";
import { useOfferWords } from "@/components/GroceryOffers";
import { Icon } from "@/components/Icon";
import { ErrorState, ListSkeleton } from "@/components/States";
import { groupProducts, mixBakeries, useBakeryCatalog, useBakeryShops, useBakeryTags } from "@/hooks/useBakery";
import { useBakeryBasket } from "@/hooks/useBakeryBasket";
import { useGroceryOffers } from "@/hooks/useGrocery";
import { useHomePincode } from "@/hooks/useOffers";
import { useLocalName, useT } from "@/i18n";
import { festivalToday } from "@/lib/festivals";
import { queryState } from "@/lib/network";
import { Accent, useTheme, withAccent } from "@/theme";

const GAP = 12;

/**
 * The products of one tile (an occasion such as Birthday, or a Home shelf such
 * as Best sellers), of one price tile ("Under ₹99") or of one shop offer on many
 * products. A tile shows each product once with the bakeries taking turns, as Home
 * does; an offer shows its own.
 */
export default function BakeryListScreen() {
  const theme = useTheme();
  const c = withAccent(theme.c, "bakery", theme.dark);
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const cardWidth = Math.floor((width - 40 - GAP) / 2);
  const { tag, offer, under } = useLocalSearchParams<{ tag?: string; offer?: string; under?: string }>();
  const max = under ? Number(under) : 0;
  const pincode = useHomePincode();
  const tags = useBakeryTags();
  const catalog = useBakeryCatalog(pincode);
  const shops = useBakeryShops(pincode);
  const offers = useGroceryOffers(offer ? pincode : undefined, "bakery");
  const words = useOfferWords();
  const basket = useBakeryBasket();
  // The phone's own Back/Home bar sits over the bottom of the screen: the list ends above it.
  const insets = useSafeAreaInsets();
  const cs = queryState(catalog);

  const tile = tags.data?.find((x) => x.id === tag);
  const deal = offers.data?.find((o) => o.id === offer);
  const rows = useMemo(() => {
    const list = catalog.data ?? [];
    if (tag) return mixBakeries(groupProducts(list).filter((p) => p.sizes.some((z) => z.tag_ids?.includes(tag))), shops.data);
    // A price tile: what can be had for that much, the cheapest first.
    if (max > 0) return mixBakeries(groupProducts(list).filter((p) => p.in_stock && !p.lead.is_combo && p.lead.selling_price <= max), shops.data).sort((a, b) => a.lead.selling_price - b.lead.selling_price);
    const ids = new Set(deal?.product_ids ?? []);
    // An offer on some sizes: the product shows, and its page marks the sizes on offer.
    const groups = new Set(list.filter((r) => ids.has(r.master_product_id)).map((r) => r.variant_group ?? r.id));
    return groupProducts(list.filter((r) => groups.has(r.variant_group ?? r.id)));
  }, [catalog.data, shops.data, tag, max, deal]);
  // A festival card's page wears the festival's colours on top.
  const live = tile ? festivalToday(tile) : null;
  const title = tile ? localName(tile) : max > 0 ? t("bk_under", { n: max }) : deal ? words(deal).headline : "";

  return (
    <Accent value="bakery">
      <SafeAreaView edges={live ? [] : ["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
        {live && tile ? (
          <>
            <StatusBar style="light" />
            <FestivalHero live={live} name={title} count={rows.length} imagePath={tile.image_path} width={width} onBack={() => router.back()} />
          </>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, height: 52 }}>
            <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
              <Icon name="back" color={c.ink} size={18} />
            </Pressable>
            <AppText variant="title" numberOfLines={1} style={{ flex: 1 }}>{title}</AppText>
          </View>
        )}
        {cs.loading || cs.failed || rows.length === 0 ? (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: live ? 16 : 0, paddingBottom: 24 + insets.bottom }}>
            {cs.loading || (offer && offers.isLoading) ? <ListSkeleton rows={4} height={cardWidth * 1.2} /> : cs.failed ? <ErrorState onRetry={() => catalog.refetch()} /> : <ErrorState icon="cart" title={t("noItems")} compact onRetry={() => catalog.refetch()} />}
          </ScrollView>
        ) : (
          <FlashList
            data={rows}
            numColumns={2}
            keyExtractor={(p) => p.key}
            extraData={basket.items}
            contentContainerStyle={{ paddingHorizontal: 20, paddingTop: live ? 16 : 0, paddingBottom: (basket.items.length ? CART_BAR_SPACE + 20 : 24) + insets.bottom }}
            ItemSeparatorComponent={Gap}
            renderItem={({ item: p, index }) => (
              <View style={{ flex: 1, alignItems: index % 2 ? "flex-end" : "flex-start" }}>
                <BakeryCard product={p} width={cardWidth} basket={basket} />
              </View>
            )}
          />
        )}
        <CartBar />
      </SafeAreaView>
    </Accent>
  );
}

const Gap = () => <View style={{ height: GAP }} />;
