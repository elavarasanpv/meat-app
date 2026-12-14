import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { PageHeader } from "../shell/Shell";
import { Btn, Chip, Empty, ErrorBox, Modal, Segments, inputCls } from "../ui/kit";
import { Select } from "../ui/pickers";
import { ask } from "../ui/confirm";
import { IconPlus, IconX } from "../ui/icons";

/**
 * Delivery time slots: the daily windows customers pick at checkout (whole
 * hours, Indian time), and how many meat and grocery orders each one takes.
 * Bakery has its own windows (one hour each), with one order limit.
 */

type Booked = { meat: number; grocery: number; bakery?: number };
type Slot = { id: string; startHour: number; endHour: number; isActive: boolean; meatLimit: number | null; groceryLimit: number | null; remindMin: number; releaseMin: number; orderLimit?: number | null; today: Booked; tomorrow: Booked };
type Draft = { startHour: number; endHour: number; isActive: boolean; meatLimit: string; groceryLimit: string; remindMin: string; releaseMin: string; orderLimit: string };
type Offered = { startsAt: string; endsAt: string; day: "today" | "tomorrow" | "later"; label: string };
/** Which windows: the ones meat and grocery share, or bakery's own. */
type Which = "shared" | "bakery";

const SETS: { id: Which; label: string }[] = [
  { id: "shared", label: "Meat and grocery" },
  { id: "bakery", label: "Bakery" },
];
const h12 = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 || h === 24 ? "AM" : "PM"}`;
const HOURS = Array.from({ length: 25 }, (_, h) => h);
const toDraft = (s: Slot): Draft => ({ startHour: s.startHour, endHour: s.endHour, isActive: s.isActive, meatLimit: s.meatLimit == null ? "" : String(s.meatLimit), groceryLimit: s.groceryLimit == null ? "" : String(s.groceryLimit), remindMin: String(s.remindMin ?? 45), releaseMin: String(s.releaseMin ?? 30), orderLimit: s.orderLimit == null ? "" : String(s.orderLimit) });
const body = (d: Draft, which: Which) =>
  which === "bakery"
    ? { startHour: d.startHour, endHour: d.endHour, isActive: d.isActive, remindMin: Number(d.remindMin || 0), releaseMin: Number(d.releaseMin || 0), vertical: "bakery", orderLimit: d.orderLimit === "" ? null : Number(d.orderLimit) }
    : { startHour: d.startHour, endHour: d.endHour, isActive: d.isActive, meatLimit: d.meatLimit === "" ? null : Number(d.meatLimit), groceryLimit: d.groceryLimit === "" ? null : Number(d.groceryLimit), remindMin: Number(d.remindMin || 0), releaseMin: Number(d.releaseMin || 0) };

export function SlotsPage() {
  const qc = useQueryClient();
  const [which, setWhich] = useState<Which>("shared");
  const KEY = ["admin", "slots", which];
  const q = useQuery<Slot[]>({ queryKey: KEY, queryFn: () => api(which === "bakery" ? "/admin/slots?vertical=bakery" : "/admin/slots") });
  const offered = useQuery<Offered[]>({ queryKey: ["admin", "slots", "offered", which], queryFn: () => api(which === "bakery" ? "/orders/slots?vertical=bakery" : "/orders/slots") });
  const set = (rows: Slot[]) => {
    qc.setQueryData(KEY, rows);
    void qc.invalidateQueries({ queryKey: ["admin", "slots", "offered"] });
  };
  // Bakery: one window for every hour of the day's delivery, in one go.
  const hourly = useMutation({ mutationFn: () => api<Slot[]>("/admin/slots/hourly", { method: "POST", body: { vertical: "bakery", fromHour: 9, toHour: 21 } }), onSuccess: set });
  const [adding, setAdding] = useState<Draft | null>(null);
  // The slot just added: scrolled to and lit for a moment, so the admin sees where it landed.
  const [fresh, setFresh] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (d: Draft) => api<Slot[]>("/admin/slots", { method: "POST", body: body(d, which) }),
    onSuccess: (rows) => {
      const had = new Set((q.data ?? []).map((s) => s.id));
      set(rows);
      setAdding(null);
      setFresh(rows.find((s) => !had.has(s.id))?.id ?? null);
    },
  });
  useEffect(() => {
    if (!fresh) return;
    document.getElementById(`slot-${fresh}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    const t = setTimeout(() => setFresh(null), 3000);
    return () => clearTimeout(t);
  }, [fresh]);
  // Always by time of day: earliest slot first.
  const rows = [...(q.data ?? [])].sort((a, b) => a.startHour - b.startHour || a.endHour - b.endHour);
  const nextFree = () => {
    const last = rows.reduce((m, s) => Math.max(m, s.endHour), 6);
    return Math.min(last, 23);
  };

  return (
    <div className="pb-6">
      <PageHeader
        title="Delivery slots"
        sub={
          which === "bakery"
            ? "Bakery has its own delivery times, one hour each, in Indian time. Customers pick one up to 15 days ahead (30 for large and bulk orders); a cake's preparation time, the notice a large order needs and the selling hours of hot snacks decide which of them a basket can pick. A limit stops new bakery orders once a slot has that many; leave it empty for no limit."
            : "The delivery times customers pick at checkout, in Indian time. Customers see today's and tomorrow's slots until the Remind shop minutes before the slot ends; a slot with no orders yet for meat (or grocery) stays open for it until the Send rider minutes before the end. A limit stops new orders once a slot has that many; leave it empty for no limit. For grocery, one rider takes all of a shop's orders for a slot: the shop is reminded to finish packing, then the rider is sent."
        }
        actions={
          <Btn kind="primary" onClick={() => setAdding({ startHour: nextFree(), endHour: Math.min(nextFree() + 1, 24), isActive: true, meatLimit: "", groceryLimit: "", remindMin: "45", releaseMin: "30", orderLimit: "" })}>
            <IconPlus size={14} /> Add slot
          </Btn>
        }
      />
      <div className="space-y-3 px-4 pt-4 md:px-6">
        <Segments value={which} onChange={(w) => (setWhich(w), setAdding(null))} items={SETS} />
        <ErrorBox error={q.error ?? hourly.error} />
        {rows.map((s) => (
          <div key={s.id} id={`slot-${s.id}`} className={`rounded-2xl transition-shadow duration-500 ${fresh === s.id ? "ring-2 ring-primary" : ""}`}>
            <ExistingSlot s={s} which={which} onRows={set} />
          </div>
        ))}
        {!q.isLoading && !rows.length && !adding && which === "shared" && <Empty>No slots. Customers can't place orders until you add one.</Empty>}
        {!q.isLoading && which === "bakery" && rows.length < 12 && (
          <section className="card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <div className="card-title">{rows.length ? "Fill the day with hourly slots" : "No bakery slots yet"}</div>
              <div className="card-sub">Adds a one-hour slot for every hour from 9 AM to 9 PM. Hours that already have a slot are left as they are.</div>
            </div>
            <Btn kind={rows.length ? "ghost" : "primary"} busy={hourly.isPending} onClick={() => hourly.mutate()}>
              Add hourly slots, 9 AM to 9 PM
            </Btn>
          </section>
        )}

        <section className="card p-4">
          <div className="card-title">What customers see right now</div>
          <div className="card-sub">{which === "bakery" ? "Bakery slots a customer can still pick for ready items, before any limit. A cake shows fewer: its preparation time comes off." : "Slots customers can still pick, before any limit."}</div>
          {(["today", "tomorrow"] as const).map((day) => {
            const list = (offered.data ?? []).filter((o) => o.day === day);
            return (
              <div key={day} className="mt-3">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-muted">{day === "today" ? "Today" : "Tomorrow"}</div>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {list.length ? list.map((o) => <span key={o.startsAt} className="rounded-full border border-line bg-surface-2 px-3 py-1 text-[12.5px] font-bold">{o.label}</span>) : <span className="text-[12.5px] text-muted">None left</span>}
                </div>
              </div>
            );
          })}
        </section>
      </div>
      {adding && (
        <Modal title="New delivery slot" sub="It takes its place in the list by time of day." onClose={() => !add.isPending && (setAdding(null), add.reset())} pad>
          <SlotRow bare which={which} draft={adding} onDraft={setAdding} title={`${h12(adding.startHour)} – ${adding.endHour === 24 ? "12 AM" : h12(adding.endHour)}`} busy={add.isPending} error={add.error} onSave={() => add.mutate(adding)} onCancel={() => (setAdding(null), add.reset())} />
        </Modal>
      )}
    </div>
  );
}

