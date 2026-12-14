import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { PageHeader } from "../shell/Shell";
import { IconPhone, IconSearch } from "../ui/icons";
import { Btn, Chip, Drawer, Empty, ErrorBox, Field, Section, Segments, StatusChip, STATUS, BAKERY_LABEL, inputCls, inr, when, clock, phone10 } from "../ui/kit";
import { ask } from "../ui/confirm";
import { Select } from "../ui/pickers";
import { SHOP_REGION_KM, TRIP_BUFFER_MIN, shopServes } from "@thanjozmart/shared";

type Row = {
  id: string;
  displayId: string;
  /** meat, grocery or bakery (older servers send nothing). */
  vertical?: string;
  status: string;
  payment: string;
  amount: number;
  createdAt: string;
  readyBy: string | null;
  late: boolean;
  noShop: boolean;
  /** A meat slot order kept back: when it goes to the shop. */
  sendAt?: string | null;
  quick?: boolean;
  /** Held for a meat price rise: the extra the customer is asked to pay. */
  priceAsk?: number | null;
  customer: string | null;
  customerPhone: string | null;
  pincode: string | null;
  shop: string | null;
  rider: string | null;
};
type PriceChange = { kind: "up" | "down" | "kept" | "kept_old"; lines: { id: string; name: string; unit: string; qty: number; from: number; to: number }[]; fromTotal: number; toTotal: number; deadline?: string };
type Trip = { bakery?: boolean; status: string; slot: string; callAt: string; rungAt: string | null; rings: number; rider: string | null; packed: number; waiting: number; orders: { id: string; displayId: string; status: string }[] };
type Detail = {
  id: string;
  displayId: string;
  vertical?: string;
  status: string;
  payment: string;
  paymentStatus: string;
  amount: number;
  /** Bakery: a custom cake. The advance was paid by the customer straight to the bakery's UPI. */
  cake?: { requestId: string; advance: number } | null;
  quick?: boolean;
  price?: { state: "advance" | "asked" | null; change: PriceChange | null };
  trip?: Trip | null;
  bill: { items: number; delivery: number | null; quickFee?: number; total: number; shopItems: number | null; appCharge: number | null; appChargeBasis: string | null; shopGets: number | null; priceGap?: number | null; appEarns?: number | null; discount?: number; shopCoupon?: number };
  cancelReason: string | null;
  createdAt: string;
  readyBy: string | null;
  sendAt?: string | null;
  customer: { name: string | null; phone: string | null };
  address: { address_text: string; landmark: string | null; pincode: string; lat: number | null; lng: number | null; receiver_name?: string | null; receiver_phone?: string | null } | null;
  shop: { id: string; name: string; owner: string | null; phone: string | null } | null;
  rider: { id: string; name: string | null; phone: string | null; vehicle: string | null } | null;
  items: { id: string; name: string; unit: string; qty: number; cut: string; size: string | null; unavailable: boolean; price: number; free?: boolean; wasPrice?: number | null; /** Bakery: flavour, egg choice, cake message. */ note?: string }[];
  timeline: { status: string; note: string | null; at: string; by: string | null }[];
  offers: { shop: string; offeredAt: string; respondedAt: string | null; outcome: string; reason: string | null }[];
  photos: { kind: string; at: string; url: string | null }[];
  can: { cancel: boolean; reassignShop: boolean; releaseRider: boolean; assignRider?: boolean };
};

