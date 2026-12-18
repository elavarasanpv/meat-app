import { Pressable, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter, type Href } from "expo-router";
import { AppText } from "@/components/AppText";
import { Icon } from "@/components/Icon";
import { Photo } from "@/components/Photo";
import { useBakeryShops, type BakeryShop } from "@/hooks/useBakery";
import { useHomePincode } from "@/hooks/useOffers";
import { useT } from "@/i18n";
import { groceryImage } from "@/lib/images";
import { useTheme } from "@/theme";

/** "9 AM" / "4:30 PM" in Indian time. */
const hour = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).replace(":00", "").toUpperCase();

/** What a shop's card says under its name: its stars (or "New"), how far it is, how many items. */
export function useShopFacts() {
  const t = useT();
  return (s: BakeryShop) => [s.ratings > 0 && s.stars != null ? `★ ${s.stars.toFixed(1)}` : t("bk_shopNew"), s.km != null ? t("bk_km", { n: s.km }) : null, s.items > 0 ? t(s.items === 1 ? "bk_nItem" : "bk_nItems", { n: s.items }) : null].filter(Boolean).join(" · ");
}

/** "Closed now" or "Opens 9 AM" for a shop that is not open. */
export function useShopClosedWords() {
  const t = useT();
  return (s: BakeryShop) => (s.opens_at ? t("bk_shopOpens", { time: hour(s.opens_at) }) : t("bk_shopClosed"));
}

/**
 * A bakery's brand logo in a rounded square; without one, the shop front mark.
 * `dealerId` looks the bakery up among the ones serving the address.
 */
export function ShopLogo({ path, dealerId, size = 38, round }: { path?: string | null; dealerId?: string | null; size?: number; round?: boolean }) {
  const { c } = useTheme();
  const shops = useBakeryShops(useHomePincode());
  const found = path ?? (dealerId ? shops.data?.find((s) => s.dealer_id === dealerId)?.cover_path : null);
  const img = groceryImage(found);
  return (
    <View style={{ width: size, height: size, borderRadius: round ? size / 2 : Math.round(size * 0.3), backgroundColor: img ? "transparent" : c.tint, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      {img ? <Photo source={img} width={size} contentFit="contain" style={{ width: "100%", height: "100%" }} /> : <Icon name="store" color={c.primary} size={Math.round(size * 0.56)} />}
    </View>
  );
}

/** A bakery's card in "Bakeries near you": its photo, name, what it does, and whether it is open. */
export function ShopCard({ shop: s, width = 214 }: { shop: BakeryShop; width?: number }) {
  const { c } = useTheme();
  const t = useT();
  const router = useRouter();
  const facts = useShopFacts();
  const closedWords = useShopClosedWords();
  const img = groceryImage(s.cover_path);
  const h = Math.round(width * 0.5);
  return (
    <Pressable onPress={() => router.push(`/bakery/shop/${s.dealer_id}` as Href)} accessibilityRole="button" accessibilityLabel={s.name} style={({ pressed }) => ({ width, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, overflow: "hidden", opacity: pressed ? 0.92 : 1 })}>
      <View style={{ width, height: h, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
        {img ? (
          <Photo source={img} width={width} contentFit="cover" style={{ width: "100%", height: "100%", opacity: s.open ? 1 : 0.5 }} />
        ) : (
          // No photo yet: the shop's first letter on a warm wash, so the row still looks dressed.
          <>
            <LinearGradient colors={["#C8854F", "#8A5226"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, opacity: s.open ? 1 : 0.5 }} />
            <View style={{ position: "absolute", right: -30, top: -40, width: 130, height: 130, borderRadius: 65, backgroundColor: "rgba(255,255,255,0.12)" }} />
            <AppText variant="title" color="#FFFFFF" style={{ fontSize: 40, lineHeight: 48 }}>{s.name.charAt(0)}</AppText>
          </>
        )}
        {!s.open ? (
          <View style={{ position: "absolute", left: 8, top: 8, paddingHorizontal: 9, height: 22, borderRadius: 11, backgroundColor: "rgba(43,26,16,0.78)", justifyContent: "center" }}>
            <AppText variant="label" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 10.5 }}>{closedWords(s)}</AppText>
          </View>
        ) : null}
        {s.custom_cakes ? (
          <View style={{ position: "absolute", right: 8, bottom: 8, paddingHorizontal: 9, height: 22, borderRadius: 11, backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 4 }}>
            <AppText style={{ fontSize: 11, lineHeight: 14 }}>🎂</AppText>
            <AppText variant="label" color="#6B3A1E" numberOfLines={1} style={{ fontSize: 10.5 }}>{t("bk_customTag")}</AppText>
          </View>
        ) : null}
      </View>
      <View style={{ paddingHorizontal: 12, paddingTop: 9, paddingBottom: 11, gap: 2 }}>
        <AppText variant="bodyBold" numberOfLines={1} style={{ fontSize: 14.5 }}>{s.name}</AppText>
        <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 11.5 }}>{facts(s)}</AppText>
      </View>
    </Pressable>
  );
}

