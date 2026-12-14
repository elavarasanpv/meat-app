import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { Btn, Chip, Empty, ErrorBox, Field, Modal, Segments, inputCls, inr, when, type Tone } from "../ui/kit";
import { Check } from "../ui/pickers";

/**
 * Custom cakes. A customer shows a bakery a picture of the cake they want;
 * the bakery replies with its price, the advance it wants and when it can
 * deliver; the customer agrees and pays the advance straight to the bakery's
 * UPI, attaching the screenshot; the bakery says the money has arrived, and
 * only then is there an order. This tab shows every request and where it
 * stands, lets support close one, and holds each bakery's switch and UPI ID.
 */

export const CAKES = ["admin", "cake"] as const;

type Window = { startsAt: string; endsAt: string };
type State = "sent" | "quoted" | "accepted" | "paid" | "confirmed" | "declined" | "cancelled" | "expired";
type Card = {
  id: string; displayId: string; status: State; flavour: string; weightKg: number; eggChoice: string | null; photo: string | null;
  need: Window; deliver: Window | null; price: number | null; advance: number | null; rounds: number; orderId: string | null;
  createdAt: string; updatedAt: string; shopName: string; customerName: string;
};
type Bakery = { id: string; name: string; isActive: boolean; customCakes: boolean; upiId: string | null; upiName: string | null; noticeHours: number; replyHours: number };
type Event = { id: number; actor: string; kind: string; note: string | null; data: Record<string, unknown> | null; created_at: string };
type Detail = Card & {
  shape: string | null; cakeMessage: string | null; note: string | null; photos: string[]; deliveryFee: number | null; total: number | null; balance: number | null;
  shopNote: string | null; changeNote: string | null; replyBy: string | null; advanceProof: string | null; advanceSentAt: string | null; advanceProblem: string | null; closedReason: string | null;
  shop: { id: string; name: string; upiId: string | null; upiName: string | null };
  customer: { name: string; phone: string | null };
  address: { pincode: string | null; text: string | null; landmark: string | null };
  order: { id: string; displayId: string; status: string } | null;
  events: Event[];
};

const STATE: Record<State, { label: string; tone: Tone; next: string }> = {
  sent: { label: "Waiting for the bakery", tone: "warn", next: "The bakery has to reply with its price." },
  quoted: { label: "Bakery replied", tone: "info", next: "The customer has to agree, ask for a change or cancel." },
  accepted: { label: "Customer paying advance", tone: "info", next: "The customer has to pay the advance and attach the screenshot." },
  paid: { label: "Screenshot sent", tone: "warn", next: "The bakery has to check its UPI app and confirm." },
  confirmed: { label: "Order placed", tone: "ok", next: "It is a normal bakery order now." },
  declined: { label: "Bakery declined", tone: "mute", next: "" },
  cancelled: { label: "Cancelled", tone: "mute", next: "" },
  expired: { label: "Closed by the app", tone: "mute", next: "" },
};
const EVENT: Record<string, string> = {
  sent: "Customer sent the request", quoted: "Bakery replied", change: "Customer asked for a change", accepted: "Customer agreed",
  advance_sent: "Customer sent the payment screenshot", advance_ok: "Advance confirmed, order placed", advance_missing: "Bakery could not find the payment",
  declined: "Bakery declined", cancelled: "Cancelled", expired: "Closed by the app",
  reminder: "App reminded the bakery to check the payment",
};
const day = (w: Window) =>
  `${new Date(w.startsAt).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}, ${new Date(w.startsAt).toLocaleTimeString("en-IN", { hour: "numeric", hour12: true, timeZone: "Asia/Kolkata" })} to ${new Date(w.endsAt).toLocaleTimeString("en-IN", { hour: "numeric", hour12: true, timeZone: "Asia/Kolkata" })}`;

