import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { AppText } from "@/components/AppText";
import { CartBar, CART_BAR_SPACE } from "@/components/CartBar";
import { Icon } from "@/components/Icon";
import { ProductCard } from "@/components/ProductCard";
import { useMeatSpecials } from "@/hooks/useCatalog";
import { offerTag, useOfferForProduct } from "@/hooks/useOffers";
import { productImage } from "@/lib/images";
import { useLocalName, useT } from "@/i18n";
import { useTheme } from "@/theme";

/**
 * Opened from the Home banner: the products a part-week shop brings, tomorrow's
 * (ordered now for tomorrow) or today's.
 */
export default function SpecialsScreen() {
  const { day } = useLocalSearchParams<{ day?: string }>();
  const { c } = useTheme();
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const specials = useMeatSpecials();
  const offerFor = useOfferForProduct();
  // The banner's day; past midnight the list can have moved on to the other one.
  const tomorrow = (specials.products.length ? specials.day : day) === "tomorrow";
  const cardWidth = Math.floor((width - 40 - 12) / 2);

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 10 }}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="back" color={c.ink} size={20} />
        </Pressable>
        <AppText variant="title" numberOfLines={1} style={{ flex: 1 }}>{t(tomorrow ? "specialsTomorrowTitle" : "specialsTodayTitle")}</AppText>
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: CART_BAR_SPACE + 20, gap: 14 }} showsVerticalScrollIndicator={false}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
          <Icon name={tomorrow ? "clock" : "sparkle"} color={c.price} size={18} />
          <AppText variant="caption" style={{ flex: 1, fontSize: 13, lineHeight: 18 }}>{t(specials.products.length ? (tomorrow ? "specialsTomorrowNote" : "specialsTodayNote") : "specialsNone")}</AppText>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {specials.products.map((p) => {
            const offer = offerFor(p.id);
            return (
              <ProductCard
                key={p.id}
                width={cardWidth}
                name={localName(p)}
                pricePerKg={Number(p.base_price_per_kg)}
                wasPrice={p.was_price}
                unit={p.unit}
                image={productImage(p.name, p.image_path)}
                offerTag={offer ? offerTag(offer) : null}
                onPress={() => router.push(`/product/${p.id}`)}
                onAdd={() => router.push(`/product/${p.id}`)}
              />
            );
          })}
        </View>
      </ScrollView>
      <CartBar />
    </SafeAreaView>
  );
}
