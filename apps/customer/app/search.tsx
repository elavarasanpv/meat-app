import { useMemo, useState, type ReactNode } from "react";
import { Keyboard, Modal, Pressable, ScrollView, TextInput, View, useWindowDimensions, type ImageSourcePropType } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "@/components/AppText";
import { CartBar, CART_BAR_SPACE } from "@/components/CartBar";
import { BasketConfirm, GroceryCard, MiniCard } from "@/components/GroceryHome";
import { Icon, type IconName } from "@/components/Icon";
import { Photo } from "@/components/Photo";
import { ProductCard } from "@/components/ProductCard";
import { SearchHint } from "@/components/SearchHint";
import { ErrorState, ListSkeleton } from "@/components/States";
import { VoiceSheet } from "@/components/VoiceSheet";
import { byPopularity, useCategories, useProductStats, useProducts, useSubcategories, type Product } from "@/hooks/useCatalog";
import { useGroceryBought, useGroceryCatalog, useGroceryCategories, type GroceryItem } from "@/hooks/useGrocery";
import { useGroceryBasket } from "@/hooks/useGroceryBasket";
import { offerTag, useHomePincode, useOfferForProduct } from "@/hooks/useOffers";
import { useLocalName, useT } from "@/i18n";
import { categoryImage, groceryThumb, productImage } from "@/lib/images";
import { queryState } from "@/lib/network";
import { buildGroceryIndex, searchGrocery, type BrandGroup, type Phrase } from "@/lib/grocerySearch";
import { buildTargets, searchProducts } from "@/lib/search";
import { bakeryTargets } from "@/lib/bakerySearch";
import { BakeryCard, PictureTile } from "@/components/BakeryBits";
import { groupProducts, useBakeryCatalog, useBakeryCategories, useBakeryShops, useBakeryTags, type BakeryProduct } from "@/hooks/useBakery";
import { ShopCard } from "@/components/BakeryShops";
import { useBakeryBasket } from "@/hooks/useBakeryBasket";
import { toQuery } from "@/lib/voice";
import { type Vertical, useCart } from "@/store/cart";
import { useRecentSearches } from "@/store/recent";
import { useVertical } from "@/store/vertical";
import { Accent, fonts, radius, useTheme } from "@/theme";

const GAP = 12;
/** Price chips on grocery results: under the first, between each pair, above the last. */
const PRICE_EDGES = [50, 100, 200, 500];
const bandOf = (price: number) => PRICE_EDGES.filter((edge) => price >= edge).length;
type Sort = "low" | "high" | "save";
/**
 * A pack size as a chip: "500ml", "500 ML" and "0.5 L" written by different shops are one
 * size. `order` lines the chips up: weights, then volumes, then counts, small to large.
 */
type Size = { key: string; label: string; order: number };
function sizeOf(pack: string | null | undefined): Size | null {
  const text = pack?.trim();
  if (!text) return null;
  const m = /^(\d+(?:\.\d+)?)\s*(g|gm|gms|gram|grams|kg|kgs|ml|l|ltr|litre|litres|liter|pcs|pc|nos)$/i.exec(text);
  if (!m) return { key: text.toLowerCase(), label: text, order: 4e9 };
  const n = Number(m[1]);
  const u = m[2].toLowerCase();
  const weight = u.startsWith("g") || u.startsWith("kg");
  const volume = u === "ml" || u.startsWith("l");
  const big = u.startsWith("kg") || u.startsWith("l");
  const base = weight || volume ? n * (big ? 1000 : 1) : n;
  const show = (v: number) => String(Math.round(v * 100) / 100);
  const label = weight ? (base >= 1000 ? `${show(base / 1000)} kg` : `${show(base)} g`) : volume ? (base >= 1000 ? `${show(base / 1000)} L` : `${show(base)} ml`) : `${show(n)} pcs`;
  return { key: label, label, order: (weight ? 0 : volume ? 1e9 : 2e9) + base };
}
const saving = (r: GroceryItem) => (r.mrp != null && r.mrp > r.selling_price ? (r.mrp - r.selling_price) / r.mrp : 0);
/** Most cards a result grid builds; a one-letter query on a big catalog would otherwise draw hundreds. */
const MAX_RESULTS = 60;

/**
 * Search belongs to the section the customer came from: Meat & fish searches the meat
 * catalog, Grocery the grocery one, each in its own colour. Before anything is typed the
 * page offers recent searches, popular words, categories to browse and a few products;
 * results come back as the same cards the rest of the section uses.
 *
 * Grocery also helps while the words are being typed: a short list under the search bar
 * completes them ("oi" → Oil, Sunflower Oil), with the matching products already below.
 * Once the words are settled (a suggestion picked, or Search pressed) the list makes way
 * for ways to narrow the results: kinds, sort, price and brand.
 */
export default function SearchScreen() {
  // Fixed for this visit: adding a product must not swap the page to the other section.
  const [vertical] = useState(() => useVertical.getState().vertical);
  return <Accent value={vertical}>{vertical === "grocery" ? <GrocerySearch /> : vertical === "bakery" ? <BakerySearch /> : <MeatSearch />}</Accent>;
}

/**
 * Bakery search: by name, by flavour and by occasion. "birthday cake" brings
 * the cakes ticked for Birthday first (the tile itself is offered too), then
 * near matches under "Did you mean". Before anything is typed: the categories
 * and the occasions to browse.
 */
type BakeryFilters = { sort: "low" | "high" | null; veg: boolean; eggless: boolean; cat: string | null; flavour: string | null };
type BakeryView = BakeryFilters & { query: string };
const NO_FILTERS: BakeryFilters = { sort: null, veg: false, eggless: false, cat: null, flavour: null };

