import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, upload } from "../lib/api";
import { ImageField, imageUrl } from "../ui/ImageField";
import { PageHeader } from "../shell/Shell";
import { IconCheck, IconPlus, IconX } from "../ui/icons";
import { Btn, Chip, Empty, ErrorBox, Field, Modal, Segments, inputCls, inr } from "../ui/kit";
import { Check, Select } from "../ui/pickers";
import { ask } from "../ui/confirm";
import { WEIGHT_STEPS_G, FESTIVAL_DESIGNS, FESTIVAL_LOOKUP, FESTIVAL_THEMES, guessFestivalDesign, SIZE_UNITS, type FestivalDesign, parseSize, sizeLabel, sizeOrder, tidySizes, type ProductSize, type SizeUnit } from "@thanjozmart/shared";
import { SectionSwitch } from "./Catalog";
import { CakesTab } from "./BakeryCakes";
import { SHOP_PHOTOS, ShopPhotosTab, loadShopPhotos } from "./BakeryShopPhotos";

/**
 * Bakery products: its own page in the menu. The bakery main switch and area
 * switches on top, then four tabs:
 *   Categories (timing rules, and the sizes and choices they offer) ·
 *   Products (sizes, flavour, choices, photos) · Flavours and occasions
 *   (the flavour tiles of a category, occasions and home shelves) · Combos
 *   (built for a shop, live once approved).
 * Nothing about the catalogue is fixed in code: categories, sizes, choice
 * groups, tiles and timing are all set here by the admin.
 * A bakery's items are its own: no brand, barcode or MRP. The customer never
 * sees which bakery an item comes from.
 */

const V = "bakery";

/** A choice the customer makes: "Flavour" with Vanilla, Chocolate. */
/** extra_minutes / extra_price: what picking the choice adds (time to make, rupees per unit). */
type ChoiceGroup = { name: string; name_ta: string | null; choices: { name: string; name_ta: string | null; extra_minutes?: number; extra_price?: number }[] };
/** What a category offers its products in the product form. */
type Presets = { sizes?: ProductSize[]; groups?: ChoiceGroup[] };
type Category = { id: string; vertical_type: string; parent_id: string | null; name: string; name_ta: string | null; image_path: string | null; sort: number; is_active: boolean; presets?: Presets | null; suggest_addons?: boolean };
export type Timing = {
  prepMinutes: number | null;
  sameDayUntil: string | null;
  firstDelivery: string | null;
  weightNotice: { aboveKg: number; days: number }[];
  qtyNotice: { fromQty: number; days: number }[];
  advanceDays: number | null;
  bulkAdvanceDays: number | null;
  sellFrom: string | null;
  sellUntil: string | null;
  largeAboveKg: number | null;
  maxKg: number | null;
  bulkFromQty: number | null;
  maxQty: number | null;
};
type Options = { groups?: ChoiceGroup[]; egg?: "egg" | "eggless" | "both" | null; message_max?: number | null };
type Part = { master_product_id: string; qty: number; name: string; pack_size: string | null; in_stock: boolean; /** What the shop sells it for alone. */ price?: number | null };
export type BakeryMaster = {
  id: string;
  /** "kg" = sold loose by weight: the price is for 1 kg, from min_qty kg up in steps of qty_step. */
  unit?: "piece" | "pack" | "kg";
  min_qty?: number;
  qty_step?: number;
  vertical_type?: string;
  category_id: string | null;
  name: string;
  name_ta: string | null;
  pack_size: string | null;
  image_path: string | null;
  /** The second and third photo; the first (main) one is image_path. */
  more_images?: string[] | null;
  description: string | null;
  description_ta: string | null;
  scope: "shared" | "store";
  status: "pending" | "approved" | "rejected";
  owner_dealer_id: string | null;
  owner_shop: string | null;
  listed_by: number;
  /** Shops that have this size on sale now (sent by the API from December 2026). */
  listed_at?: string[];
  created_at: string;
  variant_group: string | null;
  weight_kg: number | null;
  options: Options | null;
  food_type: "veg" | "nonveg" | null;
  is_combo: boolean;
  tag_ids?: string[];
  parts?: Part[];
  listing?: { shop_price: number; selling_price: number; eggless_extra: number | null; out_of_stock_until: string | null; is_active?: boolean } | null;
};
type TagKind = "occasion" | "taste" | "shelf" | "festival";
type Theme = (typeof FESTIVAL_THEMES)[number];
type Tag = { id: string; kind: TagKind; category_id: string | null; search_words?: string | null; name: string; name_ta: string | null; image_path: string | null; sort: number; is_active: boolean; products: number; /** Festival cards: the day, the first day shown (empty = 10 days before), the colour, and how many products shops put on it. */ festival_day?: string | null; show_from?: string | null; theme?: Theme | null; /** Which festival's drawing the card wears (0085); null = only its colour. */ design?: FestivalDesign | null; shop_picks?: number };
type ShopPick = { dealer_id: string; shop_name: string; product_key: string; name: string; pack_size: string | null; image_path: string | null; added_at: string };
type Shop = { id: string; name: string; storeType: string };
type Listing = { master_product_id: string; /** Pieces ready on the shelf today. */ ready_qty?: number | null; shop_price: number; selling_price: number; eggless_extra: number | null; bulk_shop_price: number | null; bulk_selling_price: number | null; is_active: boolean; out_of_stock_until: string | null; product: BakeryMaster };

const CATS = ["catalog", V, "categories"];
const TIMING = ["catalog", V, "timing"];
const TAGS = ["catalog", V, "tags"];
const PRODUCTS = ["catalog", V, "products"];
const COMBOS = ["catalog", V, "combos"];
const SHOPS = ["catalog", V, "shops"];

const useCats = () => useQuery({ queryKey: CATS, queryFn: () => api<Category[]>(`/admin/catalog/categories?vertical=${V}`) });
const useTags = () => useQuery({ queryKey: TAGS, queryFn: () => api<Tag[]>(`/admin/catalog/tags?vertical=${V}`) });
const useShops = () => useQuery({ queryKey: SHOPS, queryFn: () => api<Shop[]>("/admin/shops").then((s) => s.filter((x) => x.storeType === V)) });

const num = (s: string) => (s.trim() === "" ? null : Number(s));
const money = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const clean = (v: string) => v.replace(/[^\d.]/g, "");
const digits = (v: string) => v.replace(/\D/g, "");
/** "18:00" → "6 PM", "16:30" → "4:30 PM". */
export function clock12(t: string | null): string {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}
const hours = (min: number) => (min % 60 === 0 ? `${min / 60} h` : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);
const kgText = (kg: number) => (kg < 1 ? `${Math.round(kg * 1000)} g` : `${Number(kg.toFixed(3))} kg`);
const dayText = (d: number) => (d === 1 ? "1 day" : `${d} days`);

/** A category's rules in one line, for the list. */
function timingLine(t: Timing | undefined): string {
  if (!t) return "Ready items: no timing rules";
  const out: string[] = [];
  if (t.prepMinutes) out.push(`${hours(t.prepMinutes)} to prepare`);
  if (t.sameDayUntil) out.push(`same day until ${clock12(t.sameDayUntil)}`);
  if (t.firstDelivery) out.push(`first delivery ${clock12(t.firstDelivery)}`);
  if (t.sellFrom || t.sellUntil) out.push(`sold ${clock12(t.sellFrom) || "open"} to ${clock12(t.sellUntil) || "close"}`);
  for (const w of t.weightNotice) out.push(`above ${kgText(w.aboveKg)}: ${dayText(w.days)} notice`);
  for (const q of t.qtyNotice) out.push(`from ${q.fromQty} pieces: ${dayText(q.days)} notice`);
  if (t.maxKg != null) out.push(`up to ${kgText(t.maxKg)} in the app`);
  if (t.maxQty != null) out.push(`up to ${t.maxQty} pieces`);
  if (t.advanceDays != null) out.push(`${t.advanceDays} days ahead${t.bulkAdvanceDays != null && t.bulkAdvanceDays !== t.advanceDays ? ` (${t.bulkAdvanceDays} for large and bulk)` : ""}`);
  return out.join(" · ") || "Ready items: no timing rules";
}

/** Sorts the sizes of one product: 500 g before 1 kg, weights before volumes before pieces. */
export const sizeSort = (m: { pack_size: string | null }) => {
  const s = parseSize(m.pack_size);
  return s ? sizeOrder(s) : 0;
};
const photosOf = (m: Pick<BakeryMaster, "image_path" | "more_images"> | undefined) => [m?.image_path, ...(m?.more_images ?? [])].filter((x): x is string => !!x);

export function BakeryPage() {
  return (
    <div className="pb-6">
      <PageHeader title="Bakery products" sub="Cakes, snacks, drinks and packed items: categories, products with their sizes and flavours, occasions, combos." />
      <div className="px-4 pt-4 md:px-6">
        <SectionSwitch section="bakery" />
        <BakeryCatalog />
      </div>
    </div>
  );
}