export function CakesTab() {
  const [filter, setFilter] = useState<"open" | "confirmed" | "all">("open");
  const list = useQuery({
    queryKey: [...CAKES, "list", filter],
    queryFn: () => api<{ requests: Card[]; bakeries: Bakery[] }>(`/admin/cake/requests${filter === "all" ? "" : `?status=${filter}`}`),
    refetchInterval: 30_000,
  });
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Bakery | null>(null);
  const rows = list.data?.requests ?? [];
  const bakeries = list.data?.bakeries ?? [];

  return (
    <div className="grid gap-4">
      <section className="card">
        <div className="card-title">Bakeries that take custom cakes</div>
        <div className="card-sub mb-3">
          A bakery needs its own UPI ID here: the customer pays the advance straight to it, and the app only keeps the screenshot. Switched off, customers near that bakery are not offered custom cakes.
        </div>
        <ErrorBox error={list.error} />
        {list.data && !bakeries.length && <Empty>No bakery shops yet.</Empty>}
        <div className="grid gap-2 lg:grid-cols-2">
          {bakeries.map((b) => (
            <div key={b.id} className="flex items-center gap-3 rounded-2xl border border-line p-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-[14px] font-extrabold">
                  {b.name}
                  {b.customCakes ? <Chip tone="ok">Taking custom cakes</Chip> : <Chip>Off</Chip>}
                  {!b.isActive && <Chip tone="bad">Shop not active</Chip>}
                </div>
                <div className="mt-0.5 text-[12px] text-muted">
                  {b.upiId ? <>UPI <span className="font-bold text-ink">{b.upiId}</span>{b.upiName ? ` (${b.upiName})` : ""}</> : "No UPI ID yet"} · needs {b.noticeHours} h notice · unanswered requests close after {b.replyHours} h
                </div>
              </div>
              <Btn onClick={() => setEditing(b)}>Change</Btn>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="card-title">Custom cake requests</div>
            <div className="card-sub">Open: still between the customer and the bakery. A request becomes an order only when the bakery confirms the advance.</div>
          </div>
          <Segments value={filter} onChange={setFilter} items={[{ id: "open", label: "Open" }, { id: "confirmed", label: "Became orders" }, { id: "all", label: "All" }]} />
        </div>
        {list.data && !rows.length && <Empty>{filter === "open" ? "No open requests." : "Nothing here yet."}</Empty>}
        <div className="grid gap-2 lg:grid-cols-2">
          {rows.map((r) => (
            <button key={r.id} onClick={() => setOpen(r.id)} className="flex items-start gap-3 rounded-2xl border border-line p-3 text-left transition hover:bg-surface-2">
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-surface-2">{r.photo && <img src={r.photo} alt="" className="h-full w-full object-cover" />}</div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[14px] font-extrabold">
                  <span className="truncate">{r.flavour} · {r.weightKg} kg</span>
                  <span className="ml-auto shrink-0 tabular-nums">{r.price != null ? inr(r.price) : ""}</span>
                </div>
                <div className="truncate text-[12px] text-muted">{r.displayId} · {r.customerName} → {r.shopName}</div>
                <div className="truncate text-[12px] text-muted">For {day(r.deliver ?? r.need)}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <Chip tone={STATE[r.status].tone}>{STATE[r.status].label}</Chip>
                  {r.rounds > 0 && <Chip>{r.rounds} change{r.rounds > 1 ? "s" : ""} asked</Chip>}
                  <span className="text-[11px] text-muted">updated {when(r.updatedAt)}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {open && <RequestBox id={open} onClose={() => setOpen(null)} />}
      {editing && <BakeryBox b={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 py-1 text-[13px]">
      <div className="w-36 shrink-0 text-muted">{k}</div>
      <div className="min-w-0 flex-1 font-bold">{children}</div>
    </div>
  );
}

function RequestBox({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...CAKES, "one", id], queryFn: () => api<Detail>(`/admin/cake/requests/${id}`) });
  const [closing, setClosing] = useState(false);
  const [note, setNote] = useState("");
  const close = useMutation({
    mutationFn: () => api(`/admin/cake/requests/${id}/close`, { method: "POST", body: { note: note.trim() } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: CAKES });
      setClosing(false);
    },
  });
  const r = q.data;
  const isOpen = r && ["sent", "quoted", "accepted", "paid"].includes(r.status);
  return (
    <Modal wide pad title={r ? `${r.displayId} · ${r.flavour}, ${r.weightKg} kg` : "Custom cake request"} sub={r ? `${r.customer.name} → ${r.shop.name}` : undefined} onClose={onClose} aside={r ? <Chip tone={STATE[r.status].tone}>{STATE[r.status].label}</Chip> : undefined}>
      <ErrorBox error={q.error ?? close.error} />
      {r && (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="grid content-start gap-3">
            {STATE[r.status].next && <div className="rounded-xl bg-surface-2 px-3 py-2 text-[12.5px]"><b>Next:</b> {STATE[r.status].next}</div>}
            {r.closedReason && <div className="rounded-xl bg-surface-2 px-3 py-2 text-[12.5px]"><b>Closed:</b> {r.closedReason === "no_reply" ? "the bakery did not reply in time" : r.closedReason === "too_late" ? "the delivery time came too near" : r.closedReason}</div>}
            <div className="flex gap-2">
              {r.photos.map((p) => (
                <a key={p} href={p} target="_blank" rel="noreferrer" className="block h-40 w-40 overflow-hidden rounded-xl bg-surface-2"><img src={p} alt="The design the customer wants" className="h-full w-full object-cover" /></a>
              ))}
            </div>
            <div>
              <Row k="Flavour">{r.flavour}</Row>
              <Row k="Weight">{r.weightKg} kg</Row>
              <Row k="Shape">{r.shape ?? "As in the picture"}</Row>
              <Row k="Egg">{r.eggChoice === "eggless" ? "Eggless" : "With egg"}</Row>
              {r.cakeMessage && <Row k="On the cake">“{r.cakeMessage}”</Row>}
              {r.note && <Row k="Customer's note">{r.note}</Row>}
              <Row k="Needed">{day(r.need)}</Row>
              <Row k="Customer">{r.customer.name}{r.customer.phone ? ` · ${r.customer.phone}` : ""}</Row>
              <Row k="Address">{[r.address.text, r.address.landmark, r.address.pincode].filter(Boolean).join(", ")}</Row>
            </div>
          </div>

          <div className="grid content-start gap-3">
            <div className="rounded-2xl border border-line p-3">
              <div className="mb-1 text-[13px] font-extrabold">The bakery's reply</div>
              {r.price == null ? (
                <div className="text-[12.5px] text-muted">No reply yet{r.replyBy ? `. The request closes by itself at ${when(r.replyBy)}.` : "."}</div>
              ) : (
                <>
                  <Row k="Cake price">{inr(r.price)}</Row>
                  <Row k="Delivery">{r.deliveryFee ? inr(r.deliveryFee) : "Free"}</Row>
                  <Row k="Total">{inr(r.total ?? 0)}</Row>
                  <Row k="Advance (to bakery's UPI)">{inr(r.advance ?? 0)}</Row>
                  <Row k="Rider collects">{inr(r.balance ?? 0)}</Row>
                  <Row k="Delivery time">{day(r.deliver ?? r.need)}{r.deliver ? " (not the time asked for)" : ""}</Row>
                  {r.shopNote && <Row k="Bakery's note">{r.shopNote}</Row>}
                  <Row k="Bakery's UPI">{r.shop.upiId ?? "—"}{r.shop.upiName ? ` (${r.shop.upiName})` : ""}</Row>
                </>
              )}
            </div>
            {r.advanceProof && (
              <div className="rounded-2xl border border-line p-3">
                <div className="mb-2 text-[13px] font-extrabold">Payment screenshot {r.advanceSentAt ? <span className="font-normal text-muted">· sent {when(r.advanceSentAt)}</span> : null}</div>
                <a href={r.advanceProof} target="_blank" rel="noreferrer" className="block h-56 w-36 overflow-hidden rounded-xl bg-surface-2"><img src={r.advanceProof} alt="Payment screenshot" className="h-full w-full object-cover" /></a>
                {r.advanceProblem && <div className="mt-2 text-[12.5px] font-bold text-warn">Bakery said: {r.advanceProblem}</div>}
              </div>
            )}
            {r.order && <div className="rounded-xl bg-ok-bg px-3 py-2 text-[12.5px] font-bold text-ok">Order {r.order.displayId} · {r.order.status}</div>}
            <div className="rounded-2xl border border-line p-3">
              <div className="mb-1 text-[13px] font-extrabold">What happened</div>
              <ul className="text-[12.5px]">
                {r.events.map((e) => (
                  <li key={e.id} className="border-b border-line/60 py-1.5 last:border-0">
                    <div className="font-bold">{EVENT[e.kind] ?? e.kind}{e.kind === "quoted" && e.data?.price ? ` · ${inr(Number(e.data.price))}, advance ${inr(Number(e.data.advance ?? 0))}` : ""}</div>
                    {e.note && <div className="text-muted">{e.note}</div>}
                    <div className="text-[11px] text-muted">{when(e.created_at)} · by {e.actor === "shop" ? "the bakery" : e.actor === "system" ? "the app" : e.actor}</div>
                  </li>
                ))}
              </ul>
            </div>
            {isOpen && !closing && (
              <div>
                <Btn kind="danger" onClick={() => setClosing(true)}>Close this request</Btn>
                <div className="mt-1 text-[11px] text-muted">For support: after sorting it out with the customer and the bakery. Both are told. The app never moves money: an advance already paid is returned by the bakery.</div>
              </div>
            )}
            {closing && (
              <div className="rounded-2xl border border-bad/40 p-3">
                <Field label="Why is it closed? (the customer and the bakery see this)">
                  <textarea className={inputCls} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
                </Field>
                <div className="mt-2 flex gap-2">
                  <Btn kind="danger" busy={close.isPending} disabled={note.trim().length < 3} onClick={() => close.mutate()}>Close the request</Btn>
                  <Btn onClick={() => setClosing(false)}>Keep it open</Btn>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function BakeryBox({ b, onClose }: { b: Bakery; onClose: () => void }) {
  const qc = useQueryClient();
  const [on, setOn] = useState(b.customCakes);
  const [upi, setUpi] = useState(b.upiId ?? "");
  const [name, setName] = useState(b.upiName ?? "");
  const [notice, setNotice] = useState(String(b.noticeHours));
  const [reply, setReply] = useState(String(b.replyHours));
  const save = useMutation({
    mutationFn: () =>
      api(`/admin/cake/bakeries/${b.id}`, {
        method: "PUT",
        body: { customCakes: on, upiId: upi.trim() || null, upiName: name.trim() || null, noticeHours: Math.min(240, Math.max(2, Number(notice) || 24)), replyHours: Math.min(168, Math.max(1, Number(reply) || 24)) },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: CAKES });
      onClose();
    },
  });
  return (
    <Modal pad title={`Custom cakes · ${b.name}`} sub="The bakery can change these in its own app too." onClose={onClose}>
      <div className="grid gap-3">
        <Check checked={on} onChange={setOn}>This bakery takes custom cake orders</Check>
        <Field label="The bakery's UPI ID" hint="The advance is paid here by the customer. For example name@okaxis">
          <input className={inputCls} value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="name@okaxis" autoCapitalize="none" />
        </Field>
        <Field label="Name shown on that UPI ID" hint="So the customer can check they are paying the right person.">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Notice needed (hours)" hint="How far ahead a custom cake must be asked for.">
            <input className={inputCls} inputMode="numeric" value={notice} onChange={(e) => setNotice(e.target.value.replace(/\D/g, ""))} />
          </Field>
          <Field label="Close if no reply after (hours)" hint="The customer is told the bakery is not ready, and to try later.">
            <input className={inputCls} inputMode="numeric" value={reply} onChange={(e) => setReply(e.target.value.replace(/\D/g, ""))} />
          </Field>
        </div>
        <ErrorBox error={save.error} />
        <div className="flex gap-2">
          <Btn kind="primary" busy={save.isPending} onClick={() => save.mutate()}>Save</Btn>
          <Btn onClick={onClose}>Cancel</Btn>
        </div>
      </div>
    </Modal>
  );
}