function BakerySearch() {
  const [query, setQuery] = useState("");
  const { c } = useTheme();
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const cardWidth = Math.floor((width - 40 - GAP) / 2);
  const pincode = useHomePincode();
  const catalog = useBakeryCatalog(pincode);
  const cats = useBakeryCategories();
  const tags = useBakeryTags();
  const basket = useBakeryBasket();
  const shops = useBakeryShops(pincode);
  const qs = queryState(catalog);

  const products = useMemo(() => groupProducts(catalog.data ?? []), [catalog.data]);
  const targets = useMemo(() => bakeryTargets(products, cats.data ?? [], tags.data ?? []), [products, cats.data, tags.data]);
  const { strong, close } = useMemo(() => searchProducts(targets, query, false), [targets, query]);
  // Tiles and categories that have something here.
  const live = useMemo(() => {
    const catIds = new Set(products.map((p) => p.lead.category_id));
    const tagIds = new Set(products.flatMap((p) => p.sizes.flatMap((s) => s.tag_ids ?? [])));
    return { cats: (cats.data ?? []).filter((x) => catIds.has(x.id)), tags: (tags.data ?? []).filter((x) => tagIds.has(x.id)) };
  }, [products, cats.data, tags.data]);
  // The occasions the words name ("birthday", or a word the admin gave the tile).
  const named = useMemo(() => {
    const q = query.toLowerCase().split(/[\s,]+/).filter((w) => w.length >= 3);
    if (!q.length) return [];
    return live.tags.filter((x) => x.kind !== "taste" && [x.name, x.name_ta ?? "", ...(x.search_words ?? "").split(",")].some((w) => { const k = w.trim().toLowerCase(); return !!k && q.some((qw) => k === qw || k.startsWith(qw) || qw.startsWith(k)); }));
  }, [live.tags, query]);
  const card = (p: (typeof products)[number]) => <BakeryCard key={p.key} product={p} width={cardWidth} basket={basket} />;
  // The bakeries the words name ("anbu" finds Anbu Bakery).
  const shopHits = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
    if (!words.length) return [];
    return (shops.data ?? []).filter((s) => words.every((w) => s.name.toLowerCase().includes(w)) || words.some((w) => w.length >= 3 && s.name.toLowerCase().split(/\s+/).some((n) => n.startsWith(w))));
  }, [shops.data, query]);

  // Ways to narrow what the words found; they belong to the words, so new words start clean.
  const [view, setView] = useState<BakeryView>({ query: "", ...NO_FILTERS });
  const f = view.query === query ? view : { query, ...NO_FILTERS };
  const set = (patch: Partial<BakeryFilters>) => setView({ ...f, ...patch, query });
  const found = useMemo(() => [...strong, ...close].map((r) => r.product), [strong, close]);
  const tagsOf = (p: BakeryProduct) => p.sizes.flatMap((s) => s.tag_ids ?? []);
  const isVeg = (p: BakeryProduct) => p.lead.food_type === "veg";
  const hasEggless = (p: BakeryProduct) => p.sizes.some((s) => s.options?.egg === "eggless" || s.options?.egg === "both");
  // Only the choices the results really have are offered.
  const offer = useMemo(() => {
    const catIds = new Set(found.map((p) => p.lead.category_id));
    const kinds = (cats.data ?? []).filter((x) => catIds.has(x.id));
    const inKind = f.cat ? found.filter((p) => p.lead.category_id === f.cat) : found;
    const tasteIds = new Set(inKind.flatMap(tagsOf));
    return {
      kinds: kinds.length > 1 ? kinds.map((x) => ({ id: x.id, label: localName(x), n: found.filter((p) => p.lead.category_id === x.id).length })) : [],
      flavours: (tags.data ?? []).filter((x) => x.kind === "taste" && tasteIds.has(x.id)).map((x) => ({ id: x.id, label: localName(x) })),
      veg: found.some(isVeg) && !found.every(isVeg),
      eggless: found.some(hasEggless),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, cats.data, tags.data, f.cat]);
  const cat = f.cat && offer.kinds.some((k) => k.id === f.cat) ? f.cat : null;
  const flavour = f.flavour && offer.flavours.some((x) => x.id === f.flavour) ? f.flavour : null;
  const narrowed = !!(cat || flavour || f.veg || f.eggless);
  const keep = (p: BakeryProduct) => (!cat || p.lead.category_id === cat) && (!flavour || tagsOf(p).includes(flavour)) && (!f.veg || isVeg(p)) && (!f.eggless || hasEggless(p));
  const order = (list: BakeryProduct[]) =>
    // What can be bought now stays ahead of what is out of stock, whatever the order.
    f.sort ? [...list].sort((a, b) => Number(b.in_stock) - Number(a.in_stock) || (f.sort === "low" ? a.lead.selling_price - b.lead.selling_price : b.lead.selling_price - a.lead.selling_price)) : list;
  // Sorted or narrowed, the near matches join the list: one list in the order asked for.
  const one = narrowed || !!f.sort;
  const main = order((one ? found : strong.map((r) => r.product)).filter(keep));
  const near = one ? [] : close.map((r) => r.product);
  const showRail = found.length > 1 && (found.length > 3 || offer.kinds.length > 0 || offer.flavours.length > 0);

  return (
    <Frame vertical="bakery" query={query} setQuery={setQuery}>
      {qs.loading ? <Pad><ListSkeleton rows={2} height={cardWidth * 1.3} /></Pad> : null}
      {qs.failed ? <Pad><ErrorState onRetry={() => catalog.refetch()} /></Pad> : null}

      {/* A bakery by its name */}
      {shopHits.length > 0 ? (
        <View style={{ gap: 12 }}>
          <Heading title={t("bk_shopsFound")} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}>
            {shopHits.map((s) => <ShopCard key={s.dealer_id} shop={s} width={200} />)}
          </ScrollView>
        </View>
      ) : null}

      {query.trim().length === 0 ? (
        <>
          {live.cats.length > 0 ? (
            <View style={{ gap: 12 }}>
              <Heading title={t("srBrowse")} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}>
                {live.cats.map((x) => <PictureTile key={x.id} name={localName(x)} imagePath={x.image_path} width={84} onPress={() => router.push(`/bakery/category/${x.id}`)} />)}
              </ScrollView>
            </View>
          ) : null}
          {live.tags.some((x) => x.kind === "occasion") ? (
            <View style={{ gap: 12 }}>
              <Heading title={t("bk_byOccasion")} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 6 }}>
                {live.tags.filter((x) => x.kind === "occasion").map((x) => <PictureTile key={x.id} round name={localName(x)} imagePath={x.image_path} width={70} cell={78} onPress={() => router.push(`/bakery/list?tag=${x.id}`)} />)}
              </ScrollView>
            </View>
          ) : null}
        </>
      ) : (
        <Results query={query} strong={one ? main.length : strong.length} close={one ? (found.length ? 1 : 0) : close.length} ready={!qs.loading && !qs.failed}>
          {showRail ? (
            <BakeryRail
              sort={f.sort}
              onSort={(sort) => set({ sort })}
              veg={offer.veg ? f.veg : null}
              onVeg={() => set({ veg: !f.veg })}
              eggless={offer.eggless ? f.eggless : null}
              onEggless={() => set({ eggless: !f.eggless })}
              kinds={offer.kinds}
              kind={cat}
              onKind={(id) => set({ cat: id, flavour: null })}
              flavours={offer.flavours}
              flavour={flavour}
              onFlavour={(id) => set({ flavour: id })}
            />
          ) : null}
          {named.length > 0 && !one ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 6 }}>
              {named.map((x) => <PictureTile key={x.id} round name={localName(x)} imagePath={x.image_path} width={64} cell={72} onPress={() => router.push(`/bakery/list?tag=${x.id}`)} />)}
            </ScrollView>
          ) : null}
          {main.length > 0 ? <Grid>{main.slice(0, MAX_RESULTS).map(card)}</Grid> : null}
          {one && !main.length ? (
            <View style={{ alignItems: "center", gap: 10, paddingHorizontal: 32, paddingTop: 20 }}>
              <AppText variant="bodyBold" style={{ textAlign: "center" }}>{t("bk_srNoMatch")}</AppText>
              <Pressable onPress={() => setView({ query, ...NO_FILTERS })} hitSlop={8} accessibilityRole="button" style={{ height: 40, paddingHorizontal: 16, borderRadius: 20, borderWidth: 1.5, borderColor: c.primary, alignItems: "center", justifyContent: "center" }}>
                <AppText variant="label" color={c.primary}>{t("bk_srClear")}</AppText>
              </Pressable>
            </View>
          ) : null}
          {near.length > 0 ? (
            <View style={{ gap: 12 }}>
              <Heading title={t("didYouMean")} />
              <Grid>{near.map(card)}</Grid>
            </View>
          ) : null}
        </Results>
      )}
    </Frame>
  );
}