function BakeryCatalog() {
  const [params, setParams] = useSearchParams();
  const TABS = ["categories", "products", "occasions", "combos", "photos", "cakes"] as const;
  type Tab = (typeof TABS)[number];
  const tab = (TABS.find((t) => t === params.get("tab")) ?? "products") as Tab;
  const waiting = useQuery({ queryKey: [...COMBOS, "waiting"], queryFn: () => api<{ total: number }>(`/admin/catalog/master?vertical=${V}&kind=combo&status=pending&limit=1`) });
  const photos = useQuery({ queryKey: SHOP_PHOTOS, queryFn: loadShopPhotos });
  return (
    <>
      <Segments
        value={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        items={[
          { id: "categories", label: "Categories" },
          { id: "products", label: "Products" },
          { id: "combos", label: "Combos", count: waiting.data?.total || undefined },
          { id: "occasions", label: "Flavours and occasions" },
          { id: "photos", label: "Shop photos", count: photos.data?.length || undefined },
          { id: "cakes", label: "Custom cakes" },
        ]}
      />
      <div className="pt-4">
        {tab === "categories" && <CategoriesTab />}
        {tab === "products" && <ProductsTab />}
        {tab === "occasions" && <TilesTab />}
        {tab === "combos" && <CombosTab />}
        {tab === "photos" && <ShopPhotosTab />}
        {tab === "cakes" && <CakesTab />}
      </div>
    </>
  );
}

// ───────────────────────────── timing ─────────────────────────────
type TimingDraft = {
  prepHours: string;
  sameDayUntil: string;
  firstDelivery: string;
  sellFrom: string;
  sellUntil: string;
  advanceDays: string;
  bulkAdvanceDays: string;
  largeAboveKg: string;
  maxKg: string;
  bulkFromQty: string;
  maxQty: string;
  weightNotice: { aboveKg: string; days: string }[];
  qtyNotice: { fromQty: string; days: string }[];
};
const str = (n: number | null | undefined) => (n == null ? "" : String(n));
export function timingDraft(t: Timing | null | undefined): TimingDraft {
  return {
    prepHours: t?.prepMinutes == null ? "" : String(Math.round((t.prepMinutes / 60) * 100) / 100),
    sameDayUntil: t?.sameDayUntil ?? "",
    firstDelivery: t?.firstDelivery ?? "",
    sellFrom: t?.sellFrom ?? "",
    sellUntil: t?.sellUntil ?? "",
    advanceDays: str(t?.advanceDays),
    bulkAdvanceDays: str(t?.bulkAdvanceDays),
    largeAboveKg: str(t?.largeAboveKg),
    maxKg: str(t?.maxKg),
    bulkFromQty: str(t?.bulkFromQty),
    maxQty: str(t?.maxQty),
    weightNotice: (t?.weightNotice ?? []).map((w) => ({ aboveKg: String(w.aboveKg), days: String(w.days) })),
    qtyNotice: (t?.qtyNotice ?? []).map((q) => ({ fromQty: String(q.fromQty), days: String(q.days) })),
  };
}
export function timingBody(d: TimingDraft) {
  const prep = num(d.prepHours);
  return {
    prepMinutes: prep == null ? null : Math.round(prep * 60),
    sameDayUntil: d.sameDayUntil || null,
    firstDelivery: d.firstDelivery || null,
    sellFrom: d.sellFrom || null,
    sellUntil: d.sellUntil || null,
    advanceDays: num(d.advanceDays),
    bulkAdvanceDays: num(d.bulkAdvanceDays),
    largeAboveKg: num(d.largeAboveKg),
    maxKg: num(d.maxKg),
    bulkFromQty: num(d.bulkFromQty),
    maxQty: num(d.maxQty),
    weightNotice: d.weightNotice.filter((w) => w.aboveKg !== "" && w.days !== "").map((w) => ({ aboveKg: Number(w.aboveKg), days: Number(w.days) })),
    qtyNotice: d.qtyNotice.filter((q) => q.fromQty !== "" && q.days !== "").map((q) => ({ fromQty: Number(q.fromQty), days: Number(q.days) })),
  };
}
/** What is wrong with the draft, in words; null when it can be saved. */
export function timingProblem(d: TimingDraft): string | null {
  if (d.sellFrom && d.sellUntil && d.sellUntil <= d.sellFrom) return "Selling must end after it starts.";
  if (d.largeAboveKg && d.maxKg && Number(d.maxKg) < Number(d.largeAboveKg)) return "The most sold in the app can't be below the large-order weight.";
  if (d.bulkFromQty && Number(d.bulkFromQty) < 2) return "A bulk order starts from 2 pieces or more.";
  if (d.bulkFromQty && d.maxQty && Number(d.maxQty) < Number(d.bulkFromQty)) return "The most in one order can't be below the bulk quantity.";
  if (d.weightNotice.some((w) => (w.aboveKg === "") !== (w.days === "")) || d.qtyNotice.some((q) => (q.fromQty === "") !== (q.days === ""))) return "Fill both boxes of each notice rule, or remove the rule.";
  if ([...d.weightNotice, ...d.qtyNotice].some((r) => r.days !== "" && (Number(r.days) < 1 || Number(r.days) > 30))) return "Notice is 1 to 30 days.";
  return null;
}

/**
 * The timing rules of a category, or one product's own. `base` (product only):
 * the category's values, shown in grey where the product has none of its own.
 */
export function TimingEditor({ draft: d, onChange, base }: { draft: TimingDraft; onChange: (d: TimingDraft) => void; base?: Timing | null }) {
  const set = (patch: Partial<TimingDraft>) => onChange({ ...d, ...patch });
  const ph = (v: string | number | null | undefined, empty: string) => (base ? (v == null || v === "" ? empty : `${v} (category)`) : empty);
  const time = (key: "sameDayUntil" | "firstDelivery" | "sellFrom" | "sellUntil") => (
    <div className="flex items-center gap-1.5">
      <input type="time" step={900} className={inputCls} value={d[key]} onChange={(e) => set({ [key]: e.target.value } as Partial<TimingDraft>)} />
      {d[key] && (
        <button type="button" title="Clear" aria-label="Clear" onClick={() => set({ [key]: "" } as Partial<TimingDraft>)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted hover:text-bad">
          <IconX size={13} />
        </button>
      )}
    </div>
  );
  const sub = (key: "sameDayUntil" | "firstDelivery" | "sellFrom" | "sellUntil", empty: string) => (d[key] ? clock12(d[key]) : base?.[key] ? `Category: ${clock12(base[key])}` : empty);
  return (
    <div className="space-y-4">
      <div>
        <div className="text-[12px] font-extrabold">Made to order</div>
        <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="Time to prepare (hours)" hint="Empty or 0 = ready on the shelf.">
            <input className={inputCls} inputMode="decimal" value={d.prepHours} placeholder={ph(base?.prepMinutes == null ? null : base.prepMinutes / 60, "0")} onChange={(e) => set({ prepHours: clean(e.target.value) })} />
          </Field>
          <Field label="Same-day orders until" hint={sub("sameDayUntil", "No last time: any time of day.")}>
            {time("sameDayUntil")}
          </Field>
          <Field label="First delivery of the day" hint={sub("firstDelivery", "From the first slot.")}>
            {time("firstDelivery")}
          </Field>
        </div>
      </div>
      <div>
        <div className="text-[12px] font-extrabold">Selling hours</div>
        <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="Delivered from" hint={sub("sellFrom", "All day.")}>
            {time("sellFrom")}
          </Field>
          <Field label="Delivered until" hint={sub("sellUntil", "All day.")}>
            {time("sellUntil")}
          </Field>
        </div>
      </div>
      <div>
        <div className="text-[12px] font-extrabold">Cakes by weight</div>
        <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="Large order: above (kg)" hint="A large order is free to cancel only until the shop starts preparing.">
            <input className={inputCls} inputMode="decimal" value={d.largeAboveKg} placeholder={ph(base?.largeAboveKg, "none")} onChange={(e) => set({ largeAboveKg: clean(e.target.value) })} />
          </Field>
          <Field label="Most sold in the app (kg)" hint="Heavier is a party order.">
            <input className={inputCls} inputMode="decimal" value={d.maxKg} placeholder={ph(base?.maxKg, "no limit")} onChange={(e) => set({ maxKg: clean(e.target.value) })} />
          </Field>
        </div>
        <div className="mt-2 space-y-1.5">
          {d.weightNotice.map((w, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 text-[12.5px]">
              Above
              <input className={`${inputCls} !w-20 text-right`} inputMode="decimal" value={w.aboveKg} onChange={(e) => set({ weightNotice: d.weightNotice.map((x, j) => (j === i ? { ...x, aboveKg: clean(e.target.value) } : x)) })} aria-label="Above this many kg" />
              kg, order
              <input className={`${inputCls} !w-16 text-right`} inputMode="numeric" value={w.days} onChange={(e) => set({ weightNotice: d.weightNotice.map((x, j) => (j === i ? { ...x, days: digits(e.target.value) } : x)) })} aria-label="Days of notice" />
              day(s) ahead
              <button type="button" aria-label="Remove this rule" onClick={() => set({ weightNotice: d.weightNotice.filter((_, j) => j !== i) })} className="flex h-7 w-7 items-center justify-center rounded-lg border border-line text-muted hover:text-bad">
                <IconX size={12} />
              </button>
            </div>
          ))}
          {base && !d.weightNotice.length && base.weightNotice.length > 0 && <div className="text-[11.5px] text-muted">Category: {base.weightNotice.map((w) => `above ${kgText(w.aboveKg)} ${dayText(w.days)}`).join(", ")}</div>}
          <Btn onClick={() => set({ weightNotice: [...d.weightNotice, { aboveKg: "", days: "1" }] })}>
            <IconPlus size={13} /> Notice by weight
          </Btn>
        </div>
      </div>
      <div>
        <div className="text-[12px] font-extrabold">Pieces and bulk orders</div>
        <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="Bulk order: from (pieces)" hint="Gets the shop's bulk price; free to cancel only until the shop starts preparing.">
            <input className={inputCls} inputMode="numeric" value={d.bulkFromQty} placeholder={ph(base?.bulkFromQty, "none")} onChange={(e) => set({ bulkFromQty: digits(e.target.value) })} />
          </Field>
          <Field label="Most in one order (pieces)" hint="More is a party order.">
            <input className={inputCls} inputMode="numeric" value={d.maxQty} placeholder={ph(base?.maxQty, "99")} onChange={(e) => set({ maxQty: digits(e.target.value) })} />
          </Field>
        </div>
        <div className="mt-2 space-y-1.5">
          {d.qtyNotice.map((q, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 text-[12.5px]">
              From
              <input className={`${inputCls} !w-20 text-right`} inputMode="numeric" value={q.fromQty} onChange={(e) => set({ qtyNotice: d.qtyNotice.map((x, j) => (j === i ? { ...x, fromQty: digits(e.target.value) } : x)) })} aria-label="From this many pieces" />
              pieces, order
              <input className={`${inputCls} !w-16 text-right`} inputMode="numeric" value={q.days} onChange={(e) => set({ qtyNotice: d.qtyNotice.map((x, j) => (j === i ? { ...x, days: digits(e.target.value) } : x)) })} aria-label="Days of notice" />
              day(s) ahead
              <button type="button" aria-label="Remove this rule" onClick={() => set({ qtyNotice: d.qtyNotice.filter((_, j) => j !== i) })} className="flex h-7 w-7 items-center justify-center rounded-lg border border-line text-muted hover:text-bad">
                <IconX size={12} />
              </button>
            </div>
          ))}
          {base && !d.qtyNotice.length && base.qtyNotice.length > 0 && <div className="text-[11.5px] text-muted">Category: {base.qtyNotice.map((q) => `from ${q.fromQty} pieces ${dayText(q.days)}`).join(", ")}</div>}
          <Btn onClick={() => set({ qtyNotice: [...d.qtyNotice, { fromQty: "", days: "1" }] })}>
            <IconPlus size={13} /> Notice by quantity
          </Btn>
        </div>
      </div>
      <div>
        <div className="text-[12px] font-extrabold">How far ahead</div>
        <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label="Order up to (days ahead)">
            <input className={inputCls} inputMode="numeric" value={d.advanceDays} placeholder={ph(base?.advanceDays, "15")} onChange={(e) => set({ advanceDays: digits(e.target.value) })} />
          </Field>
          <Field label="Large and bulk orders (days ahead)">
            <input className={inputCls} inputMode="numeric" value={d.bulkAdvanceDays} placeholder={ph(base?.bulkAdvanceDays, "same")} onChange={(e) => set({ bulkAdvanceDays: digits(e.target.value) })} />
          </Field>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────── sizes and choice groups ─────────────────────────────
/**
 * Sizes as chips. In the product form `offered` is what the category offers:
 * tick the ones this product is sold in, or add another. In the category form
 * there is no `offered`: the chips are the list itself, a click takes one off.
 */
function SizesEditor({ sizes, onChange, offered, units = SIZE_UNITS as unknown as SizeUnit[] }: { sizes: ProductSize[]; onChange: (s: ProductSize[]) => void; offered?: ProductSize[]; /** The units a size may be in (one kind: weight, volume or pieces). */ units?: SizeUnit[] }) {
  const [qty, setQty] = useState("");
  const [picked, setUnit] = useState<SizeUnit>(units[0]);
  const unit = units.includes(picked) ? picked : units[0];
  const on = new Set(sizes.map(sizeLabel));
  const all = tidySizes([...(offered ?? []), ...sizes]);
  const toggle = (x: ProductSize) => onChange(on.has(sizeLabel(x)) ? sizes.filter((y) => sizeLabel(y) !== sizeLabel(x)) : tidySizes([...sizes, x]));
  const n = Number(qty);
  const ok = n > 0 && n <= 100000;
  const add = () => {
    if (!ok) return;
    const x = { qty: n, unit };
    if (!on.has(sizeLabel(x))) onChange(tidySizes([...sizes, x]));
    setQty("");
  };
  return (
    <div>
      {/* the ready sizes: one tap ticks, the same tap unticks */}
      <div className="flex flex-wrap items-center gap-1.5">
        {all.map((x) => {
          const label = sizeLabel(x);
          const ticked = on.has(label);
          return (
            <button key={label} type="button" aria-pressed={ticked} onClick={() => toggle(x)} className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[12.5px] font-bold ${ticked ? "border-primary bg-primary text-white" : "border-line text-muted hover:text-ink"}`}>
              {ticked && <IconCheck size={12} />}
              {label}
            </button>
          );
        })}
      </div>
      {/* a size that is not among them, on a line of its own: the number and its unit together */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <span className="text-[12px] font-bold text-muted">Custom size (optional)</span>
        <div className="inline-flex h-8 items-stretch overflow-hidden rounded-lg border border-line bg-surface focus-within:border-primary">
          <input
            className="w-16 bg-transparent px-2 text-right text-[12.5px] font-bold tabular-nums outline-none placeholder:font-normal placeholder:text-muted/60"
            inputMode="decimal"
            placeholder="750"
            value={qty}
            onChange={(e) => setQty(clean(e.target.value))}
            onKeyDown={(e) => e.key === "Enter" && add()}
            aria-label="Custom size: the number"
          />
          <div className="flex items-center gap-0.5 border-l border-line px-1">
            {units.map((u) => (
              <button key={u} type="button" aria-pressed={unit === u} onClick={() => setUnit(u)} className={`rounded px-1.5 py-0.5 text-[11.5px] font-bold ${unit === u ? "bg-primary text-white" : "text-muted hover:text-ink"}`}>
                {u}
              </button>
            ))}
          </div>
          <button type="button" disabled={!ok} onClick={add} className="flex items-center gap-1 border-l border-line px-2.5 text-[12px] font-bold text-primary disabled:text-muted/50">
            <IconPlus size={12} /> Add
          </button>
        </div>
        {ok && <span className="text-[11.5px] text-muted">adds “{sizeLabel({ qty: n, unit })}” to the sizes above</span>}
      </div>
    </div>
  );
}

/** How two flavour names are compared: case, spaces and marks do not count (the server compares the same way). */
const tagKey = (name: string) => name.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "");
/** One or two letters apart ("choclate" / "chocolate"): likely the same word mistyped. */
function closeWords(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return false;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length] <= (Math.min(a.length, b.length) >= 6 ? 2 : 1);
}

/** A product is sold by one kind of size only: never grams next to litres or pieces. */
type SizeKind = "weight" | "volume" | "count";
const KIND_OF: Record<string, SizeKind> = { g: "weight", kg: "weight", ml: "volume", L: "volume", pcs: "count" };
const KIND_UNITS: Record<SizeKind, SizeUnit[]> = { weight: ["g", "kg"], volume: ["ml", "L"], count: ["pcs"] };
const KIND_LABEL: Record<SizeKind, string> = { weight: "Weight (g, kg)", volume: "Volume (ml, L)", count: "Pieces" };
/** Sizes offered to tick when the product's category suggests none of its own. */
const COMMON_SIZES: Record<SizeKind, ProductSize[]> = {
  weight: [{ qty: 250, unit: "g" }, { qty: 500, unit: "g" }, { qty: 1, unit: "kg" }, { qty: 1.5, unit: "kg" }, { qty: 2, unit: "kg" }],
  volume: [{ qty: 200, unit: "ml" }, { qty: 250, unit: "ml" }, { qty: 500, unit: "ml" }, { qty: 1, unit: "L" }],
  count: [{ qty: 2, unit: "pcs" }, { qty: 4, unit: "pcs" }, { qty: 6, unit: "pcs" }, { qty: 12, unit: "pcs" }],
};

/** extraHours / extraPrice: as typed; empty = the choice adds nothing. */
type ChoiceDraft = { name: string; nameTa: string; extraHours: string; extraPrice: string };
type GroupDraft = { name: string; nameTa: string; choices: ChoiceDraft[] };
const newChoice = (): ChoiceDraft => ({ name: "", nameTa: "", extraHours: "", extraPrice: "" });
const groupDrafts = (g: ChoiceGroup[] | undefined): GroupDraft[] =>
  (g ?? []).map((x) => ({
    name: x.name,
    nameTa: x.name_ta ?? "",
    choices: (x.choices ?? []).map((c) => ({
      name: c.name,
      nameTa: c.name_ta ?? "",
      extraHours: c.extra_minutes ? String(Math.round((c.extra_minutes / 60) * 100) / 100) : "",
      extraPrice: c.extra_price ? String(c.extra_price) : "",
    })),
  }));
const groupsBody = (g: GroupDraft[]) =>
  g.map((x) => ({
    name: x.name.trim(),
    nameTa: x.nameTa.trim() || null,
    choices: x.choices.map((c) => ({
      name: c.name.trim(),
      nameTa: c.nameTa.trim() || null,
      extraMinutes: Number(c.extraHours) > 0 ? Math.round(Number(c.extraHours) * 60) : null,
      extraPrice: Number(c.extraPrice) > 0 ? Number(c.extraPrice) : null,
    })),
  }));
function groupsProblem(g: GroupDraft[]): string | null {
  const names = g.map((x) => x.name.trim().toLowerCase());
  if (names.some((n) => !n)) return "A choice group has no name. Name it (Flavour, Bread…) or remove it.";
  if (new Set(names).size !== names.length) return "Two choice groups have the same name.";
  for (const x of g) {
    const cs = x.choices.map((c) => c.name.trim().toLowerCase());
    if (!cs.length) return `Add at least one choice to "${x.name.trim()}", or remove it.`;
    if (cs.some((n) => !n)) return `A choice in "${x.name.trim()}" has no name. Fill it or remove it.`;
    if (new Set(cs).size !== cs.length) return `"${x.name.trim()}" lists the same choice twice.`;
    for (const c of x.choices) {
      if (c.extraHours.trim() && !(Number(c.extraHours) >= 0 && Number(c.extraHours) <= 336)) return `The extra time of "${c.name.trim()}" is not a number of hours.`;
      if (c.extraPrice.trim() && !(Number(c.extraPrice) >= 0 && Number(c.extraPrice) <= 10000)) return `The extra charge of "${c.name.trim()}" is not an amount.`;
    }
  }
  return null;
}
const MAX_GROUPS = 6;
const MAX_CHOICES = 20;

/**
 * Choice groups: "Flavour" with Vanilla and Chocolate, "Bread" with White and
 * Brown. The customer picks one in each. A choice can add time to make and a
 * charge (a heart shape: 1 hour more, ₹50 more); the first choice of a group
 * is the standard one, what a ready piece on the shelf is. `offered` (product
 * form) are the category's groups, added with one click and then trimmed for
 * this product.
 */
function GroupsEditor({ groups, onChange, offered }: { groups: GroupDraft[]; onChange: (g: GroupDraft[]) => void; offered?: ChoiceGroup[] }) {
  const setG = (i: number, patch: Partial<GroupDraft>) => onChange(groups.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const have = new Set(groups.map((g) => g.name.trim().toLowerCase()));
  const more = (offered ?? []).filter((o) => !have.has(o.name.trim().toLowerCase()));
  const full = groups.length >= MAX_GROUPS;
  const xBtn = "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line text-muted hover:text-bad";
  return (
    <div className="space-y-2">
      {groups.map((g, i) => (
        <div key={i} className="rounded-lg border border-line bg-surface-2/40 p-2.5">
          <div className="flex items-center gap-2">
            <input className={`${inputCls} font-bold`} value={g.name} placeholder="What is chosen: Flavour" onChange={(e) => setG(i, { name: e.target.value })} aria-label="Name of the choice group" />
            <input className={inputCls} value={g.nameTa} placeholder="சுவை (Tamil, optional)" onChange={(e) => setG(i, { nameTa: e.target.value })} aria-label="Name of the choice group in Tamil" />
            <button type="button" title="Remove this group" aria-label={`Remove the group ${g.name || "without a name"}`} onClick={() => onChange(groups.filter((_, j) => j !== i))} className={xBtn}>
              <IconX size={13} />
            </button>
          </div>
          <div className="mt-2 space-y-1.5 border-l-2 border-line pl-3">
            {g.choices.map((c, k) => (
              <div key={k} className="flex items-center gap-2">
                <input className={inputCls} value={c.name} placeholder="Chocolate" onChange={(e) => setG(i, { choices: g.choices.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)) })} aria-label="Choice" />
                <input className={inputCls} value={c.nameTa} placeholder="சாக்லேட் (Tamil, optional)" onChange={(e) => setG(i, { choices: g.choices.map((x, j) => (j === k ? { ...x, nameTa: e.target.value } : x)) })} aria-label="Choice in Tamil" />
                <input className={`${inputCls} !w-24 shrink-0`} inputMode="decimal" value={c.extraHours} placeholder="+ hours" title="Extra time to make it, in hours (1.5 = an hour and a half). Empty = none." onChange={(e) => setG(i, { choices: g.choices.map((x, j) => (j === k ? { ...x, extraHours: e.target.value.replace(/[^0-9.]/g, "") } : x)) })} aria-label={`Extra hours to make ${c.name || "this choice"}`} />
                <input className={`${inputCls} !w-24 shrink-0`} inputMode="decimal" value={c.extraPrice} placeholder="+ ₹" title="Extra charge per piece, paid to the shop in full. Empty = none." onChange={(e) => setG(i, { choices: g.choices.map((x, j) => (j === k ? { ...x, extraPrice: e.target.value.replace(/[^0-9.]/g, "") } : x)) })} aria-label={`Extra charge for ${c.name || "this choice"}`} />
                <button type="button" title="Remove this choice" aria-label={`Remove the choice ${c.name || "without a name"}`} onClick={() => setG(i, { choices: g.choices.filter((_, j) => j !== k) })} className={xBtn}>
                  <IconX size={13} />
                </button>
              </div>
            ))}
            <Btn disabled={g.choices.length >= MAX_CHOICES} onClick={() => setG(i, { choices: [...g.choices, newChoice()] })}>
              <IconPlus size={13} /> Add choice
            </Btn>
            <div className="text-[11px] text-muted">
              The first choice is the standard one: what a ready piece on the shelf is. <b>+ hours</b> and <b>+ ₹</b> are what a choice adds: time to make it, and a charge per piece that goes to the shop in full. Leave them empty when it adds nothing.
            </div>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap gap-1.5">
        {more.map((o) => (
          <Btn key={o.name} disabled={full} onClick={() => onChange([...groups, ...groupDrafts([o])])}>
            <IconPlus size={13} /> {o.name} ({o.choices.length} from the category)
          </Btn>
        ))}
        <Btn disabled={full} onClick={() => onChange([...groups, { name: "", nameTa: "", choices: [newChoice()] }])}>
          <IconPlus size={13} /> {offered ? "New choice group" : "Add choice group"}
        </Btn>
      </div>
    </div>
  );
}

/** What a category offers, in one line, for the list. */
function presetsLine(p: Presets | null | undefined): string {
  const out: string[] = [];
  if (p?.sizes?.length) out.push(`Sizes: ${p.sizes.map(sizeLabel).join(", ")}`);
  if (p?.groups?.length) out.push(`Choices: ${p.groups.map((g) => `${g.name} (${g.choices.length})`).join(", ")}`);
  return out.join(" · ");
}

// ───────────────────────────── categories ─────────────────────────────
function CategoriesTab() {
  const qc = useQueryClient();
  const cats = useCats();
  const timing = useQuery({ queryKey: TIMING, queryFn: () => api<Record<string, Timing>>(`/admin/catalog/timing?vertical=${V}`) });
  const [editing, setEditing] = useState<Partial<Category> | null>(null);
  const tops = (cats.data ?? []).filter((c) => !c.parent_id);
  const tags = useTags();
  const flavoursOf = (id: string) => (tags.data ?? []).filter((t) => t.kind === "taste" && t.category_id === id);
  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="card-title">Bakery categories</div>
          <div className="card-sub">The tiles the customer browses by. Each category carries its timing rules (time to prepare, last time for a same-day order, notice for large and bulk orders, selling hours) and the sizes and choices its products can use. A product can differ from its category.</div>
        </div>
        <Btn kind="primary" onClick={() => setEditing({ sort: tops.length + 1, is_active: true })}>
          <IconPlus size={14} /> Add category
        </Btn>
      </div>
      <ErrorBox error={cats.error ?? timing.error} />
      {cats.data && !tops.length && <Empty>No bakery categories yet.</Empty>}
      <ul className="divide-y divide-line">
        {tops.map((c) => (
          <li key={c.id} className="flex items-center gap-3 py-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-2 text-[9px] font-bold text-muted">
              {imageUrl(c.image_path, true) ? <img src={imageUrl(c.image_path, true)!} alt="" className="h-full w-full object-cover" /> : "no photo"}
            </div>
            <div className="min-w-0 flex-1">
              <div className={`text-[13px] font-extrabold ${c.is_active ? "" : "text-muted line-through"}`}>
                {c.name} {c.name_ta && <span className="ml-1 text-[12px] font-bold text-muted">{c.name_ta}</span>}
                {c.suggest_addons && <span className="ml-2 rounded-md bg-tint px-1.5 py-0.5 text-[11px] font-bold text-primary">You might also need</span>}
              </div>
              <div className="text-[11.5px] text-muted">{timingLine(timing.data?.[c.id])}</div>
              {presetsLine(c.presets) && <div className="text-[11.5px] text-muted">{presetsLine(c.presets)}</div>}
              {flavoursOf(c.id).length > 0 && (
                <div className="text-[11.5px] text-muted">
                  Flavours: {flavoursOf(c.id).map((t) => t.name).join(", ")}
                </div>
              )}
            </div>
            <Btn onClick={() => setEditing(c)}>Edit</Btn>
          </li>
        ))}
      </ul>
      {editing && (
        <CategoryEditor
          initial={editing}
          timing={editing.id ? timing.data?.[editing.id] : undefined}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void qc.invalidateQueries({ queryKey: CATS });
            void qc.invalidateQueries({ queryKey: TIMING });
          }}
        />
      )}
    </section>
  );
}

function CategoryEditor({ initial, timing, onClose, onSaved }: { initial: Partial<Category>; timing: Timing | undefined; onClose: () => void; onSaved: () => void }) {
  const qc = useQueryClient();
  const [c, setC] = useState(initial);
  const [t, setT] = useState(() => timingDraft(timing));
  const [sizes, setSizes] = useState<ProductSize[]>(() => tidySizes(initial.presets?.sizes ?? []));
  const [groups, setGroups] = useState<GroupDraft[]>(() => groupDrafts(initial.presets?.groups));
  const problem = timingProblem(t) ?? groupsProblem(groups);
  const save = useMutation({
    mutationFn: async () => {
      const presets = sizes.length || groups.length ? { sizes, groups: groupsBody(groups) } : null;
      const row = c.id
        ? await api<Category>(`/admin/catalog/categories/${c.id}`, { method: "PATCH", body: { name: c.name, nameTa: c.name_ta || null, sort: c.sort ?? 0, isActive: c.is_active ?? true, presets, suggestAddons: !!c.suggest_addons } })
        : await api<Category>("/admin/catalog/categories", { method: "POST", body: { verticalType: V, name: c.name, nameTa: c.name_ta || null, sort: c.sort ?? 0, presets, suggestAddons: !!c.suggest_addons } });
      await api(`/admin/catalog/categories/${row.id}/timing`, { method: "PUT", body: timingBody(t) });
    },
    onSuccess: onSaved,
  });
  return (
    <Modal pad wide title={c.id ? `Edit ${initial.name}` : "New bakery category"} onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Name (English)">
            <input className={inputCls} value={c.name ?? ""} onChange={(e) => setC({ ...c, name: e.target.value })} placeholder="Cakes" />
          </Field>
          <Field label="Name (Tamil)" hint="Shown when the customer's language is Tamil.">
            <input className={inputCls} value={c.name_ta ?? ""} onChange={(e) => setC({ ...c, name_ta: e.target.value })} placeholder="கேக்குகள்" />
          </Field>
          <Field label="Order in the list">
            <input className={inputCls} type="number" value={c.sort ?? 0} onChange={(e) => setC({ ...c, sort: Number(e.target.value) })} />
          </Field>
          {c.id && (
            <Field label="Shown to customers">
              <Select label="Shown to customers" value={c.is_active ? "1" : "0"} onChange={(v) => setC({ ...c, is_active: v === "1" })} options={[{ value: "1", label: "Shown" }, { value: "0", label: "Hidden", note: "Not shown to customers" }]} />
            </Field>
          )}
        </div>
        {c.id ? (
          <ImageField path={c.image_path} endpoint={`/admin/catalog/categories/${c.id}/image`} onChange={(p) => { setC({ ...c, image_path: p }); void qc.invalidateQueries({ queryKey: CATS }); }} label="Tile photo" />
        ) : (
          <div className="text-[11.5px] text-muted">Save the category first, then add its tile photo.</div>
        )}
        <div className="rounded-xl border border-line p-3">
          <Check checked={!!c.suggest_addons} onChange={(v) => setC({ ...c, suggest_addons: v })}>
            <b>Offer its items as "You might also need"</b>
          </Check>
          <div className="mt-1 pl-7 text-[11.5px] text-muted">For small extras: party caps, candles, knives. They are shown below a product and in the cart. The ones ticked with the same occasion as what the customer is buying come first (a Birthday cake brings Birthday caps).</div>
        </div>
        <div className="rounded-xl border border-line p-3">
          <div className="text-[13px] font-extrabold">Sizes its products are sold in</div>
          <div className="mb-2 mt-0.5 text-[11.5px] text-muted">Offered as ticks in the product form (500 g and 1 kg for cakes, 250 ml and 500 ml for juices). Click a size to take it off the list. A product can still add a size of its own. Changing this list does not change products already made.</div>
          <SizesEditor sizes={sizes} onChange={setSizes} />
        </div>
        <div className="rounded-xl border border-line p-3">
          <div className="text-[13px] font-extrabold">Choices its products can ask for</div>
          <div className="mb-2 mt-0.5 text-[11.5px] text-muted">A group is one question with its answers: "Flavour" with Vanilla and Chocolate, "Bread" with White and Brown. In the product form a group is added with one click and trimmed for that product, and a choice can be given extra time and an extra charge there.</div>
          <GroupsEditor groups={groups} onChange={setGroups} />
        </div>
        <div className="rounded-xl border border-line p-3">
          <div className="mb-3 text-[13px] font-extrabold">Timing rules</div>
          <TimingEditor draft={t} onChange={setT} />
        </div>
        {problem && <div className="text-[12px] font-bold text-bad">{problem}</div>}
        <ErrorBox error={save.error} />
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn kind="primary" busy={save.isPending} disabled={!c.name?.trim() || !!problem} onClick={() => save.mutate()}>
            Save
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

// ───────────────────────────── products ─────────────────────────────
/** One product with all its sizes, or one item sold by the piece. */
type Group = { key: string; first: BakeryMaster; rows: BakeryMaster[] };
function groupRows(items: BakeryMaster[]): Group[] {
  const out = new Map<string, Group>();
  for (const m of items) {
    const key = m.variant_group ?? m.id;
    const g = out.get(key);
    if (g) g.rows.push(m);
    else out.set(key, { key, first: m, rows: [m] });
  }
  for (const g of out.values()) g.rows.sort((a, b) => sizeSort(a) - sizeSort(b));
  return [...out.values()];
}
export const FoodMark = ({ type }: { type: "veg" | "nonveg" | null | undefined }) =>
  type ? (
    <span title={type === "veg" ? "Veg" : "Non-veg"} className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border-[1.5px] ${type === "veg" ? "border-[#1E8E3E]" : "border-[#B3261E]"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${type === "veg" ? "bg-[#1E8E3E]" : "bg-[#B3261E]"}`} />
    </span>
  ) : null;

function ProductsTab() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const cats = useCats();
  const tags = useTags();
  const list = useQuery({ queryKey: [...PRODUCTS, q], queryFn: () => api<{ total: number; items: BakeryMaster[] }>(`/admin/catalog/master?vertical=${V}&kind=product&status=approved&q=${encodeURIComponent(q)}&limit=200`) });
  const [editing, setEditing] = useState<Group | "new" | null>(null);
  const [selling, setSelling] = useState<Group | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: PRODUCTS });
  const catName = useMemo(() => new Map((cats.data ?? []).map((c) => [c.id, c.name])), [cats.data]);
  const tagName = useMemo(() => new Map((tags.data ?? []).map((t) => [t.id, t.name])), [tags.data]);
  const groups = groupRows(list.data?.items ?? []);
  const flavourCats = useMemo(() => new Set((tags.data ?? []).filter((t) => t.kind === "taste" && t.category_id).map((t) => t.category_id as string)), [tags.data]);
  const isFlavour = useMemo(() => new Set((tags.data ?? []).filter((t) => t.kind === "taste").map((t) => t.id)), [tags.data]);
  return (
    <section className="card">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0 flex-1 basis-72">
          <div className="card-title">Bakery products</div>
          <div className="card-sub">A product sold in several sizes (500 g and 1 kg, 250 ml and 500 ml) is one product here; each size has its own price at the shop. After adding a product, set its prices with "Prices at shop".</div>
        </div>
        <input className={`${inputCls} !w-56`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" />
        <Btn kind="primary" onClick={() => setEditing("new")}>
          <IconPlus size={14} /> Add product
        </Btn>
      </div>
      <ErrorBox error={list.error} />
      {list.data && !groups.length ? (
        <Empty>{q ? "Nothing by that name." : "No bakery products yet. Add the first cake, snack or drink."}</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {groups.map((g) => {
            const m = g.first;
            const listed = g.rows.filter((r) => r.listed_by > 0).length;
            const soldAt = [...new Set(g.rows.flatMap((r) => r.listed_at ?? []))].sort();
            return (
              <li key={g.key} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-2 text-[9px] font-bold text-muted">
                  {imageUrl(m.image_path, true) ? <img src={imageUrl(m.image_path, true)!} alt="" className="h-full w-full object-cover" /> : "no photo"}
                </div>
                <div className="min-w-0 flex-1 basis-60">
                  <div className="flex items-center gap-1.5 text-[13px] font-extrabold">
                    <FoodMark type={m.food_type} />
                    <span className="truncate">{m.name}</span>
                    {m.name_ta && <span className="truncate text-[12px] font-bold text-muted">{m.name_ta}</span>}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11.5px] text-muted">
                    <span>{m.category_id ? catName.get(m.category_id) ?? "—" : <span className="text-warn">No category</span>}</span>
                    <span>· {m.owner_shop ?? "Any bakery"}</span>
                    {g.rows
                      .filter((r) => r.pack_size)
                      .map((r) => (
                        <span key={r.id} className={`rounded-md border px-1.5 py-0.5 font-bold ${r.listed_by > 0 ? "border-line text-ink" : "border-dashed border-warn/60 text-warn"}`} title={r.listed_by > 0 ? "Has a price at a shop" : "No price at any shop yet"}>
                          {r.pack_size}
                        </span>
                      ))}
                    {(m.options?.groups ?? []).map((cg) => (
                      <span key={cg.name}>
                        · {cg.name}: {cg.choices.length}
                      </span>
                    ))}
                    {(m.tag_ids ?? []).map((t) => (
                      <span key={t} className="rounded-md bg-tint px-1.5 py-0.5 font-bold text-primary">
                        {tagName.get(t) ?? "…"}
                      </span>
                    ))}
                  </div>
                  <div className="mt-0.5 text-[11.5px]">
                    {soldAt.length ? (
                      <span className="text-muted">
                        Sold at <span className="font-bold text-ink">{soldAt.join(", ")}</span>
                      </span>
                    ) : (
                      <span className="font-bold text-warn">No bakery sells it yet</span>
                    )}
                  </div>
                </div>
                {m.category_id && flavourCats.has(m.category_id) && !(m.tag_ids ?? []).some((t) => isFlavour.has(t)) && <Chip tone="warn">No flavour</Chip>}
                {listed === 0 ? <Chip tone="warn">No price yet</Chip> : listed < g.rows.length ? <Chip tone="warn">{g.rows.length - listed} size(s) without a price</Chip> : <Chip tone="ok">On sale</Chip>}
                <Btn onClick={() => setSelling(g)}>Prices at shop</Btn>
                <Btn onClick={() => setEditing(g)}>Edit</Btn>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <BakeryProductEditor group={editing === "new" ? null : editing.rows} onClose={() => setEditing(null)} onChanged={refresh} />}
      {selling && <ShopPricesModal rows={selling.rows} onClose={() => setSelling(null)} onDone={() => { setSelling(null); refresh(); }} />}
    </section>
  );
}

const MAX_PHOTOS = 3;
/**
 * The photos of a product: at least one, at most three. The first is the main
 * one (lists and the cart show it); the customer swipes through the rest on
 * the product page. A saved product (`id`): every change goes straight to the
 * API. A new product: the picked files wait in `files` and are uploaded once
 * the product exists.
 */
export function PhotosField({ id, photos, onPhotos, files, onFiles, note }: { id?: string; photos: string[]; onPhotos: (p: string[]) => void; files: File[]; onFiles: (f: File[]) => void; /** Photos are optional (a combo): the last one can be removed too, and this replaces the help text. */ note?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  const shown = id ? photos.map((p) => imageUrl(p, true)!) : previews;
  const room = MAX_PHOTOS - shown.length;
  const run = async (work: () => Promise<{ photos: string[] }>) => {
    setBusy(true);
    setError(null);
    try {
      onPhotos((await work()).photos);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  async function add(list: File[]) {
    setError(null);
    const picked = list.filter((f) => f.type.startsWith("image/"));
    if (picked.length > room) setError(`Up to ${MAX_PHOTOS} photos. ${room > 0 ? `Only the first ${room} ${room === 1 ? "was" : "were"} added.` : "Remove one first."}`);
    const take = picked.slice(0, Math.max(room, 0));
    if (!take.length) return;
    if (!id) return onFiles([...files, ...take]);
    for (const f of take) await run(() => upload<{ photos: string[] }>(`/admin/catalog/master/${id}/photos`, f));
  }
  // Which photo the "Replace" picker is choosing a new file for.
  const swap = useRef<HTMLInputElement>(null);
  const swapAt = useRef(0);
  function replace(i: number, f: File | undefined) {
    setError(null);
    if (!f || !f.type.startsWith("image/")) return;
    if (!id) return onFiles(files.map((x, j) => (j === i ? f : x)));
    void run(() => upload<{ photos: string[] }>(`/admin/catalog/master/${id}/photos/${i}/replace`, f));
  }
  const remove = (i: number) => (id ? void run(() => api<{ photos: string[] }>(`/admin/catalog/master/${id}/photos/${i}`, { method: "DELETE" })) : onFiles(files.filter((_, j) => j !== i)));
  const makeMain = (i: number) => (id ? void run(() => api<{ photos: string[] }>(`/admin/catalog/master/${id}/photos/${i}/main`, { method: "POST" })) : onFiles([files[i], ...files.filter((_, j) => j !== i)]));
  return (
    <div>
      <div className="text-[11.5px] font-bold text-muted">
        Photos ({shown.length} of {MAX_PHOTOS})
      </div>
      <div
        className={`mt-1 flex flex-wrap items-start gap-3 rounded-xl border border-line bg-surface p-2 ${busy ? "opacity-60" : ""}`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void add([...e.dataTransfer.files]);
        }}
      >
        {shown.map((url, i) => (
          <div key={url} className="w-24">
            <div className={`relative h-24 w-24 overflow-hidden rounded-lg border bg-surface-2 ${i === 0 ? "border-primary" : "border-line"}`}>
              <img src={url} alt={`Photo ${i + 1}`} className="h-full w-full object-contain" />
              {(shown.length > 1 || !id || !!note) && (
                <button type="button" disabled={busy} aria-label={`Remove photo ${i + 1}`} title="Remove" onClick={() => remove(i)} className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-bad">
                  <IconX size={12} />
                </button>
              )}
            </div>
            {i === 0 ? (
              <div className="mt-1 text-center text-[11px] font-extrabold text-primary">Main photo</div>
            ) : (
              <button type="button" disabled={busy} onClick={() => makeMain(i)} className="mt-1 w-full text-center text-[11px] font-bold text-muted underline hover:text-ink">
                Make main
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => { swapAt.current = i; swap.current?.click(); }} className="mt-0.5 w-full text-center text-[11px] font-bold text-muted underline hover:text-ink">
              Replace
            </button>
          </div>
        ))}
        {room > 0 && (
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className="flex h-24 w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line bg-surface-2 text-[11px] font-bold text-muted hover:text-ink" aria-label="Add photo">
            <IconPlus size={16} />
            Add photo
          </button>
        )}
        <div className="min-w-0 flex-1 basis-48 self-center text-[11.5px] text-muted">
          {note ?? `At least one photo, up to ${MAX_PHOTOS}. Drop JPG or PNG files here or tap Add photo. Up to 6 MB each; we resize them. The main photo is shown in lists and in the cart. To change a photo, tap Replace under it.`}
        </div>
        <input
          ref={swap}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            replace(swapAt.current, f);
          }}
        />
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="hidden"
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </div>
      {error && <div className="mt-1 text-[11.5px] font-bold text-bad">{error}</div>}
    </div>
  );
}

type ProductDraft = {
  id?: string;
  name: string;
  nameTa: string;
  categoryId: string;
  ownerDealerId: string;
  /** "" = not chosen yet (a new product); "none" = not a food item, no mark. */
  foodType: "" | "veg" | "nonveg" | "none";
  /** The sizes it is sold in; none = sold by the piece. */
  sizes: ProductSize[];
  /** Sold loose by weight: the shop's price is for 1 kg and the customer picks how much. */
  byWeight: boolean;
  /** By weight: the smallest order and the step it goes up in, in grams. */
  minG: string;
  stepG: number;
  egg: "" | "egg" | "eggless" | "both";
  groups: GroupDraft[];
  message: boolean;
  messageMax: string;
  tagIds: string[];
  description: string;
  descriptionTa: string;
  photos: string[];
};

/**
 * Add or edit a bakery product. `group`: every size of the product being
 * edited (one row for an item sold by the piece), or null for a new product. Also opened
 * from a shop's product list.
 */
export function BakeryProductEditor({ group, onClose, onChanged }: { group: BakeryMaster[] | null; onClose: () => void; onChanged: () => void }) {
  const first = group?.[0];
  const cats = useCats();
  const tags = useTags();
  const shops = useShops();
  const qc = useQueryClient();
  const [d, setD] = useState<ProductDraft>(() => ({
    id: first?.id,
    name: first?.name ?? "",
    nameTa: first?.name_ta ?? "",
    categoryId: first?.category_id ?? "",
    ownerDealerId: first?.owner_dealer_id ?? "",
    foodType: first ? (first.food_type ?? "none") : "",
    sizes: tidySizes((group ?? []).map((r) => parseSize(r.pack_size)).filter((x): x is ProductSize => !!x)),
    byWeight: first?.unit === "kg",
    minG: String(first?.unit === "kg" ? Math.round(Number(first.min_qty ?? 0.2) * 1000) : 200),
    stepG: first?.unit === "kg" ? Math.round(Number(first.qty_step ?? 0.05) * 1000) : 50,
    egg: first?.options?.egg ?? "",
    groups: groupDrafts(first?.options?.groups),
    message: !!first?.options?.message_max,
    messageMax: String(first?.options?.message_max ?? 30),
    tagIds: first?.tag_ids ?? [],
    description: first?.description ?? "",
    descriptionTa: first?.description_ta ?? "",
    photos: photosOf(first),
  }));
  const set = (patch: Partial<ProductDraft>) => setD((cur) => ({ ...cur, ...patch }));
  // Photos picked for a product that is not saved yet.
  const [files, setFiles] = useState<File[]>([]);
  // What the chosen category offers: its sizes as ticks, its choice groups one click away.
  const offered = cats.data?.find((c) => c.id === d.categoryId)?.presets ?? null;
  // One kind of size per product: the kind the category's sizes are in (cakes: g and kg); a category
  // with none lets the admin choose weight, volume or pieces. Sizes already on the product decide first.
  const presetKinds = [...new Set((offered?.sizes ?? []).map((z) => KIND_OF[z.unit]).filter(Boolean))] as SizeKind[];
  const kinds: SizeKind[] = presetKinds.length ? presetKinds : ["weight", "volume", "count"];
  const [kindPick, setKind] = useState<SizeKind | null>(null);
  const had = d.sizes.length ? KIND_OF[d.sizes[0].unit] : null;
  const kind: SizeKind = kindPick && kinds.includes(kindPick) ? kindPick : had && kinds.includes(had) ? had : kinds[0];
  // The flavour tiles of the chosen category. When it has any, the product must be given one.
  const flavours = (tags.data ?? []).filter((tg) => tg.kind === "taste" && tg.category_id === d.categoryId);
  const otherFlavours = new Set((tags.data ?? []).filter((tg) => tg.kind === "taste" && tg.category_id !== d.categoryId).map((tg) => tg.id));
  const tagIds = d.tagIds.filter((x) => !otherFlavours.has(x));   // a flavour of another category does not travel with the product
  // The product's own timing, when it has any (an existing product only).
  const own = useQuery({ queryKey: ["catalog", V, "product-timing", d.id], enabled: !!d.id, queryFn: () => api<{ own: Timing | null; category: Timing | null }>(`/admin/catalog/master/${d.id}/timing`) });
  const [t, setT] = useState<ReturnType<typeof timingDraft> | null>(null);
  const [showTiming, setShowTiming] = useState(false);
  useEffect(() => {
    if (own.data && t === null) {
      setT(timingDraft(own.data.own));
      setShowTiming(!!own.data.own);
    }
  }, [own.data, t]);
  const tProblem = t ? timingProblem(t) : null;
  const problem =
    d.name.trim().length < 2 ? "Give the product a name."
    : (d.id ? d.photos.length : files.length) < 1 ? "Add at least one photo."
    : !d.categoryId ? "Pick a category."
    : !d.foodType ? "Choose veg or non-veg."
    : flavours.length && !flavours.some((f) => tagIds.includes(f.id)) ? "Pick the flavour. Customers find this category's products by flavour."
    : d.byWeight && !(Number(d.minG) >= 10 && Number(d.minG) <= 50000 && Number(d.minG) % d.stepG === 0) ? "Give the smallest order in grams, a multiple of the step."
    : groupsProblem(d.groups) ? groupsProblem(d.groups)
    : d.message && !(Number(d.messageMax) >= 1 && Number(d.messageMax) <= 30) ? "A cake message is 1 to 30 letters."
    : tProblem;
  const save = useMutation({
    mutationFn: async () => {
      const hasOptions = d.egg || d.groups.length || d.message;
      const body = {
        name: d.name.trim(),
        nameTa: d.nameTa.trim() || null,
        categoryId: d.categoryId || null,
        ownerDealerId: d.ownerDealerId || null,
        foodType: d.foodType === "veg" || d.foodType === "nonveg" ? d.foodType : null,
        ...(d.byWeight ? { unit: "kg", minQty: Number(d.minG) / 1000, qtyStep: d.stepG / 1000 } : { unit: first?.unit === "pack" && !d.sizes.length ? "pack" : "piece", minQty: 1, qtyStep: 1 }),
        description: d.description.trim() || null,
        descriptionTa: d.descriptionTa.trim() || null,
        options: hasOptions ? { egg: d.egg || null, groups: groupsBody(d.groups), messageMax: d.message ? Number(d.messageMax) : null } : null,
        tagIds,
        sizes: d.byWeight ? [] : d.sizes,
      };
      const made = d.id ? await api<BakeryMaster>(`/admin/catalog/master/${d.id}`, { method: "PATCH", body }) : await api<BakeryMaster>("/admin/catalog/master", { method: "POST", body: { ...body, verticalType: V } });
      if (!d.id) set({ id: made.id });
      if (!d.id && files.length) {
        // The product exists now: from here the photos go straight to it.
        let photos: string[] = [];
        try {
          for (const f of files) photos = (await upload<{ photos: string[] }>(`/admin/catalog/master/${made.id}/photos`, f)).photos;
        } catch (e) {
          set({ photos });
          setFiles([]);
          onChanged();
          throw new Error(`Product saved, but ${photos.length ? "a photo" : "its photos"} did not upload (${(e as Error).message}). Add ${photos.length ? "it" : "them"} again.`);
        }
      }
      if (d.id && t && (showTiming || own.data?.own)) await api(`/admin/catalog/master/${made.id}/timing`, { method: "PUT", body: showTiming ? timingBody(t) : timingBody(timingDraft(null)) });
    },
    onSuccess: () => {
      onChanged();
      onClose();
    },
  });
  // A flavour that is not in the list yet ("White Forest"): added to this category and ticked at once.
  const [newFlavour, setNewFlavour] = useState<{ name: string; nameTa: string } | null>(null);
  const addFlavour = useMutation({
    mutationFn: (f: { name: string; nameTa: string }) => api<Tag>("/admin/catalog/tags", { method: "POST", body: { verticalType: V, kind: "taste", name: f.name.trim(), nameTa: f.nameTa.trim() || null, sort: flavours.length, searchWords: null, categoryId: d.categoryId } }),
    onSuccess: (tg) => {
      void qc.invalidateQueries({ queryKey: TAGS });
      if (tg?.id) set({ tagIds: [...d.tagIds, tg.id] });
      setNewFlavour(null);
    },
  });
  const tagRow = (kind: TagKind, title: string, none: string) => {
    const list = kind === "taste" ? flavours : (tags.data ?? []).filter((tg) => tg.kind === kind);
    return (
      <div>
        {title && <div className="mb-1.5 text-[11.5px] font-bold text-muted">{title}</div>}
        <div className="flex flex-wrap gap-1.5">
          {list.map((tg) => {
            const on = d.tagIds.includes(tg.id);
            return (
              <button key={tg.id} type="button" aria-pressed={on} onClick={() => set({ tagIds: on ? d.tagIds.filter((x) => x !== tg.id) : [...d.tagIds, tg.id] })} className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[12px] font-bold ${on ? "border-primary bg-tint text-primary" : "border-line text-muted hover:text-ink"} ${tg.is_active ? "" : "opacity-60"}`}>
                {on && <IconCheck size={12} />}
                {tg.name}
                {!tg.is_active && " (off)"}
              </button>
            );
          })}
          {tags.data && !list.length && <span className="text-[12px] text-muted">{none}</span>}
          {kind === "taste" && !newFlavour && (
            <button type="button" onClick={() => setNewFlavour({ name: "", nameTa: "" })} className="inline-flex items-center gap-1 rounded-full border border-dashed border-primary/60 px-3 py-1 text-[12px] font-bold text-primary hover:bg-tint">
              <IconPlus size={12} /> New flavour
            </button>
          )}
        </div>
        {kind === "taste" && newFlavour && (() => {
          const typed = tagKey(newFlavour.name);
          // The same name, however typed: not added again; and a near spelling ("Choclate") is offered first.
          const twin = typed ? flavours.find((f) => tagKey(f.name) === typed) : undefined;
          const near = !twin && typed.length >= 4 ? flavours.find((f) => closeWords(tagKey(f.name), typed)) : undefined;
          const tick = (id: string) => {
            if (!d.tagIds.includes(id)) set({ tagIds: [...d.tagIds, id] });
            setNewFlavour(null);
          };
          return (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-xl bg-surface-2 p-2">
            <input autoFocus className={`${inputCls} !h-8 !w-44`} placeholder="Name, e.g. White Forest" value={newFlavour.name} onChange={(e) => setNewFlavour({ ...newFlavour, name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && newFlavour.name.trim().length >= 2 && addFlavour.mutate(newFlavour)} aria-label="New flavour name" />
            <input className={`${inputCls} !h-8 !w-44`} placeholder="Tamil name (optional)" value={newFlavour.nameTa} onChange={(e) => setNewFlavour({ ...newFlavour, nameTa: e.target.value })} aria-label="New flavour Tamil name" />
            {twin ? (
              <Btn kind="primary" onClick={() => tick(twin.id)}>Tick {twin.name}</Btn>
            ) : (
              <Btn kind={near ? "ghost" : "primary"} busy={addFlavour.isPending} disabled={newFlavour.name.trim().length < 2} onClick={() => addFlavour.mutate(newFlavour)}>
                {near ? "Add anyway" : "Add and tick"}
              </Btn>
            )}
            {near && <Btn kind="primary" onClick={() => tick(near.id)}>Tick {near.name}</Btn>}
            <Btn onClick={() => setNewFlavour(null)}>Cancel</Btn>
            {twin ? (
              <span className="w-full text-[11.5px] font-bold text-warn">“{twin.name}” is already a flavour here. Tick it instead of adding it again.</span>
            ) : near ? (
              <span className="w-full text-[11.5px] font-bold text-warn">Did you mean “{near.name}”? It is already a flavour here.</span>
            ) : null}
            {addFlavour.error && <span className="w-full text-[11.5px] font-bold text-bad">{(addFlavour.error as Error).message}</span>}
            <span className="w-full text-[11px] text-muted">It becomes a flavour of this category for every product; give it a picture later under Flavours and occasions.</span>
          </div>
          );
        })()}
      </div>
    );
  };
  return (
    <Modal pad wide title={first ? `Edit ${first.name}` : "New bakery product"} sub="What the customer sees. Prices are set for each shop with Prices at shop." onClose={onClose}>
      <div className="space-y-4">
        <PhotosField id={d.id} photos={d.photos} onPhotos={(p) => { set({ photos: p }); onChanged(); }} files={files} onFiles={setFiles} />
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Name (English)">
            <input className={inputCls} value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="Black Forest Cake" />
          </Field>
          <Field label="Name (Tamil)">
            <input className={inputCls} value={d.nameTa} onChange={(e) => set({ nameTa: e.target.value })} placeholder="பிளாக் ஃபாரஸ்ட் கேக்" />
          </Field>
          <Field label="Category">
            <Select label="Category" value={d.categoryId} onChange={(v) => set({ categoryId: v })} placeholder="Pick a category…" options={(cats.data ?? []).filter((c) => !c.parent_id).map((c) => ({ value: c.id, label: c.name }))} />
          </Field>
          <Field label="Bakery" hint="The shop whose item this is. Customers never see the bakery's name.">
            <Select label="Bakery" value={d.ownerDealerId || "any"} onChange={(v) => set({ ownerDealerId: v === "any" ? "" : v })} options={[{ value: "any", label: "Any bakery", note: "Every bakery can sell it" }, ...(shops.data ?? []).map((s) => ({ value: s.id, label: s.name }))]} />
          </Field>
          <Field label="Veg or non-veg" hint="Non-veg: made with egg, chicken and so on. Shown as a mark on the product and in the cart.">
            <Select label="Veg or non-veg" value={d.foodType} onChange={(v) => set({ foodType: v as ProductDraft["foodType"] })} placeholder="Choose…" options={[{ value: "veg", label: "Veg" }, { value: "nonveg", label: "Non-veg", note: "Egg, chicken and so on" }, { value: "none", label: "No mark", note: "Candles, boxes and other non-food items" }]} />
          </Field>
        </div>

        {flavours.length > 0 && (
          <div className="rounded-xl border border-line p-3">
            <div className="text-[13px] font-extrabold">Flavour</div>
            <div className="mb-2 mt-0.5 text-[11.5px] text-muted">
              Needed for every product of this category; the customer finds it under each flavour ticked. Tick <b>every flavour the cake has</b>: a Duet cake of White Forest and Black Forest gets both.
              {tagIds.filter((x) => flavours.some((f) => f.id === x)).length > 1 && <b className="text-primary"> {tagIds.filter((x) => flavours.some((f) => f.id === x)).length} picked.</b>}
            </div>
            {tagRow("taste", "", "")}
          </div>
        )}

        <div className="rounded-xl border border-line p-3">
          <div className="text-[13px] font-extrabold">How it is sold</div>
          <div className="mb-2 mt-1.5 flex flex-wrap gap-1.5">
            {([[false, "By the piece, packet or in fixed sizes"], [true, "By weight (price for 1 kg)"]] as const).map(([w, label]) => (
              <button key={String(w)} type="button" aria-pressed={d.byWeight === w} onClick={() => set({ byWeight: w })} className={`h-8 rounded-full border px-3 text-[12px] font-bold ${d.byWeight === w ? "border-primary bg-tint text-primary" : "border-line text-muted hover:text-ink"}`}>
                {label}
              </button>
            ))}
          </div>
          {d.byWeight && (
            <div>
              <div className="mb-2 text-[11.5px] text-muted">The shop gives the price for 1 kg and the customer chooses how much: from the smallest order, going up in steps. Example: ₹400 for 1 kg, from 200 g in steps of 50 g.</div>
              <div className="flex flex-wrap items-end gap-3">
                <label className="block">
                  <span className="mb-1 block text-[11.5px] font-bold text-muted">Smallest order (grams)</span>
                  <input className={`${inputCls} !w-28`} inputMode="numeric" value={d.minG} onChange={(e) => set({ minG: e.target.value.replace(/[^0-9]/g, "").slice(0, 5) })} />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[11.5px] font-bold text-muted">Goes up in steps of</span>
                  <select className={`${inputCls} !w-28`} value={d.stepG} onChange={(e) => set({ stepG: Number(e.target.value) })}>
                    {[...new Set([...WEIGHT_STEPS_G, d.stepG])].sort((a, b) => a - b).map((g) => <option key={g} value={g}>{g} g</option>)}
                  </select>
                </label>
              </div>
            </div>
          )}
          {!d.byWeight && (<>
          <div className="mb-2 mt-0.5 text-[11.5px] text-muted">
            Tick the sizes this product is sold in; a size not shown is added under Custom size. The customer picks one; each size gets its own price at the shop. No size ticked = sold by the piece at one price. A packet is a size too: "10 pcs" is a packet of 10.
          </div>
          {kinds.length > 1 && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] font-bold text-muted">Sold by</span>
              {kinds.map((k) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`h-8 rounded-full border px-3 text-[12px] font-bold ${kind === k ? "border-primary bg-tint text-primary" : "border-line text-muted hover:text-ink"}`}>
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
          )}
          <SizesEditor
            sizes={d.sizes}
            onChange={(x) => set({ sizes: x })}
            offered={(offered?.sizes ?? []).filter((z) => KIND_OF[z.unit] === kind).length ? (offered?.sizes ?? []).filter((z) => KIND_OF[z.unit] === kind) : COMMON_SIZES[kind]}
            units={KIND_UNITS[kind]}
          />
          {!!group && group.length > 1 && <div className="mt-1.5 text-[11px] text-muted">A size taken off stops being sold.</div>}
          </>)}
        </div>

        <div className="rounded-xl border border-line p-3">
          <div className="text-[13px] font-extrabold">What the customer chooses</div>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            <Field label="Egg or eggless" hint={d.egg === "both" ? "The extra for eggless is set with the shop's prices." : undefined}>
              <Select
                label="Egg or eggless"
                value={d.egg || "none"}
                onChange={(v) => set({ egg: v === "none" ? "" : (v as "egg" | "eggless" | "both") })}
                options={[
                  { value: "none", label: "Not asked" },
                  { value: "both", label: "The customer picks", note: "Egg or eggless" },
                  { value: "egg", label: "Made with egg only" },
                  { value: "eggless", label: "Eggless only" },
                ]}
              />
            </Field>
            <div>
              <Check checked={d.message} onChange={(v) => set({ message: v })}>
                A message can be written on it
              </Check>
              {d.message && (
                <div className="mt-2 w-40">
                  <Field label="Letters allowed" hint="Tamil or English, up to 30.">
                    <input className={inputCls} inputMode="numeric" value={d.messageMax} onChange={(e) => set({ messageMax: digits(e.target.value) })} />
                  </Field>
                </div>
              )}
            </div>
          </div>
          <div className="mt-3 text-[11.5px] font-bold text-muted">Choices (the customer picks one in each group)</div>
          <div className="mb-1.5 text-[11px] text-muted">Asked when the customer adds it to the cart. For example Bread: White or Brown. Sugar: Normal or Less. Shape: Round or Heart. A choice can add time and a charge (below); a different weight or pack is a size, not a choice.</div>
          <GroupsEditor groups={d.groups} onChange={(g) => set({ groups: g })} offered={offered?.groups ?? []} />
        </div>

        <div className="space-y-3 rounded-xl border border-line p-3">
          <div>
            <div className="text-[13px] font-extrabold">Where it is shown</div>
            <div className="mt-0.5 text-[11.5px] text-muted">Besides its category, the occasions and home rows this product appears under. Manage them on the "Flavours and occasions" tab.</div>
          </div>
          {tagRow("occasion", "By occasion", "No occasions yet.")}
          {tagRow("shelf", "Home shelves", "No home shelves yet.")}
          {(tags.data ?? []).some((tg) => tg.kind === "festival") && tagRow("festival", "Festival cards (shown from every bakery selling it)", "")}
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Description" hint="Shown on the product page. Two or three lines.">
            <textarea className={`${inputCls} h-20 resize-none`} value={d.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="Description (Tamil)">
            <textarea className={`${inputCls} h-20 resize-none`} value={d.descriptionTa} onChange={(e) => set({ descriptionTa: e.target.value })} />
          </Field>
        </div>

        {d.id && t && (
          <div className="rounded-xl border border-line p-3">
            <Check checked={showTiming} onChange={setShowTiming}>
              <b>This product has its own timing</b> (otherwise it follows its category)
            </Check>
            {showTiming && (
              <div className="mt-3">
                <div className="mb-3 text-[11.5px] text-muted">Fill only what differs. An empty box follows the category.</div>
                <TimingEditor draft={t} onChange={setT} base={own.data?.category ?? null} />
              </div>
            )}
          </div>
        )}
        {!d.id && <div className="text-[11.5px] text-muted">The product follows its category's timing rules. Its own timing can be set after it is saved.</div>}

        {problem && <div className="text-[12px] font-bold text-bad">{problem}</div>}
        <ErrorBox error={save.error} />
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn kind="primary" busy={save.isPending} disabled={!!problem} onClick={() => save.mutate()}>
            Save
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

type PriceDraft = { shop: string; sell: string; eggless: string; bulk: string; ready: string };
const NO_PRICES: PriceDraft = { shop: "", sell: "", eggless: "", bulk: "", ready: "" };
/**
 * The prices of one product (every size of it) at one shop: what the
 * shop gets, what the customer pays (empty = the same), the extra for eggless,
 * the price for each in a bulk order, and how many pieces are ready on the
 * shelf today. Adds the product to the shop, or changes what it has there.
 */
export function ShopPricesModal({ rows, dealerId: fixedDealer, onClose, onDone }: { rows: BakeryMaster[]; dealerId?: string; onClose: () => void; onDone: () => void }) {
  const first = rows[0];
  const shops = useShops();
  const [dealerId, setDealerId] = useState(fixedDealer ?? first.owner_dealer_id ?? "");
  const listings = useQuery({ queryKey: ["admin", "shop-products", dealerId], enabled: !!dealerId, queryFn: () => api<Listing[]>(`/admin/catalog/stores/${dealerId}/products`) });
  const [drafts, setDrafts] = useState<Record<string, PriceDraft>>({});
  // Prices the shop already has are filled in when its list arrives.
  useEffect(() => {
    if (!listings.data) return;
    const next: Record<string, PriceDraft> = {};
    for (const r of rows) {
      const l = listings.data.find((x) => x.master_product_id === r.id);
      next[r.id] = l
        ? { shop: String(l.shop_price), sell: l.selling_price === l.shop_price ? "" : String(l.selling_price), eggless: l.eggless_extra == null ? "" : String(l.eggless_extra), bulk: l.bulk_shop_price == null ? "" : String(l.bulk_shop_price), ready: l.ready_qty ? String(l.ready_qty) : "" }
        : NO_PRICES;
    }
    setDrafts(next);
  }, [listings.data, rows]);
  const egg = first.options?.egg === "both";
  const pieces = !first.is_combo;
  const sized = !first.is_combo && rows.some((r) => r.pack_size);
  const problemOf = (p: PriceDraft | undefined): string | null => {
    if (!p || p.shop === "") return null;
    const shop = Number(p.shop);
    const sell = p.sell === "" ? shop : Number(p.sell);
    if (!(shop > 0)) return "Enter the shop price.";
    if (sell < shop) return "The customer price can't be below the shop price.";
    if (p.bulk !== "" && !(Number(p.bulk) > 0)) return "Enter the bulk price, or leave it empty.";
    if (p.bulk !== "" && Number(p.bulk) > sell) return "The bulk price can't be above the usual price.";
    if (p.ready !== "" && !(Number.isInteger(Number(p.ready)) && Number(p.ready) >= 0 && Number(p.ready) <= 999)) return "Ready today is a whole number of pieces.";
    return null;
  };
  const filled = rows.filter((r) => drafts[r.id]?.shop);
  const problem = rows.map((r) => problemOf(drafts[r.id])).find(Boolean) ?? null;
  const save = useMutation({
    mutationFn: async () => {
      for (const r of filled) {
        const p = drafts[r.id];
        const shop = Number(p.shop);
        const sell = p.sell === "" ? shop : Number(p.sell);
        const body = {
          shopPrice: shop,
          ...(sell === shop ? { priceMode: "same" } : { sellingPrice: sell, priceMode: "custom" }),
          ...(egg ? { egglessExtra: p.eggless === "" ? null : Number(p.eggless) } : {}),
          ...(pieces ? { bulkShopPrice: p.bulk === "" ? null : Number(p.bulk), readyQty: p.ready === "" ? null : Number(p.ready) } : {}),
        };
        const has = listings.data?.some((x) => x.master_product_id === r.id);
        if (has) await api(`/admin/catalog/stores/${dealerId}/products/${r.id}`, { method: "PATCH", body: { ...body, isActive: true } });
        else await api(`/admin/catalog/stores/${dealerId}/products`, { method: "POST", body: { masterProductId: r.id, ...body } });
      }
    },
    onSuccess: onDone,
  });
  const cell = (id: string, key: keyof PriceDraft, placeholder: string, label: string) => (
    <input className={`${inputCls} w-24 text-right`} inputMode="decimal" aria-label={label} placeholder={placeholder} value={drafts[id]?.[key] ?? ""} onChange={(e) => setDrafts({ ...drafts, [id]: { ...(drafts[id] ?? NO_PRICES), [key]: clean(e.target.value) } })} />
  );
  return (
    <Modal pad wide title={`Prices at shop: ${first.name}`} sub="Shop price is what the bakery gets. Customer price is what the app shows; leave it empty when it is the same." onClose={onClose}>
      <div className="space-y-3">
        {!fixedDealer && (
          <div className="w-72">
            <Field label="Bakery">
              <Select label="Bakery" value={dealerId} onChange={setDealerId} disabled={!!first.owner_dealer_id} placeholder={shops.data && !shops.data.length ? "No bakery shops yet: add one on the Shops page" : "Pick a bakery…"} options={(shops.data ?? []).map((s) => ({ value: s.id, label: s.name }))} />
            </Field>
          </div>
        )}
        <ErrorBox error={listings.error} />
        {dealerId && listings.data && (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-[12.5px]">
              <thead className="bg-surface-2 text-left text-[11px] font-bold uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">{sized ? "Size" : "Product"}</th>
                  <th className="px-3 py-2">Shop price</th>
                  <th className="px-3 py-2">Customer price</th>
                  {egg && <th className="px-3 py-2">Eggless extra</th>}
                  {pieces && <th className="px-3 py-2">Bulk price, each</th>}
                  {pieces && <th className="px-3 py-2">Ready today</th>}
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-3 py-2 font-bold">{sized ? (r.pack_size ?? "No size") : r.name}</td>
                    <td className="px-3 py-2">{cell(r.id, "shop", "0", "Shop price")}</td>
                    <td className="px-3 py-2">{cell(r.id, "sell", drafts[r.id]?.shop || "Same", "Customer price")}</td>
                    {egg && <td className="px-3 py-2">{cell(r.id, "eggless", "0", "Extra for eggless")}</td>}
                    {pieces && <td className="px-3 py-2">{cell(r.id, "bulk", "None", "Bulk price for each piece")}</td>}
                    {pieces && <td className="px-3 py-2">{cell(r.id, "ready", "0", "Pieces ready on the shelf today")}</td>}
                    <td className="px-3 py-2 text-[11px] font-bold text-bad">{problemOf(drafts[r.id])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {dealerId && listings.data && (
          <div className="text-[11.5px] text-muted">
            {rows.length > 1 && "A size left empty is not sold by this bakery. "}
            {pieces && "The bulk price is used from the category's bulk quantity (Categories > Pieces and bulk orders); a category without one never uses it. "}
            {egg && "The eggless extra is added when the customer picks eggless. "}
            {pieces && "Ready today: pieces already on the bakery's shelf. While some are left the customer sees \"Ready now\" and can get the standard piece (the first choice of each group, with egg) without the preparation time; each order takes its pieces off, and the count clears itself at midnight."}
          </div>
        )}
        <ErrorBox error={save.error} />
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn kind="primary" busy={save.isPending} disabled={!dealerId || !filled.length || !!problem} onClick={() => save.mutate()}>
            Save prices
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

// ───────────────────────────── occasions, tastes, home shelves ─────────────────────────────
const TILES: Record<TagKind, { title: string; sub: string; one: string; ph: [string, string] }> = {
  taste: { title: "Flavours", one: "flavour", ph: ["Red Velvet", "ரெட் வெல்வெட்"], sub: "The flavours of a category: Red Velvet, Chocolate, Black Forest for Cakes. Once a category has flavours, every product in it must be given one. The customer can open the flavours as a full screen of picture tiles and pick, so give each a photo." },
  occasion: { title: "Occasions", one: "occasion", ph: ["Pongal", "பொங்கல்"], sub: 'Marks on products, not categories: a cake can be for Birthday and Anniversary at once. Search uses them (a customer who types "birthday cake" gets the cakes ticked Birthday), and so does "You might also need" (Birthday caps under a Birthday cake). Switch a seasonal one (Christmas, New Year) on when its time comes.' },
  festival: { title: "Festival cards", one: "festival card", ph: ["New Year", "புத்தாண்டு"], sub: "A card on the bakery home while a festival is near: Christmas, New Year, Pongal. You make the card here, with its day and colour. Each bakery then puts its own specials on it from the shop app, and you can tick products onto it for every bakery from the product form. The card shows by itself from its first day until the festival's day, and only when it has products." },
  shelf: { title: "Home shelves", one: "shelf", ph: ["Hot this season", "சீசன் ஸ்பெஷல்"], sub: "Rows of products on the bakery home: Best sellers, Hot this season. Tick products into a shelf from the product form. Switched off, the row is not shown." },
};
function TilesTab() {
  const qc = useQueryClient();
  const all = useTags();
  const [kind, setKind] = useState<TagKind>("taste");
  const T = TILES[kind];
  const cats = useCats();
  const tops = (cats.data ?? []).filter((c) => !c.parent_id);
  const catName = new Map(tops.map((c) => [c.id, c.name]));
  // Flavours are listed category by category.
  const [catId, setCatId] = useState("");
  const withFlavours = tops.filter((c) => all.data?.some((t) => t.kind === "taste" && t.category_id === c.id));
  const cat = catId || withFlavours[0]?.id || tops[0]?.id || "";
  const tags = { ...all, data: all.data?.filter((t) => t.kind === kind && (kind !== "taste" || t.category_id === cat)) };
  const refresh = () => void qc.invalidateQueries({ queryKey: TAGS });
  const [editing, setEditing] = useState<Partial<Tag> | null>(null);
  const [picksOf, setPicksOf] = useState<Tag | null>(null);
  const festivalBody = (t: Partial<Tag>) => (kind === "festival" ? { festivalDay: t.festival_day || null, showFrom: t.show_from || null, theme: t.theme ?? "gold", design: t.design ?? null } : {});
  /** Picking a festival from the list: a new card takes its names, colour, words and (when it is fixed) its next day; a card being changed only takes the drawing. */
  const pickFestival = (d: FestivalDesign | null) => {
    if (!editing) return;
    if (!d || editing.id) return setEditing({ ...editing, design: d });
    const f = FESTIVAL_LOOKUP[d];
    setEditing({ ...editing, design: d, name: f.name, name_ta: f.nameTa, theme: f.theme, search_words: f.searchWords, festival_day: f.fixed ? nextDay(f.fixed) : editing.festival_day ?? null });
  };
  const flip = useMutation({ mutationFn: (t: Tag) => api(`/admin/catalog/tags/${t.id}`, { method: "PATCH", body: { isActive: !t.is_active } }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api(`/admin/catalog/tags/${id}`, { method: "DELETE" }), onSuccess: refresh });
  const save = useMutation({
    mutationFn: (t: Partial<Tag>) =>
      t.id
        ? api(`/admin/catalog/tags/${t.id}`, { method: "PATCH", body: { name: t.name, nameTa: t.name_ta || null, sort: t.sort ?? 0, searchWords: t.search_words?.trim() || null, ...(kind === "taste" && t.category_id ? { categoryId: t.category_id } : {}), ...festivalBody(t) } })
        : api("/admin/catalog/tags", { method: "POST", body: { verticalType: V, kind, name: t.name, nameTa: t.name_ta || null, sort: t.sort ?? 0, searchWords: t.search_words?.trim() || null, ...(kind === "taste" ? { categoryId: t.category_id } : {}), ...festivalBody(t) } }),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
  });
  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="card-title">{T.title}</div>
          <div className="card-sub">{T.sub}</div>
        </div>
        <Btn kind="primary" onClick={() => setEditing({ sort: (tags.data?.length ?? 0) + 1, category_id: kind === "taste" ? cat : null, ...(kind === "festival" ? { theme: "gold" as Theme } : {}) })}>
          <IconPlus size={14} /> Add {T.one}
        </Btn>
      </div>
      <div className="mb-3">
        <Segments
          value={kind}
          onChange={(k) => setKind(k as TagKind)}
          items={(["taste", "occasion", "festival", "shelf"] as const).map((k) => ({ id: k, label: TILES[k].title, count: all.data?.filter((t) => t.kind === k).length || undefined }))}
        />
      </div>
      {kind === "taste" && (
        <div className="mb-3 w-72">
          <Field label="Flavours of the category">
            <Select label="Flavours of the category" value={cat} onChange={setCatId} options={tops.map((c) => ({ value: c.id, label: c.name, note: `${all.data?.filter((t) => t.kind === "taste" && t.category_id === c.id).length || "No"} flavours` }))} />
          </Field>
        </div>
      )}
      <ErrorBox error={tags.error ?? flip.error ?? remove.error} />
      {tags.data && !tags.data.length && <Empty>{kind === "taste" ? `${catName.get(cat) ?? "This category"} has no flavours. Its products are not asked for one.` : "Nothing here yet."}</Empty>}
      <ul className="divide-y divide-line">
        {(tags.data ?? []).map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-2 text-[9px] font-bold text-muted" style={kind === "festival" ? { borderColor: THEME_INK[t.theme ?? "gold"], borderWidth: 2 } : undefined}>
              {imageUrl(t.image_path, true) ? <img src={imageUrl(t.image_path, true)!} alt="" className="h-full w-full object-cover" /> : "no photo"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-extrabold">
                {t.name} {t.name_ta && <span className="ml-1 text-[12px] font-bold text-muted">{t.name_ta}</span>}
              </div>
              {kind === "festival" ? (
                <div className="text-[11.5px] text-muted">
                  {t.design ? `${FESTIVAL_LOOKUP[t.design].name} drawing · ` : ""}
                  {t.festival_day ? `${festDay(t.festival_day)} · shown from ${festDay(festivalFrom(t)!)}` : "No day set"}
                  <span> · {t.products === 0 ? "none ticked by you" : `${t.products} ticked by you`}</span>
                  <span> · {t.shop_picks ? `${t.shop_picks} added by shops` : "none added by shops"}</span>
                </div>
              ) : (
                <div className="text-[11.5px] text-muted">
                  {t.products === 0 ? "No products yet" : `${t.products} ${t.products === 1 ? "product" : "products"}`}
                  {t.search_words && <span> · also found by: {t.search_words}</span>}
                </div>
              )}
            </div>
            {kind === "festival" && t.is_active && festivalState(t) ? <Chip tone={festivalState(t)!.tone}>{festivalState(t)!.text}</Chip> : <Chip tone={t.is_active ? "ok" : "mute"}>{t.is_active ? "On" : "Off"}</Chip>}
            {kind === "festival" && <Btn onClick={() => setPicksOf(t)}>Shop products{t.shop_picks ? ` (${t.shop_picks})` : ""}</Btn>}
            <Btn kind={t.is_active ? "ghost" : "primary"} busy={flip.isPending && flip.variables?.id === t.id} onClick={() => flip.mutate(t)}>
              {t.is_active ? "Switch off" : "Switch on"}
            </Btn>
            <Btn onClick={() => setEditing(kind === "festival" && t.design === undefined ? { ...t, design: guessFestivalDesign(t.name, t.name_ta) } : t)}>Edit</Btn>
            <Btn
              kind="danger"
              onClick={async () => {
                if (await ask({ title: `Remove ${t.name}?`, body: t.products || t.shop_picks ? `It comes off ${t.products + (t.shop_picks ?? 0)} ${t.products + (t.shop_picks ?? 0) === 1 ? "product" : "products"}. To keep it for next season, switch it off instead.` : "It is removed from the list.", yes: "Remove", danger: true })) remove.mutate(t.id);
              }}
            >
              Remove
            </Btn>
          </li>
        ))}
      </ul>
      {editing && (
        <Modal pad title={editing.id ? `Edit ${editing.name ?? T.one}` : `New ${T.one}`} onClose={() => setEditing(null)}>
          <div className="space-y-3">
            {editing.id ? (
              <ImageField path={editing.image_path} endpoint={`/admin/catalog/tags/${editing.id}/image`} onChange={(p) => { setEditing({ ...editing, image_path: p }); refresh(); }} label="Tile photo" />
            ) : (
              <div className="text-[11.5px] text-muted">Save it first, then add its photo.</div>
            )}
            {kind === "taste" && (
              <Field label="Category" hint="Every product of this category must then be given a flavour.">
                <Select label="Category" value={editing.category_id ?? ""} onChange={(v) => setEditing({ ...editing, category_id: v })} options={tops.map((c) => ({ value: c.id, label: c.name }))} />
              </Field>
            )}
            <Field label="Name (English)">
              <input className={inputCls} value={editing.name ?? ""} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder={T.ph[0]} />
            </Field>
            <Field label="Name (Tamil)">
              <input className={inputCls} value={editing.name_ta ?? ""} onChange={(e) => setEditing({ ...editing, name_ta: e.target.value })} placeholder={T.ph[1]} />
            </Field>
            {kind === "festival" && (
              <Field label="Which festival" hint="Its drawing goes on the card: Christmas trees and lights, the new year in big figures, the Pongal pot and kolam. A new card also gets its names, colour and (for a fixed day) its date.">
                <div className="flex flex-wrap gap-1.5">
                  {[...FESTIVAL_DESIGNS, null].map((d) => {
                    const on = (editing.design ?? null) === d;
                    return (
                      <button key={d ?? "none"} type="button" aria-pressed={on} onClick={() => pickFestival(d)} className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[12px] font-bold ${on ? "border-primary bg-tint text-primary" : "border-line text-muted hover:text-ink"}`}>
                        {on && <IconCheck size={12} />}
                        {d ? FESTIVAL_LOOKUP[d].name : "Another festival (colour only)"}
                      </button>
                    );
                  })}
                </div>
              </Field>
            )}
            {kind === "festival" && (
              <>
                <div className="grid gap-3 md:grid-cols-2">
                  <Field label="Festival day" hint="The card shows until the end of this day.">
                    <input className={inputCls} type="date" value={editing.festival_day ?? ""} onChange={(e) => setEditing({ ...editing, festival_day: e.target.value || null })} />
                  </Field>
                  <Field label="First day shown (optional)" hint="Left empty, it starts 10 days before the festival.">
                    <input className={inputCls} type="date" max={editing.festival_day ?? undefined} value={editing.show_from ?? ""} onChange={(e) => setEditing({ ...editing, show_from: e.target.value || null })} />
                  </Field>
                </div>
                <Field label="Colour of the card">
                  <div className="flex flex-wrap gap-2">
                    {FESTIVAL_THEMES.map((th) => {
                      const on = (editing.theme ?? "gold") === th;
                      return (
                        <button key={th} type="button" aria-pressed={on} onClick={() => setEditing({ ...editing, theme: th })} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-bold capitalize ${on ? "border-primary bg-tint text-primary" : "border-line text-muted hover:text-ink"}`}>
                          <span className="h-3.5 w-3.5 rounded-full" style={{ background: THEME_INK[th] }} />
                          {th}
                        </button>
                      );
                    })}
                  </div>
                </Field>
              </>
            )}
            <Field label="Other words customers type (optional)" hint="Separated by commas. Search finds its products by these words too, besides the name.">
              <input className={inputCls} maxLength={300} value={editing.search_words ?? ""} onChange={(e) => setEditing({ ...editing, search_words: e.target.value })} placeholder={kind === "occasion" ? "bday, b'day, பர்த்டே" : kind === "festival" ? "xmas, plum cake" : kind === "taste" ? "choco, chocolate truffle" : "trending, popular"} />
            </Field>
            <Field label="Order in the list">
              <input className={inputCls} type="number" value={editing.sort ?? 0} onChange={(e) => setEditing({ ...editing, sort: Number(e.target.value) })} />
            </Field>
            <ErrorBox error={save.error} />
            <div className="flex justify-end gap-2">
              <Btn onClick={() => setEditing(null)}>Cancel</Btn>
              <Btn kind="primary" busy={save.isPending} disabled={!editing.name?.trim() || (kind === "taste" && !editing.category_id) || (kind === "festival" && !editing.festival_day)} onClick={() => save.mutate(editing)}>
                Save
              </Btn>
            </div>
          </div>
        </Modal>
      )}
      {picksOf && <ShopPicksModal tag={picksOf} onClose={() => setPicksOf(null)} onChanged={refresh} />}
    </section>
  );
}

/** The deep tone of each festival colour, as the customer app draws it. */
const THEME_INK: Record<Theme, string> = { green: "#14573D", blue: "#232861", orange: "#B9570C", pink: "#B02357", gold: "#A47A1E", brown: "#6B3A1E" };
const festDay = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
/** The next time a fixed day (month, day) comes round, today included, as "2026-12-25". */
const nextDay = ([m, d]: [number, number]) => {
  const today = todayIndia();
  const y = Number(today.slice(0, 4));
  const iso = (yy: number) => `${yy}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return iso(y) >= today ? iso(y) : iso(y + 1);
};
/** Today's date in India, "2026-12-18". */
const todayIndia = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
/** The first day a festival card shows: its own, or 10 days before the festival. */
const festivalFrom = (t: Partial<Tag>) => (t.festival_day ? t.show_from ?? new Date(new Date(`${t.festival_day}T00:00:00Z`).getTime() - 10 * 86_400_000).toISOString().slice(0, 10) : null);
function festivalState(t: Tag): { text: string; tone: "ok" | "mute" | "warn" } | null {
  if (!t.festival_day) return null;
  const today = todayIndia();
  if (today > t.festival_day) return { text: "Over", tone: "mute" };
  if (today < festivalFrom(t)!) return { text: `Starts ${festDay(festivalFrom(t)!)}`, tone: "warn" };
  return t.products + (t.shop_picks ?? 0) > 0 ? { text: "Showing now", tone: "ok" } : { text: "No products yet", tone: "warn" };
}

/** What bakeries put on a festival card from the shop app; the admin can take one off. */
function ShopPicksModal({ tag, onClose, onChanged }: { tag: Tag; onClose: () => void; onChanged: () => void }) {
  const qc = useQueryClient();
  const key = ["catalog", V, "festivalPicks", tag.id];
  const picks = useQuery({ queryKey: key, queryFn: () => api<ShopPick[]>(`/admin/catalog/tags/${tag.id}/shop-picks`) });
  const remove = useMutation({
    mutationFn: (p: ShopPick) => api(`/admin/catalog/tags/${tag.id}/shop-picks/${p.dealer_id}/${p.product_key}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: key });
      onChanged();
    },
  });
  return (
    <Modal pad title={`${tag.name}: products added by shops`} onClose={onClose}>
      <div className="space-y-3">
        <div className="text-[11.5px] text-muted">Each bakery adds its own specials from the shop app (Stock, Festival specials). They show on the card at once, only from that bakery. Take one off if it doesn't belong.</div>
        <ErrorBox error={picks.error ?? remove.error} />
        {picks.data && !picks.data.length && <Empty>No shop has added a product yet.</Empty>}
        <ul className="divide-y divide-line">
          {(picks.data ?? []).map((p) => (
            <li key={`${p.dealer_id}_${p.product_key}`} className="flex items-center gap-3 py-2">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-2 text-[9px] font-bold text-muted">
                {imageUrl(p.image_path, true) ? <img src={imageUrl(p.image_path, true)!} alt="" className="h-full w-full object-cover" /> : "no photo"}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-extrabold">{p.name}{p.pack_size ? <span className="ml-1 text-[12px] font-bold text-muted">{p.pack_size}</span> : null}</div>
                <div className="text-[11.5px] text-muted">{p.shop_name}</div>
              </div>
              <Btn kind="danger" busy={remove.isPending && remove.variables?.dealer_id === p.dealer_id && remove.variables?.product_key === p.product_key} onClick={() => remove.mutate(p)}>
                Take off
              </Btn>
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Btn onClick={onClose}>Close</Btn>
        </div>
      </div>
    </Modal>
  );
}

// ───────────────────────────── combos ─────────────────────────────
/** What the items of a combo cost bought one by one at its shop; null when a price is missing. */
const comboApart = (m: BakeryMaster) => {
  const parts = m.parts ?? [];
  return parts.length && parts.every((p) => p.price != null) ? parts.reduce((t, p) => t + (p.price as number) * p.qty, 0) : null;
};

function CombosTab() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: COMBOS, queryFn: () => api<{ total: number; items: BakeryMaster[] }>(`/admin/catalog/master?vertical=${V}&kind=combo&limit=200`) });
  const refresh = () => void qc.invalidateQueries({ queryKey: COMBOS });
  const [building, setBuilding] = useState<BakeryMaster | "new" | null>(null);
  const review = useMutation({ mutationFn: ({ id, action }: { id: string; action: "keep_own" | "reject" }) => api(`/admin/catalog/master/${id}/review`, { method: "POST", body: { action } }), onSuccess: refresh });
  const order = { pending: 0, approved: 1, rejected: 2 };
  const items = [...(list.data?.items ?? [])].sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
  return (
    <section className="card">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="card-title">Combos</div>
          <div className="card-sub">
            Items of one bakery sold together at one price, from any category and in any number. Customers see them in a Combos section at the top of the bakery page. A combo is on sale as soon as it is saved, hides by itself while any item in it is out of stock, and takes as long to make as its slowest item. A bakery can build its own in the shop app too.
          </div>
        </div>
        <div className="shrink-0 whitespace-nowrap">
          <Btn kind="primary" onClick={() => setBuilding("new")}>
            <IconPlus size={14} /> Build a combo
          </Btn>
        </div>
      </div>
      <ErrorBox error={list.error ?? review.error} />
      {list.data && !items.length && <Empty>No combos yet.</Empty>}
      <div className="grid gap-3 lg:grid-cols-2">
        {items.map((m) => {
          const parts = m.parts ?? [];
          const out = parts.filter((p) => !p.in_stock);
          const apart = comboApart(m);
          const price = m.listing?.selling_price ?? null;
          const saves = apart != null && price != null && apart > price ? apart - price : 0;
          const off = m.listing && m.listing.is_active === false;
          const photo = imageUrl(m.image_path, true);
          return (
            <div key={m.id} className="flex flex-col gap-2.5 rounded-2xl border border-line p-3">
              <div className="flex items-start gap-3">
                <div className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-surface-2 text-[10px] text-muted">{photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : "items' photos"}{photosOf(m).length > 1 && <span className="absolute bottom-0.5 right-0.5 rounded-full bg-black/60 px-1.5 text-[10px] font-extrabold text-white">{photosOf(m).length}</span>}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[14px] font-extrabold">
                    <FoodMark type={m.food_type} />
                    {m.name}
                    {m.name_ta && <span className="text-[12px] font-bold text-muted">{m.name_ta}</span>}
                  </div>
                  <div className="text-[11.5px] text-muted">{m.owner_shop ?? "—"}</div>
                  <div className="mt-1">
                    {m.status === "pending" ? <Chip tone="warn">Waiting for approval</Chip>
                      : m.status === "rejected" ? <Chip tone="bad">Off sale</Chip>
                      : off ? <Chip tone="warn">Switched off by the shop</Chip>
                      : out.length ? <Chip tone="warn">Hidden now</Chip>
                      : <Chip tone="ok">Showing to customers</Chip>}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[17px] font-extrabold tabular-nums">{price != null ? money(price) : "—"}</div>
                  {saves > 0 && <div className="text-[11.5px] text-muted line-through tabular-nums">{money(apart!)}</div>}
                  {saves > 0 && <div className="text-[11.5px] font-bold text-ok">saves {money(saves)}</div>}
                  {m.listing?.eggless_extra ? <div className="text-[11px] font-bold text-muted">eggless +{inr(m.listing.eggless_extra)}</div> : null}
                </div>
              </div>
              <ul className="rounded-xl bg-surface-2 px-3 py-2 text-[12.5px]">
                {parts.map((p) => (
                  <li key={p.master_product_id} className="flex items-center gap-2 py-0.5">
                    <span className="w-8 font-extrabold tabular-nums">{p.qty} ×</span>
                    <span className={`min-w-0 flex-1 ${p.in_stock ? "" : "font-bold text-warn"}`}>
                      {p.name} {p.pack_size && <span className="text-muted">{p.pack_size}</span>} {!p.in_stock && "· out of stock"}
                    </span>
                    {p.price != null && <span className="tabular-nums text-muted">{money(p.price * p.qty)}</span>}
                  </li>
                ))}
                {!parts.length && <li className="text-muted">Nothing in it</li>}
              </ul>
              {m.status === "approved" && !off && out.length > 0 && <div className="text-[11.5px] font-bold text-warn">Customers do not see it until {out.map((p) => p.name).join(", ")} {out.length > 1 ? "are" : "is"} back in stock at the shop.</div>}
              <div className="flex flex-wrap justify-end gap-2">
                <Btn onClick={() => setBuilding(m)}>Change</Btn>
                {m.status !== "approved" && (
                  <Btn kind="primary" busy={review.isPending && review.variables?.id === m.id} onClick={() => review.mutate({ id: m.id, action: "keep_own" })}>
                    <IconCheck size={13} /> {m.status === "pending" ? "Approve" : "Put back on sale"}
                  </Btn>
                )}
                {m.status !== "rejected" && (
                  <Btn
                    busy={review.isPending && review.variables?.id === m.id}
                    onClick={async () => {
                      if (m.status === "pending" || (await ask({ title: `Take ${m.name} off sale?`, body: "Customers stop seeing it. You can put it back on sale later.", yes: "Take off sale", danger: true }))) review.mutate({ id: m.id, action: "reject" });
                    }}
                  >
                    <IconX size={13} /> {m.status === "pending" ? "Reject" : "Take off sale"}
                  </Btn>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {building && <ComboBuilder edit={building === "new" ? undefined : building} onClose={() => { setBuilding(null); refresh(); }} onDone={() => { setBuilding(null); refresh(); }} />}
    </section>
  );
}

/** Build a combo for a bakery, or change one: its name, the items and how many of each, and its one price. */
function ComboBuilder({ edit, onClose, onDone }: { edit?: BakeryMaster; onClose: () => void; onDone: () => void }) {
  const shops = useShops();
  const cats = useCats();
  const [dealerId, setDealerId] = useState(edit?.owner_dealer_id ?? "");
  const listings = useQuery({ queryKey: ["admin", "shop-products", dealerId], enabled: !!dealerId, queryFn: () => api<Listing[]>(`/admin/catalog/stores/${dealerId}/products`) });
  const [qty, setQty] = useState<Record<string, number>>(Object.fromEntries((edit?.parts ?? []).map((p) => [p.master_product_id, p.qty])));
  const [name, setName] = useState(edit?.name ?? "");
  const [nameTa, setNameTa] = useState(edit?.name_ta ?? "");
  const [categoryId, setCategoryId] = useState(edit?.category_id ?? "");
  const [price, setPrice] = useState(edit?.listing ? String(edit.listing.selling_price) : "");
  const [eggless, setEggless] = useState(edit?.listing?.eggless_extra ? String(edit.listing.eggless_extra) : "");
  // The combo's own photos. A saved combo: every change goes straight to it. A new one: the files wait until it is saved.
  const [photos, setPhotos] = useState<string[]>(photosOf(edit));
  const [files, setFiles] = useState<File[]>([]);
  // A new combo once saved (its photos may still have failed to upload): from then on it is changed, not made again.
  const [madeId, setMadeId] = useState<string | undefined>(undefined);
  const savedId = edit?.id ?? madeId;
  const [find, setFind] = useState("");
  // Everything the bakery sells that is not itself a combo; an item already in the combo stays listed even if the shop has hidden it.
  const sellable = (listings.data ?? []).filter((l) => !l.product.is_combo && (l.is_active || qty[l.master_product_id] > 0));
  const picked = sellable.filter((l) => qty[l.master_product_id] > 0);
  const pieces = picked.reduce((n, l) => n + qty[l.master_product_id], 0);
  const apart = picked.reduce((t, l) => t + l.selling_price * qty[l.master_product_id], 0);
  const cakes = picked.filter((l) => l.product.options);
  const egg = cakes[0]?.product.options?.egg === "both";
  const f = find.trim().toLowerCase();
  const shown = !f ? sellable : sellable.filter((l) => `${l.product.name} ${l.product.name_ta ?? ""} ${l.product.pack_size ?? ""}`.toLowerCase().includes(f));
  const problem =
    cakes.length > 1 ? "A combo can hold one item with choices (one cake)."
    : pieces < 2 && dealerId && listings.data ? "Add two items or more: tap + beside an item, and again for more of the same."
    : price !== "" && !(Number(price) > 0) ? "Enter the combo price."
    : null;
  const save = useMutation({
    mutationFn: async () => {
      const p = Number(price);
      // A lower price agreed for the shop stays (never above what the customer pays).
      const agreed = edit?.listing && edit.listing.shop_price < edit.listing.selling_price ? Math.min(edit.listing.shop_price, p) : p;
      const body = {
        name: name.trim(),
        nameTa: nameTa.trim() || null,
        categoryId: categoryId || null,
        parts: picked.map((l) => ({ masterProductId: l.master_product_id, qty: qty[l.master_product_id] })),
        shopPrice: agreed,
        ...(agreed !== p ? { sellingPrice: p } : {}),
        ...(egg && eggless !== "" ? { egglessExtra: Number(eggless) } : {}),
      };
      if (savedId) return api(`/admin/catalog/combos/${savedId}`, { method: "PUT", body });
      const made = await api<BakeryMaster>(`/admin/catalog/stores/${dealerId}/combos`, { method: "POST", body });
      setMadeId(made.id);
      // The combo exists now: from here the photos go straight to it.
      let now: string[] = [];
      try {
        for (const f of files) now = (await upload<{ photos: string[] }>(`/admin/catalog/master/${made.id}/photos`, f)).photos;
      } catch (e) {
        setPhotos(now);
        setFiles([]);
        throw new Error(`Combo saved, but ${now.length ? "a photo" : "its photos"} did not upload (${(e as Error).message}). Add ${now.length ? "it" : "them"} again above, then Save.`);
      }
    },
    onSuccess: onDone,
  });
  const step = (id: string, by: number) => setQty({ ...qty, [id]: Math.max(0, Math.min(100, (qty[id] ?? 0) + by)) });
  const saves = Number(price) > 0 ? apart - Number(price) : 0;
  return (
    <Modal pad wide title={edit ? `Change ${edit.name}` : "Build a combo"} sub={edit ? "Its name, what is in it and its price. Customers see the change at once." : "Pick a bakery, then the items and how many of each, from any category. It is on sale as soon as you save it."} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Bakery">
            {edit ? <div className={`${inputCls} flex items-center bg-surface-2 font-bold`}>{edit.owner_shop ?? "—"}</div> : <Select label="Bakery" value={dealerId} onChange={(v) => (setDealerId(v), setQty({}))} placeholder={shops.data && !shops.data.length ? "No bakery shops yet" : "Pick a bakery…"} options={(shops.data ?? []).map((s) => ({ value: s.id, label: s.name }))} />}
          </Field>
          <Field label="Also list under a category" hint="Optional. A combo always shows in the Combos section.">
            <Select label="Category" value={categoryId} onChange={setCategoryId} placeholder="None" options={[{ value: "", label: "None" }, ...(cats.data ?? []).filter((c) => !c.parent_id).map((c) => ({ value: c.id, label: c.name }))]} />
          </Field>
          <Field label="Combo name (English)">
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Birthday combo" />
          </Field>
          <Field label="Combo name (Tamil)">
            <input className={inputCls} value={nameTa} onChange={(e) => setNameTa(e.target.value)} placeholder="பிறந்தநாள் காம்போ" />
          </Field>
        </div>
        <PhotosField
          id={savedId}
          photos={photos}
          onPhotos={setPhotos}
          files={files}
          onFiles={setFiles}
          note="Optional, up to 3. Customers see one photo big, two side by side, three as one big and two small. No photo: they see the photos of the items in the combo. The first is the main one."
        />
        <ErrorBox error={listings.error} />
        {dealerId && listings.data && !sellable.length && <Empty>This bakery sells nothing yet. Give its products a price first (Products tab, Prices at shop).</Empty>}
        {sellable.length > 0 && (
          <div className="grid gap-3 md:grid-cols-5">
            <div className="md:col-span-3">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[12px] font-extrabold">What the bakery sells</span>
                {sellable.length > 8 && <input className={`${inputCls} !h-8 max-w-[220px] text-[12px]`} value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find an item…" />}
              </div>
              <div className="max-h-72 overflow-y-auto rounded-xl border border-line">
                <ul className="divide-y divide-line">
                  {shown.map((l) => (
                    <li key={l.master_product_id} className={`flex items-center gap-3 px-3 py-2 text-[12.5px] ${qty[l.master_product_id] ? "bg-surface-2" : ""}`}>
                      <FoodMark type={l.product.food_type} />
                      <span className="min-w-0 flex-1 font-bold">
                        {l.product.name} {l.product.pack_size && <span className="font-normal text-muted">{l.product.pack_size}</span>}
                      </span>
                      <span className="tabular-nums text-muted">{money(l.selling_price)}</span>
                      <div className="flex items-center gap-1">
                        <Btn disabled={!qty[l.master_product_id]} onClick={() => step(l.master_product_id, -1)}>−</Btn>
                        <span className="w-7 text-center font-extrabold tabular-nums">{qty[l.master_product_id] ?? 0}</span>
                        <Btn onClick={() => step(l.master_product_id, 1)}>+</Btn>
                      </div>
                    </li>
                  ))}
                  {!shown.length && <li className="px-3 py-4 text-center text-[12px] text-muted">Nothing matches.</li>}
                </ul>
              </div>
            </div>
            <div className="md:col-span-2">
              <div className="mb-1 text-[12px] font-extrabold">In this combo</div>
              <div className="rounded-xl border border-line bg-surface-2 p-3 text-[12.5px]">
                {!picked.length && <div className="text-muted">Nothing added yet. Tap + beside an item.</div>}
                {picked.map((l) => (
                  <div key={l.master_product_id} className="flex items-center gap-2 py-0.5">
                    <span className="w-8 font-extrabold tabular-nums">{qty[l.master_product_id]} ×</span>
                    <span className="min-w-0 flex-1">
                      {l.product.name} {l.product.pack_size && <span className="text-muted">{l.product.pack_size}</span>}
                    </span>
                    <span className="tabular-nums text-muted">{money(l.selling_price * qty[l.master_product_id])}</span>
                  </div>
                ))}
                {picked.length > 0 && (
                  <div className="mt-2 flex items-center justify-between border-t border-line pt-2 font-bold">
                    <span>Bought one by one</span>
                    <span className="tabular-nums">{money(apart)}</span>
                  </div>
                )}
              </div>
              {picked.length > 0 && (
                <div className="mt-3 space-y-3">
                  <Field label="Combo price (customer pays)" hint={saves > 0 ? `Customer saves ${money(saves)}.` : Number(price) > 0 ? `Not cheaper than buying one by one (${money(apart)}).` : undefined}>
                    <input className={inputCls} inputMode="decimal" value={price} onChange={(e) => setPrice(clean(e.target.value))} placeholder={String(Math.round(apart))} />
                  </Field>
                  {egg && (
                    <Field label="Eggless extra" hint="Added when the customer picks eggless.">
                      <input className={inputCls} inputMode="decimal" value={eggless} onChange={(e) => setEggless(clean(e.target.value))} placeholder="0" />
                    </Field>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
        {problem && <div className="text-[12px] font-bold text-bad">{problem}</div>}
        <ErrorBox error={save.error} />
        <div className="flex justify-end gap-2">
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn kind="primary" busy={save.isPending} disabled={!dealerId || name.trim().length < 2 || pieces < 2 || !price || !!problem} onClick={() => save.mutate()}>
            {edit ? "Save changes" : "Save combo"}
          </Btn>
        </div>
      </div>
    </Modal>
  );
}
