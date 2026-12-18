import { Pressable, ScrollView, View, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Path } from "react-native-svg";
import { useRouter } from "expo-router";
import { AppText } from "@/components/AppText";
import { Icon } from "@/components/Icon";
import { OfferBadge } from "@/components/GroceryOffers";
import { Photo } from "@/components/Photo";
import { ProductPhoto } from "@/components/ProductPhoto";
import { offerBadge } from "@/hooks/useGrocery";
import { comboView, needsChoosing, type BakeryItem, type BakeryProduct, byWeight, weightText } from "@/hooks/useBakery";
import type { useBakeryBasket } from "@/hooks/useBakeryBasket";
import { useLocalName, useT } from "@/i18n";
import { groceryImage } from "@/lib/images";
import { radius, useTheme } from "@/theme";

type Basket = ReturnType<typeof useBakeryBasket>;

/** The square food mark: green for veg, brown for non-veg, amber for "contains egg". */
export function VegMark({ type, size = 16 }: { type: BakeryItem["food_type"]; size?: number }) {
  if (!type) return null;
  const color = type === "veg" ? "#1E8A4F" : type === "egg" ? "#D98A00" : "#A2341F";
  return (
    <View accessibilityLabel={type} style={{ width: size, height: size, borderRadius: 3, borderWidth: 1.5, borderColor: color, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: size * 0.45, height: size * 0.45, borderRadius: size, backgroundColor: color }} />
    </View>
  );
}

/**
 * A picture tile with its name under it: a category, a flavour or an occasion. `round` draws the picture in a circle.
 * `cell` is the width the tile takes in its row (default `width`): a round picture sits centred in it and its name
 * gets the whole cell, so a long name wraps inside its own column instead of running into the next one.
 */
export function PictureTile({ name, imagePath, width, cell, onPress, round, selected, sub }: { name: string; imagePath: string | null; width: number; cell?: number; onPress: () => void; round?: boolean; selected?: boolean; sub?: string }) {
  const { c } = useTheme();
  const img = groceryImage(imagePath);
  const h = round ? width : Math.round(width * 0.92);
  const w = Math.max(width, cell ?? width);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: !!selected }} style={({ pressed }) => ({ width: w, alignItems: "center", gap: 6, opacity: pressed ? 0.85 : 1 })}>
      <View style={{ width, height: h, borderRadius: round ? width / 2 : 20, backgroundColor: c.tint, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
        {img ? <Photo source={img} width={width} contentFit="cover" style={{ width: "100%", height: "100%" }} /> : <AppText variant="title" color={c.primary} style={{ fontSize: Math.round(width * 0.34), opacity: 0.6 }}>{name.charAt(0)}</AppText>}
        {/* The ring is drawn over the photo: a border on the box itself would shrink the photo and make it load again on every tap. */}
        {selected ? <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: round ? width / 2 : 20, borderWidth: 2.5, borderColor: c.primary }} /> : null}
      </View>
      <AppText variant="label" color={selected ? c.primary : c.ink} numberOfLines={round ? 3 : 2} style={{ width: w - (round ? 2 : 0), fontSize: round ? 12 : 12.5, lineHeight: round ? 15 : 16, textAlign: "center" }}>{name}</AppText>
      {sub ? <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 10.5, marginTop: -4 }}>{sub}</AppText> : null}
    </Pressable>
  );
}

/** "From ₹250" for a product with sizes, "₹40" for one size. */
function usePriceLine() {
  const t = useT();
  return (p: BakeryProduct) => (p.sizes.length > 1 ? t("bk_from", { n: p.lead.selling_price }) : byWeight(p.lead) ? `₹${p.lead.selling_price}/${t("unitKg")}` : `₹${p.lead.selling_price}`);
}

/**
 * Add control of a card, sitting on the corner of its photo: a round "+" that
 * turns into − n + once the item is in the basket. A product with one size and
 * nothing to choose goes straight in; anything else opens its page, where the
 * size, flavour, egg or eggless and the message are picked.
 */