/**
 * What narrows a bakery search, in two lines. First: the order (a small sheet), Veg, Eggless and the
 * kinds of product found (Cakes, Hot snacks). Second: the flavours of what is showing. One tap on, the
 * same tap off; a chip is there only when the results have it.
 */
function BakeryRail({
  sort,
  onSort,
  veg,
  onVeg,
  eggless,
  onEggless,
  kinds,
  kind,
  onKind,
  flavours,
  flavour,
  onFlavour,
}: {
  sort: "low" | "high" | null;
  onSort: (v: "low" | "high" | null) => void;
  /** null = not offered */
  veg: boolean | null;
  onVeg: () => void;
  eggless: boolean | null;
  onEggless: () => void;
  kinds: { id: string; label: string; n: number }[];
  kind: string | null;
  onKind: (id: string | null) => void;
  flavours: { id: string; label: string }[];
  flavour: string | null;
  onFlavour: (id: string | null) => void;
}) {
  const { c } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const pill = (on: boolean) => ({ height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: on ? c.tint : c.surface, borderWidth: 1.5, borderColor: on ? c.primary : c.border, flexDirection: "row", alignItems: "center", gap: 6 }) as const;
  const chip = (key: string, label: string, on: boolean, press: () => void, mark?: ReactNode) => (
    <Pressable key={key} onPress={press} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={label} style={pill(on)}>
      {mark}
      <AppText variant="label" color={on ? c.primary : c.ink} style={{ fontSize: 13 }}>{label}</AppText>
    </Pressable>
  );
  const sorts: ["low" | "high" | null, string][] = [[null, t("bk_srBest")], ["low", t("srSortLow")], ["high", t("srSortHigh")]];
  const sortLabel = sorts.find(([k]) => k === sort)![1];
  const vegMark = (
    <View style={{ width: 14, height: 14, borderRadius: 3, borderWidth: 1.5, borderColor: "#1E8A4F", alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: "#1E8A4F" }} />
    </View>
  );

  return (
    <View style={{ gap: 10 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 8, alignItems: "center" }}>
        <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${t("srSort")}: ${sortLabel}`} style={pill(!!sort)}>
          <AppText variant="label" color={sort ? c.primary : c.ink} style={{ fontSize: 13 }}>{sort ? sortLabel : t("srSort")}</AppText>
          <Icon name="chevronDown" color={sort ? c.primary : c.ink} size={16} />
        </Pressable>
        {veg != null ? chip("veg", t("bk_veg"), veg, onVeg, vegMark) : null}
        {eggless != null ? chip("eggless", t("bk_eggless"), eggless, onEggless) : null}
        {kinds.length > 0 ? <View style={{ width: 1, height: 22, marginHorizontal: 4, backgroundColor: c.border }} /> : null}
        {kinds.map((k) => chip(`kind${k.id}`, `${k.label} · ${k.n}`, kind === k.id, () => onKind(kind === k.id ? null : k.id)))}
      </ScrollView>
      {flavours.length > 1 || (flavours.length === 1 && flavour) ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 8, alignItems: "center" }}>
          <AppText variant="label" muted style={{ fontSize: 13 }}>{t("bk_flavours")}</AppText>
          {flavours.map((x) => {
            const on = flavour === x.id;
            return (
              <Pressable key={x.id} onPress={() => onFlavour(on ? null : x.id)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={x.label} style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: on ? c.primary : c.tintSoft, borderWidth: 1, borderColor: on ? c.primary : c.tint, alignItems: "center", justifyContent: "center" }}>
                <AppText variant="label" color={on ? c.onPrimary : c.primary} style={{ fontSize: 13 }}>{x.label}</AppText>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable onPress={() => setOpen(false)} accessibilityLabel={t("close")} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" }}>
          <Pressable onPress={() => {}} style={{ backgroundColor: c.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 18, paddingHorizontal: 20, paddingBottom: 16 + insets.bottom, gap: 4 }}>
            <AppText variant="title" style={{ fontSize: 18, marginBottom: 6 }}>{t("bk_srSortBy")}</AppText>
            {sorts.map(([key, label]) => {
              const on = sort === key;
              return (
                <Pressable
                  key={key ?? "best"}
                  onPress={() => {
                    onSort(key);
                    setOpen(false);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={{ minHeight: 52, flexDirection: "row", alignItems: "center", gap: 12 }}
                >
                  <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? c.primary : c.border, alignItems: "center", justifyContent: "center" }}>
                    {on ? <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: c.primary }} /> : null}
                  </View>
                  <AppText variant={on ? "bodyBold" : "body"} style={{ flex: 1 }}>{label}</AppText>
                </Pressable>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function MeatSearch() {
  const t = useT();
  const router = useRouter();
  const localName = useLocalName();
  const { width } = useWindowDimensions();
  const cardWidth = Math.floor((width - 40 - GAP) / 2);
  const products = useProducts(null, "orderable"); // tomorrow's products can be found and ordered too
  const categories = useCategories();
  const subcategories = useSubcategories();
  const stats = useProductStats();
  const offerFor = useOfferForProduct();
  const remember = useRecentSearches((s) => s.add);
  const [query, setQuery] = useState("");

  const targets = useMemo(
    () => buildTargets(products.data ?? [], categories.data ?? [], subcategories.data ?? []),
    [products.data, categories.data, subcategories.data],
  );
  const { strong, close } = useMemo(() => searchProducts(targets, query), [targets, query]);
  const popular = useMemo(() => byPopularity(products.data ?? [], stats.data).slice(0, 6), [products.data, stats.data]);
  const browse = useMemo(
    () =>
      (categories.data ?? [])
        .map((cat) => ({ id: cat.id, label: localName(cat), image: categoryImage(cat.name), count: (products.data ?? []).filter((p) => p.category_id === cat.id).length }))
        .filter((b) => b.count > 0),
    [categories.data, products.data, localName],
  );

  const card = (p: Product) => {
    const open = () => {
      remember("meat", query);
      router.push(`/product/${p.id}`);
    };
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
        onPress={open}
        onAdd={open}
        offerTag={offer ? offerTag(offer) : null}
      />
    );
  };
  const qs = queryState(products);

  return (
    <Frame vertical="meat" query={query} setQuery={setQuery}>
      {qs.loading ? <Pad><ListSkeleton rows={2} height={cardWidth * 1.3} /></Pad> : null}
      {qs.failed ? <Pad><ErrorState onRetry={() => products.refetch()} /></Pad> : null}

      {query.trim().length === 0 ? (
        <>
          <Browse title={t("srBrowse")} tiles={browse} onPick={(b) => setQuery(b.label)} />
          {popular.length > 0 ? (
            <View style={{ gap: 12 }}>
              <Heading title={t("popular")} />
              <Grid>{popular.map(card)}</Grid>
            </View>
          ) : null}
        </>
      ) : (
        <Results query={query} strong={strong.length} close={close.length} ready={!qs.loading && !qs.failed}>
          {strong.length > 0 ? <Grid>{strong.slice(0, MAX_RESULTS).map((r) => card(r.product))}</Grid> : null}
          {close.length > 0 ? (
            <View style={{ gap: 12 }}>
              <Heading title={t("didYouMean")} />
              <Grid>{close.map((r) => card(r.product))}</Grid>
            </View>
          ) : null}
        </Results>
      )}
    </Frame>
  );
}

function GrocerySearch() {
  const { c } = useTheme();
  const t = useT();
  const router = useRouter();
  const localName = useLocalName();
  const { width } = useWindowDimensions();
  const cardWidth = Math.floor((width - 40 - GAP) / 2);
  const pincode = useHomePincode();
  const catalog = useGroceryCatalog(pincode);
  const cats = useGroceryCategories();
  const bought = useGroceryBought();
  const basket = useGroceryBasket(pincode);
  const remember = useRecentSearches((s) => s.add);
  const [query, setQuery] = useState("");

  const items = catalog.data ?? [];
  const index = useMemo(() => buildGroceryIndex(catalog.data ?? [], cats.data ?? []), [catalog.data, cats.data]);
  const found = useMemo(() => searchGrocery(index, query), [index, query]);
  // The words are settled once a suggestion is picked or Search is pressed; typing again unsettles them.
  const [settled, setSettled] = useState<string | null>(null);
  const typing = query.trim().length > 0 && settled !== query;
  const settle = (q: string) => {
    setQuery(q);
    setSettled(q);
  };
  // The brand chip belongs to the words it was picked under; new words start from "All" again.
  const [pick, setPick] = useState<{ query: string; brand: string } | null>(null);
  const brand = pick && pick.query === query ? pick.brand : null;
  const narrowable = !found.brandQuery && found.brands.length > 1;
  const ofBrand = useMemo(
    () => (brand && narrowable ? found.results.filter((r) => r.brand?.trim().toLowerCase() === brand.toLowerCase()) : found.results),
    [found.results, brand, narrowable],
  );
  // Sort and price belong to the words too.
  const [view, setView] = useState<{ query: string; sort: Sort | null; band: number | null; size: string | null }>({ query: "", sort: null, band: null, size: null });
  // The pack sizes among the results ("500 ml", "1 L"); a picked size narrows the price chips too.
  const sizes = useMemo(() => {
    const map = new Map<string, Size>();
    for (const r of ofBrand) {
      const z = sizeOf(r.pack_size);
      if (z) map.set(z.key, z);
    }
    return [...map.values()].sort((a, b) => a.order - b.order);
  }, [ofBrand]);
  const size = view.query === query && view.size != null && sizes.some((z) => z.key === view.size) ? view.size : null;
  const ofSize = useMemo(() => (size == null ? ofBrand : ofBrand.filter((r) => sizeOf(r.pack_size)?.key === size)), [ofBrand, size]);
  const bands = useMemo(() => [...new Set(ofSize.map((r) => bandOf(r.selling_price)))].sort((a, b) => a - b), [ofSize]);
  const sort = view.query === query ? view.sort : null;
  const band = view.query === query && view.band != null && bands.includes(view.band) ? view.band : null;
  const canSave = useMemo(() => ofBrand.some((r) => saving(r) > 0), [ofBrand]);
  const shown = useMemo(() => {
    const rows = band == null ? ofSize : ofSize.filter((r) => bandOf(r.selling_price) === band);
    if (!sort) return rows.slice(0, MAX_RESULTS);
    const by = sort === "low" ? (a: GroceryItem, b: GroceryItem) => a.selling_price - b.selling_price : sort === "high" ? (a: GroceryItem, b: GroceryItem) => b.selling_price - a.selling_price : (a: GroceryItem, b: GroceryItem) => saving(b) - saving(a);
    // What can be bought now stays ahead of what is out of stock, whatever the order.
    return [...rows].sort((a, b) => Number(b.in_stock) - Number(a.in_stock) || by(a, b)).slice(0, MAX_RESULTS);
  }, [ofSize, band, sort]);
  // A brand was typed ("tata"): lay its products out brand by brand, or shelf by shelf when it is one brand.
  const groups = useMemo(() => {
    if (!found.brandQuery) return null;
    const byBrand = found.brands.length > 1;
    const out = new Map<string, { key: string; label: string; rows: GroceryItem[] }>();
    for (const r of shown) {
      const cat = byBrand ? undefined : (cats.data ?? []).find((x) => x.id === r.category_id);
      const label = byBrand ? (r.brand?.trim() ?? "") : cat ? localName(cat) : "";
      const key = label.toLowerCase();
      const g = out.get(key);
      if (g) g.rows.push(r);
      else out.set(key, { key, label, rows: [r] });
    }
    return out.size > 1 ? [...out.values()] : null;
  }, [found.brandQuery, found.brands.length, shown, cats.data, localName]);

  const boughtItems = useMemo(() => {
    const byId = new Map((catalog.data ?? []).map((r) => [r.master_product_id, r]));
    return (bought.data ?? []).map((id) => byId.get(id)).filter((r): r is GroceryItem => !!r).slice(0, 10);
  }, [bought.data, catalog.data]);
  const deals = useMemo(
    () =>
      (catalog.data ?? [])
        .filter((r) => r.in_stock && r.mrp != null && r.mrp > r.selling_price)
        .sort((a, b) => (b.mrp! - b.selling_price) / b.mrp! - (a.mrp! - a.selling_price) / a.mrp!)
        .slice(0, 6),
    [catalog.data],
  );
  const browse = useMemo(
    () =>
      (cats.data ?? [])
        .filter((x) => !!x.parent_id)
        .map((x) => ({ id: x.id, label: localName(x), image: groceryThumb(x.image_path), count: (catalog.data ?? []).filter((r) => r.category_id === x.id).length }))
        .filter((b) => b.count > 0)
        .slice(0, 14),
    [cats.data, catalog.data, localName],
  );

  const props = (r: GroceryItem) => ({
    item: r,
    qty: basket.qtyOf(r.master_product_id),
    onAdd: () => {
      remember("grocery", query);
      basket.add(r);
    },
    onStep: (d: 1 | -1) => basket.step(r, d),
    onOpen: () => {
      remember("grocery", query);
      router.push(`/grocery/item/${r.master_product_id}`);
    },
  });
  const card = (r: GroceryItem) => <GroceryCard key={r.master_product_id} width={cardWidth} {...props(r)} />;
  const cs = queryState(catalog);

  return (
    <Frame vertical="grocery" query={query} setQuery={setQuery} onSettle={setSettled} after={<BasketConfirm basket={basket} />}>
      {cs.loading ? <Pad><ListSkeleton rows={2} height={cardWidth * 1.2} /></Pad> : null}
      {cs.failed ? <Pad><ErrorState onRetry={() => catalog.refetch()} /></Pad> : null}

      {query.trim().length === 0 ? (
        <>
          <Browse title={t("srBrowse")} tiles={browse} onPick={(b) => router.push(`/grocery/category/${b.id}`)} />
          {boughtItems.length > 0 ? (
            <View style={{ gap: 12 }}>
              <Heading title={t("boughtBefore")} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 10, paddingBottom: 6 }}>
                {boughtItems.map((r) => <MiniCard key={r.master_product_id} width={136} {...props(r)} />)}
              </ScrollView>
            </View>
          ) : null}
          {deals.length > 0 ? (
            <View style={{ gap: 12 }}>
              <Heading title={t("srDeals")} icon="tag" color={c.primary} />
              <Grid>{deals.map(card)}</Grid>
            </View>
          ) : null}
        </>
      ) : (
        <Results query={query} strong={shown.length} close={found.shelves.length} ready={!cs.loading && !cs.failed && items.length > 0}>
          {found.corrected ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", marginHorizontal: 20, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: c.tint }}>
              <Icon name="sparkle" color={c.primary} size={14} />
              <AppText variant="caption" color={c.primary} style={{ flexShrink: 1 }}>{t("srShowing", { q: found.corrected })}</AppText>
            </View>
          ) : null}
          {typing && found.suggestions.length > 0 ? (
            <Suggestions
              rows={found.suggestions}
              onPick={(q) => {
                Keyboard.dismiss();
                remember("grocery", q);
                settle(q);
              }}
            />
          ) : null}
          {!typing && found.phrases.length > 0 ? <PhraseRail phrases={found.phrases} onPick={settle} /> : null}
          {ofBrand.length > 1 ? (
            <FilterRail
              sort={sort}
              onSort={(v) => setView({ query, sort: v, band, size })}
              sizes={sizes.length > 1 ? sizes : []}
              size={size}
              onSize={(v) => setView({ query, sort, band, size: v })}
              bands={bands.length > 1 || band != null ? bands : []}
              band={band}
              onBand={(v) => setView({ query, sort, band: v, size })}
              canSave={canSave}
            />
          ) : null}
          {narrowable ? <BrandRail brands={found.brands} total={found.results.length} active={brand} onPick={(b) => setPick(b ? { query, brand: b } : null)} /> : null}
          {groups ? (
            groups.map((g) => (
              <View key={g.key} style={{ gap: 12 }}>
                <GroupHead label={g.label} count={g.rows.length} />
                <Grid>{g.rows.map(card)}</Grid>
              </View>
            ))
          ) : shown.length > 0 ? (
            <Grid>{shown.map(card)}</Grid>
          ) : null}
          {found.shelves.length > 0 ? (
            <View style={{ gap: 10 }}>
              <Heading title={t("srShelf")} />
              {found.shelves.slice(0, 3).map(({ cat, count }) => (
                <ShelfRow key={cat.id} label={localName(cat)} image={groceryThumb(cat.image_path)} count={count} onPress={() => router.push(`/grocery/category/${cat.id}`)} />
              ))}
            </View>
          ) : null}
        </Results>
      )}
    </Frame>
  );
}

/** The list under the search bar while typing: what the words may become, each with a pack that has it. The typed word is plain, the rest bold. */
function Suggestions({ rows, onPick }: { rows: Phrase<GroceryItem>[]; onPick: (q: string) => void }) {
  const { c } = useTheme();
  return (
    <View style={{ marginHorizontal: 20, borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
      {rows.map((p, i) => {
        const text = [p.before, p.word, p.after].filter(Boolean).join(" ");
        const img = groceryThumb(p.item.image_path);
        return (
          <Pressable
            key={p.key}
            onPress={() => onPick(text)}
            accessibilityRole="button"
            accessibilityLabel={text}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: pressed ? c.tintSoft : "transparent", borderTopWidth: i === 0 ? 0 : 1, borderTopColor: c.border })}
          >
            <View style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
              {img ? <Photo source={img} width={42} style={{ width: 34, height: 34 }} /> : <Icon name="search" color={c.primary} size={16} />}
            </View>
            <AppText variant="body" style={{ flex: 1, fontSize: 15 }}>
              {p.before ? <AppText variant="bodyBold" style={{ fontSize: 15 }}>{p.before} </AppText> : null}
              {p.word}
              {p.after ? <AppText variant="bodyBold" style={{ fontSize: 15 }}> {p.after}</AppText> : null}
            </AppText>
            <Icon name="search" color={c.muted} size={16} />
          </Pressable>
        );
      })}
    </View>
  );
}

/** Size, price and sort for the results: one tap on, the same tap off. Size and price chips come only for the pack sizes and price ranges the results have. */
function FilterRail({ sort, onSort, sizes, size, onSize, bands, band, onBand, canSave }: { sort: Sort | null; onSort: (v: Sort | null) => void; sizes: Size[]; size: string | null; onSize: (v: string | null) => void; bands: number[]; band: number | null; onBand: (v: number | null) => void; canSave: boolean }) {
  const { c } = useTheme();
  const t = useT();
  const chip = (key: string, label: string, on: boolean, press: () => void) => (
    <Pressable
      key={key}
      onPress={press}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: on ? c.tint : c.surface, borderWidth: 1.5, borderColor: on ? c.primary : c.border, alignItems: "center", justifyContent: "center" }}
    >
      <AppText variant="label" color={on ? c.primary : c.ink} style={{ fontSize: 13 }}>{label}</AppText>
    </Pressable>
  );
  const head = (label: string) => <AppText key={label} variant="label" muted style={{ fontSize: 13 }}>{label}</AppText>;
  const rule = (key: string) => <View key={key} style={{ width: 1, height: 22, marginHorizontal: 4, backgroundColor: c.border }} />;
  const sorts: [Sort, string][] = [["low", t("srSortLow")], ["high", t("srSortHigh")]];
  if (canSave) sorts.push(["save", t("srSortSave")]);
  const bandLabel = (b: number) =>
    b === 0 ? t("srUnder", { n: PRICE_EDGES[0] }) : b === PRICE_EDGES.length ? t("srAbove", { n: PRICE_EDGES[b - 1] }) : t("srBetween", { a: PRICE_EDGES[b - 1], b: PRICE_EDGES[b] });
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 8, alignItems: "center" }}>
      {sizes.length > 0 ? head(t("srSize")) : null}
      {sizes.map((z) => chip(`size${z.key}`, z.label, size === z.key, () => onSize(size === z.key ? null : z.key)))}
      {sizes.length > 0 ? rule("afterSize") : null}
      {bands.length > 0 ? head(t("srPrice")) : null}
      {bands.map((b) => chip(`band${b}`, bandLabel(b), band === b, () => onBand(band === b ? null : b)))}
      {bands.length > 0 ? rule("afterPrice") : null}
      {head(t("srSort"))}
      {sorts.map(([key, label]) => chip(key, label, sort === key, () => onSort(sort === key ? null : key)))}
    </ScrollView>
  );
}

/** "Toor Dal", "Moong Dal": ways to say it more exactly, read off the packs that matched. The typed word is plain, the rest bold. */
function PhraseRail({ phrases, onPick }: { phrases: Phrase<GroceryItem>[]; onPick: (q: string) => void }) {
  const { c } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
      {phrases.map((p) => {
        const text = [p.before, p.word, p.after].filter(Boolean).join(" ");
        const img = groceryThumb(p.item.image_path);
        return (
          <Pressable
            key={p.key}
            onPress={() => onPick(text)}
            accessibilityRole="button"
            accessibilityLabel={text}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, height: 48, paddingLeft: 5, paddingRight: 14, borderRadius: 24, backgroundColor: pressed ? c.tint : c.surface, borderWidth: 1, borderColor: c.border })}
          >
            <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
              {img ? <Photo source={img} width={38} style={{ width: 30, height: 30 }} /> : <Icon name="search" color={c.primary} size={16} />}
            </View>
            <AppText variant="body" style={{ fontSize: 14 }}>
              {p.before ? <AppText variant="bodyBold" style={{ fontSize: 14 }}>{p.before} </AppText> : null}
              {p.word}
              {p.after ? <AppText variant="bodyBold" style={{ fontSize: 14 }}> {p.after}</AppText> : null}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** The brands among the results, each with how many it has; picking one keeps only that brand. */
function BrandRail({ brands, total, active, onPick }: { brands: BrandGroup<GroceryItem>[]; total: number; active: string | null; onPick: (brand: string | null) => void }) {
  const { c } = useTheme();
  const t = useT();
  const chip = (key: string, label: string, count: number, on: boolean, press: () => void, item?: GroceryItem) => {
    const img = item ? groceryThumb(item.image_path) : undefined;
    return (
      <Pressable
        key={key}
        onPress={press}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        accessibilityLabel={`${label}, ${count}`}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 40, paddingLeft: item ? 5 : 14, paddingRight: 6, borderRadius: 20, backgroundColor: on ? c.tint : c.surface, borderWidth: 1.5, borderColor: on ? c.primary : c.border }}
      >
        {item ? (
          <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: on ? c.surface : c.tintSoft, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
            {img ? <Photo source={img} width={30} style={{ width: 24, height: 24 }} /> : <AppText variant="label" color={c.primary}>{label.charAt(0).toUpperCase()}</AppText>}
          </View>
        ) : null}
        <AppText variant="label" color={on ? c.primary : c.ink} style={{ fontSize: 13 }}>{label}</AppText>
        <View style={{ minWidth: 24, height: 24, paddingHorizontal: 7, borderRadius: 12, backgroundColor: on ? c.primary : c.tintSoft, alignItems: "center", justifyContent: "center" }}>
          <AppText variant="caption" color={on ? "#FFFFFF" : c.muted} style={{ fontSize: 11.5 }}>{count}</AppText>
        </View>
      </Pressable>
    );
  };
  return (
    <View style={{ gap: 8 }}>
      <AppText variant="label" muted style={{ paddingHorizontal: 20 }}>{t("srBrands")}</AppText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
        {chip("*", t("srAll"), total, active === null, () => onPick(null))}
        {brands.map((b) => {
          const on = active?.toLowerCase() === b.brand.toLowerCase();
          return chip(b.brand, b.brand, b.count, on, () => onPick(on ? null : b.brand), b.item);
        })}
      </ScrollView>
    </View>
  );
}

/** Heads one brand's (or one shelf's) cards when the results are laid out in groups. */
function GroupHead({ label, count }: { label: string; count: number }) {
  const { c } = useTheme();
  const t = useT();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20 }}>
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
        <AppText variant="bodyBold" color={c.primary}>{(label || "?").charAt(0).toUpperCase()}</AppText>
      </View>
      <View style={{ flex: 1 }}>
        <AppText variant="title" style={{ fontSize: 16, lineHeight: 21 }}>{label || t("srAll")}</AppText>
        <AppText variant="caption" muted>{count === 1 ? t("srCountOne") : t("srCount", { n: count })}</AppText>
      </View>
    </View>
  );
}

/** The shelf the words belong to ("Atta, rice & dal"): one tap opens everything on it. */
function ShelfRow({ label, image, count, onPress }: { label: string; image?: ImageSourcePropType; count: number; onPress: () => void }) {
  const { c } = useTheme();
  const t = useT();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 20, padding: 10, borderRadius: 18, backgroundColor: pressed ? c.tintSoft : c.surface, borderWidth: 1, borderColor: c.border })}
    >
      <View style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
        {image ? <Photo source={image} width={52} style={{ width: 44, height: 44 }} /> : <AppText variant="title" color={c.primary}>{label.charAt(0)}</AppText>}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="bodyBold">{label}</AppText>
        <AppText variant="caption" muted>{count === 1 ? t("srCountOne") : t("srCount", { n: count })}</AppText>
      </View>
      <View style={{ transform: [{ rotate: "180deg" }] }}>
        <Icon name="back" color={c.muted} size={18} />
      </View>
    </Pressable>
  );
}

/** The page around both searches: the search bar with voice, recent and popular words, then the section's own content. */
function Frame({ vertical, query, setQuery, onSettle, children, after }: { vertical: Vertical; query: string; setQuery: (q: string) => void; /** The words are final for now: Search pressed, a chip picked, or spoken. */ onSettle?: (q: string) => void; children: ReactNode; after?: ReactNode }) {
  const { c } = useTheme();
  const t = useT();
  const router = useRouter();
  const { voice } = useLocalSearchParams<{ voice?: string }>();
  const [voiceOpen, setVoiceOpen] = useState(voice === "1");
  const [heard, setHeard] = useState<{ text: string; query: string } | null>(null);
  const hasCart = useCart((s) => s.items.length > 0);
  const insets = useSafeAreaInsets();
  const recent = useRecentSearches((s) => s.recent[vertical]) ?? [];
  const remember = useRecentSearches((s) => s.add);
  const forget = useRecentSearches((s) => s.clear);
  const words = t(vertical === "grocery" ? "searchWordsGrocery" : vertical === "bakery" ? "bk_searchWords" : "searchWords").split(",").map((w) => w.trim()).filter(Boolean);
  const empty = query.trim().length === 0;
  const pick = (q: string) => {
    setQuery(q);
    onSettle?.(q);
  };

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 10 }}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name="back" color={c.ink} />
        </Pressable>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, height: 54, paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.primary }}>
          <Icon name="search" color={c.muted} size={20} />
          {query.length === 0 ? (
            <View style={{ position: "absolute", left: 46, right: 44, top: 0, bottom: 0, justifyContent: "center" }} pointerEvents="none">
              <SearchHint />
            </View>
          ) : null}
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => {
              remember(vertical, query);
              onSettle?.(query);
            }}
            returnKeyType="search"
            autoFocus={voice !== "1"}
            autoCorrect={false}
            autoComplete="off"
            spellCheck={false}
            placeholderTextColor={c.muted}
            style={{ flex: 1, fontFamily: fonts.bodySemi, fontSize: 15, color: c.ink }}
            accessibilityLabel={t(vertical === "grocery" ? "searchGrocery" : vertical === "bakery" ? "bk_search" : "searchPlaceholder")}
          />
          {query ? (
            <Pressable onPress={() => setQuery("")} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("close")}>
              <Icon name="close" color={c.muted} size={18} strokeWidth={2.4} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => setVoiceOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={t("voiceSearch")}
            style={({ pressed }) => ({ width: 40, height: 40, marginRight: -9, borderRadius: 20, backgroundColor: pressed ? c.primaryPressed : c.primary, alignItems: "center", justifyContent: "center" })}
          >
            <Icon name="mic" color="#FFFFFF" size={18} />
          </Pressable>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ paddingTop: 8, paddingBottom: (hasCart ? CART_BAR_SPACE + 20 : 28) + insets.bottom, gap: 24 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {heard && heard.query === query ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", marginHorizontal: 20, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: c.tint }}>
            <Icon name="mic" color={c.primary} size={14} />
            <AppText variant="caption" color={c.primary} style={{ flexShrink: 1 }}>{t("voiceHeard", { text: heard.text })}</AppText>
          </View>
        ) : null}

        {empty && recent.length > 0 ? (
          <View style={{ gap: 12 }}>
            <Heading title={t("srRecent")} action={t("srClear")} onAction={() => forget(vertical)} />
            <Chips words={recent} icon="clock" onPick={pick} />
          </View>
        ) : null}
        {empty ? (
          <View style={{ gap: 12 }}>
            <Heading title={t("srTry")} />
            <Chips words={words} icon="search" onPick={pick} tinted />
            <AppText variant="caption" muted style={{ paddingHorizontal: 20 }}>{t("searchHint")}</AppText>
          </View>
        ) : null}

        {children}
      </ScrollView>

      <CartBar />
      {after}
      <VoiceSheet
        visible={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        onResult={(text) => {
          const q = toQuery(text);
          setHeard({ text, query: q });
          pick(q);
          remember(vertical, q);
          setVoiceOpen(false);
        }}
      />
    </SafeAreaView>
  );
}

/** What a typed query found: the count, the cards, or a plain "nothing found" with a way back to the landing. */
function Results({ query, strong, close, ready, children }: { query: string; strong: number; close: number; ready: boolean; children: ReactNode }) {
  const { c } = useTheme();
  const t = useT();
  if (!ready) return null;
  if (strong === 0 && close === 0) {
    return (
      <View style={{ alignItems: "center", gap: 12, paddingHorizontal: 32, paddingTop: 36 }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center" }}>
          <Icon name="search" color={c.primary} size={30} />
        </View>
        <AppText variant="bodyBold" style={{ textAlign: "center" }}>{t("noResults", { q: query.trim() })}</AppText>
        <AppText variant="caption" muted style={{ textAlign: "center" }}>{t("searchHint")}</AppText>
      </View>
    );
  }
  return (
    <View style={{ gap: 14 }}>
      {strong > 0 ? (
        <AppText variant="label" muted style={{ paddingHorizontal: 20 }}>{strong === 1 ? t("srResultOne") : t("srResults", { n: strong })}</AppText>
      ) : null}
      {children}
    </View>
  );
}

function Pad({ children }: { children: ReactNode }) {
  return <View style={{ paddingHorizontal: 20 }}>{children}</View>;
}

function Grid({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: GAP, paddingHorizontal: 20 }}>{children}</View>;
}

function Heading({ title, action, onAction, icon, color }: { title: string; action?: string; onAction?: () => void; icon?: IconName; color?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20 }}>
      {icon ? <Icon name={icon} color={color ?? c.ink} size={18} /> : null}
      <AppText variant="title" style={{ flex: 1, fontSize: 17, lineHeight: 22 }}>{title}</AppText>
      {action ? (
        <Pressable onPress={onAction} hitSlop={10} accessibilityRole="button">
          <AppText variant="label" color={c.primary}>{action}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Tappable words that fill the search box; they wrap onto as many lines as they need. */
function Chips({ words, icon, onPick, tinted = false }: { words: string[]; icon: IconName; onPick: (w: string) => void; tinted?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 20 }}>
      {words.map((w) => (
        <Pressable
          key={w}
          onPress={() => onPick(w)}
          accessibilityRole="button"
          accessibilityLabel={w}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 7, maxWidth: "100%", minHeight: 38, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 19, backgroundColor: pressed ? c.tint : tinted ? c.tintSoft : c.surface, borderWidth: 1, borderColor: tinted ? c.tint : c.border })}
        >
          <Icon name={icon} color={tinted ? c.primary : c.muted} size={15} />
          <AppText variant="label" style={{ flexShrink: 1, fontSize: 13 }}>{w}</AppText>
        </Pressable>
      ))}
    </View>
  );
}

type Tile = { id: string; label: string; image?: ImageSourcePropType; count: number };

/** A sideways row of categories: photo on the section's tint, name, how many products are inside. */
function Browse({ title, tiles, onPick }: { title: string; tiles: Tile[]; onPick: (tile: Tile) => void }) {
  const { c } = useTheme();
  const t = useT();
  if (tiles.length === 0) return null;
  const W = 118;
  return (
    <View style={{ gap: 12 }}>
      <Heading title={title} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 10, alignItems: "flex-start" }}>
        {tiles.map((b) => (
          <Pressable
            key={b.id}
            onPress={() => onPick(b)}
            accessibilityRole="button"
            accessibilityLabel={b.label}
            style={({ pressed }) => ({ width: W, padding: 8, gap: 8, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, opacity: pressed ? 0.85 : 1 })}
          >
            <View style={{ height: 86, borderRadius: 14, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
              {b.image ? <Photo source={b.image} width={W} style={{ width: "88%", height: "88%" }} /> : <AppText variant="title" color={c.primary} style={{ fontSize: 28 }}>{b.label.charAt(0)}</AppText>}
            </View>
            <View style={{ gap: 2, paddingHorizontal: 2, paddingBottom: 2 }}>
              <AppText variant="bodyBold" style={{ fontSize: 13, lineHeight: 17 }}>{b.label}</AppText>
              <AppText variant="caption" muted style={{ fontSize: 11.5 }}>{b.count === 1 ? t("srCountOne") : t("srCount", { n: b.count })}</AppText>
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
