import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { slotsAhead, upcomingSlots, type DatedSlot, type DeliverySlot } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";

/** The two sections that share the main delivery windows. */
type Vertical = "meat" | "grocery";
/** A section with delivery windows of its own (slot_windows.vertical_type). */
type OwnVertical = "bakery";
type Window = { id: string; start_hour: number; end_hour: number; is_active: boolean; meat_limit: number | null; grocery_limit: number | null; remind_min: number; release_min: number; vertical_type: string | null; order_limit: number | null };
type Booked = { meat: number; grocery: number; bakery: number };
const NONE: Booked = { meat: 0, grocery: 0, bakery: 0 };
/** What a basket needs, from section_basket_timing(): all of it decided in the database. */
export type BasketTiming = {
  earliestAt: string | null;
  lastDay: string | null;
  dayFrom: string | null;
  dayUntil: string | null;
  /** Minutes the slowest line needs before it can leave the shop (its preparation time and what its choices add; none for a line from the shelf). */
  prepMinutes: number;
  large: boolean;
  bulk: boolean;
  blocked: string | null;
  /** The line the delivery time waits for (the slowest to make). null = nothing has to be made. */
  slowItem: string | null;
  /** The lines the shop gives from its shelf today: ready now. */
  readyItems: string[];
  /** Lines that come from a later batch of a limited item (sold out for today), not before this time. */
  laterItems?: { masterProductId: string; at: string }[];
};
/** A basket line as the timing needs it: the choices can add time to make. */
export type TimedLine = { masterProductId: string; qty: number; choices?: Record<string, string>; eggChoice?: "egg" | "eggless"; /** The shop the customer chose for the line. */ dealerId?: string };
/** How far ahead a section's own windows are listed when the basket does not say. */
const DEFAULT_DAYS_AHEAD = 15;

/**
 * Delivery time slots, set by the admin (slot_windows). Customers get today's
 * and tomorrow's windows, each until "Remind shop" minutes before it ends
 * (orders can still be packed in time). A window with no orders yet for the
 * category stays open longer, until "Send rider" minutes before it ends: the
 * shop has nothing else for it. A window that has reached its order limit for
 * a category is left out for that category.
 *
 * Meat and grocery share one set of windows (vertical_type empty). Bakery has
 * its own (vertical_type 'bakery'), listed for as many days ahead as its
 * basket may be ordered, and only the times the basket can be ready for.
 */
@Injectable()
export class SlotsService {
  private cache: { at: number; rows: Window[] } | null = null;
  constructor(private readonly supabase: SupabaseService) {}

  private get db() {
    return this.supabase.admin;
  }

  private async windows(fresh = false): Promise<Window[]> {
    if (!fresh && this.cache && Date.now() - this.cache.at < 30_000) return this.cache.rows;
    const base = "id, start_hour, end_hour, is_active, meat_limit, grocery_limit, remind_min, release_min";
    let { data, error } = await this.db.from("slot_windows").select(`${base}, vertical_type, order_limit`).order("start_hour").order("end_hour");
    // Before migration 0071 the two new columns do not exist: every window is a shared one.
    if (error) ({ data, error } = (await this.db.from("slot_windows").select(base).order("start_hour").order("end_hour")) as unknown as { data: typeof data; error: typeof error });
    if (error) throw new BadRequestException(error.message);
    this.cache = { at: Date.now(), rows: ((data ?? []) as Partial<Window>[]).map((w) => ({ ...w, vertical_type: w.vertical_type ?? null, order_limit: w.order_limit ?? null }) as Window) };
    return this.cache.rows;
  }

  /** The windows meat and grocery share. */
  private async shared(fresh = false): Promise<Window[]> {
    return (await this.windows(fresh)).filter((w) => !w.vertical_type);
  }

  /** A section's own windows. */
  private async own(vertical: OwnVertical, fresh = false): Promise<Window[]> {
    return (await this.windows(fresh)).filter((w) => w.vertical_type === vertical);
  }