function ExistingSlot({ s, which, onRows }: { s: Slot; which: Which; onRows: (rows: Slot[]) => void }) {
  const [d, setD] = useState<Draft>(() => toDraft(s));
  useEffect(() => setD(toDraft(s)), [s]);
  const dirty = JSON.stringify(d) !== JSON.stringify(toDraft(s));
  const save = useMutation({ mutationFn: () => api<Slot[]>(`/admin/slots/${s.id}`, { method: "PATCH", body: body(d, which) }), onSuccess: onRows });
  const remove = useMutation({ mutationFn: () => api<Slot[]>(`/admin/slots/${s.id}`, { method: "DELETE" }), onSuccess: onRows });
  return (
    <SlotRow
      which={which}
      draft={d}
      onDraft={setD}
      title={`${h12(s.startHour)} – ${h12(s.endHour)}`}
      booked={s}
      busy={save.isPending}
      error={save.error ?? remove.error}
      onSave={dirty ? () => save.mutate() : undefined}
      onCancel={dirty ? () => setD(toDraft(s)) : undefined}
      onDelete={async () => (await ask({ title: `Delete the ${h12(s.startHour)} – ${h12(s.endHour)} slot?`, body: "Orders already booked in it keep their time.", yes: "Delete slot", danger: true })) && remove.mutate()}
    />
  );
}

