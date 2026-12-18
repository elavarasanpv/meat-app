import { useMemo, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import { AppText } from "@/components/AppText";
import { BakeryRow, ComboRow, PictureTile } from "@/components/BakeryBits";
import { BakeryOfferStrip } from "@/components/BakeryOffers";
import { ShopsOnHome } from "@/components/BakeryShops";
import { CakeEntry } from "@/components/CakeBits";
import { ErrorState, ListSkeleton } from "@/components/States";
import { BakeryWanted } from "./BakeryWanted";
import { groupProducts, masterOf, useBakeryBoughtBefore, useBakeryCatalog, useBakeryCategories, useBakeryClosed, useBakeryShops, useBakeryTags } from "@/hooks/useBakery";
import { useBakeryBasket } from "@/hooks/useBakeryBasket";
import { useSelectedAddress } from "@/hooks/useOrders";
import { useLocalName, useT } from "@/i18n";
import { dayLabel } from "@/lib/format";
import { queryState } from "@/lib/network";
import { useTheme } from "@/theme";

/** How many products a shelf shows on Home before "See all". */
const SHELF_MAX = 10;
/** Category circles across the screen. */
const PER_ROW = 4;

/**
 * The Bakery half of Home, top to bottom: the live offers, the categories, the
 * custom cake card, the combos, the occasions (Birthday, Anniversary…), the
 * shelves the admin keeps (Best sellers, Hot this season), what the customer
 * bought before, and last the bakeries that serve the address.
 */
export function BakeryHome({ pincode, onCakeCard }: { pincode?: string; /** Where the custom cake card ends on this page (null: not shown). */ onCakeCard?: (bottom: number | null) => void }) {
  const { c } = useTheme();
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const { width: screen } = useWindowDimensions();
  const catalog = useBakeryCatalog(pincode);
  const cats = useBakeryCategories();
  const tags = useBakeryTags();
  const shop = useBakeryClosed(pincode);
  const shops = useBakeryShops(pincode);
  const basket = useBakeryBasket();
  const address = useSelectedAddress();
  const cs = queryState(catalog);
  const none = !!pincode && !cs.loading && !cs.failed && (catalog.data ?? []).length === 0;

  const all = useMemo(() => groupProducts(catalog.data ?? []), [catalog.data]);
  // Home shows each product once: from the bakery that comes first in the admin's list, the others
  // are on the category pages and on each bakery's own page. So a shelf is not the same cake twice.
  const products = useMemo(() => {
    const rank = new Map((shops.data ?? []).map((s, i) => [s.dealer_id, i]));
    const at = (id: string | null) => (id ? rank.get(id) : undefined) ?? 99;
    // One product whatever the bakery: its sizes are the same products everywhere.
    const same = (p: (typeof all)[number]) => p.sizes.map((z) => masterOf(z.id)).sort()[0];
    const best = new Map<string, (typeof all)[number]>();
    for (const p of all) {
      const k = same(p);
      const cur = best.get(k);
      if (!cur || (p.in_stock && !cur.in_stock) || (p.in_stock === cur.in_stock && at(p.lead.dealer_id) < at(cur.lead.dealer_id))) best.set(k, p);
    }
    return all.filter((p) => best.get(same(p)) === p);
  }, [all, shops.data]);
  // What was bought before, from the same bakery when it still sells it.
  const bought = useBakeryBoughtBefore();
  const again = useMemo(() => {
    const out: typeof all = [];
    for (const b of bought.data ?? []) {
      const same = all.filter((p) => p.in_stock && !p.lead.is_combo && p.sizes.some((z) => masterOf(z.id) === b.master));
      const pick = same.find((p) => p.lead.dealer_id === b.dealer) ?? same[0];
      if (pick && !out.includes(pick)) out.push(pick);
      if (out.length >= SHELF_MAX) break;
    }
    return out;
  }, [bought.data, all]);
  const several = (shops.data ?? []).length > 1;
  // Only what has something to show: a category or tile with no product at this address is left out.
  const liveCats = useMemo(() => {
    const has = new Set((catalog.data ?? []).map((r) => r.category_id));
    return (cats.data ?? []).filter((x) => has.has(x.id));
  }, [cats.data, catalog.data]);
  const byTag = useMemo(() => {
    const m = new Map<string, typeof products>();
    for (const p of products) for (const id of new Set(p.sizes.flatMap((s) => s.tag_ids ?? []))) m.set(id, [...(m.get(id) ?? []), p]);
    return m;
  }, [products]);
  // Combos sit in a section of their own at the top.
  const combos = useMemo(() => products.filter((p) => p.lead.is_combo && p.in_stock), [products]);
  const occasions = (tags.data ?? []).filter((x) => x.kind === "occasion" && byTag.has(x.id));
  const shelves = (tags.data ?? []).filter((x) => x.kind === "shelf" && byTag.has(x.id));

  // Small round pictures, four across with the fifth peeking in so the row reads as one to swipe.
  // Each picture sits in a column a little wider than itself (catCell), and the columns are catGap
  // apart, so two long names never touch.
  const catGap = 8;
  const catCell = Math.floor((screen - 20 - PER_ROW * catGap) / (PER_ROW + 0.45));
  const catW = catCell - 10;
  // "See all": four columns filling the row.
  const gridCell = Math.floor((screen - 40 - (PER_ROW - 1) * catGap) / PER_ROW);
  const [allCats, setAllCats] = useState(false);
  const names = { today: t("today"), tomorrow: t("tomorrow") };
  const opens = shop.opensAt ? t("closedOpensAt", { day: dayLabel(shop.opensAt, names), time: new Date(shop.opensAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) }) : undefined;

  return (
    <View style={{ gap: 18 }}>
      {!pincode ? (
        <View style={{ paddingHorizontal: 20 }}><ErrorState icon="pin" title={t("setAddress")} compact /></View>
      ) : cs.failed ? (
        <View style={{ paddingHorizontal: 20 }}><ErrorState onRetry={() => catalog.refetch()} /></View>
      ) : none && shop.closed ? (
        <View style={{ paddingHorizontal: 20 }}><ErrorState icon="clock" title={t("bk_closedNow")} message={opens ?? t("bk_closedLater")} onRetry={() => catalog.refetch()} /></View>
      ) : none && address && shops.isSuccess && (shops.data ?? []).length === 0 ? (
        // Bakery is on here but no bakery has this pincode yet: the customer can ask for one.
        <View style={{ paddingHorizontal: 20 }}><BakeryWanted addressId={address.id} pincode={pincode} /></View>
      ) : none ? (
        <View style={{ paddingHorizontal: 20 }}><ErrorState icon="cart" title={t("noProducts")} message={t("bk_notHere")} onRetry={() => catalog.refetch()} /></View>
      ) : null}

      {none ? null : <BakeryOfferStrip pincode={pincode} />}

      {none ? null : cs.loading || cats.isLoading ? (
        <View style={{ paddingHorizontal: 20 }}><ListSkeleton rows={2} height={130} /></View>
      ) : (
        <>
          {liveCats.length > 0 && (
            <View style={{ gap: 10 }}>
              <Title text={t("bk_categories")} action={liveCats.length > PER_ROW ? { label: t(allCats ? "bk_showLess" : "seeAll"), onPress: () => setAllCats((v) => !v) } : undefined} />
              {allCats ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: catGap, rowGap: 14, paddingHorizontal: 20 }}>
                  {liveCats.map((x) => (
                    <PictureTile key={x.id} round name={localName(x)} imagePath={x.image_path} width={gridCell - 12} cell={gridCell} onPress={() => router.push(`/bakery/category/${x.id}`)} />
                  ))}
                </View>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, gap: catGap }}>
                  {liveCats.map((x) => (
                    <PictureTile key={x.id} round name={localName(x)} imagePath={x.image_path} width={catW} cell={catCell} onPress={() => router.push(`/bakery/category/${x.id}`)} />
                  ))}
                </ScrollView>
              )}
            </View>
          )}

          {/* Custom cakes: show a picture, the bakery tells the price */}
          <CakeEntry addressId={address?.id} onPlace={onCakeCard} />

          <ComboRow products={combos} catalog={catalog.data} basket={basket} screen={screen} />

          {occasions.length > 0 && (
            <View style={{ gap: 10 }}>
              <Title text={t("bk_occasions")} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, gap: catGap }}>
                {occasions.map((x) => (
                  <PictureTile key={x.id} round name={localName(x)} imagePath={x.image_path} width={catW} cell={catCell} onPress={() => router.push(`/bakery/list?tag=${x.id}`)} />
                ))}
              </ScrollView>
            </View>
          )}

          {shelves.map((x) => (
            <BakeryRow key={x.id} title={localName(x)} products={(byTag.get(x.id) ?? []).slice(0, SHELF_MAX)} basket={basket} hideShop={!several} onAll={(byTag.get(x.id)?.length ?? 0) > 3 ? () => router.push(`/bakery/list?tag=${x.id}`) : undefined} />
          ))}

          <BakeryRow title={t("bk_again")} products={again} basket={basket} hideShop={!several} />

          {/* Who is there: the bakeries, at the foot of the page */}
          <ShopsOnHome shops={shops.data} />

          {/* A plain line so nobody is surprised at checkout */}
          <View style={{ marginHorizontal: 20, padding: 12, borderRadius: 16, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
            <AppText variant="caption" style={{ lineHeight: 18 }}>{t("bk_freshNote")}</AppText>
          </View>
        </>
      )}
    </View>
  );
}

function Title({ text, action }: { text: string; action?: { label: string; onPress: () => void } }) {
  const { c } = useTheme();
  return (
    <View style={{ paddingHorizontal: 20, height: 26, flexDirection: "row", alignItems: "center", gap: 10 }}>
      <AppText variant="title" numberOfLines={1} style={{ flex: 1, fontSize: 18 }}>{text}</AppText>
      {action ? (
        <Pressable onPress={action.onPress} hitSlop={10} accessibilityRole="button">
          <AppText variant="label" color={c.primary} style={{ fontSize: 12.5 }}>{action.label}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