const FILTERS = [
  { id: "active", label: "Active" },
  { id: "shop", label: "At shop" },
  { id: "delivery", label: "Delivery" },
  { id: "delivered", label: "Delivered" },
  { id: "problems", label: "Problems" },
  { id: "all", label: "All" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];
const PAY: Record<string, string> = { cod: "Cash", upi_on_delivery: "UPI at door", prepaid_upi: "Prepaid" };

export function Orders() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>((params.get("filter") as Filter) ?? "active");
  const [q, setQ] = useState(params.get("q") ?? "");
  const urlQ = params.get("q");
  const urlFilter = params.get("filter") as Filter | null;
  useEffect(() => {
    if (urlQ != null) setQ(urlQ);
    if (urlFilter) setFilter(urlFilter);
  }, [urlQ, urlFilter]);
  const openId = params.get("id");
  const list = useQuery<Row[]>({
    queryKey: ["admin", "orders", filter, q],
    queryFn: () => api(`/admin/orders?filter=${filter}&q=${encodeURIComponent(q)}`),
    refetchInterval: 20_000,
  });
  const open = (id: string | null) => {
    const p = new URLSearchParams(params);
    if (id) p.set("id", id);
    else p.delete("id");
    setParams(p, { replace: true });
  };

  return (
    <div className="pb-6">
      <PageHeader title="Orders" sub="Every order, live. Tap one to see its timeline, photos and actions." />
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4 md:px-6">
        <Segments value={filter} onChange={setFilter} items={FILTERS.map((f) => ({ ...f }))} />
        <label className="ml-auto flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-muted">
          <IconSearch size={14} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order ID, e.g. FC-1024" className="w-44 bg-transparent text-[12.5px] outline-none" />
        </label>
      </div>

      <div className="px-4 pt-3 md:px-6">
        <div className="card overflow-hidden p-0">
          <ErrorBox error={list.error} />
          <div className="hidden grid-cols-[1.1fr_1.3fr_1.2fr_1fr_1fr_.8fr] gap-3 border-b border-line bg-surface-2/60 px-4 py-2 text-[11px] font-extrabold uppercase tracking-wide text-muted md:grid">
            <span>Order</span>
            <span>Customer</span>
            <span>Shop / rider</span>
            <span>Status</span>
            <span>Placed</span>
            <span className="text-right">Amount</span>
          </div>
          {list.data?.map((o) => (
            <button key={o.id} onClick={() => open(o.id)} className="grid w-full grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 border-b border-line px-4 py-2.5 text-left text-[12.5px] last:border-0 hover:bg-surface-2/50 md:grid-cols-[1.1fr_1.3fr_1.2fr_1fr_1fr_.8fr] md:items-center">
              <span className="font-extrabold">
                {o.displayId}
                {o.noShop && <span className="ml-1.5 chip bg-primary text-white">No shop</span>}
                {o.quick && <span className="ml-1.5 chip bg-warn-bg text-warn">Quick</span>}
                {o.priceAsk != null && <span className="ml-1.5 chip bg-warn-bg text-warn">Price +{inr(o.priceAsk)} · waiting for customer</span>}
              </span>
              <span className="truncate text-muted md:text-ink">
                {o.customer ?? "Customer"} <span className="text-muted">· {o.pincode}</span>
              </span>
              <span className="hidden truncate md:block">
                {o.shop ?? <span className="text-muted">—</span>}
                {o.rider && <span className="text-muted"> · {o.rider}</span>}
              </span>
              <span>
                <StatusChip status={o.status} late={o.late} bakery={o.vertical === "bakery"} />
                {o.sendAt && <span className="mt-0.5 block text-[11px] text-muted">Goes to shop {when(o.sendAt)}</span>}
              </span>
              <span className="text-muted">{when(o.createdAt)}</span>
              <span className="text-right font-extrabold">{inr(o.amount)}</span>
            </button>
          ))}
          {list.data && !list.data.length && <Empty>No orders here.</Empty>}
          {list.isLoading && <Empty>Loading…</Empty>}
        </div>
      </div>
      {openId && <OrderDrawer id={openId} onClose={() => open(null)} />}
    </div>
  );
}

function OrderDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const d = useQuery<Detail>({ queryKey: ["admin", "order", id], queryFn: () => api(`/admin/orders/${id}`), refetchInterval: 15_000 });
  const shops = useQuery<{ id: string; name: string; storeType?: string; isOpen: boolean; isActive: boolean; lat?: number | null; lng?: number | null; pincodes: string[] }[]>({
    queryKey: ["admin", "shops"],
    queryFn: () => api("/admin/shops"),
    enabled: !!d.data?.can.reassignShop,
  });
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [pickShop, setPickShop] = useState("");
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["admin"] });
    setCancelling(false);
  };
  const cancel = useMutation({ mutationFn: () => api(`/admin/orders/${id}/cancel`, { method: "POST", body: { reason } }), onSuccess: done });
  const reassign = useMutation({ mutationFn: (dealerId?: string) => api(`/admin/orders/${id}/reassign-shop`, { method: "POST", body: dealerId ? { dealerId } : {} }), onSuccess: done });
  const release = useMutation({ mutationFn: () => api(`/admin/orders/${id}/release-rider`, { method: "POST" }), onSuccess: done });
  const o = d.data;

  return (
    <Drawer
      wide
      onClose={onClose}
      title={o ? <span className="flex items-center gap-2">{o.displayId} <StatusChip status={o.status} bakery={o.vertical === "bakery"} />{o.quick && <Chip tone="warn">Quick</Chip>}</span> : "Order"}
      sub={o ? `${when(o.createdAt)} · ${PAY[o.payment] ?? o.payment} · ${inr(o.amount)}` : undefined}
      footer={
        o && (o.can.cancel || o.can.releaseRider) ? (
          <>
            {o.can.releaseRider && (
              <Btn busy={release.isPending} onClick={async () => (await ask(
                    (o.trip?.orders.filter((x) => x.status === "RIDER_ASSIGNED").length ?? 0) > 1
                      ? { title: `Take all ${o.trip!.orders.filter((x) => x.status === "RIDER_ASSIGNED").length} orders of this trip off the rider?`, body: "The whole slot trip goes back on offer to nearby riders as one job.", yes: "Release trip" }
                      : { title: "Take this order off the rider?", body: "It goes back on offer to nearby riders.", yes: "Release rider" },
                  )) && release.mutate()}>
                Release rider
              </Btn>
            )}
            {o.can.cancel && !cancelling && (
              <Btn kind="danger" onClick={() => setCancelling(true)}>
                Cancel order
              </Btn>
            )}
          </>
        ) : undefined
      }
    >
      <ErrorBox error={d.error ?? cancel.error ?? reassign.error ?? release.error} />
      {!o ? (
        <Empty>Loading…</Empty>
      ) : (
        <div className="space-y-1">
          {cancelling && (
            <div className="mb-4 rounded-xl border border-bad/30 bg-tint/50 p-3">
              <Field label="Why is this order cancelled? The customer sees this.">
                <input autoFocus className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Shop closed early, customer asked, …" />
              </Field>
              <div className="mt-2 flex justify-end gap-2">
                <Btn onClick={() => setCancelling(false)}>Keep order</Btn>
                <Btn kind="danger" disabled={reason.trim().length < 3} busy={cancel.isPending} onClick={() => cancel.mutate()}>
                  Cancel order
                </Btn>
              </div>
            </div>
          )}
          {o.cancelReason && <div className="mb-3 rounded-lg bg-tint px-3 py-2 text-[12px] text-bad">Cancelled: {o.cancelReason}</div>}

          <div className="grid gap-3 md:grid-cols-2">
            <Person title="Customer" name={o.customer.name} phone={o.customer.phone}>
              {o.address?.receiver_phone && (
                <div className="mt-1 text-[12px] font-bold text-ink">
                  Deliver to: {o.address.receiver_name} · +{o.address.receiver_phone}
                </div>
              )}
              {o.address && (
                <div className="mt-1 text-[12px] text-muted">
                  {o.address.address_text}
                  {o.address.landmark ? `, near ${o.address.landmark}` : ""} · {o.address.pincode}
                  {o.address.lat != null && (
                    <a className="ml-1 font-bold text-primary" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${o.address.lat},${o.address.lng}`}>
                      Map ↗
                    </a>
                  )}
                </div>
              )}
            </Person>
            <div className="space-y-3">
              <Person title="Shop" name={o.shop?.name ?? null} phone={o.shop?.phone ?? null} empty="No shop yet" />
              <Person title="Rider" name={o.rider?.name ?? null} phone={o.rider?.phone ?? null} extra={o.rider?.vehicle ?? undefined} empty="No rider yet" />
            </div>
          </div>

          {o.price?.change && <PriceBox orderId={o.id} state={o.price.state} change={o.price.change} />}
          {o.trip && <TripBox trip={o.trip} orderId={o.id} />}
          {o.can.assignRider && <AssignRider orderId={o.id} trip={o.trip ?? null} onDone={done} />}

          {o.can.reassignShop && (
            <div className="mt-3 rounded-xl border border-line bg-surface p-3">
              <div className="text-[12px] font-bold">{o.sendAt ? "Send to a shop now" : o.vertical === "bakery" ? "Ask the bakery again, or give it to another bakery" : "Move to another shop"}</div>
              {o.vertical === "bakery" && (
                <div className="mt-0.5 text-[11.5px] text-muted">
                  The order was priced at {o.shop?.name ?? "its bakery"}. Give it to another bakery only after checking that bakery can make the same items at the same price.
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <div className="min-w-[220px] flex-1">
                  <Select
                    label="Shop to move the order to"
                    value={pickShop || "auto"}
                    onChange={(v) => setPickShop(v === "auto" ? "" : v)}
                    options={[
                      // A held order already has its shop (meat: kept for it; grocery: the customer's pick).
                      o.sendAt && o.shop
                        ? { value: "auto", label: o.shop.name, note: "Its shop, now" }
                        : o.vertical === "bakery"
                          ? { value: "auto", label: o.shop?.name ?? "Its bakery", note: "Ask again" }
                          : { value: "auto", label: "Next best shop", note: "Automatic" },
                      // Shops serving the address (pincode on their list, or within 5 km) come first.
                      ...(shops.data ?? [])
                        .filter((s) => s.isActive && s.id !== o.shop?.id && (o.vertical !== "bakery" || s.storeType === "bakery"))
                        .map((s) => ({ s, inArea: !o.address || shopServes({ lat: s.lat ?? null, lng: s.lng ?? null, pincodes: s.pincodes }, o.address, SHOP_REGION_KM) }))
                        .sort((a, b) => Number(b.inArea) - Number(a.inArea))
                        .map(({ s, inArea }) => ({
                          value: s.id,
                          label: s.name,
                          note: [s.isOpen ? "Open" : "Closed", inArea ? "" : "outside area"].filter(Boolean).join(" · "),
                        })),
                    ]}
                  />
                </div>
                <Btn kind="primary" busy={reassign.isPending} onClick={() => reassign.mutate(pickShop || undefined)}>
                  Offer
                </Btn>
              </div>
            </div>
          )}

          <Section title={`Items (${o.items.length})`}>
            <div className="divide-y divide-line rounded-xl border border-line bg-surface">
              {o.items.map((i) => (
                <div key={i.id} className={`flex items-center gap-2 px-3 py-2 text-[12.5px] ${i.unavailable ? "opacity-50 line-through" : ""}`}>
                  <span className="flex-1">
                    <span className="font-bold">{i.name}</span>{i.free && <span className="ml-1 rounded bg-ok-bg px-1 py-px text-[10px] font-extrabold text-ok">FREE</span>} <span className="text-muted">· {i.cut}{i.size && i.size !== i.cut ? ` · ${i.size}` : ""}</span>
                    {i.note && <span className="mt-0.5 block text-[11.5px] font-semibold text-primary no-underline">{i.note}</span>}
                  </span>
                  <span className="text-muted">
                    {i.qty} {i.unit === "piece" ? "pc" : i.unit} × {i.wasPrice != null && i.wasPrice > i.price && <s className="mr-1">{inr(i.wasPrice)}</s>}
                    {inr(i.price)}
                  </span>
                  <span className="w-16 text-right font-bold">{inr(i.qty * i.price)}</span>
                </div>
              ))}
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <div className="rounded-xl border border-line bg-surface px-3 py-2 text-[12.5px]">
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted">Customer pays</div>
                <BillRow label="Items" value={inr(o.bill.items)} />
                {o.bill.delivery != null && <BillRow label="Delivery" value={o.bill.delivery - (o.bill.quickFee ?? 0) > 0 ? inr(o.bill.delivery - (o.bill.quickFee ?? 0)) : "Free"} />}
                {!!o.bill.quickFee && <BillRow label="Quick delivery charge" value={inr(o.bill.quickFee)} />}
                {!!o.bill.discount && <BillRow label={o.bill.shopCoupon ? "Shop offer coupon" : "Discount"} value={`− ${inr(o.bill.discount)}`} />}
                <BillRow label="Total" value={inr(o.bill.total)} strong />
                {o.cake ? (
                  <>
                    <BillRow label="Custom cake: advance paid to the bakery's UPI" value={`− ${inr(o.cake.advance)}`} />
                    <BillRow label="Rider collects at the door" value={inr(Math.max(0, o.bill.total - o.cake.advance))} strong />
                    <a href="/bakery?tab=cakes" className="mt-1 block text-[11.5px] font-bold text-primary">See the request, the design and the payment screenshot (Bakery › Custom cakes)</a>
                  </>
                ) : null}
              </div>
              {o.bill.shopItems != null && (
                <div className="rounded-xl border border-line bg-surface px-3 py-2 text-[12.5px]">
                  <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted">Shop gets</div>
                  <BillRow label="Items at shop price" value={inr(o.bill.shopItems)} />
                  <BillRow
                    label={`App charge${o.bill.appChargeBasis ? ` (${o.bill.appChargeBasis})` : ""}`}
                    value={o.bill.appCharge == null ? (["PLACED", "DEALER_ASSIGNED"].includes(o.status) ? "set on accept" : "—") : o.bill.appCharge > 0 ? `− ${inr(o.bill.appCharge)}` : inr(0)}
                  />
                  {!!o.bill.shopCoupon && <BillRow label="Its offer coupon" value={`− ${inr(o.bill.shopCoupon)}`} />}
                  <BillRow label="Shop gets" value={inr(o.bill.shopGets ?? 0)} strong />
                  {o.cake ? (
                    <>
                      <BillRow label="Already with the shop (advance to its UPI)" value={`− ${inr(o.cake.advance)}`} />
                      <BillRow label="Still to give the shop" value={inr(Math.max(0, (o.bill.shopGets ?? 0) - o.cake.advance))} strong />
                    </>
                  ) : null}
                </div>
              )}
              {o.bill.appEarns != null && (
                <div className="rounded-xl border border-line bg-[#E8E5FA] px-3 py-2 text-[12.5px] sm:col-span-2">
                  <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted">Thanjoz Mart earns on this order</div>
                  <BillRow label="Price difference (customer price − shop price)" value={inr(o.bill.priceGap ?? 0)} />
                  <BillRow
                    label={`App charge from the shop${o.bill.appChargeBasis ? ` (${o.bill.appChargeBasis} per order rule)` : ""}`}
                    value={o.bill.appCharge == null ? (["PLACED", "DEALER_ASSIGNED"].includes(o.status) ? "set on accept" : "none") : inr(o.bill.appCharge)}
                  />
                  <BillRow label="Total earned (delivery fee not counted)" value={inr(o.bill.appEarns)} strong />
                </div>
              )}
            </div>
          </Section>

          {o.photos.some((p) => p.url) && (
            <Section title="Photos">
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {o.photos.map((p, i) =>
                  p.url ? (
                    <a key={i} href={p.url} target="_blank" rel="noreferrer" className="group relative overflow-hidden rounded-lg border border-line">
                      <img src={p.url} alt={p.kind} className="aspect-square w-full object-cover" />
                      <span className="absolute inset-x-0 bottom-0 bg-ink/60 px-1.5 py-0.5 text-[10px] font-bold text-white">{p.kind}</span>
                    </a>
                  ) : null,
                )}
              </div>
            </Section>
          )}

          <Section title="Timeline">
            <ol className="relative ml-2 border-l-2 border-line pl-4">
              {o.timeline.map((t, i) => (
                <li key={i} className="mb-2.5 text-[12.5px]">
                  <span className="absolute -left-[5px] mt-1.5 h-2 w-2 rounded-full bg-primary" />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold">{(o.vertical === "bakery" && BAKERY_LABEL[t.status]) || (STATUS[t.status]?.label ?? t.status)}</span>
                    <span className="text-muted">{clock(t.at)}</span>
                    {t.by && <span className="text-muted">· {t.by}</span>}
                  </div>
                  {t.note && <div className="text-[11.5px] text-muted">{t.note}</div>}
                </li>
              ))}
            </ol>
            {o.sendAt && <div className="text-[11.5px] text-muted">Kept for its slot, so the shop cuts or packs it fresh and does not mislay it. Goes to the shop {when(o.sendAt)}. Use "Send to a shop now" above to send it early.</div>}
            {o.readyBy && <div className="text-[11.5px] text-muted">{o.vertical === "bakery" ? `Bakery to have it ready by ${when(o.readyBy)}.` : `Shop to pack it by ${clock(o.readyBy)}.`}</div>}
          </Section>

          {o.offers.length > 0 && (
            <Section title="Shop offers">
              <div className="space-y-1">
                {o.offers.map((a, i) => (
                  <div key={i} className="flex items-center gap-2 text-[12px]">
                    <span className="flex-1 font-bold">{a.shop}</span>
                    <span className="text-muted">{clock(a.offeredAt)}</span>
                    <Chip tone={a.outcome === "accepted" ? "ok" : a.outcome === "pending" ? "warn" : "bad"}>{a.outcome}</Chip>
                    {a.reason && <span className="text-muted">{a.reason}</span>}
                  </div>
                ))}
              </div>
            </Section>
          )}
        </div>
      )}
    </Drawer>
  );
}

function Person({ title, name, phone, extra, empty, children }: { title: string; name: string | null; phone: string | null; extra?: string; empty?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <div className="text-[10.5px] font-extrabold uppercase tracking-wide text-muted">{title}</div>
      {name || phone ? (
        <div className="mt-0.5 flex items-center gap-2">
          <span className="flex-1 truncate text-[13px] font-bold">
            {name ?? "—"} {extra && <span className="font-normal text-muted">· {extra}</span>}
          </span>
          {phone && (
            <a href={`tel:+91${phone10(phone)}`} className="flex items-center gap-1 rounded-md bg-ok-bg px-2 py-0.5 text-[11.5px] font-bold text-ok">
              <IconPhone size={12} /> {phone10(phone)}
            </a>
          )}
        </div>
      ) : (
        <div className="mt-0.5 text-[12.5px] text-muted">{empty ?? "—"}</div>
      )}
      {children}
    </div>
  );
}

function BillRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 py-0.5 ${strong ? "mt-1 border-t border-line pt-1.5 font-extrabold" : ""}`}>
      <span className={strong ? "" : "text-muted"}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

type RiderOption = { id: string; name: string; phone: string | null; vehicle: string | null; zone: string | null; inArea: boolean; online: boolean; load: number; full: boolean; km: number | null; seenAt: string | null; skipped: boolean };

/** The slot trip this order rides in: the slot, its orders, and where it stands with riders. */
/** A meat order for a later day whose price changed: what changed, and (while the customer decides) Keep old price. */
function PriceBox({ orderId, state, change }: { orderId: string; state: "advance" | "asked" | null; change: PriceChange }) {
  const qc = useQueryClient();
  const keepOld = useMutation({ mutationFn: () => api(`/admin/orders/${orderId}/keep-old-price`, { method: "POST" }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["admin"] }) });
  const waiting = state === "asked" && change.kind === "up";
  const head =
    waiting ? `Price went up: waiting for the customer${change.deadline ? ` until ${clock(change.deadline)}` : ""}`
    : change.kind === "down" ? "Price went down: the lower price applied"
    : change.kind === "kept" ? "Price went up: the customer kept the order"
    : change.kind === "kept_old" ? "Price went up: kept at the old price"
    : "Price changed";
  return (
    <div className={`mt-3 rounded-xl border p-3 ${waiting ? "border-warn/40 bg-warn-bg/40" : "border-line bg-surface"}`}>
      <div className="text-[12.5px] font-extrabold">{head}</div>
      <div className="mt-1.5 space-y-0.5 text-[12px]">
        {change.lines.map((l) => (
          <div key={l.id} className="flex justify-between gap-3">
            <span>{l.name} · {l.qty} {l.unit === "piece" ? "pc" : "kg"}</span>
            <span className="tabular-nums"><span className="text-muted line-through">{inr(l.from)}</span> {inr(l.to)}</span>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t border-line pt-1 font-bold">
          <span>Total</span>
          <span className="tabular-nums"><span className="text-muted line-through">{inr(change.fromTotal)}</span> {inr(change.toTotal)}</span>
        </div>
      </div>
      {waiting && (
        <div className="mt-2 flex items-center justify-between gap-3">
          <span className="text-[11.5px] text-muted">Not sent to the shop until the customer answers. No answer: cancelled.</span>
          <Btn busy={keepOld.isPending} onClick={async () => (await ask({ title: `Keep this order at ${inr(change.fromTotal)}?`, body: "The customer pays the old price and gets a message. The order then goes to the shop as usual.", yes: "Keep old price" })) && keepOld.mutate()}>
            Keep old price
          </Btn>
        </div>
      )}
      <ErrorBox error={keepOld.error} />
    </div>
  );
}

function TripBox({ trip, orderId }: { trip: Trip; orderId: string }) {
  const n = trip.orders.length;
  const line =
    trip.status === "open" && trip.bakery
      ? trip.packed < n
        ? `The bakery is still making ${n - trip.packed} of ${n}. Riders are called at ${when(trip.callAt)} (15 minutes before the delivery time) for the ones that are ready; one still being made holds them back 10 minutes at most, then follows on its own.`
        : `All ready and waiting at the bakery. Riders are called at ${when(trip.callAt)}, 15 minutes before the delivery time.`
      : trip.status === "open"
      ? trip.packed < n
        ? `The shop is still packing. Riders are called when all ${n} are packed (an order far slower than usual is left to go on its own), or at ${clock(trip.callAt)} with the packed ones.`
        : `All packed. Riders are called if no more orders join within ${TRIP_BUFFER_MIN} min, or at ${clock(trip.callAt)} at the latest.`
      : trip.status === "released"
        ? `Riders called ${trip.rings} time${trip.rings === 1 ? "" : "s"}${trip.rungAt ? `, last ${clock(trip.rungAt)}` : ""}. Nobody has accepted yet.`
        : trip.rider
          ? `One rider has the whole trip: ${trip.rider}.`
          : trip.waiting
            ? "Back with the riders: nobody has it now."
            : "This trip has gone out.";
  return (
    <div className="mt-3 rounded-xl border border-line bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-extrabold">{trip.bakery ? "Delivery trip" : "Slot trip"} · {trip.slot}</span>
        <Chip tone={trip.packed === n ? "ok" : "warn"}>
          {trip.bakery ? "Ready" : "Packed"} {trip.packed}/{n}
        </Chip>
      </div>
      <div className="mt-0.5 text-[11.5px] text-muted">{line}</div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {trip.orders.map((x) => (
          <span key={x.id} className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11.5px] font-bold ${x.id === orderId ? "border-primary/50 bg-primary/5" : "border-line"}`}>
            {x.displayId} <StatusChip status={x.status} bakery={trip.bakery} />
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * A packed order nobody took: ring the riders again, or give it to one rider.
 * Riders of the order's area come first, then online ones, then the nearest.
 * An order of a slot trip goes with every packed order of that trip; while the
 * trip still waits for its slot this is a quiet "send now", not an alarm.
 */
function AssignRider({ orderId, trip, onDone }: { orderId: string; trip: Trip | null; onDone: () => void }) {
  const q = useQuery<{ rings: number; rungAt: string | null; riders: RiderOption[] }>({ queryKey: ["admin", "order-riders", orderId], queryFn: () => api(`/admin/orders/${orderId}/riders`), refetchInterval: 20_000 });
  const assign = useMutation({ mutationFn: (riderId: string) => api(`/admin/orders/${orderId}/assign-rider`, { method: "POST", body: { riderId } }), onSuccess: onDone });
  const ring = useMutation({ mutationFn: () => api(`/admin/orders/${orderId}/ring-riders`, { method: "POST" }), onSuccess: () => void q.refetch() });
  const [open, setOpen] = useState(false);
  const d = q.data;
  // the trip is still with the shop or with riders: the packed orders move together
  const live = trip && (trip.status === "open" || trip.status === "released") ? trip : null;
  const held = live?.status === "open";
  const n = live ? live.waiting : 1;
  const left = live ? live.orders.length - live.packed : 0;
  const what = n > 1 ? `all ${n} packed orders of this trip` : "the order";
  const pick = async (r: RiderOption) => {
    const warn = [!r.online && `${r.name} is offline`, r.full && `${r.name} already has ${r.load} order${r.load === 1 ? "" : "s"}`, r.skipped && `${r.name} skipped this order`].filter(Boolean).join(", ");
    const note = [warn && `${warn}.`, held && "The trip leaves now, before its slot time.", held && left > 0 && `${left} order${left === 1 ? " is" : "s are"} not packed yet and will go separately.`].filter(Boolean).join(" ");
    if ((note || n > 1) && !(await ask({ title: `Give ${what} to ${r.name}${warn ? " anyway" : ""}?`, body: note || "One rider takes the whole trip.", yes: warn ? "Assign anyway" : "Assign" }))) return;
    assign.mutate(r.id);
  };
  if (held && !open)
    return (
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2">
        <span className="text-[11.5px] text-muted">Nothing to do: this order is packed and waiting for its slot trip.</span>
        <Btn onClick={() => setOpen(true)}>Send {n > 1 ? `the ${n} packed orders` : "it"} now</Btn>
      </div>
    );
  return (
    <div className={`mt-3 rounded-xl border-2 p-3 ${held ? "border-line bg-surface" : "border-primary/40 bg-primary/5"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-[13px] font-extrabold">{held ? `Send ${n > 1 ? `the ${n} packed orders` : "this order"} now: pick a rider` : n > 1 ? `No rider yet for this trip of ${n}: assign one` : "No rider yet: assign one"}</div>
          <div className="text-[11.5px] text-muted">
            {held
              ? "The rider you pick gets the trip at once, without waiting for the slot."
              : d
                ? d.rings
                  ? `Riders rung ${d.rings} time${d.rings === 1 ? "" : "s"}${d.rungAt ? `, last ${clock(d.rungAt)}` : ""}. It rings again every 5 minutes.`
                  : "Riders have not been rung yet."
                : "Loading riders…"}
          </div>
        </div>
        {held ? (
          <Btn onClick={() => setOpen(false)}>Keep waiting</Btn>
        ) : (
          <Btn busy={ring.isPending} onClick={() => ring.mutate()}>
            Ring riders again now
          </Btn>
        )}
      </div>
      <ErrorBox error={q.error ?? assign.error ?? ring.error} />
      {ring.isSuccess && <div className="mt-1 text-[11.5px] font-bold text-ok">Rung again. Riders who skipped it can see it again.</div>}
      <div className="mt-2 divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
        {(d?.riders ?? []).map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[12.5px]">
            <span className={`h-2 w-2 shrink-0 rounded-full ${r.online ? "bg-ok" : "bg-line"}`} title={r.online ? "Online" : "Offline"} />
            <div className="min-w-0 flex-1">
              <div className="font-bold">
                {r.name}
                {r.phone && <span className="ml-1.5 font-semibold text-muted">+{r.phone}</span>}
              </div>
              <div className="mt-0.5 flex flex-wrap gap-1">
                {r.inArea && <Chip tone="ok">This area</Chip>}
                {!r.inArea && r.zone && <Chip>{r.zone}</Chip>}
                <Chip tone={r.online ? "ok" : "mute"}>{r.online ? "Online" : "Offline"}</Chip>
                <Chip tone={r.full ? "bad" : r.load ? "warn" : "mute"}>{r.load ? `${r.load} order${r.load === 1 ? "" : "s"} now` : "Free"}</Chip>
                {r.km != null && <Chip>{r.km} km from shop</Chip>}
                {r.skipped && <Chip tone="bad">Skipped it</Chip>}
              </div>
            </div>
            <Btn kind="primary" busy={assign.isPending && assign.variables === r.id} disabled={assign.isPending} onClick={() => pick(r)}>
              Assign
            </Btn>
          </div>
        ))}
        {d && !d.riders.length && <Empty>No active riders. Add one on the Riders page.</Empty>}
      </div>
    </div>
  );
}
