import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CARD_BACKGROUNDS, CARD_BG, type CardBackground } from "@thanjozmart/shared";
import { api, upload } from "../lib/api";
import { ImageField, imageUrl } from "../ui/ImageField";
import { supabase } from "../lib/supabase";
import { PageHeader } from "../shell/Shell";
import { IconAlert, IconCheck, IconPlus, IconX } from "../ui/icons";
import { Btn, Chip, Empty, ErrorBox, Field, Modal, Segments, ago, inputCls, inr } from "../ui/kit";
import { Select } from "../ui/pickers";
import { ask } from "../ui/confirm";

/**
 * Grocery products. Four tabs:
 *   Categories · Master (approved) · Pending (approval queue) · Imports
 * plus the section's main switch and its area switches (SectionSwitch, which
 * the Bakery products page uses too). Everything here is admin-only and invisible to
 * shoppers until the section is switched on.
 */

const VERTICAL = "grocery" as const;
const BASE = (import.meta.env.VITE_API_URL ?? "http://localhost:3001").replace(/\/$/, "");

type Vertical = { type: string; label: string; label_ta: string | null; sort: number; is_active: boolean };
/** One delivery pincode: is grocery open there, and how many live grocery shops deliver to it. */
type Area = { pincode: string; area: string | null; zone: string | null; on: boolean; shops: number   /** Customers who tapped "bring it to my area" while no shop served this pincode. */
  wanted?: number;
};
const AREAS_KEY = ["catalog", "areas"];
type Category = { id: string; vertical_type: string; parent_id: string | null; name: string; name_ta: string | null; image_path: string | null; sort: number; is_active: boolean };

/** Groups in sort order, each followed by its sub-categories, for a category dropdown. */
function categoryOptions(cats: Category[]) {
  const bySort = (a: Category, b: Category) => a.sort - b.sort || a.name.localeCompare(b.name);
  const out: { value: string; label: string; child?: boolean; group?: boolean }[] = [];
  for (const g of cats.filter((c) => !c.parent_id).sort(bySort)) {
    out.push({ value: g.id, label: g.name, group: true });
    for (const k of cats.filter((c) => c.parent_id === g.id).sort(bySort)) out.push({ value: k.id, label: k.name, child: true });
  }
  return out;
}
export type Master = {
  id: string;
  category_id: string | null;
  barcode: string | null;
  name: string;
  name_ta: string | null;
  brand: string | null;
  pack_size: string | null;
  unit: "piece" | "pack" | "kg";
  mrp: number | null;
  image_path: string | null;
  card_bg?: CardBackground;
  description: string | null;
  description_ta: string | null;
  scope: "shared" | "store";
  status: "pending" | "approved" | "rejected";
  owner_shop: string | null;
  listed_by: number;
  created_at: string;
};
type Import = { id: string; shop: string | null; dealer_id: string; source: string; status: string; total_rows: number; matched: number; needs_review: number; new_items: number; created_at: string };
type ImportRow = {
  id: number;
  row_no: number;
  barcode: string | null;
  name: string | null;
  mrp: number | null;
  rate: number | null;
  unit: string | null;
  match_status: "matched" | "review" | "new" | "rejected" | "applied";
  issue: string | null;
  matched: { id: string; name: string; pack_size: string | null; mrp: number | null } | null;
  suggestion: { id: string; name: string; pack_size: string | null; mrp: number | null } | null;
};

const TABS = [
  { id: "categories", label: "Categories" },
  { id: "master", label: "Master" },
  { id: "pending", label: "Pending" },
  { id: "imports", label: "Imports" },
] as const;
type Tab = (typeof TABS)[number]["id"];

type Section = "grocery" | "bakery";

/**
 * A section opens area by area. The switch above is the main one; under it
 * each delivery pincode has its own. A customer sees the section only when
 * both are on for the pincode of their delivery address. Grocery areas start
 * switched on, bakery areas start switched off.
 */
