import type { SupabaseClient } from "@supabase/supabase-js";
import { slotSendAt } from "@thanjozmart/shared";

/** A part the bakery has not finished yet: riders wait for it. */
const UNREADY = ["PLACED", "DEALER_ASSIGNED", "ACCEPTED", "PACKING"];

export type GroupPart = { id: string; group_id: string; status: string; rider_id: string | null; dealer_id: string | null; created_at: string; slotStart: string | null };

/**
 * A bakery order bought at two bakeries is two orders with one group_id. The
 * customer placed it once, for one time and one address, so ONE rider collects
 * both parts and delivers them together. Riders are called only when every
 * part is ready (a cancelled part no longer counts), and not before the usual
 * time for the delivery slot (15 minutes before it starts).
 *
 * Returns, for each group id asked: its live parts and whether riders may be
 * called now. A group of one live part is an ordinary order: not returned.
 */
export async function groupsOf(db: SupabaseClient, groupIds: string[]): Promise<Map<string, { parts: GroupPart[]; ready: boolean }>> {
  const out = new Map<string, { parts: GroupPart[]; ready: boolean }>();
  const ids = [...new Set(groupIds.filter(Boolean))];
  if (!ids.length) return out;
  const { data } = await db.from("orders").select("id, group_id, status, rider_id, dealer_id, created_at, delivery_slots(starts_at)").in("group_id", ids).neq("status", "CANCELLED").order("created_at");
  const by = new Map<string, GroupPart[]>();
  for (const r of data ?? []) {
    const slot = (Array.isArray(r.delivery_slots) ? r.delivery_slots[0] : r.delivery_slots) as { starts_at: string } | null;
    const part: GroupPart = { id: r.id as string, group_id: r.group_id as string, status: r.status as string, rider_id: (r.rider_id as string | null) ?? null, dealer_id: (r.dealer_id as string | null) ?? null, created_at: r.created_at as string, slotStart: slot?.starts_at ?? null };
    by.set(part.group_id, [...(by.get(part.group_id) ?? []), part]);
  }
  const now = Date.now();
  for (const [gid, parts] of by) {
    if (parts.length < 2) continue;
    const start = parts.find((p) => p.slotStart)?.slotStart ?? null;
    const ready = !parts.some((p) => UNREADY.includes(p.status)) && (!start || now >= slotSendAt(start).getTime());
    out.set(gid, { parts, ready });
  }
  return out;
}

/** The live parts of the order this one belongs to, when it was bought at two bakeries (else null). */
export async function groupOfOrder(db: SupabaseClient, orderId: string) {
  const { data: o } = await db.from("orders").select("group_id").eq("id", orderId).maybeSingle();
  if (!o?.group_id) return null;
  return (await groupsOf(db, [o.group_id as string])).get(o.group_id as string) ?? null;
}