/** A bakery as one row of the list at the foot of Home: its photo on the left, then its name and what it does. */
export function ShopLine({ shop: s }: { shop: BakeryShop }) {
  const { c } = useTheme();
  const t = useT();
  const router = useRouter();
  const facts = useShopFacts();
  const closedWords = useShopClosedWords();
  const img = groceryImage(s.cover_path);
  const side = 84;
  return (
    <Pressable onPress={() => router.push(`/bakery/shop/${s.dealer_id}` as Href)} accessibilityRole="button" accessibilityLabel={s.name} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, opacity: pressed ? 0.92 : 1 })}>
      <View style={{ width: side, height: side, borderRadius: 16, overflow: "hidden", backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
        {img ? (
          <Photo source={img} width={side} contentFit="cover" style={{ width: "100%", height: "100%", opacity: s.open ? 1 : 0.5 }} />
        ) : (
          <>
            <LinearGradient colors={["#C8854F", "#8A5226"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, opacity: s.open ? 1 : 0.5 }} />
            <AppText variant="title" color="#FFFFFF" style={{ fontSize: 32, lineHeight: 40 }}>{s.name.charAt(0)}</AppText>
          </>
        )}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <AppText variant="bodyBold" numberOfLines={1} style={{ fontSize: 15.5 }}>{s.name}</AppText>
        <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 12 }}>{facts(s)}</AppText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
          {!s.open ? (
            <View style={{ paddingHorizontal: 8, height: 21, borderRadius: 11, backgroundColor: c.surface2, justifyContent: "center", flexShrink: 1 }}>
              <AppText variant="label" muted numberOfLines={1} style={{ fontSize: 10.5 }}>{closedWords(s)}</AppText>
            </View>
          ) : null}
          {s.custom_cakes ? (
            <View style={{ paddingHorizontal: 8, height: 21, borderRadius: 11, backgroundColor: c.tint, flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1 }}>
              <AppText style={{ fontSize: 10.5, lineHeight: 14 }}>🎂</AppText>
              <AppText variant="label" color={c.primary} numberOfLines={1} style={{ fontSize: 10.5 }}>{t("bk_customTag")}</AppText>
            </View>
          ) : null}
        </View>
      </View>
      <Icon name="chevronRight" color={c.muted} size={18} strokeWidth={2.2} />
    </Pressable>
  );
}

/**
 * The foot of Home: the bakeries serving the address, one under the other in
 * the admin's order (the open ones first). Nothing with a single bakery: its
 * products are the page already.
 */
export function ShopsOnHome({ shops }: { shops: BakeryShop[] | undefined }) {
  const t = useT();
  const list = shops ?? [];
  if (list.length < 2) return null;
  const sorted = [...list.filter((s) => s.open), ...list.filter((s) => !s.open)];
  return (
    <View style={{ gap: 10, paddingHorizontal: 20 }}>
      <View>
        <AppText variant="title" numberOfLines={1} style={{ fontSize: 18 }}>{t("bk_shopsNear")}</AppText>
        <AppText variant="caption" muted numberOfLines={1}>{t("bk_shopsNearSub")}</AppText>
      </View>
      {sorted.map((s) => <ShopLine key={s.dealer_id} shop={s} />)}
    </View>
  );
}

/** On a product's page: the bakery that sells it, and the way to its page. */
export function SoldBy({ shop, name, dealerId }: { shop?: BakeryShop; name: string; dealerId: string }) {
  const { c } = useTheme();
  const t = useT();
  const router = useRouter();
  const facts = useShopFacts();
  const img = groceryImage(shop?.cover_path);
  return (
    <Pressable onPress={() => router.push(`/bakery/shop/${dealerId}` as Href)} accessibilityRole="button" accessibilityLabel={`${t("bk_soldBy")} ${name}`} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 11, padding: 10, borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, opacity: pressed ? 0.9 : 1 })}>
      <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: c.tint, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
        {img ? <Photo source={img} width={44} contentFit="cover" style={{ width: "100%", height: "100%" }} /> : <Icon name="store" color={c.primary} size={22} />}
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <AppText variant="caption" muted style={{ fontSize: 11 }}>{t("bk_soldBy")}</AppText>
        <AppText variant="bodyBold" numberOfLines={1} style={{ fontSize: 14.5 }}>{name}</AppText>
        {shop ? <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 11 }}>{facts(shop)}</AppText> : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        <AppText variant="label" color={c.primary} style={{ fontSize: 12 }}>{t("bk_seeShop")}</AppText>
        <Icon name="chevronRight" color={c.primary} size={14} strokeWidth={2.4} />
      </View>
    </Pressable>
  );
}
