import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { imageUrl } from "../ui/ImageField";
import { Btn, Chip, Empty, ErrorBox, Modal, inputCls, inr } from "../ui/kit";
import { ProductEditor, type Master } from "./Catalog";
import { BakeryProductEditor, FoodMark, ShopPricesModal, sizeSort, type BakeryMaster } from "./Bakery";

type Cat = { id: string; name: string; sort: number; parent_id: string | null };

type Listing = {
  master_product_id: string;
  shop_price: number;
  selling_price: number;
  mrp: number | null;
  price_mode: "same" | "custom";
  selling_set_by: "store" | "admin";
  out_of_stock_until: string | null;
  is_active: boolean;
  platform_margin: number;
  // bakery only
  eggless_extra?: number | null;
  bulk_selling_price?: number | null;
  /** Pieces on the shop's shelf; with limit_on it is all that can be ordered for today. */
  ready_qty?: number | null;
  limit_on?: boolean;
  limit_mode?: "manual" | "daily";
  limit_daily?: number | null;
  limit_next?: "tomorrow" | "stop";
  product: Master & { owner_dealer_id: string | null } & Partial<Pick<BakeryMaster, "variant_group" | "weight_kg" | "food_type" | "is_combo" | "options">>;
};

const inStock = (l: Listing) => !l.out_of_stock_until || new Date(l.out_of_stock_until).getTime() <= Date.now();
const money = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/**
 * Everything one grocery or bakery shop sells: what the shop gets, what the
 * customer pays, our margin. A bakery has no MRP; its prices (with the eggless
 * extra and the bulk price) and its product details open the bakery forms.
 */
