import { useState } from "react";
import { Image, Pressable, ScrollView, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Icon } from "@/components/Icon";
import { useBakeryCombos, useBakeryReady, useSetMarketPrice, useSetReady, useSetStock, useStock, type ShopCombo, type StockRow } from "@/hooks/useDealer";
import { usePullRefresh } from "@/hooks/usePullRefresh";
import { useLang, useT, type TKey } from "@/i18n";
import { categoryImage, productImage, subcategoryImage } from "@/lib/images";
import { parseSize, sizeOrder } from "@thanjozmart/shared";
import { Btn, Txt, useC } from "@/ui";

/** 12 h keeps "out today" true through the evening, back on by morning. */
const OUT_TODAY_MS = 12 * 3600_000;
const FOREVER = "9999-12-31T00:00:00.000Z";
type State = "in" | "today" | "off";

const stateOf = (until: string | null): State => {
  if (!until || new Date(until).getTime() <= Date.now()) return "in";
  return new Date(until).getFullYear() > 9000 ? "off" : "today";
};

/** Three-way switch: In stock · Out today · Out until I turn on. */
function StockSwitch({ value, onChange }: { value: State; onChange: (s: State) => void }) {
  const c = useC();
  const t = useT();
  const opts: { key: State; label: TKey; color: string }[] = [
    { key: "in", label: "inStock", color: c.success },
    { key: "today", label: "outToday", color: c.warning },
    { key: "off", label: "outUntilOn", color: c.danger },
  ];
  return (
    <View style={{ flexDirection: "row", padding: 3, borderRadius: 14, backgroundColor: c.surface2, gap: 3 }}>
      {opts.map((o) => {
        const on = value === o.key;
        return (
          <Pressable key={o.key} onPress={() => onChange(o.key)} accessibilityRole="button" accessibilityState={{ selected: on }} style={{ flex: 1, minHeight: 36, paddingVertical: 6, paddingHorizontal: 4, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: on ? c.surface : "transparent", borderWidth: on ? 1.5 : 0, borderColor: o.color }}>
            <Txt bold size={12} color={on ? o.color : c.muted} style={{ textAlign: "center" }}>{t(o.label)}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The meat shop's own counter price for today: shown, and changed in place. */
function MarketPrice({ row }: { row: StockRow }) {
  const c = useC();
  const t = useT();
  const save = useSetMarketPrice();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const price = row.market?.price ?? null;
  const unit = t(row.unit === "piece" ? "marketPerPiece" : "marketPerKg");
  const start = () => {
    setText(price == null ? "" : String(price));
    setBad(false);
    save.reset();
    setEditing(true);
  };
  const submit = () => {
    const n = Number(text.replace(",", ".").trim());
    if (!Number.isFinite(n) || n <= 0 || n > 100000) return setBad(true);
    save.mutate({ productId: row.product_id, price: Math.round(n * 100) / 100 }, { onSuccess: () => setEditing(false) });
  };
  const pill = { minHeight: 44, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 22, alignItems: "center" as const, justifyContent: "center" as const };
  return (
    <View style={{ padding: 12, borderRadius: 14, backgroundColor: c.surface2, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Txt size={12} muted>{t("marketPrice")}{price == null ? ` · ${t(row.unit === "piece" ? "marketPerPieceLong" : "marketPerKgLong")}` : ""}</Txt>
          {editing ? null : price != null ? (
            <Txt bold size={20}>
              ₹{price} <Txt bold size={15} muted>/ {unit}</Txt>
            </Txt>
          ) : (
            <Txt bold size={15} color={c.warning}>{t("marketNotSet")}</Txt>
          )}
        </View>
        {editing ? null : (
          <Pressable onPress={start} accessibilityRole="button" style={[pill, { backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.primary }]}>
            <Txt bold size={14} color={c.primary} style={{ textAlign: "center" }}>{t(price == null ? "marketSet" : "marketUpdate")}</Txt>
          </Pressable>
        )}
      </View>
      {editing ? (
        <>
          <Txt bold size={13}>{t(row.unit === "piece" ? "marketPriceOfPiece" : "marketPriceOf")}</Txt>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, minHeight: 52, borderRadius: 14, borderWidth: 1.5, borderColor: bad ? c.danger : c.primary, backgroundColor: c.surface }}>
            <Txt bold size={18}>₹</Txt>
            <TextInput
              value={text}
              onChangeText={(v) => {
                setText(v.replace(/[^0-9.]/g, ""));
                setBad(false);
              }}
              autoFocus
              keyboardType="decimal-pad"
              returnKeyType="done"
              onSubmitEditing={submit}
              allowFontScaling={false}
              placeholderTextColor={c.muted}
              style={{ flex: 1, minHeight: 52, padding: 0, fontFamily: "Manrope_700Bold", fontSize: 18, color: c.ink }}
            />
            <Txt bold size={15} muted>/ {unit}</Txt>
          </View>
          {bad ? <Txt size={13} color={c.danger}>{t("marketBad")}</Txt> : save.isError ? <Txt size={13} color={c.danger}>{t("marketFailed")}</Txt> : <Txt size={12} muted>{t("marketHint")}</Txt>}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable onPress={() => setEditing(false)} disabled={save.isPending} accessibilityRole="button" style={[pill, { flex: 1, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.border }]}>
              <Txt bold size={14} style={{ textAlign: "center" }}>{t("marketCancel")}</Txt>
            </Pressable>
            <Pressable onPress={submit} disabled={save.isPending} accessibilityRole="button" style={[pill, { flex: 1, backgroundColor: c.primary, opacity: save.isPending ? 0.6 : 1 }]}>
              <Txt bold size={14} color="#FFFFFF" style={{ textAlign: "center" }}>{t("marketSave")}</Txt>
            </Pressable>
          </View>
        </>
      ) : null}
    </View>
  );
}

/** One size of a bakery product on its card: the size and price, its stock state, and how many are ready today. */
function SizeLine({ row, first, ready, onReady, onChange }: { row: StockRow; first: boolean; ready?: number; onReady?: (n: number) => void; onChange: (s: State) => void }) {
  const c = useC();
  const t = useT();
  const [open, setOpen] = useState(false);
  const state = stateOf(row.out_of_stock_until);
  const tone = state === "in" ? c.success : state === "today" ? c.warning : c.danger;
  const count = ready ?? 0;
  const step = { width: 38, height: 40, alignItems: "center" as const, justifyContent: "center" as const };
  return (
    <View style={{ paddingVertical: 10, gap: 8, borderTopWidth: first ? 0 : 1, borderTopColor: c.border, opacity: row.hidden ? 0.7 : 1 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt bold size={16} numberOfLines={1}>{row.size ? `${row.size}  ` : ""}<Txt bold size={16} color={c.primary}>₹{row.prices?.selling}</Txt></Txt>
          {row.prices && row.prices.shop !== row.prices.selling ? <Txt size={11} muted numberOfLines={1}>{t("pYou")} ₹{row.prices.shop}</Txt> : null}
          {row.hidden ? <Txt bold size={11} color={c.danger} numberOfLines={1}>{t("pHidden")}</Txt> : null}
        </View>
        {/* The stock state; a tap opens the three choices under the line. */}
        <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: 10, borderRadius: 20, borderWidth: 1.5, borderColor: state === "in" ? c.border : tone, backgroundColor: c.surface }}>
          <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: tone }} />
          <Txt bold size={12.5} color={tone} numberOfLines={1} style={{ flexShrink: 1 }}>{t(state === "in" ? "inStock" : state === "today" ? "outToday" : "stockOff")}</Txt>
          <Txt size={10} color={c.muted}>{open ? "▲" : "▼"}</Txt>
        </Pressable>
        {onReady && state === "in" ? (
          <View style={{ flexDirection: "row", alignItems: "center", borderRadius: 14, backgroundColor: count > 0 ? c.successBg : c.surface2 }}>
            <Pressable onPress={() => onReady(Math.max(0, count - 1))} disabled={count <= 0} hitSlop={4} accessibilityRole="button" accessibilityLabel="Less" style={[step, { opacity: count <= 0 ? 0.3 : 1 }]}>
              <Txt bold size={21} color={c.ink}>−</Txt>
            </Pressable>
            <View style={{ minWidth: 34, alignItems: "center" }}>
              <Txt bold size={16} color={count > 0 ? c.success : c.ink} style={{ lineHeight: 19 }}>{count}</Txt>
              <Txt size={9.5} color={count > 0 ? c.success : c.muted} numberOfLines={1} style={{ lineHeight: 12 }}>{t("bpReady")}</Txt>
            </View>
            <Pressable onPress={() => onReady(Math.min(999, count + 1))} hitSlop={4} accessibilityRole="button" accessibilityLabel="More" style={step}>
              <Txt bold size={21} color={c.primary}>+</Txt>
            </Pressable>
          </View>
        ) : null}
      </View>
      {open ? <StockSwitch value={state} onChange={(s) => { onChange(s); setOpen(false); }} /> : null}
    </View>
  );
}

/**
 * A bakery product on the stock list: its photo and name once, then every
 * size it is sold in on a line of its own (price, in stock or out, ready
 * today). A tap on the top opens the product to change it.
 */
function BakeryProduct({ rows, readyOf, onChange, onReady, onOpen }: { rows: StockRow[]; readyOf: Map<string, number>; onChange: (row: StockRow, s: State) => void; onReady: (row: StockRow, n: number) => void; onOpen: () => void }) {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const lead = rows[0];
  const name = lang === "ta" && lead.name_ta ? lead.name_ta : lead.name;
  const img = productImage(lead.name, lead.image_path);
  const sized = rows.some((r) => r.size) && rows.length > 1;
  const inStock = rows.filter((r) => stateOf(r.out_of_stock_until) === "in").length;
  const readyNow = rows.reduce((n, r) => n + (stateOf(r.out_of_stock_until) === "in" ? (readyOf.get(r.product_id) ?? 0) : 0), 0);
  const toOrder = rows.some((r) => readyOf.has(r.product_id));
  const sub = [sized ? t("bpSizes").replace("{v}", String(rows.length)) : null, inStock < rows.length ? t("bpInStockOf").replace("{v}", `${inStock}/${rows.length}`) : null].filter(Boolean).join(" · ");
  return (
    <View style={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 2 }}>
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={name} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 6 }}>
        <View style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          {img ? <Image source={img} resizeMode="cover" style={{ width: 52, height: 52 }} /> : null}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt bold size={16} numberOfLines={2}>{name}</Txt>
          {sub ? <Txt size={12} muted numberOfLines={1}>{sub}</Txt> : null}
          {toOrder ? <Txt bold size={12} color={readyNow > 0 ? c.success : c.muted} numberOfLines={1}>{readyNow > 0 ? t("bpReadyCount").replace("{v}", String(readyNow)) : t("bpReadyOff")}</Txt> : null}
        </View>
        <Icon name="chevronRight" color={c.muted} size={20} />
      </Pressable>
      {rows.map((r) => (
        <SizeLine key={r.product_id} row={r} first={false} ready={readyOf.get(r.product_id)} onReady={readyOf.has(r.product_id) ? (n) => onReady(r, n) : undefined} onChange={(st) => onChange(r, st)} />
      ))}
    </View>
  );
}

function Row({ row, onChange, onOpen }: { row: StockRow; onChange?: (s: State) => void; onOpen?: () => void }) {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  // No switch (a meat shop): the admin keeps the stock, so the row shows no stock state at all.
  const state = onChange ? stateOf(row.out_of_stock_until) : "in";
  const name = lang === "ta" && row.name_ta ? row.name_ta : row.name;
  const img = productImage(row.name, row.image_path);
  return (
    <View style={{ padding: 12, gap: 10, opacity: state === "in" && !row.hidden ? 1 : 0.85 }}>
      <Pressable onPress={onOpen} disabled={!onOpen} accessibilityRole={onOpen ? "button" : undefined} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: c.tintSoft, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          {img ? <Image source={img} resizeMode="contain" style={{ width: 46, height: 46, opacity: state === "in" ? 1 : 0.5 }} /> : null}
        </View>
        <View style={{ flex: 1 }}>
          <Txt bold size={15}>{name}</Txt>
          {row.detail ? <Txt size={12} muted>{row.detail}</Txt> : null}
          {row.prices ? (
            <Txt size={13} muted>
              {row.prices.mrp != null ? `${t("mrp")} ₹${row.prices.mrp} · ` : ""}{t("pCustomer")} <Txt bold size={13}>₹{row.prices.selling}</Txt> · {t("pYou")} <Txt bold size={13}>₹{row.prices.shop}</Txt>
            </Txt>
          ) : null}
          {row.hidden ? <Txt bold size={12} color={c.danger}>{t("pHidden")}</Txt> : null}
          {state !== "in" ? <Txt size={12} color={state === "today" ? c.warning : c.danger}>{state === "today" ? "⏸" : "⛔"}</Txt> : null}
        </View>
        {onOpen ? <Icon name="chevronRight" color={c.muted} size={20} /> : null}
      </Pressable>
      {row.market ? <MarketPrice row={row} /> : null}
      {onChange ? <StockSwitch value={state} onChange={onChange} /> : null}
    </View>
  );
}

/**
 * A combo on the stock list: its picture (its own, or the items in it), what it
 * holds, its one price beside what the items cost one by one, and whether
 * customers can see it now. A tap opens it for changing.
 */
function ComboCard({ combo, onOpen }: { combo: ShopCombo; onOpen: () => void }) {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const local = (g: { name: string; name_ta: string | null }) => (lang === "ta" && g.name_ta ? g.name_ta : g.name);
  const pics = combo.photos.length ? [productImage(combo.name, combo.photos[0])] : combo.parts.slice(0, 4).map((p) => productImage(p.name, p.image_path));
  const shown = pics.filter(Boolean);
  const state = combo.taken_off
    ? { text: t("cbTakenOff"), fg: c.danger, bg: c.tint }
    : !combo.is_active
      ? { text: t("cbOff"), fg: c.muted, bg: c.surface2 }
      : combo.missing.length
        ? { text: t("cbHiddenFor").replace("{v}", combo.missing.map((m) => `${local(m)}${m.pack_size ? ` ${m.pack_size}` : ""}`).join(", ")), fg: c.warning, bg: c.warningBg }
        : combo.visible
          ? { text: t("cbShowing"), fg: c.success, bg: c.successBg }
          : { text: t("cbOut"), fg: c.warning, bg: c.warningBg };
  return (
    <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={combo.name} style={{ padding: 12, gap: 10, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
      <View style={{ flexDirection: "row", gap: 12 }}>
        <View style={{ width: 76, height: 76, borderRadius: 16, backgroundColor: c.surface2, overflow: "hidden", flexDirection: "row", flexWrap: "wrap" }}>
          {shown.map((src, i) => (
            <Image key={i} source={src!} resizeMode="cover" style={{ width: shown.length === 1 ? 76 : 38, height: shown.length <= 2 ? 76 : 38 }} />
          ))}
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Txt bold size={16} style={{ flex: 1 }} numberOfLines={2}>{local(combo)}</Txt>
            <Icon name="chevronRight" color={c.muted} size={20} />
          </View>
          {combo.parts.slice(0, 4).map((p) => (
            <Txt key={p.id} size={13} color={p.in_stock ? c.muted : c.danger} numberOfLines={1}>{p.qty} × {local(p)}{p.pack_size ? ` · ${p.pack_size}` : ""}</Txt>
          ))}
          {combo.parts.length > 4 ? <Txt size={13} muted>+{combo.parts.length - 4}</Txt> : null}
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Txt bold size={17} color={c.primary}>₹{combo.price}</Txt>
        {combo.apart != null && combo.apart > combo.price ? <Txt size={14} muted style={{ textDecorationLine: "line-through" }}>₹{combo.apart}</Txt> : null}
        <View style={{ flex: 1 }} />
        <View style={{ maxWidth: "70%", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, backgroundColor: state.bg }}>
          <Txt bold size={12.5} color={state.fg} numberOfLines={2}>{state.text}</Txt>
        </View>
      </View>
    </Pressable>
  );
}

/** Products grouped by category, then sub-category (Chicken → Broiler / Country), each with its picture and stock switch. */
export function StockScreen({ dealerId, canEdit, bakery }: { dealerId: string; canEdit?: boolean; bakery?: boolean }) {
  const c = useC();
  const router = useRouter();
  const t = useT();
  const refresh = usePullRefresh();
  const lang = useLang((s) => s.lang);
  const stock = useStock(dealerId);
  const [query, setQuery] = useState("");
  // Search by product name, brand or pack size in either language; a word that
  // matches no product (say "snacks") shows that whole group instead.
  const q = query.trim().toLowerCase();
  // Bakery: combos have their own section at the top, not a row among the products.
  const combos = useBakeryCombos(!!bakery && !!canEdit);
  const all = (stock.data ?? []).filter((r) => !(bakery && r.combo));
  const has = (...vals: (string | null | undefined)[]) => vals.some((v) => v?.toLowerCase().includes(q));
  const byProduct = all.filter((r) => has(r.name, r.name_ta, r.detail));
  const shown = !q ? all : byProduct.length ? byProduct : all.filter((r) => has(r.category.name, r.category.name_ta, r.subcategory?.name, r.subcategory?.name_ta));
  const set = useSetStock();
  // Bakery: the made-to-order items carry a "ready today" count.
  const readyRows = useBakeryReady(!!bakery);
  const setReady = useSetReady();
  const readyOf = new Map((readyRows.data ?? []).filter((r) => r.made_to_order).map((r) => [r.master_product_id, r.ready_qty]));
  const local = (g: { name: string; name_ta: string | null }) => (lang === "ta" && g.name_ta ? g.name_ta : g.name);

  // category → sub-category (or "" for none) → rows, in catalogue order
  const groups = new Map<string, { title: string; image_path?: string | null; subs: Map<string, { title: string; image?: ReturnType<typeof subcategoryImage>; rows: StockRow[] }> }>();
  for (const row of shown) {
    const ck = row.category.name;
    if (!groups.has(ck)) groups.set(ck, { title: local(row.category), image_path: row.category.image_path, subs: new Map() });
    const sk = row.subcategory?.name ?? "";
    const subs = groups.get(ck)!.subs;
    if (!subs.has(sk)) subs.set(sk, { title: row.subcategory ? local(row.subcategory) : "", image: row.subcategory ? subcategoryImage(row.subcategory.name, row.subcategory.image_path) : undefined, rows: [] });
    subs.get(sk)!.rows.push(row);
  }

  const change = (row: StockRow, s: State) =>
    set.mutate({
      productId: row.product_id,
      outOfStockUntil: s === "in" ? null : s === "today" ? new Date(Date.now() + OUT_TODAY_MS).toISOString() : FOREVER,
    });

  // Bakery: the sizes of one product sit together on its card, smallest first.
  const sizeRank = (r: StockRow) => {
    const sz = parseSize(r.size);
    return sz ? sizeOrder(sz) : 0;
  };
  const products = (rows: StockRow[]) => {
    const byGroup = new Map<string, StockRow[]>();
    for (const r of rows) byGroup.set(r.group ?? r.product_id, [...(byGroup.get(r.group ?? r.product_id) ?? []), r]);
    return [...byGroup.values()].map((list) => list.sort((a, b) => sizeRank(a) - sizeRank(b)));
  };
  const Card = ({ rows }: { rows: StockRow[] }) =>
    bakery && canEdit ? (
      <View style={{ gap: 10 }}>
        {products(rows).map((list) => (
          <View key={list[0].group ?? list[0].product_id} style={{ borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
            <BakeryProduct rows={list} readyOf={readyOf} onChange={change} onReady={(row, n) => setReady.mutate({ productId: row.product_id, readyQty: n })} onOpen={() => router.push(`/product/${list[0].product_id}`)} />
          </View>
        ))}
      </View>
    ) : (
      <View style={{ borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
        {rows.map((row, i) => (
          <View key={row.product_id}>
            {i > 0 ? <View style={{ height: 1, backgroundColor: c.border, marginHorizontal: 12 }} /> : null}
            <Row row={row} onChange={canEdit ? (s) => change(row, s) : undefined} onOpen={canEdit && row.prices ? () => router.push(`/product/${row.product_id}`) : undefined} />
          </View>
        ))}
      </View>
    );

  return (
    <View style={{ flex: 1 }}>
      {canEdit ? <Btn label={t("addProduct")} icon="box" onPress={() => router.push("/product/new")} style={{ marginHorizontal: 16, marginTop: 4, marginBottom: bakery ? 8 : 10 }} /> : null}
      {/* A bakery can also sell products Thanjozmart made for every bakery. */}
      {canEdit && bakery ? <Btn label={t("catFrom")} icon="shop" kind="soft" onPress={() => router.push("/catalogue")} style={{ marginHorizontal: 16, marginBottom: 10 }} /> : null}
      {/* A short list (a meat shop) is quicker to scroll than to search. */}
      {all.length > 8 ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginTop: 4, marginBottom: 8, paddingHorizontal: 14, height: 50, borderRadius: 16, borderWidth: 1.5, borderColor: c.border, backgroundColor: c.surface }}>
          <Icon name="search" color={c.muted} size={20} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t("stockSearch")}
            placeholderTextColor={c.muted}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            allowFontScaling={false}
            style={{ flex: 1, height: 50, padding: 0, fontFamily: "Manrope_500Medium", fontSize: 15, color: c.ink }}
          />
          {query ? (
            <Pressable onPress={() => setQuery("")} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear">
              <Icon name="x" color={c.muted} size={18} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    <ScrollView contentContainerStyle={{ padding: 16, gap: 22, paddingBottom: 40 }} refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
      {bakery && canEdit && !q ? (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Txt bold size={20}>{t("cbTitle")}</Txt>
              <Txt size={13} muted>{t("cbSub")}</Txt>
            </View>
            <Pressable onPress={() => router.push("/combo/new")} accessibilityRole="button" style={{ minHeight: 42, paddingHorizontal: 14, borderRadius: 21, borderWidth: 1.5, borderColor: c.primary, borderStyle: "dashed", alignItems: "center", justifyContent: "center" }}>
              <Txt bold size={14} color={c.primary}>+ {t("cbBuild")}</Txt>
            </Pressable>
          </View>
          {(combos.data?.combos ?? []).map((x) => <ComboCard key={x.id} combo={x} onOpen={() => router.push(`/combo/${x.id}`)} />)}
          {combos.data && !combos.data.combos.length ? (
            <View style={{ padding: 14, borderRadius: 16, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }}>
              <Txt size={14} muted>{t("cbEmpty")}</Txt>
            </View>
          ) : null}
        </View>
      ) : null}
      {q && !shown.length ? <Txt muted style={{ textAlign: "center", marginTop: 32 }}>{t("stockNoMatch")}</Txt> : null}
      {[...groups.entries()].map(([key, g]) => {
        const img = categoryImage(key) ?? subcategoryImage(key, g.image_path);
        const rows = [...g.subs.values()].flatMap((s) => s.rows);
        const inStock = rows.filter((r) => stateOf(r.out_of_stock_until) === "in").length;
        const subs = [...g.subs.values()];
        return (
          <View key={key} style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 }}>
              {img ? (
                <View style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: c.tint, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                  <Image source={img} resizeMode="contain" style={{ width: 50, height: 50 }} />
                </View>
              ) : null}
              <Txt bold size={22} style={{ flex: 1 }}>{g.title}</Txt>
              {canEdit ? <Txt size={12} muted>{inStock}/{rows.length}</Txt> : null}
            </View>
            {subs.map((sub, i) =>
              sub.title ? (
                <View key={sub.title} style={{ gap: 8, marginTop: i > 0 ? 4 : 0 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 6 }}>
                    {sub.image ? <Image source={sub.image} resizeMode="contain" style={{ width: 32, height: 32 }} /> : null}
                    <Txt bold size={14} muted>{sub.title}</Txt>
                    <View style={{ flex: 1, height: 1, backgroundColor: c.border }} />
                    {canEdit ? <Txt size={12} muted>{sub.rows.filter((r) => stateOf(r.out_of_stock_until) === "in").length}/{sub.rows.length}</Txt> : null}
                  </View>
                  <Card rows={sub.rows} />
                </View>
              ) : (
                <Card key="_" rows={sub.rows} />
              ),
            )}
          </View>
        );
      })}
    </ScrollView>
    </View>
  );
}
