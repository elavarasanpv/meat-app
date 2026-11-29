import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { SupabaseService } from "../supabase.service";
import { PushService } from "../push/push.service";
import { RiderRingService } from "./rider-ring.service";

const SWEEP_MS = 60_000;
const IST = 5.5 * 3600_000;
/** The shop still has work to do on these. */
const UNPACKED = ["ACCEPTED", "PACKING"];

type Batch = { id: string; dealer_id: string; slot_start: string; slot_end: string; status: string; reminded_at: string | null; created_at: string };
type Rules = { remindMin: number; releaseMin: number; groceryLimit: number | null; batchMax: number };

/**
 * Grocery slot orders wait at the shop as one batch per shop and slot, so a
 * single rider collects them together. The batch goes to riders when every
 * order in it is packed and no more can join (the batch or the slot is full,
 * or the slot is close). When the slot is close and something is still not
 * packed the shop is reminded; at the release time the rider goes with what
 * is packed and the late orders follow on their own.
 */
@Injectable()
export class BatchService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  constructor(
    private readonly supabase: SupabaseService,
    private readonly push: PushService,
    private readonly ring: RiderRingService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep().catch((e) => console.error("[batch] sweep", e)), SWEEP_MS);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private get db() {
    return this.supabase.admin;
  }

  /** The slot's buffers and limit, and how many orders one rider takes. */
  private async rules(slotStart: string): Promise<Rules> {
    const hour = new Date(new Date(slotStart).getTime() + IST).getUTCHours();
    const [{ data: w }, { data: v }] = await Promise.all([
      this.db.from("slot_windows").select("remind_min, release_min, grocery_limit").eq("start_hour", hour).order("is_active", { ascending: false }).limit(1).maybeSingle(),
      this.db.from("verticals").select("batch_max").eq("type", "grocery").maybeSingle(),
    ]);
    return {
      remindMin: Number(w?.remind_min ?? 45),
      releaseMin: Number(w?.release_min ?? 30),
      groceryLimit: w?.grocery_limit == null ? null : Number(w.grocery_limit),
      batchMax: Number(v?.batch_max ?? 10),
    };
  }

  /** When the rider leaves for this slot: the shop's packing deadline. */
  async releaseAt(slotStart: string) {
    return new Date(new Date(slotStart).getTime() - (await this.rules(slotStart)).releaseMin * 60_000);
  }

  private async liveOrders(batchId: string) {
    const { data } = await this.db.from("orders").select("id, display_id, status, rider_id, created_at").eq("batch_id", batchId).neq("status", "CANCELLED").order("created_at");
    return data ?? [];
  }

  /** No more grocery orders can come for this slot: it reached its limit and none waits on a shop. */
  private async slotClosed(slotStart: string, limit: number | null) {
    if (limit == null) return false;
    const { data } = await this.db
      .from("orders")
      .select("id, group_id, status, delivery_slots!inner(starts_at)")
      .eq("vertical_type", "grocery")
      .eq("is_quick", false)
      .eq("delivery_slots.starts_at", slotStart)
      .neq("status", "CANCELLED");
    const rows = data ?? [];
    if (rows.some((o) => o.status === "PLACED" || o.status === "DEALER_ASSIGNED")) return false;
    return new Set(rows.map((o) => (o.group_id ?? o.id) as string)).size >= limit;
  }

  /**
   * A shop accepted a grocery slot order: put it in the shop's open batch for
   * that slot (a new one when the last is full). Too close to the slot, it
   * stays on its own and goes to riders as soon as it is packed.
   */
  async attach(orderId: string, dealerId: string, slot: { starts_at: string; ends_at: string }) {
    // One at a time per shop and slot: orders accepted together must land in the same batch.
    const key = `${dealerId}|${slot.starts_at}`;
    const run = (this.attaching.get(key) ?? Promise.resolve()).catch(() => null).then(() => this.attachNow(orderId, dealerId, slot));
    this.attaching.set(key, run);
    void run.finally(() => this.attaching.get(key) === run && this.attaching.delete(key));
    return run;
  }

  private readonly attaching = new Map<string, Promise<string | null>>();

  private async attachNow(orderId: string, dealerId: string, slot: { starts_at: string; ends_at: string }) {
    try {
      const rules = await this.rules(slot.starts_at);
      if (Date.now() >= new Date(slot.starts_at).getTime() - rules.releaseMin * 60_000) return null;
      const { data: open } = await this.db.from("delivery_batches").select("id").eq("dealer_id", dealerId).eq("slot_start", slot.starts_at).eq("status", "open").order("created_at");
      let batchId: string | null = null;
      for (const b of open ?? []) {
        const { count } = await this.db.from("orders").select("id", { count: "exact", head: true }).eq("batch_id", b.id).neq("status", "CANCELLED");
        if ((count ?? 0) < rules.batchMax) {
          batchId = b.id as string;
          break;
        }
      }
      if (!batchId) {
        const { data: made, error } = await this.db.from("delivery_batches").insert({ dealer_id: dealerId, slot_start: slot.starts_at, slot_end: slot.ends_at }).select("id").single();
        if (error) throw new Error(error.message);
        batchId = made.id as string;
      }
      await this.db.from("orders").update({ batch_id: batchId }).eq("id", orderId);
      return batchId;
    } catch (e) {
      console.warn("[batch] attach", (e as Error).message);
      return null;
    }
  }

  /** The shop packed an order: its batch may be ready for a rider now. Orders outside a batch ring at once. */
  async onPacked(orderId: string) {
    const { data: o } = await this.db.from("orders").select("batch_id").eq("id", orderId).maybeSingle();
    if (!o?.batch_id) return void this.ring.ring(orderId);
    const { data: b } = await this.db.from("delivery_batches").select("id, dealer_id, slot_start, slot_end, status, reminded_at, created_at").eq("id", o.batch_id).maybeSingle();
    if (!b || b.status !== "open") return void this.ring.ring(orderId);
    await this.check(b as Batch).catch((e) => console.warn("[batch] check", (e as Error).message));
  }

  private async sweep() {
    const { data } = await this.db.from("delivery_batches").select("id, dealer_id, slot_start, slot_end, status, reminded_at, created_at").eq("status", "open").order("slot_start").limit(100);
    for (const b of data ?? []) await this.check(b as Batch).catch((e) => console.warn("[batch] check", (e as Error).message));
  }

  /** Release, remind or wait: the whole rule for one open batch. */
  private async check(b: Batch) {
    const now = Date.now();
    const orders = await this.liveOrders(b.id);
    if (!orders.length) {
      // every order was cancelled (a brand-new batch gets its first order a moment after it is made)
      if (now - new Date(b.created_at).getTime() > 2 * 60_000) await this.db.from("delivery_batches").update({ status: "done", updated_at: new Date().toISOString() }).eq("id", b.id);
      return;
    }
    const rules = await this.rules(b.slot_start);
    const start = new Date(b.slot_start).getTime();
    const unpacked = orders.filter((o) => UNPACKED.includes(o.status as string));
    const packed = orders.filter((o) => o.status === "PACKED" && !o.rider_id);
    const full = orders.length >= rules.batchMax || (await this.slotClosed(b.slot_start, rules.groceryLimit));
    const near = now >= start - rules.remindMin * 60_000;
    const due = now >= start - rules.releaseMin * 60_000;

    if (!unpacked.length && (full || near)) return this.release(b, packed.map((o) => o.id as string));
    if (due) {
      // The rider cannot wait any longer: late orders leave the batch and go alone once packed.
      if (unpacked.length) {
        await this.db.from("orders").update({ batch_id: null }).in("id", unpacked.map((o) => o.id));
        await this.remind(b, unpacked.length, "late");
      }
      return this.release(b, packed.map((o) => o.id as string));
    }
    if (unpacked.length && (full || near) && !b.reminded_at) {
      await this.db.from("delivery_batches").update({ reminded_at: new Date().toISOString() }).eq("id", b.id);
      await this.remind(b, unpacked.length, "soon");
    }
  }

  /** The batch goes to riders as one job (nothing packed: there is no job). */
  private async release(b: Batch, orderIds: string[]) {
    const at = new Date().toISOString();
    // Only the call that moves it out of "open" rings riders (two orders packed at once would ring twice).
    const { data: moved } = await this.db.from("delivery_batches").update({ status: orderIds.length ? "released" : "done", released_at: at, updated_at: at }).eq("id", b.id).eq("status", "open").select("id");
    if (moved?.length) console.log(`[batch] ${b.id.slice(0, 8)} released with ${orderIds.length} packed order(s)`);
    if (moved?.length && orderIds.length) void this.ring.ring(orderIds[0]);
  }

  private async remind(b: Batch, count: number, kind: "soon" | "late") {
    try {
      const { data: shop } = await this.db.from("dealers").select("profile_id").eq("id", b.dealer_id).maybeSingle();
      if (!shop?.profile_id) return;
      const slot = slotLabel(b.slot_start, b.slot_end);
      const msg =
        kind === "soon"
          ? {
              title: `Pack ${count} order${count === 1 ? "" : "s"} now · ${slot}`,
              body: "The rider comes once every order of this slot is packed. Please finish packing.",
              ta: { title: `${count} ஆர்டரை இப்போதே பேக் செய்யுங்கள் · ${slot}`, body: "இந்த நேர ஆர்டர்கள் அனைத்தும் பேக் ஆனதும் ரைடர் வருவார். பேக்கிங்கை முடியுங்கள்." },
            }
          : {
              title: `${count} order${count === 1 ? " is" : "s are"} late · ${slot}`,
              body: "The rider is leaving with the packed orders. Pack the rest right away; they will go separately.",
              ta: { title: `${count} ஆர்டர் தாமதம் · ${slot}`, body: "பேக் ஆன ஆர்டர்களுடன் ரைடர் புறப்படுகிறார். மீதியை உடனே பேக் செய்யுங்கள்; அவை தனியாகச் செல்லும்." },
            };
      console.log(`[batch] ${b.id.slice(0, 8)} shop told: ${msg.title}`);
      await this.push.toProfiles([shop.profile_id as string], { ...msg, data: { kind: "pack_reminder", batchId: b.id }, channelId: "orders" });
    } catch (e) {
      console.warn("[batch] remind", (e as Error).message);
    }
  }
}

/** "5 – 7 PM" in India time. */
export function slotLabel(startIso: string, endIso: string) {
  const h = (iso: string) => new Date(new Date(iso).getTime() + IST).getUTCHours();
  const fmt = (x: number) => `${x % 12 === 0 ? 12 : x % 12}`;
  const ap = (x: number) => (x < 12 ? "AM" : "PM");
  const [s, e] = [h(startIso), h(endIso)];
  return ap(s) === ap(e) ? `${fmt(s)} – ${fmt(e)} ${ap(e)}` : `${fmt(s)} ${ap(s)} – ${fmt(e)} ${ap(e)}`;
}
