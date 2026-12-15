import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PushService } from "../push/push.service";
import { SupabaseService } from "../supabase.service";
import { istToday } from "./catalog.service";

const SWEEP_MS = 60_000;
/** The reminder names this many products; the rest are "and N more". */
const NAMED = 4;

/**
 * Stock counts that look after themselves (migration 0078).
 *
 * Every minute:
 *  • stock_refill() sets the count of each "same every day" item whose time
 *    has come today (the usual number, less what was ordered ahead);
 *  • each bakery is reminded once a morning, at its own time, to check the
 *    counts on its shelf: the app only sees its own orders, so what was sold
 *    at the counter has to be taken off by the shop.
 *
 * Both are safe on more than one copy of the API: the count is set only when
 * it was not set today, and a shop is claimed for today before it is told.
 */
@Injectable()
export class StockService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private sweeping = false;
  private warned = false;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly push: PushService,
  ) {}

  private get db() {
    return this.supabase.admin;
  }

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep().catch((e) => this.failed(e)), SWEEP_MS);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  /** Before migration 0078 is run there is nothing to sweep: say so once, not every minute. */
  private failed(e: unknown) {
    if (this.warned) return;
    this.warned = true;
    console.warn("[stock] sweep", (e as Error)?.message ?? e);
  }

  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const { error } = await this.db.rpc("stock_refill");
      if (error) throw new Error(error.message);
      await this.remind();
    } finally {
      this.sweeping = false;
    }
  }

  /** The morning "check your shelf" reminder, once a day for each bakery that keeps counts. */
  private async remind() {
    const today = istToday();
    const now = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(11, 16); // HH:MM in India
    const { data: due, error } = await this.db
      .from("dealers")
      .select("id, profile_id, stock_check_at, stock_check_day")
      .eq("store_type", "bakery")
      .eq("is_active", true)
      .lte("stock_check_at", `${now}:59`)
      .or(`stock_check_day.is.null,stock_check_day.lt.${today}`);
    if (error) throw new Error(error.message);
    for (const d of due ?? []) {
      // Claim today for this shop first: another copy of the API finds nothing left to claim.
      const { data: mine } = await this.db
        .from("dealers")
        .update({ stock_check_day: today })
        .eq("id", d.id)
        .or(`stock_check_day.is.null,stock_check_day.lt.${today}`)
        .select("id");
      if (!mine?.length) continue;
      const { data: rows } = await this.db
        .from("store_products")
        .select("ready_qty, limit_on, limit_mode, is_active, master_products(name, name_ta, pack_size, is_combo)")
        .eq("dealer_id", d.id)
        .eq("is_active", true);
      type Row = { ready_qty: number | null; limit_on: boolean; limit_mode: string; master_products: { name: string; name_ta: string | null; pack_size: string | null; is_combo: boolean } | null };
      // What the shop keeps a count of: anything limited, and anything with pieces on the shelf.
      const kept = ((rows ?? []) as unknown as Row[]).filter((r) => r.master_products && !r.master_products.is_combo && (r.limit_on || (r.ready_qty ?? 0) > 0));
      if (!kept.length || !d.profile_id) continue;
      const line = (r: Row, ta: boolean) => {
        const m = r.master_products!;
        const name = [ta && m.name_ta ? m.name_ta : m.name, m.pack_size].filter(Boolean).join(" ");
        return `${name}: ${r.ready_qty ?? 0}`;
      };
      const more = kept.length - NAMED;
      const list = (ta: boolean) => kept.slice(0, NAMED).map((r) => line(r, ta)).join(", ") + (more > 0 ? (ta ? `, மேலும் ${more}` : `, and ${more} more`) : "");
      await this.push
        .toProfiles([d.profile_id as string], {
          title: "Check your shelf",
          body: `${list(false)}. Is this right? Tap to update what was sold at the counter.`,
          ta: { title: "உங்கள் அலமாரியைச் சரிபாருங்கள்", body: `${list(true)}. இது சரியா? கடையில் விற்றதைத் திருத்த தட்டவும்.` },
          data: { kind: "stock" },
          channelId: "default",
        })
        .catch((e) => console.warn("[stock] push", (e as Error).message));
    }
  }
}