  /** Orders already booked in each of these slot starts, by category (a grocery checkout split over shops counts once). */
  private async booked(starts: string[]) {
    const out = new Map<string, Booked>();
    if (!starts.length) return out;
    const { data } = await this.db
      .from("orders")
      .select("id, group_id, vertical_type, delivery_slots!inner(starts_at)")
      .in("delivery_slots.starts_at", starts)
      .neq("status", "CANCELLED");
    const seen = new Set<string>();
    for (const o of data ?? []) {
      const at = new Date((o.delivery_slots as unknown as { starts_at: string }).starts_at).toISOString();
      const key = `${at}:${o.group_id ?? o.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const b = out.get(at) ?? { ...NONE };
      b[o.vertical_type === "grocery" ? "grocery" : o.vertical_type === "bakery" ? "bakery" : "meat"] += 1;
      out.set(at, b);
    }
    return out;
  }

  /** Orders of one section booked in each slot between two times (keyed by slot start and end). */
  private async bookedBetween(vertical: OwnVertical, from: string, to: string) {
    const out = new Map<string, number>();
    const { data } = await this.db
      .from("orders")
      .select("id, group_id, delivery_slots!inner(starts_at, ends_at)")
      .eq("vertical_type", vertical)
      .gte("delivery_slots.starts_at", from)
      .lte("delivery_slots.starts_at", to)
      .neq("status", "CANCELLED")
      .limit(5000);
    const seen = new Set<string>();
    for (const o of data ?? []) {
      const s = o.delivery_slots as unknown as { starts_at: string; ends_at: string };
      const key = `${new Date(s.starts_at).toISOString()}|${new Date(s.ends_at).toISOString()}`;
      if (seen.has(`${key}:${o.group_id ?? o.id}`)) continue;
      seen.add(`${key}:${o.group_id ?? o.id}`);
      out.set(key, (out.get(key) ?? 0) + 1);
    }
    return out;
  }

  /**
   * Today's and tomorrow's slots with, for the category (or both together),
   * whether they can still be picked by the clock and whether they are full.
   */
  private async evaluate(vertical: Vertical | undefined, fresh: boolean) {
    const ws = (await this.shared(fresh)).filter((w) => w.is_active);
    const now = Date.now();
    // Every slot of today and tomorrow that has not ended; the clock rule is below, per slot.
    const all = upcomingSlots(new Date(now), ws.map((w) => [w.start_hour, w.end_hour] as const), (_s, end) => end.getTime() > now);
    const used = await this.booked(all.map((s) => s.startsAt));
    return all.map((s) => {
      const w = ws.find((x) => x.start_hour === istHour(s.startsAt) && x.end_hour === istHour(s.endsAt)) ?? ws.find((x) => x.start_hour === istHour(s.startsAt));
      const b = used.get(s.startsAt) ?? NONE;
      const n = vertical ? b[vertical] : b.meat + b.grocery;
      const end = new Date(s.endsAt).getTime();
      const until = end - (n === 0 ? (w?.release_min ?? 30) : (w?.remind_min ?? 45)) * 60_000;
      const limit = vertical ? w?.[vertical === "meat" ? "meat_limit" : "grocery_limit"] : null;
      return { slot: s, inTime: now < until, full: limit != null && n >= limit };
    });
  }

  /** The slots a customer can pick now; with a category, full ones are left out. */
  async upcoming(vertical?: Vertical): Promise<DeliverySlot[]> {
    return (await this.evaluate(vertical, false)).filter((x) => x.inTime && !x.full).map((x) => x.slot);
  }

  /** At checkout: the slot must be one we offer now, with room for this category. */
  async check(vertical: Vertical, slot: { startsAt: string; endsAt: string }) {
    const start = new Date(slot.startsAt).toISOString();
    const end = new Date(slot.endsAt).toISOString();
    const x = (await this.evaluate(vertical, true)).find((e) => e.slot.startsAt === start && e.slot.endsAt === end);
    if (!x || !x.inTime) throw new ConflictException("That delivery time is no longer available. Please pick another time.");
    if (x.full) throw new ConflictException("That delivery time is full. Please pick another time.");
  }

  // ───────────── a section's own windows (bakery) ─────────────

  /** What this basket needs before it can be delivered. An empty basket needs nothing. */
  async basketTiming(vertical: OwnVertical, items: TimedLine[], address?: { pincode: string; lat: number | null; lng: number | null } | null): Promise<BasketTiming> {
    const lines = items.map((i) => ({ master_product_id: i.masterProductId, qty: i.qty, choices: i.choices ?? null, egg_choice: i.eggChoice ?? null, dealer_id: i.dealerId ?? null }));
    // With the address the shops are known, so a line a shop has ready on its shelf today is not made to wait
    // (the same question create_section_order() asks). Without it every line counts as made to order.
    const ready = new Set<string>();
    // A limited item that is sold out for today comes from a later batch: not before this time (0078).
    const laterAt = new Map<string, string>();
    if (address) {
      const { data: split, error } = await this.db.rpc("section_split", { p_vertical: vertical, p_pincode: address.pincode, p_lat: address.lat, p_lng: address.lng, p_items: lines });
      if (error) throw new BadRequestException(error.message);
      for (const r of (split ?? []) as { master: string; ready: boolean | null; later_at?: string | null }[]) {
        if (r.ready) ready.add(r.master);
        if (r.later_at) laterAt.set(r.master, r.later_at);
      }
    }
    const { data, error } = await this.db.rpc("section_basket_timing", { p_vertical: vertical, p_items: lines.map((l) => ({ ...l, ready: ready.has(l.master_product_id), later_at: laterAt.get(l.master_product_id) ?? null })) });
    if (error) throw new BadRequestException(error.message);
    const t = (Array.isArray(data) ? data[0] : data) as { earliest_at: string | null; last_day: string | null; day_from: string | null; day_until: string | null; prep_minutes: number | null; large: boolean; bulk: boolean; blocked: string | null; slow_item?: string | null } | null;
    return {
      earliestAt: t?.earliest_at ?? null,
      lastDay: t?.last_day ?? null,
      dayFrom: t?.day_from ?? null,
      dayUntil: t?.day_until ?? null,
      prepMinutes: Number(t?.prep_minutes ?? 0),
      large: !!t?.large,
      bulk: !!t?.bulk,
      blocked: t?.blocked ?? null,
      slowItem: t?.slow_item ?? null,
      readyItems: [...ready],
      laterItems: [...laterAt].map(([masterProductId, at]) => ({ masterProductId, at })),
    };
  }

  /**
   * Every window of the section from today on, each with whether it can still
   * be picked by the clock, whether this basket can be ready for it, and
   * whether it is full. The same rules as create_section_order() in the database.
   */
  private async evaluateOwn(vertical: OwnVertical, timing: BasketTiming | null, fresh: boolean) {
    const ws = (await this.own(vertical, fresh)).filter((w) => w.is_active);
    const now = Date.now();
    const today = istDate(0);
    const days = timing?.lastDay ? Math.max(0, Math.round((Date.parse(timing.lastDay) - Date.parse(today)) / 86_400_000)) : DEFAULT_DAYS_AHEAD;
    const all = slotsAhead(new Date(now), ws.map((w) => [w.start_hour, w.end_hour] as const), Math.min(days, 60));
    const used = all.length ? await this.bookedBetween(vertical, all[0].startsAt, all[all.length - 1].startsAt) : new Map<string, number>();
    const earliest = timing?.earliestAt ? Date.parse(timing.earliestAt) : null;
    return all.map((s) => {
      const sh = istHour(s.startsAt);
      const eh = istHour(s.endsAt) || 24;
      const w = ws.find((x) => x.start_hour === sh && x.end_hour === eh);
      const n = used.get(`${s.startsAt}|${s.endsAt}`) ?? 0;
      const until = Date.parse(s.endsAt) - (n === 0 ? (w?.release_min ?? 30) : (w?.remind_min ?? 45)) * 60_000;
      const ready =
        (earliest == null || Date.parse(s.startsAt) >= earliest) &&
        (!timing?.dayFrom || hhmm(sh) >= timing.dayFrom.slice(0, 5)) &&
        (!timing?.dayUntil || hhmm(eh) <= timing.dayUntil.slice(0, 5));
      return { slot: s, inTime: now < until, ready, full: w?.order_limit != null && n >= w.order_limit };
    });
  }

  /**
   * The delivery times a customer can pick for a section with its own windows.
   * With a basket: only the times it can be ready for (preparation time,
   * same-day last order time, notice by weight and quantity, selling hours),
   * as far ahead as it may be ordered. `blocked` says why a basket cannot be
   * ordered in the app at all (a party order).
   */
  async upcomingOwn(vertical: OwnVertical, items?: TimedLine[], address?: { pincode: string; lat: number | null; lng: number | null } | null): Promise<{ slots: DatedSlot[]; timing: BasketTiming | null }> {
    const timing = items?.length ? await this.basketTiming(vertical, items, address) : null;
    if (timing?.blocked) return { slots: [], timing };
    const slots = (await this.evaluateOwn(vertical, timing, false)).filter((x) => x.inTime && x.ready && !x.full).map((x) => x.slot);
    return { slots, timing };
  }

  /**
   * At checkout: the time must be one of the section's windows, still open and
   * with room. Whether the basket can be ready by then is refused by the
   * database itself, with the reason (create_section_order).
   */
  async checkOwn(vertical: OwnVertical, slot: { startsAt: string; endsAt: string }) {
    const start = new Date(slot.startsAt).toISOString();
    const end = new Date(slot.endsAt).toISOString();
    // Looked up among every day the section can ever be ordered for, not just this basket's.
    const x = (await this.evaluateOwn(vertical, { earliestAt: null, lastDay: istDate(60), dayFrom: null, dayUntil: null, prepMinutes: 0, large: false, bulk: false, blocked: null, slowItem: null, readyItems: [] }, true)).find((e) => e.slot.startsAt === start && e.slot.endsAt === end);
    if (!x || !x.inTime) throw new ConflictException("That delivery time is no longer available. Please pick another time.");
    if (x.full) throw new ConflictException("That delivery time is full. Please pick another time.");
  }

  // ───────────── admin ─────────────

  /** Every window of one set (the shared ones, or a section's own) with today's and tomorrow's bookings. */
  async adminList(vertical?: OwnVertical | null) {
    const ws = vertical ? await this.own(vertical, true) : await this.shared(true);
    const days = [0, 1].map((d) => istDate(d));
    const starts = ws.flatMap((w) => days.map((day) => atIst(day, w.start_hour)));
    const used = await this.booked(starts);
    return ws.map((w) => ({
      id: w.id,
      startHour: w.start_hour,
      endHour: w.end_hour,
      isActive: w.is_active,
      meatLimit: w.meat_limit,
      groceryLimit: w.grocery_limit,
      remindMin: w.remind_min,
      releaseMin: w.release_min,
      vertical: w.vertical_type,
      orderLimit: w.order_limit,
      today: used.get(atIst(days[0], w.start_hour)) ?? NONE,
      tomorrow: used.get(atIst(days[1], w.start_hour)) ?? NONE,
    }));
  }

  async save(input: { startHour: number; endHour: number; isActive: boolean; meatLimit?: number | null; groceryLimit?: number | null; remindMin?: number; releaseMin?: number; vertical?: string | null; orderLimit?: number | null }, id?: string) {
    if (input.endHour <= input.startHour) throw new BadRequestException("The slot must end after it starts");
    const every = await this.windows(true);
    const old = id ? every.find((w) => w.id === id) : undefined;
    if (id && !old) throw new NotFoundException("Slot not found");
    // A window stays in its own set: the shared ones, or one section's. Windows of two sets may overlap.
    const set = old ? old.vertical_type : (input.vertical ?? null);
    if (set && set !== "bakery") throw new BadRequestException("Only bakery has delivery windows of its own");
    const ws = every.filter((w) => (w.vertical_type ?? null) === set);
    if (input.isActive) {
      const clash = ws.find((w) => w.id !== id && w.is_active && w.start_hour < input.endHour && input.startHour < w.end_hour);
      if (clash) throw new ConflictException(`It overlaps the ${label(clash.start_hour, clash.end_hour)} slot`);
    }
    const remind = input.remindMin ?? 45;
    const release = input.releaseMin ?? 30;
    if (release > remind) throw new BadRequestException("The reminder must come before the rider leaves");
    const row: Record<string, unknown> = { start_hour: input.startHour, end_hour: input.endHour, is_active: input.isActive, meat_limit: set ? null : (input.meatLimit ?? null), grocery_limit: set ? null : (input.groceryLimit ?? null), remind_min: remind, release_min: release };
    // The two new columns are written only for a section's own window, so the shared ones save as before.
    if (set) Object.assign(row, { vertical_type: set, order_limit: input.orderLimit ?? null });
    const { error } = id ? await this.db.from("slot_windows").update(row).eq("id", id) : await this.db.from("slot_windows").insert(row);
    if (error) throw new BadRequestException(error.message);
    this.cache = null;
    return this.adminList(set as OwnVertical | null);
  }

  /** One window for each hour from `fromHour` to `toHour`; hours that already have a window are left alone. */
  async addHourly(vertical: OwnVertical, fromHour: number, toHour: number) {
    if (toHour <= fromHour) throw new BadRequestException("The last hour must be after the first");
    const have = await this.own(vertical, true);
    const rows = [];
    for (let h = fromHour; h < toHour; h++) {
      if (have.some((w) => w.start_hour < h + 1 && h < w.end_hour)) continue;
      rows.push({ start_hour: h, end_hour: h + 1, is_active: true, vertical_type: vertical, remind_min: 45, release_min: 30 });
    }
    if (rows.length) {
      const { error } = await this.db.from("slot_windows").insert(rows);
      if (error) throw new BadRequestException(error.message);
    }
    this.cache = null;
    return this.adminList(vertical);
  }

  async remove(id: string) {
    const old = (await this.windows(true)).find((w) => w.id === id);
    const { error } = await this.db.from("slot_windows").delete().eq("id", id);
    if (error) throw new BadRequestException(error.message);
    this.cache = null;
    return this.adminList((old?.vertical_type ?? null) as OwnVertical | null);
  }
}

const IST = 5.5 * 3600_000;
const istHour = (iso: string) => new Date(new Date(iso).getTime() + IST).getUTCHours();
/** YYYY-MM-DD in India, `plus` days from today. */
const istDate = (plus: number) => new Date(Date.now() + IST + plus * 86_400_000).toISOString().slice(0, 10);
const atIst = (day: string, hour: number) => new Date(Date.parse(`${day}T00:00:00Z`) - IST + hour * 3600_000).toISOString();
const hhmm = (h: number) => `${String(h).padStart(2, "0")}:00`;
const h12 = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 || h === 24 ? "AM" : "PM"}`;
const label = (s: number, e: number) => `${h12(s)} – ${h12(e)}`;
