import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { upcomingSlots, type DeliverySlot } from "@thanjozmart/shared";
import { SupabaseService } from "../supabase.service";

type Vertical = "meat" | "grocery";
type Window = { id: string; start_hour: number; end_hour: number; is_active: boolean; meat_limit: number | null; grocery_limit: number | null; remind_min: number; release_min: number };

/**
 * Delivery time slots, set by the admin (slot_windows). Customers get today's
 * and tomorrow's windows that start at least an hour from now; a window that
 * has reached its order limit for a category is left out for that category.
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
    const { data, error } = await this.db.from("slot_windows").select("id, start_hour, end_hour, is_active, meat_limit, grocery_limit, remind_min, release_min").order("start_hour").order("end_hour");
    if (error) throw new BadRequestException(error.message);
    this.cache = { at: Date.now(), rows: (data ?? []) as Window[] };
    return this.cache.rows;
  }

  /** Orders already booked in each of these slot starts, by category (a grocery checkout split over shops counts once). */
  private async booked(starts: string[]) {
    const out = new Map<string, { meat: number; grocery: number }>();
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
      const b = out.get(at) ?? { meat: 0, grocery: 0 };
      b[o.vertical_type === "grocery" ? "grocery" : "meat"] += 1;
      out.set(at, b);
    }
    return out;
  }

  /** The slots a customer can pick now; with a category, full ones are left out. */
  async upcoming(vertical?: Vertical): Promise<DeliverySlot[]> {
    const ws = (await this.windows()).filter((w) => w.is_active);
    const slots = upcomingSlots(new Date(), ws.map((w) => [w.start_hour, w.end_hour] as const));
    if (!vertical) return slots;
    const used = await this.booked(slots.map((s) => s.startsAt));
    return slots.filter((s) => {
      const w = ws.find((x) => x.start_hour === istHour(s.startsAt));
      const limit = w?.[vertical === "meat" ? "meat_limit" : "grocery_limit"];
      return limit == null || (used.get(s.startsAt)?.[vertical] ?? 0) < limit;
    });
  }

  /** At checkout: the slot must be one we offer now, with room for this category. */
  async check(vertical: Vertical, slot: { startsAt: string; endsAt: string }) {
    const start = new Date(slot.startsAt).toISOString();
    const offered = upcomingSlots(new Date(), (await this.windows(true)).filter((w) => w.is_active).map((w) => [w.start_hour, w.end_hour] as const));
    const match = offered.find((s) => s.startsAt === start && s.endsAt === new Date(slot.endsAt).toISOString());
    if (!match) throw new ConflictException("That delivery time is no longer available. Please pick another time.");
    const ok = (await this.upcoming(vertical)).some((s) => s.startsAt === start);
    if (!ok) throw new ConflictException("That delivery time is full. Please pick another time.");
  }

  // ───────────── admin ─────────────

  /** Every window with today's and tomorrow's bookings. */
  async adminList() {
    const ws = await this.windows(true);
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
      today: used.get(atIst(days[0], w.start_hour)) ?? { meat: 0, grocery: 0 },
      tomorrow: used.get(atIst(days[1], w.start_hour)) ?? { meat: 0, grocery: 0 },
    }));
  }

  async save(input: { startHour: number; endHour: number; isActive: boolean; meatLimit: number | null; groceryLimit: number | null; remindMin?: number; releaseMin?: number }, id?: string) {
    if (input.endHour <= input.startHour) throw new BadRequestException("The slot must end after it starts");
    const ws = await this.windows(true);
    if (id && !ws.some((w) => w.id === id)) throw new NotFoundException("Slot not found");
    if (input.isActive) {
      const clash = ws.find((w) => w.id !== id && w.is_active && w.start_hour < input.endHour && input.startHour < w.end_hour);
      if (clash) throw new ConflictException(`It overlaps the ${label(clash.start_hour, clash.end_hour)} slot`);
    }
    const remind = input.remindMin ?? 45;
    const release = input.releaseMin ?? 30;
    if (release > remind) throw new BadRequestException("The reminder must come before the rider leaves");
    const row = { start_hour: input.startHour, end_hour: input.endHour, is_active: input.isActive, meat_limit: input.meatLimit, grocery_limit: input.groceryLimit, remind_min: remind, release_min: release };
    const { error } = id ? await this.db.from("slot_windows").update(row).eq("id", id) : await this.db.from("slot_windows").insert(row);
    if (error) throw new BadRequestException(error.message);
    this.cache = null;
    return this.adminList();
  }

  async remove(id: string) {
    const { error } = await this.db.from("slot_windows").delete().eq("id", id);
    if (error) throw new BadRequestException(error.message);
    this.cache = null;
    return this.adminList();
  }
}

const IST = 5.5 * 3600_000;
const istHour = (iso: string) => new Date(new Date(iso).getTime() + IST).getUTCHours();
/** YYYY-MM-DD in India, `plus` days from today. */
const istDate = (plus: number) => new Date(Date.now() + IST + plus * 86_400_000).toISOString().slice(0, 10);
const atIst = (day: string, hour: number) => new Date(Date.parse(`${day}T00:00:00Z`) - IST + hour * 3600_000).toISOString();
const h12 = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 || h === 24 ? "AM" : "PM"}`;
const label = (s: number, e: number) => `${h12(s)} – ${h12(e)}`;