function AddControl({ p, basket, onOpen }: { p: BakeryProduct; basket: Basket; onOpen: () => void }) {
  const { c } = useTheme();
  const t = useT();
  const r = p.lead;
  const h = 34;
  if (!p.in_stock) return null;
  const choose = needsChoosing(p);
  const qty = choose ? basket.qtyOfProduct(p) : basket.qtyOf(r.id);
  const lift = { shadowColor: "#000000", shadowOpacity: 0.18, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 4 };
  if (!choose && qty > 0) {
    return (
      <View style={[{ flexDirection: "row", alignItems: "center", borderRadius: radius.pill, backgroundColor: c.primary, height: h }, lift]}>
        <Pressable onPress={() => basket.step(r.id, -1)} hitSlop={6} accessibilityRole="button" accessibilityLabel="Less" style={{ width: 30, height: h, alignItems: "center", justifyContent: "center" }}><AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 17, lineHeight: 19 }}>−</AppText></Pressable>
        <AppText variant="bodyBold" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 13, minWidth: 18, textAlign: "center" }}>{qty}</AppText>
        <Pressable onPress={() => basket.step(r.id, 1)} hitSlop={6} accessibilityRole="button" accessibilityLabel="More" style={{ width: 30, height: h, alignItems: "center", justifyContent: "center" }}><AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 17, lineHeight: 19 }}>+</AppText></Pressable>
      </View>
    );
  }
  return (
    <Pressable onPress={choose ? onOpen : () => basket.add(r)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${t("add")} ${r.name}`} style={({ pressed }) => [{ width: h, height: h, borderRadius: h / 2, backgroundColor: pressed ? c.primaryPressed : c.primary, alignItems: "center", justifyContent: "center" }, lift]}>
      <AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 20, lineHeight: 22 }}>+</AppText>
      {choose && qty > 0 ? (
        <View style={{ position: "absolute", top: -5, right: -5, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.primary, alignItems: "center", justifyContent: "center" }}>
          <AppText variant="label" color={c.primary} numberOfLines={1} style={{ fontSize: 10, lineHeight: 13 }}>{byWeight(r) ? weightText(qty) : qty}</AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * The card both grids and rows use: a white card, the photo inset with round
 * corners, the name and the price under it, the add button on the photo's
 * corner, and a tinted foot naming the bakery (where products of several
 * bakeries are shown together).
 */
function Card({ product: p, width, basket, small, hideShop, flag }: { product: BakeryProduct; width: number; basket: Basket; small?: boolean; /** On the bakery's own page: its name is not repeated on every card. */ hideShop?: boolean; /** A gold tag on the photo ("Best seller"), where no offer tag sits. */ flag?: string }) {
  const { c } = useTheme();
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const priceLine = usePriceLine();
  const r = p.lead;
  const img = groceryImage(r.image_path);
  const open = () => router.push(`/bakery/item/${r.id}`);
  const off = r.mrp && r.mrp > r.selling_price ? Math.round(((r.mrp - r.selling_price) / r.mrp) * 100) : 0;
  const sub = !p.in_stock ? t(r.stock_left === 0 ? "bk_soldOutToday" : "outOfStock") : p.sizes.length > 1 ? t("bk_nSizes", { n: p.sizes.length }) : byWeight(r) ? t("bk_fromWeight", { v: weightText(r.min_qty) }) : r.pack_size ?? (r.unit === "pack" ? t("bk_packet") : "");
  // Sold in a limited number per day: say when few are left, or that today's are gone.
  const left = p.in_stock && p.sizes.length === 1 ? r.stock_left : null;
  // Today's are gone in every size: the ribbon across the photo says so.
  const soldOut = p.sizes.every((z) => z.stock_left === 0);
  const stock = !p.in_stock ? null : r.stock_later && p.sizes.every((z) => z.stock_later || !z.in_stock) ? t("bk_orderTomorrow") : left != null && left > 0 && left <= 5 ? t("bk_onlyLeft", { n: left }) : null;
  const pad = small ? 7 : 8;
  const side = width - pad * 2;
  const round = small ? 20 : 24;
  // Whose it is: the same cake at two bakeries is two cards. Not on the bakery's own page.
  const shop = !hideShop && r.dealer_name ? r.dealer_name : null;
  return (
    <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={r.name} style={{ width, padding: pad, paddingBottom: shop ? 0 : small ? 10 : 12, borderRadius: round, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, opacity: p.in_stock ? 1 : 0.55 }}>
      <View style={{ width: side, height: Math.round(side * (small ? 0.86 : 0.9)), borderRadius: small ? 14 : 18, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: "100%", height: "100%", borderRadius: small ? 14 : 18, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
          {img ? <ProductPhoto source={img} width={side} /> : <AppText variant="title" color={c.primary} style={{ fontSize: small ? 30 : 40, lineHeight: small ? 38 : 50, opacity: 0.55 }}>{r.name.charAt(0)}</AppText>}
          {soldOut ? <SoldOutRibbon side={side} /> : null}
        </View>
        {offerBadge(r) ? (
          <View style={{ position: "absolute", top: 6, left: 6 }}><OfferBadge item={r} size={small ? "sm" : "md"} /></View>
        ) : off > 0 ? (
          <View style={{ position: "absolute", top: 6, left: 6, paddingHorizontal: 8, height: 20, borderRadius: 10, backgroundColor: c.primary, justifyContent: "center" }}>
            <AppText variant="label" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 10.5 }}>{t("percentOff", { n: off })}</AppText>
          </View>
        ) : r.is_combo ? (
          <View style={{ position: "absolute", top: 6, left: 6, paddingHorizontal: 8, height: 20, borderRadius: 10, backgroundColor: c.ink, justifyContent: "center" }}>
            <AppText variant="label" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 10.5 }}>{t("bk_combo")}</AppText>
          </View>
        ) : flag && !soldOut ? (
          <View style={{ position: "absolute", top: 6, left: 6, maxWidth: side - 34, flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 7, height: 20, borderRadius: 10, backgroundColor: "#F6C453" }}>
            <Spark size={8} color="#3B2114" />
            <AppText variant="label" color="#3B2114" numberOfLines={1} style={{ fontSize: 10, lineHeight: 13, flexShrink: 1 }}>{flag}</AppText>
          </View>
        ) : null}
        {/* The ribbon takes the top-right corner, so the veg mark moves down to the left. */}
        {r.food_type ? <View style={soldOut ? { position: "absolute", left: 7, bottom: 7 } : { position: "absolute", top: 7, right: 7 }}><VegMark type={r.food_type} size={small ? 14 : 16} /></View> : null}
        <View style={{ position: "absolute", right: 6, bottom: 6 }}><AddControl p={p} basket={basket} onOpen={open} /></View>
      </View>
      <View style={{ paddingTop: small ? 8 : 10, paddingHorizontal: 3, paddingBottom: shop ? (small ? 8 : 10) : 0, gap: 2 }}>
        <AppText variant="bodyBold" numberOfLines={2} style={{ fontSize: small ? 12.5 : 13.5, lineHeight: small ? 16 : 18, minHeight: small ? 32 : 36 }}>{localName(r)}</AppText>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 5, marginTop: 1 }}>
          <AppText variant="price" color={c.price} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ fontSize: small ? 14.5 : 16, lineHeight: small ? 18 : 20, flexShrink: 1 }}>{priceLine(p)}</AppText>
          {off > 0 ? <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: small ? 10.5 : 11.5, textDecorationLine: "line-through" }}>₹{r.mrp}</AppText> : null}
        </View>
        {stock ? (
          <AppText variant="label" color={c.price} numberOfLines={1} style={{ fontSize: 10.5, lineHeight: 14, minHeight: 14 }}>{stock}</AppText>
        ) : (
          <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 10.5, lineHeight: 14, minHeight: 14 }}>{sub}</AppText>
        )}
      </View>
      {/* The foot of the card: the bakery it comes from. A tap there opens that bakery. */}
      {shop ? (
        <Pressable
          onPress={r.dealer_id ? () => router.push(`/bakery/shop/${r.dealer_id}`) : open}
          accessibilityRole="button"
          accessibilityLabel={shop}
          style={({ pressed }) => ({ marginHorizontal: -pad, height: small ? 30 : 34, paddingLeft: pad + 3, paddingRight: pad, flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: pressed ? c.tint : c.tintSoft, borderTopWidth: 1, borderTopColor: c.border, borderBottomLeftRadius: round - 1, borderBottomRightRadius: round - 1 })}
        >
          <Icon name="store" color={c.primary} size={small ? 13 : 14} />
          <AppText variant="label" color={c.primary} numberOfLines={1} ellipsizeMode="tail" style={{ flex: 1, fontSize: small ? 11 : 12, lineHeight: small ? 15 : 16 }}>{shop}</AppText>
          <Icon name="chevronRight" color={c.primary} size={small ? 11 : 12} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

/** "Anbu Bakery" with the shop front mark, on one line (cut with "…" when long): which bakery a product is from. */
export function ShopName({ name, color, size = 12 }: { name: string; color?: string; size?: number }) {
  const { c } = useTheme();
  const ink = color ?? c.primary;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, maxWidth: "100%", height: size + 6, overflow: "hidden" }}>
      <Icon name="store" color={ink} size={size + 2} />
      <AppText variant="label" color={ink} numberOfLines={1} ellipsizeMode="tail" style={{ fontSize: size, lineHeight: size + 6, flexShrink: 1 }}>{name}</AppText>
    </View>
  );
}

/** 2-up product card of a category or list page. */
export function BakeryCard(props: { product: BakeryProduct; width: number; basket: Basket; hideShop?: boolean }) {
  return <Card {...props} />;
}

/**
 * "Sold out" over a photo: today's are gone. The photo is muted under a pale veil; on a card the
 * whole top-right corner is filled, light grey edged in the bakery's brown, with the words along
 * its edge; on a small photo (a cart line) a band across the bottom says it instead, where words
 * that size can still be read. The box it sits in must clip (overflow hidden).
 */
export function SoldOutRibbon({ side }: { side: number }) {
  const { c } = useTheme();
  const t = useT();
  const veil = <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(246,241,236,0.45)" }} />;
  if (side < 110) {
    return (
      <>
        {veil}
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 20, backgroundColor: "#E9E3DD", borderTopWidth: 1.5, borderTopColor: c.primary, alignItems: "center", justifyContent: "center" }}>
          <AppText variant="bodyBold" color={c.primary} numberOfLines={1} style={{ fontSize: 9.5, lineHeight: 13, letterSpacing: 0.3 }}>{t("bk_soldOutTag")}</AppText>
        </View>
      </>
    );
  }
  // The corner, filled: a block turned 45°, reaching from the corner itself to `depth` in along the diagonal.
  const depth = Math.round(side * 0.42);
  const mid = depth / (2 * Math.SQRT2);
  const w = Math.round(side * 1.7);
  return (
    <>
      {veil}
      <View
        pointerEvents="none"
        style={{ position: "absolute", top: mid - depth / 2, right: mid - w / 2, width: w, height: depth, transform: [{ rotate: "45deg" }], backgroundColor: "#E9E3DD", borderBottomWidth: 2.5, borderBottomColor: c.primary, alignItems: "center", justifyContent: "flex-end", paddingBottom: 5, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 3 }}
      >
        <AppText variant="bodyBold" color={c.primary} numberOfLines={1} style={{ fontSize: side >= 150 ? 13 : 11, lineHeight: side >= 150 ? 17 : 14, letterSpacing: 1 }}>{t("bk_soldOutTag")}</AppText>
      </View>
    </>
  );
}

/** Small card for a sideways row: a shelf on bakery Home, "You might also need". */
export function BakeryMini(props: { product: BakeryProduct; width: number; basket: Basket; hideShop?: boolean; flag?: string }) {
  return <Card {...props} small />;
}

// The combo card's own colours: dark chocolate with cream writing and a warm gold, so it stands apart from the
// white product cards and the cream offer cards while staying in the bakery's browns. The same in light and dark.
const COMBO = { top: "#7A4424", bottom: "#3A1C0C", cream: "#FFF6EA", soft: "rgba(255,246,234,0.74)", faint: "rgba(255,246,234,0.5)", gold: "#F6C97A", goldInk: "#3A1C0C", ring: "#FFF6EA" } as const;

/** The combo banner's light look: cream to peach, a caramel stage behind the plates, brown words and button. */
const COMBO_LIGHT = {
  bg: ["#FFF8EE", "#FBE6CF"],
  stage: "#F1CFA9",
  ring: "#F7DFC3",
  ink: "#3B2114",
  sub: "#7B6657",
  accent: "#B8692F",
  save: "#1E7A44",
  saveBg: "#DDF3E6",
  button: "#6B3A1E",
  buttonPressed: "#55301A",
  sprinkle: ["#E4461F", "#F2B84B", "#C77DA0"],
} as const;

/** A four-point sparkle. */
export function Spark({ size, color, style }: { size: number; color: string; style?: ViewStyle }) {
  return (
    <Svg pointerEvents="none" width={size} height={size} viewBox="0 0 20 20" style={style}>
      <Path d="M10 0C10.6 5.6 14.4 9.4 20 10C14.4 10.6 10.6 14.4 10 20C9.4 14.4 5.6 10.6 0 10C5.6 9.4 9.4 5.6 10 0Z" fill={color} />
    </Svg>
  );
}

/** One round "plate" of the combo picture: a photo in a cream ring, with "×6" on it when there are several. */
function Plate({ source, letter, size, qty, more, style }: { source?: ReturnType<typeof groceryImage>; letter: string; size: number; qty?: number; more?: number; style?: ViewStyle }) {
  const ring = size > 60 ? 3 : 2.5;
  return (
    <View style={[{ position: "absolute", width: size, height: size }, style]}>
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: COMBO.ring, alignItems: "center", justifyContent: "center", shadowColor: "#000000", shadowOpacity: 0.3, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 4 }}>
        <View style={{ width: size - ring * 2, height: size - ring * 2, borderRadius: size / 2, overflow: "hidden", backgroundColor: "#F3E3D1", alignItems: "center", justifyContent: "center" }}>
          {more ? (
            <AppText variant="label" color={COMBO.goldInk} style={{ fontSize: Math.max(10, Math.round(size * 0.36)), lineHeight: Math.max(13, Math.round(size * 0.46)) }}>+{more}</AppText>
          ) : source ? (
            <Photo source={source} width={size} contentFit="cover" style={{ width: "100%", height: "100%" }} />
          ) : (
            <AppText variant="title" color="#6B3A1E" style={{ fontSize: Math.round(size * 0.4), lineHeight: Math.round(size * 0.5), opacity: 0.7 }}>{letter}</AppText>
          )}
        </View>
      </View>
      {!more && qty && qty > 1 ? (
        <View style={{ position: "absolute", right: -3, bottom: -2, minWidth: 24, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: COMBO.gold, borderWidth: 1.5, borderColor: COMBO.bottom, alignItems: "center", justifyContent: "center" }}>
          <AppText variant="label" color={COMBO.goldInk} style={{ fontSize: 10, lineHeight: 13 }}>×{qty}</AppText>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The picture of a combo, laid out by how many photos there are: the combo's own (up to three, added in
 * admin or the shop app), else the photos of the items in it. One photo: one big plate. Two: two plates of
 * one size, the second over the first. Three: a big one and two small. A combo of more than three items also
 * gets "+n" (the items without a plate) in a tiny circle under the big one.
 * No photo anywhere: one plate with the combo's first letter.
 */
function ComboPlates({ item, parts, size }: { item: BakeryItem; parts: { name: string; image_path: string | null; qty: number }[]; size: number }) {
  const own = [item.image_path, ...(item.more_images ?? [])].filter((x): x is string => !!x).map((path) => ({ source: groceryImage(path), qty: 1 }));
  const fromParts = parts.filter((p) => !!p.image_path).map((p) => ({ source: groceryImage(p.image_path), qty: p.qty }));
  const pics = (own.length ? own : fromParts).slice(0, 3);
  // The items not on a plate: what "+n" counts, once the combo holds more than three.
  const over = parts.length > 3 ? Math.max(0, parts.length - pics.length) : 0;
  if (!pics.length) {
    const d = Math.round(size * 0.86);
    return (
      <View style={{ width: size, height: size }}>
        <Plate letter={item.name.charAt(0)} size={d} style={{ left: (size - d) / 2, top: (size - d) / 2 }} />
      </View>
    );
  }
  if (pics.length === 1 && !over) {
    const d = Math.round(size * 0.9);
    return (
      <View style={{ width: size, height: size }}>
        <Plate source={pics[0].source} letter={item.name.charAt(0)} size={d} qty={pics[0].qty} style={{ left: (size - d) / 2, top: (size - d) / 2 }} />
      </View>
    );
  }
  if (pics.length === 2 && !over) {
    const d = Math.round(size * 0.64);
    return (
      <View style={{ width: size, height: size }}>
        <Plate source={pics[0].source} letter={item.name.charAt(0)} size={d} qty={pics[0].qty} style={{ left: 0, top: 0 }} />
        <Plate source={pics[1].source} letter={item.name.charAt(0)} size={d} qty={pics[1].qty} style={{ left: size - d, top: size - d }} />
      </View>
    );
  }
  const big = Math.round(size * 0.78);
  const small = Math.round(size * 0.39);
  const tiny = Math.round(size * 0.27);
  // The small plates down the right edge of the big one; "+n" in a tiny one tucked under it.
  const spots: ViewStyle[] = [
    { left: size - small, top: Math.round(size * 0.02) },
    { left: size - small - Math.round(size * 0.02), top: Math.round(size * 0.44) },
  ];
  return (
    <View style={{ width: size, height: size }}>
      <Plate source={pics[0].source} letter={item.name.charAt(0)} size={big} qty={pics[0].qty} style={{ left: 0, top: 0 }} />
      {pics.slice(1, 3).map((pic, i) => (
        <Plate key={i} source={pic.source} letter={item.name.charAt(0)} size={small} qty={pic.qty} style={spots[i]} />
      ))}
      {over > 0 ? <Plate letter="" size={tiny} more={over} style={{ left: Math.round(size * 0.36), top: size - tiny }} /> : null}
    </View>
  );
}

/**
 * A combo on bakery Home, as a dark chocolate banner: "Our combo" and the name in big cream letters with
 * the saving and the one price on the left, and what is in it on the right: each item's photo on a round
 * plate, the biggest one raised in the middle, with "×6" where there is more than one. Tapping it opens the
 * combo, where every item is listed; the gold button adds it to the cart.
 */
function ComboCard({ product: p, width, catalog, basket }: { product: BakeryProduct; width: number; catalog: BakeryItem[] | undefined; basket: Basket }) {
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const r = p.lead;
  const v = comboView(catalog, r);
  const open = () => router.push(`/bakery/item/${r.id}`);
  const choose = needsChoosing(p);
  const qty = choose ? basket.qtyOfProduct(p) : basket.qtyOf(r.id);
  // Tall enough for the label, the name, the bakery, the price and the button, each on a line of its own.
  const H = 152;
  const L = COMBO_LIGHT;
  // What is in it, on plates: the items with a photo first (the dearest first), up to three; else the combo's own photo.
  const withPhoto = v.parts.filter((x) => !!x.image_path);
  const plates = (withPhoto.length ? withPhoto : [{ master_product_id: r.master_product_id, image_path: r.image_path, qty: 1, name: r.name }]).slice(0, 3);
  const others = v.parts.length - Math.min(withPhoto.length, 3);
  const artW = Math.round(width * 0.5);
  const big = Math.min(84, Math.round(artW * 0.5));
  const side = Math.round(big * 0.74);
  // The middle plate (the dearest item) is raised; the others sit lower on either side.
  const order = plates.length === 3 ? [plates[1], plates[0], plates[2]] : plates;
  const spot = (i: number, n: number) =>
    n === 1 ? { size: big + 14, left: (artW - big - 14) / 2, top: (H - big - 14) / 2 }
    : n === 2 ? (i === 0 ? { size: big, left: artW * 0.08, top: H * 0.16 } : { size: side + 6, left: artW - side - 18, top: H * 0.42 })
    : i === 1 ? { size: big, left: (artW - big) / 2, top: H * 0.12 }
    : { size: side, left: i === 0 ? 4 : artW - side - 6, top: H * 0.44 };
  return (
    <View style={{ width, height: H, borderRadius: 24, backgroundColor: L.bg[0], shadowColor: "#6B3A1E", shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 3 }}>
      <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={r.name} style={({ pressed }) => ({ flex: 1, borderRadius: 24, overflow: "hidden", opacity: pressed ? 0.95 : 1 })}>
        <LinearGradient colors={[...L.bg]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, flexDirection: "row", borderRadius: 24, borderWidth: 1, borderColor: "rgba(107,58,30,0.08)" }}>
          {/* a big caramel stage the plates stand on, a paler ring round it, dots like sprinkles and a few sparkles */}
          <View pointerEvents="none" style={{ position: "absolute", right: -artW * 0.22, top: -H * 0.18, width: artW * 1.3, height: artW * 1.3, borderRadius: artW * 0.65, backgroundColor: L.ring }} />
          <View pointerEvents="none" style={{ position: "absolute", right: -artW * 0.1, top: -H * 0.02, width: artW * 1.06, height: artW * 1.06, borderRadius: artW * 0.53, backgroundColor: L.stage }} />
          {[[0.07, 0.86, 5, L.sprinkle[0]], [0.16, 0.93, 3.5, L.sprinkle[1]], [0.33, 0.9, 4, L.sprinkle[2]], [0.41, 0.08, 3.5, L.sprinkle[0]], [0.28, 0.05, 2.5, L.sprinkle[1]]].map(([x, y, rr, col], k) => (
            <View key={k} pointerEvents="none" style={{ position: "absolute", left: width * (x as number), top: H * (y as number), width: (rr as number) * 2, height: (rr as number) * 2, borderRadius: rr as number, backgroundColor: col as string, opacity: 0.7 }} />
          ))}
          <Spark size={13} color={L.accent} style={{ position: "absolute", left: width * 0.46, top: 16, opacity: 0.75 }} />
          <Spark size={8} color={L.accent} style={{ position: "absolute", right: 14, bottom: 34, opacity: 0.6 }} />

          {/* the words */}
          <View style={{ flex: 1, paddingLeft: 14, paddingRight: 4, paddingTop: 13, paddingBottom: 14, justifyContent: "space-between" }}>
            <View style={{ gap: 2 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <Spark size={10} color={L.accent} />
                <AppText variant="label" color={L.accent} numberOfLines={1} style={{ fontSize: 10.5, lineHeight: 14, letterSpacing: 1.6, textTransform: "uppercase" }}>{t("bk_combo")}</AppText>
                <Spark size={10} color={L.accent} />
                {v.saves > 0 ? (
                  <View style={{ marginLeft: 3, paddingHorizontal: 7, height: 18, borderRadius: 9, backgroundColor: L.saveBg, justifyContent: "center", flexShrink: 1 }}>
                    <AppText variant="label" color={L.save} numberOfLines={1} style={{ fontSize: 10, lineHeight: 13 }}>{t("bk_save", { n: v.saves })}</AppText>
                  </View>
                ) : null}
              </View>
              <AppText variant="title" color={L.ink} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ fontSize: 18, lineHeight: 22, letterSpacing: 0.3 }}>{localName(r).toUpperCase()}</AppText>
              {r.dealer_name ? <View style={{ alignItems: "flex-start" }}><ShopName name={r.dealer_name} color={L.accent} /></View> : null}
            </View>
            <View style={{ gap: 6 }}>
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
                <AppText variant="price" color={L.ink} numberOfLines={1} style={{ fontSize: 18, lineHeight: 22 }}>₹{r.selling_price}</AppText>
                {v.saves > 0 ? <AppText variant="caption" color={L.sub} numberOfLines={1} style={{ fontSize: 12, textDecorationLine: "line-through" }}>₹{v.apart}</AppText> : null}
              </View>
              {!choose && qty > 0 ? (
                <View style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", height: 32, borderRadius: 16, backgroundColor: L.button }}>
                  <Pressable onPress={() => basket.step(r.id, -1)} hitSlop={6} accessibilityRole="button" accessibilityLabel="Less" style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}><AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 18, lineHeight: 20 }}>−</AppText></Pressable>
                  <AppText variant="bodyBold" color="#FFFFFF" numberOfLines={1} style={{ fontSize: 14, minWidth: 18, textAlign: "center" }}>{qty}</AppText>
                  <Pressable onPress={() => basket.step(r.id, 1)} hitSlop={6} accessibilityRole="button" accessibilityLabel="More" style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}><AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 18, lineHeight: 20 }}>+</AppText></Pressable>
                </View>
              ) : (
                <Pressable onPress={choose ? open : () => basket.add(r)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${t("add")} ${r.name}`} style={({ pressed }) => ({ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, height: 32, paddingLeft: 14, paddingRight: 8, borderRadius: 16, backgroundColor: pressed ? L.buttonPressed : L.button })}>
                  <AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 13.5, lineHeight: 17 }}>{t("bk_addCombo")}</AppText>
                  <View style={{ minWidth: 20, height: 20, paddingHorizontal: 4, borderRadius: 10, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                    <AppText variant="label" color={L.button} style={{ fontSize: choose && qty > 0 ? 11 : 15, lineHeight: choose && qty > 0 ? 14 : 17 }}>{choose && qty > 0 ? qty : "+"}</AppText>
                  </View>
                </Pressable>
              )}
            </View>
          </View>

          {/* what is in it */}
          <View style={{ width: artW, height: H }}>
            {order.map((x, i) => {
              const at = spot(i, order.length);
              return <Plate key={x.master_product_id} source={groceryImage(x.image_path)} letter={x.name.charAt(0)} size={at.size} qty={x.qty} style={{ left: at.left, top: at.top }} />;
            })}
            {others > 0 ? (
              <View style={{ position: "absolute", right: 10, bottom: 12, height: 22, paddingHorizontal: 9, borderRadius: 11, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: L.ring, justifyContent: "center" }}>
                <AppText variant="label" color={L.ink} numberOfLines={1} style={{ fontSize: 11 }}>{t("bk_comboMore", { n: others })}</AppText>
              </View>
            ) : null}
            {r.food_type ? <View style={{ position: "absolute", left: 6, bottom: 10 }}><VegMark type={r.food_type} size={15} /></View> : null}
          </View>
        </LinearGradient>
      </Pressable>
    </View>
  );
}

