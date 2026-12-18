import { useMemo, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import { AppText } from "@/components/AppText";
import { BakeryRow, ComboRow, PictureTile } from "@/components/BakeryBits";
import { BudgetTiles, FestiveSpot, budgetTiles } from "@/components/BakeryHomeBits";
import { BakeryOfferStrip } from "@/components/BakeryOffers";
import { ShopsOnHome } from "@/components/BakeryShops";
import { CakeEntry } from "@/components/CakeBits";
import { ErrorState, ListSkeleton } from "@/components/States";
import { BakeryWanted } from "./BakeryWanted";
import { groupProducts, masterOf, mixBakeries, onePerProduct, useBakeryBoughtBefore, useBakeryCatalog, useBakeryCategories, useBakeryClosed, useBakeryShops, useBakeryTags } from "@/hooks/useBakery";
import { useBakeryBasket } from "@/hooks/useBakeryBasket";
import { useDeliveryTerms } from "@/hooks/useDelivery";
import { useSelectedAddress } from "@/hooks/useOrders";
import { useLocalName, useT } from "@/i18n";
import { liveFestivals, tagIsFestival } from "@/lib/festivals";
import { dayLabel } from "@/lib/format";
import { queryState } from "@/lib/network";
import { useTheme } from "@/theme";

/** How many products a shelf shows on Home before "See all". */
const SHELF_MAX = 10;
/** Category circles across the screen. */
const PER_ROW = 4;

/** Words in a category's or a product's name that put it on the row of the hour. */
const MOOD_WORDS = {
  breakfast: ["bread", "bun", "rusk", "toast", "sandwich", "ரொட்டி", "பன்", "ரஸ்க்"],
  tea: ["snack", "puff", "samosa", "cutlet", "sandwich", "roll", "biscuit", "cookie", "juice", "shake", "சிற்றுண்டி", "பப்ஸ்", "சமோசா", "பிஸ்கட்"],
} as const;

/** The hour of the day in India, 0–23. */
const hourInIndia = () => new Date(Date.now() + 5.5 * 3_600_000).getUTCHours();

/**
 * The Bakery half of Home, top to bottom: the live offers, the categories, the
 * festival that is near (Christmas, New Year…), the custom cake card, what suits
 * this customer, the combos, the price tiles ("Under ₹99"), the occasions
 * (Birthday, Anniversary…), the row of the hour (breakfast, tea time), the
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
  const products = useMemo(() => onePerProduct(all, shops.data), [all, shops.data]);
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
  // The products of each tile, each once, the bakeries taking turns: a row is not all one bakery's.
  const byTag = useMemo(() => {
    const m = new Map<string, typeof all>();
    for (const p of all) for (const id of new Set(p.sizes.flatMap((s) => s.tag_ids ?? []))) m.set(id, [...(m.get(id) ?? []), p]);
    for (const [id, list] of m) m.set(id, mixBakeries(list, shops.data));
    return m;
  }, [all, shops.data]);
  // Combos sit in a section of their own at the top.
  const combos = useMemo(() => products.filter((p) => p.lead.is_combo && p.in_stock), [products]);
  const occasions = (tags.data ?? []).filter((x) => x.kind === "occasion" && byTag.has(x.id));
  const shelves = (tags.data ?? []).filter((x) => x.kind === "shelf" && byTag.has(x.id));
  // A festival that is near and has a tile with something in stock: it gets a card of its own.
  const festive = useMemo(
    () =>
      liveFestivals().flatMap((live) => {
        const tag = (tags.data ?? []).find((x) => x.kind !== "taste" && tagIsFestival(x, live.fest) && byTag.has(x.id));
        const list = tag ? (byTag.get(tag.id) ?? []).filter((p) => p.in_stock && !p.lead.is_combo).slice(0, SHELF_MAX) : [];
        return tag && list.length ? [{ live, tag, list }] : [];
      }),
    [tags.data, byTag],
  );
  // "Recommended for you": what is like the things bought before (the same category, the same
  // tiles) and was not bought yet. Nothing for a customer with no orders: the shelves serve them.
  const forYou = useMemo(() => {
    const had = new Set((bought.data ?? []).map((b) => b.master));
    if (!had.size) return [];
    const tagsOf = (p: (typeof all)[number]) => [...new Set(p.sizes.flatMap((z) => z.tag_ids ?? []))];
    const mine = all.filter((p) => p.sizes.some((z) => had.has(masterOf(z.id))));
    const likedCats = new Set(mine.map((p) => p.lead.category_id));
    const likedTags = new Set(mine.flatMap(tagsOf));
    const liked = all
      .filter((p) => p.in_stock && !p.lead.is_combo && !p.sizes.some((z) => had.has(masterOf(z.id))))
      .map((p) => ({ p, score: (likedCats.has(p.lead.category_id) ? 2 : 0) + tagsOf(p).filter((id) => likedTags.has(id)).length }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.p);
    return mixBakeries(liked, shops.data).slice(0, SHELF_MAX);
  }, [bought.data, all, shops.data]);
  // The row of the hour: bread and buns in the morning, snacks and juice at tea time.
  const hour = hourInIndia();
  const mood = hour >= 6 && hour < 11 ? "breakfast" : hour >= 15 && hour < 19 ? "tea" : null;
  const moodList = useMemo(() => {
    if (!mood) return [];
    const catName = new Map((cats.data ?? []).map((x) => [x.id, `${x.name} ${x.name_ta ?? ""}`]));
    const fit = all.filter((p) => {
      if (!p.in_stock || p.lead.is_combo) return false;
      const text = `${catName.get(p.lead.category_id ?? "") ?? ""} ${p.lead.name} ${p.lead.name_ta ?? ""}`.toLowerCase();
      return MOOD_WORDS[mood].some((w) => text.includes(w));
    });
    return mixBakeries(fit, shops.data).slice(0, SHELF_MAX);
  }, [mood, all, cats.data, shops.data]);
  const budget = useMemo(() => budgetTiles(products), [products]);
  const terms = useDeliveryTerms("bakery", pincode);
  // How a shelf is dressed, from its name: the best sellers wear a gold tag.
  const shelfLook = (x: { name: string; search_words: string | null }): { sub?: string; flag?: string } => {
    const w = `${x.name} ${x.search_words ?? ""}`.toLowerCase();
    return /best|top sell|favou?rite|popular/.test(w) ? { sub: t("bk_bestSub"), flag: t("bk_bestFlag") } : /hot|season|trend/.test(w) ? { sub: t("bk_hotSub") } : {};
  };
  const spot = (x: (typeof festive)[number]) => (
    <FestiveSpot key={x.tag.id} live={x.live} name={localName(x.tag)} products={x.list} basket={basket} hideShop={!several} onAll={() => router.push(`/bakery/list?tag=${x.tag.id}`)} />
  );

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

          {/* The festival that is nearest, in its own colours */}
          {festive[0] ? spot(festive[0]) : null}

          {/* Custom cakes: show a picture, the bakery tells the price */}
          <CakeEntry addressId={address?.id} onPlace={onCakeCard} />

          {forYou.length >= 3 ? <BakeryRow title={t("bk_forYou")} sub={t("bk_forYouSub")} products={forYou} basket={basket} hideShop={!several} /> : null}

          <ComboRow products={combos} catalog={catalog.data} basket={basket} screen={screen} />

          <BudgetTiles tiles={budget} minOrder={terms.data?.minOrder} width={screen} onOpen={(under) => router.push(`/bakery/list?under=${under}`)} />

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

          {/* The next festival after it */}
          {festive.slice(1).map(spot)}

          {mood && moodList.length >= 3 ? <BakeryRow title={t(mood === "tea" ? "bk_teaTime" : "bk_breakfast")} sub={t(mood === "tea" ? "bk_teaSub" : "bk_breakfastSub")} products={moodList} basket={basket} hideShop={!several} /> : null}

          {shelves.map((x) => (
            <BakeryRow key={x.id} title={localName(x)} {...shelfLook(x)} products={(byTag.get(x.id) ?? []).slice(0, SHELF_MAX)} basket={basket} hideShop={!several} onAll={(byTag.get(x.id)?.length ?? 0) > 3 ? () => router.push(`/bakery/list?tag=${x.id}`) : undefined} />
          ))}

          <BakeryRow title={t("bk_again")} sub={t("bk_againSub")} products={again} basket={basket} hideShop={!several} />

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