function SlotRow({
  draft: d,
  onDraft,
  title,
  booked,
  busy,
  error,
  onSave,
  onCancel,
  onDelete,
  bare,
  which,
}: {
  which: Which;
  draft: Draft;
  onDraft: (d: Draft) => void;
  title: string;
  booked?: Slot;
  busy: boolean;
  error: unknown;
  onSave?: () => void;
  onCancel?: () => void;
  onDelete?: () => void;
  /** Inside a modal: no card around it. */
  bare?: boolean;
}) {
  const bad = d.endHour <= d.startHour;
  const badTimes = Number(d.releaseMin || 0) > Number(d.remindMin || 0) || Number(d.remindMin || 0) > 240;
  const use = (b: Booked | undefined, k: "meat" | "grocery", limit: string) => `${b?.[k] ?? 0}${limit === "" ? "" : ` / ${limit}`}`;
  return (
    <section className={bare ? "" : `card p-4 ${d.isActive ? "" : "opacity-70"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="text-[16px] font-extrabold">{title}</div>
          {d.isActive ? <Chip tone="ok">On</Chip> : <Chip>Off</Chip>}
        </div>
        <div className="flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-2 text-[12.5px] font-bold">
            <input type="checkbox" className="h-4 w-4 accent-[#E4461F]" checked={d.isActive} onChange={(e) => onDraft({ ...d, isActive: e.target.checked })} />
            Customers can pick it
          </label>
          {onDelete && (
            <button type="button" title="Delete this slot" aria-label={`Delete ${title}`} onClick={onDelete} className="flex h-8 w-8 items-center justify-center rounded-lg border border-line text-muted hover:border-bad/40 hover:text-bad">
              <IconX size={14} />
            </button>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="w-32 text-[11px] font-extrabold uppercase tracking-wide text-muted">
          From
          <Select className="mt-1 normal-case tracking-normal text-ink" label="From" value={String(d.startHour)} onChange={(v) => onDraft({ ...d, startHour: Number(v) })} options={HOURS.slice(0, 24).map((h) => ({ value: String(h), label: h12(h) }))} />
        </div>
        <div className="w-40 text-[11px] font-extrabold uppercase tracking-wide text-muted">
          To
          <Select className="mt-1 normal-case tracking-normal text-ink" label="To" value={String(d.endHour)} onChange={(v) => onDraft({ ...d, endHour: Number(v) })} options={HOURS.slice(1).map((h) => ({ value: String(h), label: h === 24 ? "12 AM (midnight)" : h12(h) }))} />
        </div>
        {which === "bakery" ? (
          <label className="w-36 text-[11px] font-extrabold uppercase tracking-wide text-muted">
            Bakery orders, max
            <input inputMode="numeric" className={`${inputCls} mt-1 text-right font-bold`} placeholder="no limit" value={d.orderLimit} onChange={(e) => onDraft({ ...d, orderLimit: e.target.value.replace(/\D/g, "") })} />
          </label>
        ) : (
          <>
            <label className="w-36 text-[11px] font-extrabold uppercase tracking-wide text-muted">
              Meat orders, max
              <input inputMode="numeric" className={`${inputCls} mt-1 text-right font-bold`} placeholder="no limit" value={d.meatLimit} onChange={(e) => onDraft({ ...d, meatLimit: e.target.value.replace(/\D/g, "") })} />
            </label>
            <label className="w-36 text-[11px] font-extrabold uppercase tracking-wide text-muted">
              Grocery orders, max
              <input inputMode="numeric" className={`${inputCls} mt-1 text-right font-bold`} placeholder="no limit" value={d.groceryLimit} onChange={(e) => onDraft({ ...d, groceryLimit: e.target.value.replace(/\D/g, "") })} />
            </label>
          </>
        )}
        <label className="w-40 text-[11px] font-extrabold uppercase tracking-wide text-muted">
          Remind shop, min before
          <input inputMode="numeric" className={`${inputCls} mt-1 text-right font-bold`} value={d.remindMin} onChange={(e) => onDraft({ ...d, remindMin: e.target.value.replace(/\D/g, "") })} />
        </label>
        <label className="w-40 text-[11px] font-extrabold uppercase tracking-wide text-muted">
          Send rider, min before
          <input inputMode="numeric" className={`${inputCls} mt-1 text-right font-bold`} value={d.releaseMin} onChange={(e) => onDraft({ ...d, releaseMin: e.target.value.replace(/\D/g, "") })} />
        </label>
        <p className="w-full text-[11.5px] text-muted">
          {which === "bakery" ? (
            <>Both count before the slot <b className="text-ink">ends</b>: a slot with bakery orders can be picked until "Remind shop", an empty one until "Send rider".</>
          ) : (
            <>Meat and grocery: both count before the slot <b className="text-ink">ends</b>. The shop gets the order 15 min before the slot starts, is reminded from "Remind shop" and must pack by "Send rider".</>
          )}
        </p>
        {booked && which === "bakery" && (
          <div className="text-[12px] text-muted">
            <div>
              Today: <b className="text-ink">{booked.today.bakery ?? 0}{d.orderLimit === "" ? "" : ` / ${d.orderLimit}`} orders</b>
            </div>
            <div>
              Tomorrow: <b className="text-ink">{booked.tomorrow.bakery ?? 0}{d.orderLimit === "" ? "" : ` / ${d.orderLimit}`} orders</b>
            </div>
          </div>
        )}
        {booked && which !== "bakery" && (
          <div className="text-[12px] text-muted">
            <div>
              Today: <b className="text-ink">meat {use(booked.today, "meat", d.meatLimit)}</b> · <b className="text-ink">grocery {use(booked.today, "grocery", d.groceryLimit)}</b>
            </div>
            <div>
              Tomorrow: <b className="text-ink">meat {use(booked.tomorrow, "meat", d.meatLimit)}</b> · <b className="text-ink">grocery {use(booked.tomorrow, "grocery", d.groceryLimit)}</b>
            </div>
          </div>
        )}
        <div className={`ml-auto flex items-center gap-2 ${bare ? "w-full justify-end pt-2" : ""}`}>
          {onCancel && <Btn onClick={onCancel} disabled={busy}>Cancel</Btn>}
          {onSave && (
            <Btn kind="primary" onClick={onSave} busy={busy} disabled={bad || badTimes}>
              {bare ? "Add slot" : "Save"}
            </Btn>
          )}
        </div>
      </div>
      {bad && <div className="mt-2 text-[12px] font-bold text-bad">The slot must end after it starts.</div>}
      {badTimes && <div className="mt-2 text-[12px] font-bold text-bad">The reminder must come before the rider is sent, and at most 240 minutes before the slot.</div>}
      <div className="mt-2">
        <ErrorBox error={error} />
      </div>
    </section>
  );
}