export function ShopProducts({ id, name, bakery = false, onClose }: { id: string; name: string; bakery?: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const key = ["admin", "shop-products", id];
  const list = useQuery<Listing[]>({ queryKey: key, queryFn: () => api(`/admin/catalog/stores/${id}/products`) });
  const [editing, setEditing] = useState<string | null>(null);
  const [details, setDetails] = useState<Master | null>(null);
  const patch = useMutation({
    mutationFn: ({ masterId, body }: { masterId: string; body: Record<string, unknown> }) => api(`/admin/catalog/stores/${id}/products/${masterId}`, { method: "PATCH", body }),
    onSuccess: () => {
      setEditing(null);
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["catalog", "master"] });
    },
  });
  const rows = list.data ?? [];
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["catalog"] });
  };
  // Bakery: prices of every size the shop sells of one product, in one form.
  const [prices, setPrices] = useState<BakeryMaster[] | null>(null);
  const group = (l: Listing) =>
    rows
      .filter((x) => x.is_active && (x.product.variant_group ?? x.master_product_id) === (l.product.variant_group ?? l.master_product_id))
      .map((x) => x.product as unknown as BakeryMaster)
      .sort((a, b) => sizeSort(a) - sizeSort(b));
  // Bakery: the product form needs every size of the product, also the ones this shop does not sell.
  const [cake, setCake] = useState<BakeryMaster[] | null>(null);
  const openCake = useMutation({
    mutationFn: async (p: Listing["product"]) => {
      const r = await api<{ items: BakeryMaster[] }>(`/admin/catalog/master?vertical=bakery&kind=product&q=${encodeURIComponent(p.name)}&limit=200`);
      const all = r.items.filter((m) => (m.variant_group ?? m.id) === (p.variant_group ?? p.id)).sort((a, b) => sizeSort(a) - sizeSort(b));
      if (!all.length) throw new Error("Could not open this product. Open it from the Bakery products page.");
      return all;
    },
    onSuccess: setCake,
  });
  const live = rows.filter((l) => l.is_active);
  const removed = rows.filter((l) => !l.is_active);
  const cats = useQuery<Cat[]>({ queryKey: ["catalog", "bakery", "categories"], queryFn: () => api(`/admin/catalog/categories?vertical=bakery`), enabled: bakery });
  const hideAll = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const masterId of ids) await api(`/admin/catalog/stores/${id}/products/${masterId}`, { method: "PATCH", body: { isActive: false } });
    },
    onSuccess: refresh,
  });

  return (
    <Modal wide xwide={bakery} title={`${name}: products`} sub="Shop price is what the shop gets. Customer price is what the app shows. The difference is your margin." onClose={onClose}>
      <div className="space-y-3 p-4 md:p-5">
        <ErrorBox error={list.error ?? patch.error ?? openCake.error} />
        {list.isLoading && <Empty>Loading…</Empty>}
        {list.data && !rows.length && <Empty>{bakery ? "This bakery sells nothing yet. Add its products on the Bakery products page, then set their prices with Prices at shop." : "This shop sells nothing yet. Use Sell in shop on the Catalog page."}</Empty>}
        {bakery && live.length > 0 && (
          <BakeryList
            rows={live}
            cats={cats.data ?? []}
            busy={patch.isPending || hideAll.isPending}
            onStock={(l) => patch.mutate({ masterId: l.master_product_id, body: { outOfStockUntil: inStock(l) ? "infinity" : null } })}
            onPrices={(g) => setPrices(g[0].product.is_combo ? [g[0].product as unknown as BakeryMaster] : g.map((x) => x.product as unknown as BakeryMaster).sort((a, b) => sizeSort(a) - sizeSort(b)))}
            onDetails={(l) => openCake.mutate(l.product)}
            opening={openCake.isPending ? openCake.variables?.id ?? null : null}
            onHide={(g) => hideAll.mutate(g.map((x) => x.master_product_id))}
          />
        )}
        {!bakery && live.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-[12.5px]">
              <thead className="bg-surface-2 text-left text-[11px] font-bold uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Product</th>
                  {!bakery && <th className="px-3 py-2 text-right">MRP</th>}
                  <th className="px-3 py-2 text-right">Shop price</th>
                  <th className="px-3 py-2 text-right">Customer price</th>
                  <th className="px-3 py-2 text-right">Margin</th>
                  <th className="px-3 py-2">Stock</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {live.map((l) =>
                  editing === l.master_product_id ? (
                    <EditRow key={l.master_product_id} l={l} busy={patch.isPending} onCancel={() => setEditing(null)} onSave={(body) => patch.mutate({ masterId: l.master_product_id, body })} />
                  ) : (
                    <tr key={l.master_product_id}>
                      <td className="px-3 py-2"><Product l={l} /></td>
                      {!bakery && <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted">{l.mrp != null ? money(l.mrp) : "—"}</td>}
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(l.shop_price)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-extrabold tabular-nums">
                        {money(l.selling_price)}
                        {l.eggless_extra ? <div className="text-[11px] font-bold text-muted">eggless +{money(l.eggless_extra)}</div> : null}
                        {l.bulk_selling_price != null ? <div className="text-[11px] font-bold text-muted">bulk {money(l.bulk_selling_price)}</div> : null}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${l.platform_margin > 0 ? "font-bold text-ok" : "text-muted"}`}>{money(l.platform_margin)}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <button
                          className="text-left"
                          title={inStock(l) ? "Mark out of stock" : "Mark in stock"}
                          onClick={() => patch.mutate({ masterId: l.master_product_id, body: { outOfStockUntil: inStock(l) ? "infinity" : null } })}
                        >
                          {inStock(l) ? <Chip tone="ok">In stock</Chip> : <Chip tone="bad">Out of stock</Chip>}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <Btn onClick={() => (bakery ? setPrices(l.product.is_combo ? [l.product as unknown as BakeryMaster] : group(l)) : setEditing(l.master_product_id))}>Prices</Btn>
                        {bakery ? (
                          !l.product.is_combo && (
                            <Btn busy={openCake.isPending && openCake.variables?.id === l.product.id} onClick={() => openCake.mutate(l.product)}>
                              Details
                            </Btn>
                          )
                        ) : (
                          <Btn onClick={() => setDetails(l.product)}>Details</Btn>
                        )}
                        <Btn kind="ghost" busy={patch.isPending} onClick={() => patch.mutate({ masterId: l.master_product_id, body: { isActive: false } })}>
                          Hide
                        </Btn>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
        {!bakery && live.length > 0 && (
          <div className="text-[11.5px] text-muted">
            {live.length} products · tap the stock chip to switch it · margin = customer price − shop price, per item
          </div>
        )}
        {removed.length > 0 && (
          <div className="rounded-xl border border-line p-3">
            <div className="mb-2 text-[12px] font-extrabold">Hidden ({removed.length})</div>
            <div className="divide-y divide-line">
              {removed.map((l) => (
                <div key={l.master_product_id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1 opacity-60"><Product l={l} /></div>
                  {!bakery && <Btn onClick={() => setDetails(l.product)}>Details</Btn>}
                  <Btn busy={patch.isPending} onClick={() => patch.mutate({ masterId: l.master_product_id, body: { isActive: true } })}>
                    Show again
                  </Btn>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {prices && <ShopPricesModal rows={prices} dealerId={id} onClose={() => setPrices(null)} onDone={() => { setPrices(null); refresh(); }} />}
      {cake && <BakeryProductEditor group={cake} onClose={() => setCake(null)} onChanged={refresh} />}
      {details && (
        <ProductEditor
          initial={details}
          onClose={() => setDetails(null)}
          onChanged={() => {
            void qc.invalidateQueries({ queryKey: key });
            void qc.invalidateQueries({ queryKey: ["catalog", "master"] });
          }}
        />
      )}
    </Modal>
  );
}

/** A bakery's products as the customer sees them: one row per product with all its sizes, under its category. */
function BakeryList({
  rows,
  cats,
  busy,
  opening,
  onStock,
  onPrices,
  onDetails,
  onHide,
}: {
  rows: Listing[];
  cats: Cat[];
  busy: boolean;
  opening: string | null;
  onStock: (l: Listing) => void;
  onPrices: (g: Listing[]) => void;
  onDetails: (l: Listing) => void;
  onHide: (g: Listing[]) => void;
}) {
  // Sizes of one product share a variant group; a combo stands alone.
  const byProduct = new Map<string, Listing[]>();
  for (const l of rows) {
    const k = l.product.variant_group ?? l.master_product_id;
    byProduct.set(k, [...(byProduct.get(k) ?? []), l]);
  }
  const products = [...byProduct.values()].map((g) => g.sort((a, b) => sizeSort(a.product) - sizeSort(b.product)));
  const catOf = (g: Listing[]) => (g[0].product.is_combo ? "combo" : g[0].product.category_id ?? "none");
  const catName = (k: string) => (k === "combo" ? "Combos" : k === "none" ? "No category" : cats.find((c) => c.id === k)?.name ?? "Other");
  const catSort = (k: string) => (k === "combo" ? -1 : cats.find((c) => c.id === k)?.sort ?? 999);
  const sections = [...new Set(products.map(catOf))].sort((a, b) => catSort(a) - catSort(b) || catName(a).localeCompare(catName(b)));
  const own = products.filter((g) => g[0].product.scope === "store").length;
  const th = "px-3 py-2 text-[10.5px] font-bold uppercase tracking-wide text-muted";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="font-extrabold">{products.length} products on sale</span>
        <span className="text-muted">·</span>
        <SourceTag own={false} /> <span className="text-muted">{products.length - own} from the Bakery products page</span>
        <span className="text-muted">·</span>
        <SourceTag own /> <span className="text-muted">{own} added by the bakery in its app</span>
      </div>
      {sections.map((sec) => {
        const list = products.filter((g) => catOf(g) === sec).sort((a, b) => a[0].product.name.localeCompare(b[0].product.name));
        return (
          <section key={sec}>
            <div className="mb-1.5 flex items-baseline gap-2 px-1">
              <h3 className="text-[14px] font-extrabold">{catName(sec)}</h3>
              <span className="text-[11.5px] text-muted">{list.length} product{list.length === 1 ? "" : "s"}</span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[960px] text-[12.5px]">
                <thead className="bg-surface-2 text-left">
                  <tr>
                    <th className={th}>Product</th>
                    <th className={th}>Size</th>
                    <th className={`${th} text-right`}>Bakery gets</th>
                    <th className={`${th} text-right`}>Customer pays</th>
                    <th className={`${th} text-right`}>Eggless extra</th>
                    <th className={`${th} text-right`}>Your margin</th>
                    <th className={th}>Count</th>
                    <th className={th}>Stock</th>
                    <th className={th} />
                  </tr>
                </thead>
                {list.map((g) => {
                  const lead = g[0];
                  const pic = g.map((x) => x.product.image_path).find(Boolean) ?? null;
                  return (
                    <tbody key={lead.master_product_id} className="border-t border-line">
                      {g.map((x, n) => (
                        <tr key={x.master_product_id} className={`align-top [&>td]:pb-1.5 [&>td]:pt-1.5 ${n === 0 ? "[&>td]:pt-3" : ""} ${n === g.length - 1 ? "[&>td]:pb-3" : ""}`}>
                          {n === 0 && (
                            <td rowSpan={g.length} className="w-[32%] px-3">
                              <div className="flex items-start gap-3">
                                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-2">
                                  {pic ? <img src={imageUrl(pic, true) ?? undefined} alt="" className="h-full w-full object-cover" /> : <span className="text-[12px] font-bold text-muted">{lead.product.name.charAt(0)}</span>}
                                </div>
                                <div className="min-w-0 pt-0.5">
                                  <div className="flex items-center gap-1.5 text-[13px] font-extrabold leading-tight">
                                    <FoodMark type={lead.product.food_type} />
                                    <span className="truncate">{lead.product.name}</span>
                                  </div>
                                  <div className="mt-1"><SourceTag own={lead.product.scope === "store"} /></div>
                                </div>
                              </div>
                            </td>
                          )}
                          <td className="whitespace-nowrap px-3 font-bold">{lead.product.is_combo ? "Combo" : x.product.pack_size ?? "One size"}</td>
                          <td className="whitespace-nowrap px-3 text-right tabular-nums text-muted">{money(x.shop_price)}</td>
                          <td className="whitespace-nowrap px-3 text-right font-extrabold tabular-nums">{money(x.selling_price)}</td>
                          <td className="whitespace-nowrap px-3 text-right tabular-nums text-muted">{x.eggless_extra ? `+${money(x.eggless_extra)}` : "—"}</td>
                          <td className={`whitespace-nowrap px-3 text-right tabular-nums ${x.platform_margin > 0 ? "font-bold text-ok" : "text-muted"}`}>{money(x.platform_margin)}</td>
                          <td className="whitespace-nowrap px-3" title={x.limit_on ? "Sold in a limited number per day: only this many can be ordered for today. The bakery sets it in its app." : "Pieces ready on the bakery's shelf. It does not limit orders."}>
                            {x.limit_on ? (
                              <span className={`font-bold ${(x.ready_qty ?? 0) > 0 ? "text-ink" : "text-bad"}`}>
                                {(x.ready_qty ?? 0) > 0 ? `${x.ready_qty} left` : "Sold out"}
                                <span className="ml-1 rounded bg-[#FBEBD6] px-1.5 py-0.5 text-[10px] font-bold text-[#B4620A]">{x.limit_mode === "daily" && x.limit_daily ? `${x.limit_daily} a day` : "Limited"}</span>
                              </span>
                            ) : (x.ready_qty ?? 0) > 0 ? (
                              <span className="text-muted">{x.ready_qty} on shelf</span>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3">
                            <button title={inStock(x) ? "Mark out of stock" : "Mark in stock"} onClick={() => onStock(x)}>
                              {inStock(x) ? <Chip tone="ok">In stock</Chip> : <Chip tone="bad">Out of stock</Chip>}
                            </button>
                          </td>
                          {n === 0 && (
                            <td rowSpan={g.length} className="whitespace-nowrap px-3 text-right">
                              <div className="inline-flex items-center gap-1">
                                <Btn onClick={() => onPrices(g)}>Prices</Btn>
                                {!lead.product.is_combo && (
                                  <Btn busy={opening === lead.product.id} onClick={() => onDetails(lead)}>
                                    Details
                                  </Btn>
                                )}
                                <button disabled={busy} onClick={() => onHide(g)} className="px-2 text-[11.5px] font-bold text-muted hover:text-bad disabled:opacity-50">
                                  Hide
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  );
                })}
              </table>
            </div>
          </section>
        );
      })}
      <div className="text-[11.5px] text-muted">Tap a stock chip to switch it · your margin = customer pays − bakery gets · Count: what is on the bakery's shelf; "Limited" sizes sell only that many a day (the bakery sets this in its app)</div>
    </div>
  );
}

/** Where a bakery product comes from: the Bakery products page in admin, or the bakery's own app. */
function SourceTag({ own }: { own: boolean }) {
  return own ? (
    <span className="whitespace-nowrap rounded-full bg-[#FBEBD6] px-2 py-0.5 text-[10.5px] font-bold text-[#B4620A]">Shop's own</span>
  ) : (
    <span className="whitespace-nowrap rounded-full bg-[#DFEAFB] px-2 py-0.5 text-[10.5px] font-bold text-[#2F6FD1]">Catalogue</span>
  );
}

function Product({ l }: { l: Listing }) {
  const img = imageUrl(l.product.image_path, true);
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-2">
        {img ? <img src={img} alt="" className="h-full w-full object-contain" /> : <span className="text-[11px] font-bold text-muted">{l.product.name.charAt(0)}</span>}
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-1.5 font-bold">
          <FoodMark type={l.product.food_type} />
          {l.product.name}
          {l.product.is_combo ? <span className="rounded bg-tint px-1.5 py-0.5 text-[10px] font-bold text-primary">Combo</span> : null}
          {l.product.scope === "store" ? <span className="ml-1.5 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-bold text-muted">Shop's own</span> : null}
        </div>
        <div className="text-[11px] text-muted">{[l.product.brand, l.product.pack_size, l.product.unit === "kg" ? "per kg" : null].filter(Boolean).join(" · ")}</div>
      </div>
    </div>
  );
}

function EditRow({ l, busy, onCancel, onSave }: { l: Listing; busy: boolean; onCancel: () => void; onSave: (body: Record<string, unknown>) => void }) {
  const [shopPrice, setShopPrice] = useState(String(l.shop_price));
  const [sellPrice, setSellPrice] = useState(String(l.selling_price));
  const shop = Number(shopPrice);
  const sell = sellPrice === "" ? shop : Number(sellPrice);
  const problem =
    !(shop > 0) ? "Enter the shop price."
    : l.mrp != null && shop > l.mrp ? `Shop price can't be above MRP ${inr(l.mrp)}.`
    : !(sell > 0) ? "Enter the customer price."
    : sell < shop ? "Customer price can't be below the shop price."
    : l.mrp != null && sell > l.mrp ? `Customer price can't be above MRP ${inr(l.mrp)}.`
    : null;
  const clean = (v: string) => v.replace(/[^\d.]/g, "");
  return (
    <tr className="bg-tint/40">
      <td className="px-3 py-2"><Product l={l} /></td>
      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted">{l.mrp != null ? money(l.mrp) : "—"}</td>
      <td className="px-3 py-2"><input className={`${inputCls} w-24 text-right`} inputMode="decimal" value={shopPrice} onChange={(e) => setShopPrice(clean(e.target.value))} aria-label="Shop price" /></td>
      <td className="px-3 py-2"><input className={`${inputCls} w-24 text-right`} inputMode="decimal" value={sellPrice} onChange={(e) => setSellPrice(clean(e.target.value))} placeholder="Same" aria-label="Customer price" /></td>
      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted">{problem ? "—" : money(Math.round((sell - shop) * 100) / 100)}</td>
      <td className="px-3 py-2 text-[11px] font-bold text-bad">{problem}</td>
      <td className="whitespace-nowrap px-3 py-2 text-right">
        <Btn onClick={onCancel}>Cancel</Btn>
        <Btn kind="primary" busy={busy} disabled={!!problem} onClick={() => onSave(sell === shop ? { shopPrice: shop, priceMode: "same" } : { shopPrice: shop, sellingPrice: sell, priceMode: "custom" })}>
          Save
        </Btn>
      </td>
    </tr>
  );
}