function SectionAreas({ section, live }: { section: Section; live: boolean }) {
  const qc = useQueryClient();
  const key = [...AREAS_KEY, section];
  const areas = useQuery({ queryKey: key, queryFn: () => api<Area[]>(`/admin/catalog/verticals/${section}/areas`) });
  const set = useMutation({
    mutationFn: (a: { pincode: string; isActive: boolean }) => api(`/admin/catalog/verticals/${section}/areas/${a.pincode}`, { method: "PATCH", body: { isActive: a.isActive } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: key }),
  });
  const list = areas.data ?? [];
  const open = list.filter((a) => a.on).length;
  const name = (a: Area) => (a.area ? `${a.area} (${a.pincode})` : a.pincode);
  const flip = async (a: Area) => {
    if (a.on && live && !(await ask({ title: `Switch ${section} off in ${name(a)}?`, body: `Customers with a delivery address there stop seeing ${section} straight away. Orders already placed carry on.`, yes: "Switch off", danger: true }))) return;
    set.mutate({ pincode: a.pincode, isActive: !a.on });
  };

  return (
    <section className="card mb-4">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <div className="min-w-0">
          <div className="card-title">Where {section} is open</div>
          <div className="card-sub">
            {live
              ? `Customers see ${section} only when their delivery address is in an area switched on here.`
              : `${section === "grocery" ? "Grocery" : "Bakery"} is switched off everywhere. These take effect once it is switched on above.`}
          </div>
        </div>
        {list.length > 0 && (
          <span className="text-[11.5px] font-bold text-muted">
            {open} of {list.length} areas on
          </span>
        )}
      </div>
      <ErrorBox error={areas.error ?? set.error} />
      {areas.data && list.length === 0 ? (
        <Empty>No delivery areas yet.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {list.map((a) => (
            <li key={a.pincode} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-[12.5px]">
              <div className="min-w-0 flex-1">
                <div className="font-extrabold">
                  {a.area ?? a.pincode} {a.area && <span className="font-bold tabular-nums text-muted">{a.pincode}</span>}
                </div>
                <div className={a.shops === 0 ? "text-[11.5px] text-bad" : "text-[11.5px] text-muted"}>
                  {a.shops === 0 ? `No ${section} shop delivers here yet` : `${a.shops} ${section} ${a.shops === 1 ? "shop delivers" : "shops deliver"} here`}
                </div>
                {!!a.wanted && (
                  <div className="text-[11.5px] font-bold text-primary">
                    {a.wanted} {a.wanted === 1 ? "customer has" : "customers have"} asked for {section} here
                  </div>
                )}
              </div>
              <Chip tone={a.on ? (live ? "ok" : "mute") : "mute"}>{a.on ? "On" : "Off"}</Chip>
              <Btn kind={a.on ? "ghost" : "primary"} busy={set.isPending && set.variables?.pincode === a.pincode} onClick={() => void flip(a)}>
                {a.on ? "Switch off" : "Switch on"}
              </Btn>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * A section's main switch with its area switches under it. Used by this page
 * for grocery and by the Bakery products page for bakery.
 */
export function SectionSwitch({ section }: { section: Section }) {
  const Name = section === "grocery" ? "Grocery" : "Bakery";
  const qc = useQueryClient();
  const verticals = useQuery({ queryKey: ["catalog", "verticals"], queryFn: () => api<Vertical[]>("/admin/catalog/verticals") });
  const current = verticals.data?.find((v) => v.type === section);
  const toggle = useMutation({
    mutationFn: (isActive: boolean) => api(`/admin/catalog/verticals/${section}`, { method: "PATCH", body: { isActive } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["catalog", "verticals"] }),
  });
  const [confirmLive, setConfirmLive] = useState(false);
  return (
    <>
      <ErrorBox error={verticals.error ?? toggle.error} />
      {verticals.data && !current && (
        <div className="mb-4 rounded-2xl border border-warn/40 bg-warn/5 p-4 text-[12.5px]">
          <b>{Name} is not set up in the database yet.</b> Run the bakery migrations (0071, 0072, 0073) in the SQL editor, then reload this page.
        </div>
      )}
      {current && (
        <div className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${current.is_active ? "border-ok/40 bg-ok/5" : "border-line bg-surface"}`}>
          <div>
            <div className="text-[13px] font-extrabold">
              {Name} is {current.is_active ? <span className="text-ok">live</span> : <span className="text-muted">switched off</span>}
            </div>
            <div className="text-[11.5px] text-muted">
              {current.is_active
                ? `Customers in the areas switched on below can see ${section} products and order them.`
                : section === "bakery"
                  ? "Nothing here is visible to customers. Set up categories, products and shops now; keep this off until the customer and shop apps can take bakery orders."
                  : "Nothing here is visible to customers. Shops can still be onboarded."}
            </div>
          </div>
          {current.is_active ? (
            <Btn kind="ghost" busy={toggle.isPending} onClick={() => toggle.mutate(false)}>
              Switch off
            </Btn>
          ) : (
            <Btn kind="primary" busy={toggle.isPending} onClick={() => setConfirmLive(true)}>
              Switch {section} on
            </Btn>
          )}
        </div>
      )}
      {current && <SectionAreas section={section} live={current.is_active} />}
      {confirmLive && (
        <Modal
          pad
          title={`Switch ${section} on for customers?`}
          sub={
            section === "bakery"
              ? "Bakery orders can then be placed in the areas switched on. The customer app and the shop app cannot handle bakery orders yet, so keep this off until they are updated."
              : "Every active grocery shop and approved product becomes visible in the customer app immediately, in the areas switched on."
          }
          onClose={() => setConfirmLive(false)}
        >
          <div className="flex justify-end gap-2">
            <Btn kind="ghost" onClick={() => setConfirmLive(false)}>
              Not yet
            </Btn>
            <Btn kind="primary" busy={toggle.isPending} onClick={() => toggle.mutate(true, { onSuccess: () => setConfirmLive(false) })}>
              Switch on
            </Btn>
          </div>
        </Modal>
      )}
    </>
  );
}

export function CatalogPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "pending") as Tab;
  const go = (t: Tab) => setParams({ tab: t }, { replace: true });

  return (
    <div className="pb-6">
      <PageHeader title="Grocery products" sub="Grocery products, the approval queue and shop imports." />
      <div className="px-4 pt-4 md:px-6">
        <SectionSwitch section={VERTICAL} />
        <Segments value={tab} onChange={go} items={TABS.map((t) => ({ id: t.id, label: t.label }))} />
      </div>
      <div className="px-4 pt-4 md:px-6">
        {tab === "categories" && <CategoriesTab />}
        {tab === "master" && <MasterTab status="approved" />}
        {tab === "pending" && <MasterTab status="pending" />}
        {tab === "imports" && <ImportsTab />}
      </div>
    </div>
  );
}

// ───────────────────────────── categories ─────────────────────────────
function CategoriesTab() {
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ["catalog", "categories"], queryFn: () => api<Category[]>(`/admin/catalog/categories?vertical=${VERTICAL}`) });
  const [editing, setEditing] = useState<Partial<Category> | null>(null);
  const save = useMutation({
    mutationFn: (c: Partial<Category>) =>
      c.id
        ? api(`/admin/catalog/categories/${c.id}`, { method: "PATCH", body: { name: c.name, nameTa: c.name_ta ?? null, parentId: c.parent_id ?? null, sort: c.sort ?? 0, isActive: c.is_active ?? true } })
        : api("/admin/catalog/categories", { method: "POST", body: { verticalType: VERTICAL, name: c.name, nameTa: c.name_ta ?? null, parentId: c.parent_id ?? null, sort: c.sort ?? 0 } }),
    onSuccess: () => {
      setEditing(null);
      void qc.invalidateQueries({ queryKey: ["catalog", "categories"] });
    },
  });
  const tops = (cats.data ?? []).filter((c) => !c.parent_id);
  const kids = (p: string) => (cats.data ?? []).filter((c) => c.parent_id === p);
  return (
    <section className="card">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="card-title">Categories</div>
          <div className="card-sub">Two levels: Staples → Rice, Dal. Shops pick from these; they can't add their own.</div>
        </div>
        <Btn kind="primary" onClick={() => setEditing({ sort: tops.length + 1, is_active: true })}>
          <IconPlus size={14} /> Add category
        </Btn>
      </div>
      {cats.data && cats.data.length === 0 && <Empty>No grocery categories yet. Start with Staples, Snacks, Dairy, Household.</Empty>}
      <ul className="divide-y divide-line">
        {tops.map((c) => (
          <li key={c.id} className="py-2">
            <div className="flex items-center gap-2">
              <span className={`text-[13px] font-extrabold ${c.is_active ? "" : "text-muted line-through"}`}>{c.name}</span>
              {c.name_ta && <span className="text-[12px] text-muted">{c.name_ta}</span>}
              <span className="ml-auto flex gap-1">
                <Btn kind="ghost" onClick={() => setEditing({ parent_id: c.id, sort: kids(c.id).length + 1, is_active: true })}>
                  + sub
                </Btn>
                <Btn kind="ghost" onClick={() => setEditing(c)}>
                  Edit
                </Btn>
              </span>
            </div>
            {kids(c.id).length > 0 && (
              <ul className="ml-4 mt-1 flex flex-wrap gap-1.5">
                {kids(c.id).map((k) => (
                  <li key={k.id}>
                    <button onClick={() => setEditing(k)} className={`rounded-lg border border-line px-2 py-0.5 text-[12px] ${k.is_active ? "" : "text-muted line-through"}`}>
                      {k.name}
                      {k.name_ta ? ` · ${k.name_ta}` : ""}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {editing && (
        <Modal pad title={editing.id ? "Edit category" : editing.parent_id ? "New sub-category" : "New category"} onClose={() => setEditing(null)}>
          <div className="space-y-3">
            {editing.id ? (
              <ImageField path={editing.image_path} endpoint={`/admin/catalog/categories/${editing.id}/image`} onChange={(p) => { setEditing({ ...editing, image_path: p }); void qc.invalidateQueries({ queryKey: ["catalog", "categories"] }); }} label="Tile photo" />
            ) : (
              <div className="text-[11.5px] text-muted">Save the category first, then add its tile photo.</div>
            )}
            <Field label="Name (English)">
              <input className={inputCls} value={editing.name ?? ""} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Staples" />
            </Field>
            <Field label="Name (Tamil)" hint="Shown when the customer's language is Tamil.">
              <input className={inputCls} value={editing.name_ta ?? ""} onChange={(e) => setEditing({ ...editing, name_ta: e.target.value })} placeholder="மளிகை" />
            </Field>
            {editing.parent_id && (
              <Field label="Group" hint="The heading this tile sits under on the customer's home.">
                <Select label="Group" value={editing.parent_id} onChange={(v) => setEditing({ ...editing, parent_id: v })} options={tops.map((g) => ({ value: g.id, label: g.name }))} />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Sort">
                <input className={inputCls} type="number" value={editing.sort ?? 0} onChange={(e) => setEditing({ ...editing, sort: Number(e.target.value) })} />
              </Field>
              {editing.id && (
                <Field label="Active">
                  <Select
                    label="Active"
                    value={editing.is_active ? "1" : "0"}
                    onChange={(v) => setEditing({ ...editing, is_active: v === "1" })}
                    options={[
                      { value: "1", label: "Active" },
                      { value: "0", label: "Hidden", note: "Not shown to customers" },
                    ]}
                  />
                </Field>
              )}
            </div>
            <ErrorBox error={save.error} />
            <div className="flex justify-end gap-2">
              <Btn kind="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Btn>
              <Btn kind="primary" busy={save.isPending} disabled={!editing.name?.trim()} onClick={() => save.mutate(editing)}>
                Save
              </Btn>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

// ───────────────────────────── master + pending ───────────────────────
function MasterTab({ status }: { status: "approved" | "pending" }) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Partial<Master> | null>(null);
  const [merging, setMerging] = useState<Master | null>(null);
  const [selling, setSelling] = useState<Master | null>(null);
  const cats = useQuery({ queryKey: ["catalog", "categories"], queryFn: () => api<Category[]>(`/admin/catalog/categories?vertical=${VERTICAL}`) });
  const list = useQuery({
    queryKey: ["catalog", "master", status, q],
    queryFn: () => api<{ total: number; items: Master[] }>(`/admin/catalog/master?vertical=${VERTICAL}&status=${status}&q=${encodeURIComponent(q)}&limit=100`),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["catalog", "master"] });
  const review = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "approve" | "keep_own" | "reject" }) => api(`/admin/catalog/master/${id}/review`, { method: "POST", body: { action } }),
    onSuccess: refresh,
  });
  const bulk = useMutation({
    mutationFn: (action: "approve" | "reject") => api("/admin/catalog/master/bulk-review", { method: "POST", body: { ids: [...selected], action } }),
    onSuccess: () => {
      setSelected(new Set());
      refresh();
    },
  });
  const merge = useMutation({
    mutationFn: ({ id, targetId }: { id: string; targetId: string }) => api(`/admin/catalog/master/${id}/merge`, { method: "POST", body: { targetId } }),
    onSuccess: () => {
      setMerging(null);
      refresh();
    },
  });
  const catName = useMemo(() => new Map((cats.data ?? []).map((c) => [c.id, c.name])), [cats.data]);
  const items = list.data?.items ?? [];
  const allSelected = items.length > 0 && items.every((m) => selected.has(m.id));

  return (
    <section className="card">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0 flex-1 basis-72">
          <div className="card-title">{status === "pending" ? "Pending approval" : "Master catalog"}</div>
          <div className="card-sub">
            {status === "pending" ? "Items shops added that aren't in the shared master yet. They're already sellable in the shop that added them." : "Approved shared products every grocery shop can list."}
            {list.data ? ` · ${list.data.total}` : ""}
          </div>
        </div>
        <input className={`${inputCls} !w-60`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or barcode" />
        {status === "pending" && selected.size > 0 && (
          <>
            <Btn kind="primary" busy={bulk.isPending} onClick={() => bulk.mutate("approve")}>
              Approve {selected.size}
            </Btn>
            <Btn kind="ghost" busy={bulk.isPending} onClick={() => bulk.mutate("reject")}>
              Reject {selected.size}
            </Btn>
          </>
        )}
        {status === "approved" && (
          <Btn kind="primary" onClick={() => setEditing({ unit: "pack" })}>
            <IconPlus size={14} /> Add product
          </Btn>
        )}
      </div>
      <ErrorBox error={review.error ?? bulk.error ?? merge.error} />
      {items.length === 0 ? (
        <Empty>{status === "pending" ? "Nothing waiting. Shop imports and custom items land here." : "No products yet — add one or import a shop's billing export."}</Empty>
      ) : (
        <div className="-mx-4 overflow-x-auto md:-mx-5">
          <table className="w-full min-w-[720px] border-collapse text-[12.5px]">
            <thead>
              <tr className="bg-surface-2/60 text-left text-[10.5px] font-extrabold uppercase tracking-wide text-muted">
                {status === "pending" && (
                  <th className="w-px py-2 pl-4 pr-1 md:pl-5">
                    <input type="checkbox" checked={allSelected} onChange={(e) => setSelected(e.target.checked ? new Set(items.map((m) => m.id)) : new Set())} />
                  </th>
                )}
                <th className="px-4 py-2 md:px-5">Product</th>
                <th className="w-px whitespace-nowrap px-3 py-2">Category</th>
                <th className="w-px whitespace-nowrap px-3 py-2">Barcode</th>
                <th className="w-px whitespace-nowrap px-3 py-2 text-right">MRP</th>
                <th className="w-px whitespace-nowrap px-3 py-2 text-right">Shops</th>
                <th className="w-px whitespace-nowrap px-3 py-2">{status === "pending" ? "From" : ""}</th>
                <th className="w-px py-2 pl-3 pr-4 md:pr-5" />
              </tr>
            </thead>
            <tbody>
              {items.map((m) => (
                <tr key={m.id} className="border-t border-line hover:bg-surface-2/40">
                  {status === "pending" && (
                    <td className="w-px py-2 pl-4 pr-1 md:pl-5">
                      <input
                        type="checkbox"
                        checked={selected.has(m.id)}
                        onChange={(e) => {
                          const next = new Set(selected);
                          if (e.target.checked) next.add(m.id);
                          else next.delete(m.id);
                          setSelected(next);
                        }}
                      />
                    </td>
                  )}
                  <td className="px-4 py-2.5 md:px-5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-2 text-[9px] font-bold text-muted">
                        {imageUrl(m.image_path, true) ? <img src={imageUrl(m.image_path, true)!} alt="" className="h-full w-full object-contain" /> : "no photo"}
                      </div>
                      <div>
                    <div className="font-bold">{m.name}</div>
                    <div className="text-[11px] text-muted">
                      {[m.brand, m.pack_size, m.unit === "kg" ? "per kg" : null, m.name_ta].filter(Boolean).join(" · ")}
                    </div>
                      </div>
                    </div>
                  </td>
                  <td className="w-px whitespace-nowrap px-3 py-2.5 text-muted">{m.category_id ? catName.get(m.category_id) ?? "—" : <span className="text-warn">none</span>}</td>
                  <td className="w-px whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-muted">{m.barcode ?? "—"}</td>
                  <td className="w-px whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{m.mrp != null ? inr(m.mrp) : "—"}</td>
                  <td className="w-px whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-muted">{m.listed_by}</td>
                  <td className="w-px whitespace-nowrap px-3 py-2.5 text-[11px] text-muted">
                    {status === "pending" ? (
                      <>
                        {m.owner_shop ?? "—"} · {ago(m.created_at)}
                      </>
                    ) : m.scope === "store" ? (
                      <Chip tone="info">store-only · {m.owner_shop}</Chip>
                    ) : null}
                  </td>
                  <td className="w-px whitespace-nowrap py-2 pl-3 pr-4 text-right md:pr-5">
                    <Btn kind="ghost" onClick={() => setEditing(m)}>
                      Edit
                    </Btn>
                    {status === "pending" ? (
                      <>
                        <Btn kind="primary" busy={review.isPending} onClick={() => review.mutate({ id: m.id, action: "approve" })}>
                          <IconCheck size={13} /> Approve
                        </Btn>
                        <Btn kind="ghost" busy={review.isPending} onClick={() => review.mutate({ id: m.id, action: "keep_own" })}>
                          Keep store-only
                        </Btn>
                        <Btn kind="ghost" busy={review.isPending} onClick={() => review.mutate({ id: m.id, action: "reject" })}>
                          <IconX size={13} /> Reject
                        </Btn>
                      </>
                    ) : (
                      <>
                        <Btn kind="ghost" onClick={() => setSelling(m)}>
                          Sell in shop
                        </Btn>
                        <Btn kind="ghost" onClick={() => setMerging(m)}>
                          Merge into…
                        </Btn>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <ProductEditor initial={editing} onClose={() => setEditing(null)} onChanged={refresh} />}
      {selling && <SellModal product={selling} onClose={() => setSelling(null)} onDone={() => { setSelling(null); refresh(); }} />}
      {merging && <MergeModal source={merging} onClose={() => setMerging(null)} onMerge={(targetId) => merge.mutate({ id: merging.id, targetId })} busy={merge.isPending} />}
    </section>
  );
}

/** Add or edit a product's details and photo. Also opened from a shop's product list. */
export function ProductEditor({ initial, onClose, onChanged }: { initial: Partial<Master>; onClose: () => void; onChanged: () => void }) {
  const [editing, setEditing] = useState<Partial<Master>>(initial);
  const cats = useQuery({ queryKey: ["catalog", "categories"], queryFn: () => api<Category[]>(`/admin/catalog/categories?vertical=${VERTICAL}`) });
  const qc = useQueryClient();
  const brands = useQuery({ queryKey: ["catalog", "brands"], queryFn: () => api<string[]>(`/admin/catalog/brands?vertical=${VERTICAL}`) });
  // A new product's photo waits here until the product is saved and has an id.
  const [photo, setPhoto] = useState<File | null>(null);
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  const save = useMutation({
    mutationFn: async (m: Partial<Master>) => {
      const body = { name: m.name, nameTa: m.name_ta ?? null, brand: m.brand ?? null, packSize: m.pack_size ?? null, unit: m.unit ?? "piece", mrp: m.mrp ?? null, description: m.description ?? null, descriptionTa: m.description_ta ?? null, barcode: m.barcode || null, categoryId: m.category_id ?? null, cardBg: m.card_bg ?? "green" };
      if (m.id) return api(`/admin/catalog/master/${m.id}`, { method: "PATCH", body });
      const made = await api<Master>("/admin/catalog/master", { method: "POST", body: { ...body, verticalType: VERTICAL } });
      if (!photo) return made;
      try {
        await upload(`/admin/catalog/master/${made.id}/image`, photo);
      } catch (e) {
        // The product is saved: stay open on it, so the photo can be tried again without making a second product.
        setEditing({ ...m, id: made.id });
        setPhoto(null);
        onChanged();
        throw new Error(`Product saved, but the photo did not upload (${(e as Error).message}). Add the photo again.`);
      }
      return made;
    },
    onSuccess: () => {
      onChanged();
      onClose();
    },
    // A new brand joins the list for the next product.
    onSettled: () => void qc.invalidateQueries({ queryKey: ["catalog", "brands"] }),
  });
  return (
    <Modal pad title={editing.id ? "Edit product" : "New product"} sub="Name and MRP are what customers see; the barcode is what shops scan." onClose={onClose}>
      <div className="space-y-3">
        {editing.id ? (
          <ImageField path={editing.image_path} endpoint={`/admin/catalog/master/${editing.id}/image`} onChange={(p) => { setEditing({ ...editing, image_path: p }); onChanged(); }} />
        ) : (
          <ImageField path={null} onPick={setPhoto} />
        )}
        <CardBgPicker value={editing.card_bg ?? "green"} photo={photoUrl ?? imageUrl(editing.image_path, true)} name={editing.name ?? ""} onChange={(v) => setEditing({ ...editing, card_bg: v })} />
        <Field label="Name (English)">
          <input className={inputCls} value={editing.name ?? ""} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Aachi Chilli Powder" />
        </Field>
        <Field label="Name (Tamil)">
          <input className={inputCls} value={editing.name_ta ?? ""} onChange={(e) => setEditing({ ...editing, name_ta: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Brand">
            <BrandInput value={editing.brand ?? ""} brands={brands.data ?? []} onChange={(v) => setEditing({ ...editing, brand: v })} />
          </Field>
          <Field label="Pack size">
            <PackSize value={editing.pack_size ?? null} onChange={(v) => setEditing({ ...editing, pack_size: v })} />
          </Field>
          <Field label="Unit">
            <Select
              label="Unit"
              value={editing.unit ?? "pack"}
              onChange={(v) => setEditing({ ...editing, unit: v })}
              options={[
                { value: "pack", label: "Pack" },
                { value: "piece", label: "Piece" },
                { value: "kg", label: "Per kg", note: "Loose" },
              ]}
            />
          </Field>
          <Field label="MRP" hint="Leave blank for loose items.">
            <input className={inputCls} type="number" value={editing.mrp ?? ""} onChange={(e) => setEditing({ ...editing, mrp: e.target.value === "" ? null : Number(e.target.value) })} />
          </Field>
          <Field label="Barcode">
            <input className={inputCls} value={editing.barcode ?? ""} onChange={(e) => setEditing({ ...editing, barcode: e.target.value.replace(/\D/g, "") })} placeholder="8901234567890" />
          </Field>
          <Field label="Category">
            <Select
              label="Category"
              value={editing.category_id ?? "none"}
              onChange={(v) => setEditing({ ...editing, category_id: v === "none" ? null : v })}
              options={[{ value: "none", label: "No category" }, ...categoryOptions(cats.data ?? [])]}
            />
          </Field>
        </div>
        <Field label="Description" hint="Shown on the product page. Keep it to two or three lines.">
          <textarea className={`${inputCls} h-20 resize-none`} value={editing.description ?? ""} onChange={(e) => setEditing({ ...editing, description: e.target.value })} placeholder="Old-crop Thanjavur ponni, double boiled. Cooks fluffy." />
        </Field>
        <Field label="Description (Tamil)">
          <textarea className={`${inputCls} h-20 resize-none`} value={editing.description_ta ?? ""} onChange={(e) => setEditing({ ...editing, description_ta: e.target.value })} />
        </Field>
        <ErrorBox error={save.error} />
        <div className="flex justify-end gap-2">
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="primary" busy={save.isPending} disabled={!editing.name || editing.name.trim().length < 2} onClick={() => save.mutate(editing)}>
            Save
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

const sameBrand = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Brand: type to search the brands already in use and pick one, or keep a new
 * name. Typing a known brand in any case ("aachi") takes its saved spelling.
 */
function BrandInput({ value, brands, onChange }: { value: string; brands: string[]; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const typed = value.trim().toLowerCase();
  const exact = brands.find((b) => sameBrand(b, value));
  const matches = (typed ? brands.filter((b) => b.toLowerCase().includes(typed)) : brands).slice(0, 8);
  return (
    <div className="relative">
      <input
        className={inputCls}
        value={value}
        placeholder="Type or pick a brand"
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setOpen(true);
          onChange(e.target.value);
        }}
        onBlur={() => {
          setOpen(false);
          if (exact && exact !== value) onChange(exact);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" && matches.length && !exact) onChange(matches[0]);
        }}
      />
      {open && (matches.length > 0 || (typed && !exact)) && (
        <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-auto rounded-xl border border-line bg-surface py-1 shadow-lg">
          {matches.map((b) => (
            // onMouseDown: picks before the input's blur closes the list.
            <button key={b} type="button" onMouseDown={(e) => { e.preventDefault(); onChange(b); setOpen(false); }} className={`block w-full truncate px-3 py-1.5 text-left text-[13px] hover:bg-surface-2 ${b === exact ? "font-bold" : ""}`}>
              {b}
            </button>
          ))}
          {typed && !exact && <div className="px-3 py-1.5 text-[11.5px] text-muted">New brand "{value.trim()}" is added when you save.</div>}
        </div>
      )}
    </div>
  );
}

function MergeModal({ source, onClose, onMerge, busy }: { source: Master; onClose: () => void; onMerge: (targetId: string) => void; busy: boolean }) {
  const [q, setQ] = useState(source.name.split(" ").slice(0, 2).join(" "));
  const list = useQuery({
    queryKey: ["catalog", "master", "merge-search", q],
    queryFn: () => api<{ items: Master[] }>(`/admin/catalog/master?vertical=${VERTICAL}&status=approved&q=${encodeURIComponent(q)}&limit=20`),
  });
  return (
    <Modal pad title={`Merge "${source.name}" into…`} sub="Its shop listings move to the product you pick; this one is retired." onClose={onClose}>
      <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the master" />
      <ul className="mt-3 max-h-72 divide-y divide-line overflow-y-auto">
        {(list.data?.items ?? [])
          .filter((m) => m.id !== source.id)
          .map((m) => (
            <li key={m.id} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-bold">{m.name}</span>
                <span className="text-[11px] text-muted">{[m.pack_size, m.barcode, m.mrp != null ? inr(m.mrp) : null].filter(Boolean).join(" · ")}</span>
              </span>
              <Btn kind="primary" busy={busy} onClick={() => onMerge(m.id)}>
                Merge here
              </Btn>
            </li>
          ))}
      </ul>
    </Modal>
  );
}

/** Put a master product on one shop's catalog, with the prices the owner gave you. */
function SellModal({ product, onClose, onDone }: { product: Master; onClose: () => void; onDone: () => void }) {
  const shops = useQuery({ queryKey: ["catalog", "grocery-shops"], queryFn: () => api<{ id: string; name: string; storeType: string }[]>("/admin/shops").then((s) => s.filter((x) => x.storeType === "grocery")) });
  const [dealerId, setDealerId] = useState("");
  const [shopPrice, setShopPrice] = useState("");
  const [sellPrice, setSellPrice] = useState("");
  const shop = Number(shopPrice);
  const sell = sellPrice === "" ? shop : Number(sellPrice);
  const mrp = product.mrp;
  const problem =
    !shopPrice ? null
    : !(shop > 0) ? "Enter the shop price."
    : mrp != null && shop > mrp ? `Shop price can't be above MRP ${inr(mrp)}.`
    : !(sell > 0) ? "Enter the customer price."
    : sell < shop ? "Customer price can't be below the shop price."
    : mrp != null && sell > mrp ? `Customer price can't be above MRP ${inr(mrp)}.`
    : null;
  const add = useMutation({
    mutationFn: () =>
      api(`/admin/catalog/stores/${dealerId}/products`, {
        method: "POST",
        body: sell === shop ? { masterProductId: product.id, shopPrice: shop } : { masterProductId: product.id, shopPrice: shop, sellingPrice: sell, priceMode: "custom" },
      }),
    onSuccess: onDone,
  });
  return (
    <Modal pad title="Sell in shop" sub={[product.name, product.pack_size, mrp != null ? `MRP ${inr(mrp)}` : null].filter(Boolean).join(" · ")} onClose={onClose}>
      <div className="space-y-3">
        <Field label="Shop">
          <Select
            label="Shop"
            value={dealerId}
            onChange={setDealerId}
            placeholder={shops.data && shops.data.length === 0 ? "No grocery shops yet" : "Pick a shop…"}
            options={(shops.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Shop price" hint="What the shop gets paid.">
            <input className={inputCls} inputMode="decimal" value={shopPrice} onChange={(e) => setShopPrice(e.target.value.replace(/[^\d.]/g, ""))} placeholder={mrp != null ? String(mrp) : "0"} />
          </Field>
          <Field label="Customer price" hint="Shown in the app. Blank = same as shop price.">
            <input className={inputCls} inputMode="decimal" value={sellPrice} onChange={(e) => setSellPrice(e.target.value.replace(/[^\d.]/g, ""))} placeholder={shopPrice || "Same"} />
          </Field>
        </div>
        {shopPrice && !problem && sell > shop ? <div className="text-[11.5px] text-muted">Platform margin {inr(Math.round((sell - shop) * 100) / 100)} per item.</div> : null}
        {problem ? <div className="text-[11.5px] font-bold text-bad">{problem}</div> : null}
        <ErrorBox error={add.error} />
        <div className="flex justify-end gap-2 pt-1">
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="primary" busy={add.isPending} disabled={!dealerId || !shopPrice || !!problem} onClick={() => add.mutate()}>
            Add to shop
          </Btn>
        </div>
      </div>
    </Modal>
  );
}

// ───────────────────────────── imports ────────────────────────────────
function ImportsTab() {
  const qc = useQueryClient();
  const imports = useQuery({ queryKey: ["catalog", "imports"], queryFn: () => api<Import[]>("/admin/catalog/imports") });
  const shops = useQuery({ queryKey: ["catalog", "grocery-shops"], queryFn: () => api<{ id: string; name: string; storeType: string }[]>("/admin/shops").then((s) => s.filter((x) => x.storeType === "grocery")) });
  const [open, setOpen] = useState<string | null>(null);
  const [dealerId, setDealerId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const start = useMutation({
    mutationFn: () => upload<{ id: string }>(`/admin/catalog/stores/${dealerId}/imports`, file!),
    onSuccess: (r) => {
      setFile(null);
      setOpen(r.id);
      void qc.invalidateQueries({ queryKey: ["catalog", "imports"] });
    },
  });
  const tone = (s: string) => (s === "applied" ? "ok" : s === "review" ? "warn" : s === "failed" ? "bad" : "mute");
  return (
    <section className="card">
      <div className="mb-3">
        <div className="card-title">Billing-software imports</div>
        <div className="card-sub">Upload a shop's item export (CSV from Tally, Marg, Vyapar, GoFrugal, Busy…). Barcodes match automatically; the rest you confirm.</div>
      </div>
      <div className="mb-4 rounded-2xl border border-line bg-surface-2/50 p-3">
        <div className="flex flex-wrap items-end gap-3">
        <div className="w-64">
        <Field label="Shop">
          <Select
            label="Shop"
            value={dealerId}
            onChange={setDealerId}
            placeholder={shops.data && shops.data.length === 0 ? "No grocery shops yet" : "Pick a shop…"}
            options={(shops.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
          />
        </Field>
        </div>
        <div className="min-w-0 flex-1 basis-64">
        <Field label="CSV file">
          <label className={`${inputCls} flex cursor-pointer items-center gap-2`}>
            <span className="shrink-0 rounded-md border border-line bg-surface-2 px-2 py-0.5 text-[11.5px] font-bold">Choose file</span>
            <span className={`truncate ${file ? "" : "text-muted/60"}`}>{file ? file.name : "No file chosen"}</span>
            <input className="sr-only" type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        </Field>
        </div>
        <Btn kind="primary" busy={start.isPending} disabled={!dealerId || !file} onClick={() => start.mutate()}>
          Upload & match
        </Btn>
        </div>
        <div className="mt-2 text-[11px] text-muted">Columns we look for: Item name · Barcode · MRP · Rate · Unit</div>
      </div>
      <ErrorBox error={start.error} />
      {imports.data && imports.data.length === 0 && <Empty>No imports yet.</Empty>}
      <ul className="divide-y divide-line">
        {(imports.data ?? []).map((i) => (
          <li key={i.id} className="flex flex-wrap items-center gap-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block text-[12.5px] font-bold">{i.shop ?? i.dealer_id}</span>
              <span className="text-[11px] text-muted">
                {i.total_rows} rows · {i.matched} matched · {i.needs_review} to confirm · {i.new_items} new · {ago(i.created_at)}
              </span>
            </span>
            <Chip tone={tone(i.status)}>{i.status}</Chip>
            <Btn kind="ghost" onClick={() => setOpen(i.id)}>
              {i.status === "review" ? "Review" : "View"}
            </Btn>
          </li>
        ))}
      </ul>
      {open && <ImportReview id={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function ImportReview({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const imp = useQuery({ queryKey: ["catalog", "import", id], queryFn: () => api<Import & { rows: ImportRow[] }>(`/admin/catalog/imports/${id}`) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["catalog", "import", id] });
    void qc.invalidateQueries({ queryKey: ["catalog", "imports"] });
  };
  const decide = useMutation({
    mutationFn: ({ rowId, action }: { rowId: number; action: "confirm" | "new" | "reject" }) => api(`/admin/catalog/imports/${id}/rows/${rowId}`, { method: "POST", body: { action } }),
    onSuccess: refresh,
  });
  const apply = useMutation({
    mutationFn: () => api<{ listed: number; updated: number; created_pending: number }>(`/admin/catalog/imports/${id}/apply`, { method: "POST" }),
    onSuccess: () => {
      refresh();
      void qc.invalidateQueries({ queryKey: ["catalog", "master"] });
    },
  });
  const [filter, setFilter] = useState<"all" | "review" | "new" | "rejected">("review");
  const rows = (imp.data?.rows ?? []).filter((r) => filter === "all" || r.match_status === filter);
  const toneOf = (s: ImportRow["match_status"]) => (s === "matched" || s === "applied" ? "ok" : s === "review" ? "warn" : s === "rejected" ? "bad" : "info");
  return (
    <Modal
      pad
      title={`Import · ${imp.data?.shop ?? ""}`}
      sub={imp.data ? `${imp.data.matched} matched · ${imp.data.needs_review} to confirm · ${imp.data.new_items} new · status ${imp.data.status}` : "Loading…"}
      onClose={onClose}
      wide
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segments value={filter} onChange={setFilter} items={[{ id: "review", label: "To confirm" }, { id: "new", label: "New" }, { id: "rejected", label: "Rejected" }, { id: "all", label: "All" }]} />
        {imp.data?.status === "review" && (
          <span className="ml-auto flex items-center gap-2">
            {apply.data && (
              <span className="text-[12px] font-bold text-ok">
                Listed {apply.data.listed}, updated {apply.data.updated}, {apply.data.created_pending} new pending
              </span>
            )}
            <Btn kind="primary" busy={apply.isPending} onClick={() => apply.mutate()}>
              Apply matched + new
            </Btn>
          </span>
        )}
      </div>
      <ErrorBox error={decide.error ?? apply.error} />
      <div className="max-h-[60vh] overflow-auto">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-muted">
              <th className="pb-2 pr-2">#</th>
              <th className="pb-2 pr-2 font-bold">From the file</th>
              <th className="pb-2 pr-2 text-right font-bold">Rate</th>
              <th className="pb-2 pr-2 text-right font-bold">MRP</th>
              <th className="pb-2 pr-2 font-bold">We think it is</th>
              <th className="pb-2 font-bold">Status</th>
              <th className="pb-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="py-1.5 pr-2 text-muted">{r.row_no}</td>
                <td className="py-1.5 pr-2">
                  <div className="font-bold">{r.name ?? <span className="text-bad">(no name)</span>}</div>
                  <div className="text-[11px] text-muted">{[r.barcode, r.unit].filter(Boolean).join(" · ")}</div>
                </td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{r.rate != null ? inr(r.rate) : "—"}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{r.mrp != null ? inr(r.mrp) : "—"}</td>
                <td className="py-1.5 pr-2">
                  {(r.matched ?? r.suggestion) ? (
                    <>
                      <div>{(r.matched ?? r.suggestion)!.name}</div>
                      <div className="text-[11px] text-muted">{[(r.matched ?? r.suggestion)!.pack_size, (r.matched ?? r.suggestion)!.mrp != null ? `MRP ${inr((r.matched ?? r.suggestion)!.mrp!)}` : null].filter(Boolean).join(" · ")}</div>
                    </>
                  ) : (
                    <span className="text-muted">new item</span>
                  )}
                  {r.issue && (
                    <div className="flex items-center gap-1 text-[11px] text-bad">
                      <IconAlert size={12} /> {r.issue}
                    </div>
                  )}
                </td>
                <td className="py-1.5">
                  <Chip tone={toneOf(r.match_status)}>{r.match_status}</Chip>
                </td>
                <td className="py-1.5 text-right whitespace-nowrap">
                  {imp.data?.status === "review" && r.match_status === "review" && (
                    <>
                      <Btn kind="primary" busy={decide.isPending} onClick={() => decide.mutate({ rowId: r.id, action: "confirm" })}>
                        Yes
                      </Btn>
                      <Btn kind="ghost" busy={decide.isPending} onClick={() => decide.mutate({ rowId: r.id, action: "new" })}>
                        No, new
                      </Btn>
                      <Btn kind="ghost" busy={decide.isPending} onClick={() => decide.mutate({ rowId: r.id, action: "reject" })}>
                        Skip
                      </Btn>
                    </>
                  )}
                  {imp.data?.status === "review" && r.match_status === "new" && (
                    <Btn kind="ghost" busy={decide.isPending} onClick={() => decide.mutate({ rowId: r.id, action: "reject" })}>
                      Skip
                    </Btn>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

const PACK_UNITS = ["g", "kg", "ml", "L", "pcs"] as const;

/** "500 g" → { qty: "500", unit: "g" }; anything else keeps its text so nothing is lost. */
function parsePack(v: string | null): { qty: string; unit: string } {
  const m = /^\s*(\d+(?:\.\d*)?)\s*(g|gm|gms|kg|ml|l|ltr|pcs|pc|nos)?\s*$/i.exec(v ?? "");
  if (!m) return { qty: "", unit: "g" };
  const u = (m[2] ?? "g").toLowerCase();
  const unit = u.startsWith("g") ? "g" : u === "kg" ? "kg" : u === "ml" ? "ml" : u === "l" || u === "ltr" ? "L" : "pcs";
  return { qty: m[1], unit };
}

/** Pack size as a number plus a unit; saved as "500 g", which the app shows after the name and price. */
/** Four near-white backdrops, each drawn as the customer card would look with this photo on it. */
function CardBgPicker({ value, photo, name, onChange }: { value: CardBackground; photo: string | null; name: string; onChange: (v: CardBackground) => void }) {
  return (
    <div>
      <div className="text-[11.5px] font-bold text-muted">Card background</div>
      <div className="mt-1 grid grid-cols-4 gap-2">
        {CARD_BACKGROUNDS.map((k) => {
          const bg = CARD_BG[k];
          const on = k === value;
          return (
            <button key={k} type="button" onClick={() => onChange(k)} aria-pressed={on} className={`rounded-xl p-1 text-center ${on ? "ring-2 ring-primary" : "ring-1 ring-line"}`}>
              <div className="flex aspect-[4/5] items-center justify-center rounded-lg border p-2" style={{ background: `linear-gradient(180deg, ${bg.light[0]}, ${bg.light[1]})`, borderColor: bg.border }}>
                {photo ? <img src={photo} alt="" className="h-full w-full object-contain" /> : <span className="text-[22px] font-bold text-muted">{name.charAt(0) || "A"}</span>}
              </div>
              <div className={`mt-1 text-[11px] font-bold ${on ? "text-ink" : "text-muted"}`}>{bg.label}</div>
            </button>
          );
        })}
      </div>
      <div className="mt-1 text-[11.5px] text-muted">Pick the one the pack stands out on. Customers see it behind the photo.</div>
    </div>
  );
}

function PackSize({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const parsed = parsePack(value);
  const [unit, setUnit] = useState(parsed.unit);
  const odd = !!value && !parsed.qty;
  const set = (qty: string, u: string) => onChange(qty === "" ? null : `${qty} ${u}`);
  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <input
          className={`${inputCls} min-w-0 flex-1`}
          inputMode="decimal"
          value={parsed.qty}
          onChange={(e) => set(e.target.value.replace(/[^\d.]/g, ""), unit)}
          placeholder="500"
        />
        <div className="w-[92px] shrink-0">
          <Select
            label="Pack unit"
            value={unit}
            onChange={(u) => { setUnit(u); if (parsed.qty) set(parsed.qty, u); }}
            options={PACK_UNITS.map((u) => ({ value: u, label: u }))}
          />
        </div>
      </div>
      {odd ? <div className="text-[11px] text-muted">Was "{value}". Type the number to replace it.</div> : null}
    </div>
  );
}