/** The combos of the bakeries near the address, at the top of bakery Home: one wide card each, swiped sideways. Nothing when there is none. */
export function ComboRow({ products, catalog, basket, screen, inset = 20 }: { products: BakeryProduct[]; catalog: BakeryItem[] | undefined; basket: Basket; screen: number; inset?: number }) {
  const t = useT();
  if (products.length === 0) return null;
  // One combo fills the row; with more, the next one peeks in so the row reads as one to swipe.
  const width = products.length === 1 ? screen - inset * 2 : Math.min(330, screen - inset * 2 - 34);
  return (
    <View style={{ gap: 10 }}>
      <View style={{ paddingHorizontal: inset }}>
        <AppText variant="title" numberOfLines={1} style={{ fontSize: 18 }}>{t("bk_combos")}</AppText>
        <AppText variant="caption" muted numberOfLines={1}>{t("bk_combosSub")}</AppText>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: inset, gap: 12, paddingTop: 2, paddingBottom: 14 }}>
        {products.map((p) => <ComboCard key={p.key} product={p} width={width} catalog={catalog} basket={basket} />)}
      </ScrollView>
    </View>
  );
}

/** A titled sideways row of small cards, with an optional line under the title and a gold tag on every card. Nothing when the list is empty. */
export function BakeryRow({ title, sub, flag, products, basket, onAll, inset = 20, hideShop }: { title: string; sub?: string; flag?: string; products: BakeryProduct[]; basket: Basket; onAll?: () => void; inset?: number; hideShop?: boolean }) {
  const { c } = useTheme();
  const t = useT();
  if (products.length === 0) return null;
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: inset }}>
        <View style={{ flex: 1 }}>
          <AppText variant="title" numberOfLines={1} style={{ fontSize: 18 }}>{title}</AppText>
          {sub ? <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 12.5, marginTop: 1 }}>{sub}</AppText> : null}
        </View>
        {onAll ? (
          <Pressable onPress={onAll} hitSlop={10} accessibilityRole="button" style={{ paddingHorizontal: 12, height: 30, borderRadius: 15, backgroundColor: c.tint, justifyContent: "center" }}>
            <AppText variant="label" color={c.primary}>{t("seeAll")}</AppText>
          </Pressable>
        ) : null}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: inset, gap: 10, paddingBottom: 4 }}>
        {products.map((p) => <BakeryMini key={p.key} product={p} width={146} basket={basket} hideShop={hideShop} flag={flag} />)}
      </ScrollView>
    </View>
  );
}
