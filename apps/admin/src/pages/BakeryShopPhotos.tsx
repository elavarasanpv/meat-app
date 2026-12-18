import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { imageUrl } from "../ui/ImageField";
import { Btn, Empty, ErrorBox, Field, Modal, inputCls } from "../ui/kit";

/** Photos a bakery added to a Thanjozmart product, waiting for an answer. */
type Waiting = {
  dealerId: string;
  productKey: string;
  shop: string;
  product: string;
  productTa: string | null;
  /** The Thanjozmart photos of the product. */
  catalogue: string[];
  /** The shop's photos customers see now (empty = the Thanjozmart ones). */
  live: string[];
  /** What the shop is asking for. */
  pending: string[];
  askedAt: string | null;
};

export const SHOP_PHOTOS = ["bakery", "shop-photos"] as const;
export const loadShopPhotos = () => api<Waiting[]>("/admin/catalog/shop-photos");

const REASONS = ["The photo is not clear", "The photo does not show this product", "The photo has text, a logo or a phone number on it"];

function Row({ label, paths, big }: { label: string; paths: string[]; big?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <div className="mb-1 text-[12px] font-bold text-muted">{label}</div>
      <div className="flex flex-wrap gap-2">
        {paths.map((p) => (
          <button key={p} type="button" onClick={() => setOpen(p)} aria-label="See the photo larger" className={`${big ? "h-28 w-28" : "h-16 w-16"} overflow-hidden rounded-xl border border-line bg-surface-2`}>
            <img src={imageUrl(p, true) ?? ""} alt="" className="h-full w-full object-cover" />
          </button>
        ))}
        {!paths.length && <div className="text-[12px] text-muted">None</div>}
      </div>
      {open && (
        <Modal title="Photo" onClose={() => setOpen(null)}>
          <img src={imageUrl(open) ?? ""} alt="" className="mx-auto max-h-[70vh] rounded-xl" />
        </Modal>
      )}
    </div>
  );
}

/**
 * Bakery → Shop photos. A bakery can add its own photos to a Thanjozmart
 * product; customers see them from that bakery only after they are approved here.
 */
export function ShopPhotosTab() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: SHOP_PHOTOS, queryFn: loadShopPhotos });
  const refresh = () => void qc.invalidateQueries({ queryKey: SHOP_PHOTOS });
  const approve = useMutation({ mutationFn: (w: Waiting) => api(`/admin/catalog/shop-photos/${w.dealerId}/${w.productKey}/approve`, { method: "POST" }), onSuccess: refresh });
  const reject = useMutation({
    mutationFn: ({ w, reason }: { w: Waiting; reason: string }) => api(`/admin/catalog/shop-photos/${w.dealerId}/${w.productKey}/reject`, { method: "POST", body: { reason } }),
    onSuccess: () => {
      setTurning(null);
      refresh();
    },
  });
  const [turning, setTurning] = useState<Waiting | null>(null);
  const [reason, setReason] = useState(REASONS[0]);
  const items = list.data ?? [];
  return (
    <section className="card">
      <div className="mb-3">
        <div className="card-title">Shop photos</div>
        <div className="card-sub">
          A bakery can add its own photos to a Thanjozmart product it sells. Customers see them from that bakery only after you approve them here. Until then, and if you say no, they see the photos the bakery had before.
        </div>
      </div>
      <ErrorBox error={list.error ?? approve.error} />
      {list.data && !items.length && <Empty>No photos are waiting.</Empty>}
      <div className="grid gap-3 lg:grid-cols-2">
        {items.map((w) => (
          <div key={w.dealerId + w.productKey} className="flex flex-col gap-3 rounded-2xl border border-line p-3">
            <div>
              <div className="text-[14px] font-extrabold">{w.product}</div>
              <div className="text-[12px] text-muted">
                {w.shop}
                {w.askedAt ? ` · asked ${new Date(w.askedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : ""}
              </div>
            </div>
            <Row label="The bakery wants to show" paths={w.pending} big />
            <Row label={w.live.length ? "The bakery's photos customers see now" : "Customers see now (Thanjozmart photos)"} paths={w.live.length ? w.live : w.catalogue} />
            <div className="flex flex-wrap gap-2">
              <Btn kind="primary" busy={approve.isPending && approve.variables === w} onClick={() => approve.mutate(w)}>
                Approve
              </Btn>
              <Btn
                kind="danger"
                onClick={() => {
                  setReason(REASONS[0]);
                  setTurning(w);
                }}
              >
                Don't approve
              </Btn>
            </div>
          </div>
        ))}
      </div>
      {turning && (
        <Modal title={`Don't approve the photos of ${turning.product}`} onClose={() => setTurning(null)}>
          <div className="grid gap-3">
            <div className="text-[13px] text-muted">{turning.shop} is told the reason, and can add other photos.</div>
            <div className="flex flex-wrap gap-2">
              {REASONS.map((r) => (
                <Btn key={r} kind={reason === r ? "primary" : "ghost"} onClick={() => setReason(r)}>
                  {r}
                </Btn>
              ))}
            </div>
            <Field label="Reason the bakery sees">
              <input className={inputCls} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <ErrorBox error={reject.error} />
            <div className="flex justify-end gap-2">
              <Btn onClick={() => setTurning(null)}>Cancel</Btn>
              <Btn kind="danger" busy={reject.isPending} disabled={reason.trim().length < 2} onClick={() => reject.mutate({ w: turning, reason: reason.trim() })}>
                Don't approve
              </Btn>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
