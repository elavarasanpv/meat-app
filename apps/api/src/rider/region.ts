import type { SupabaseClient } from "@supabase/supabase-js";

const RECENT_DAYS = 30;

/**
 * A rider whose phone gives no location can't be matched by distance. They are
 * then offered the orders going to their region: the pincodes the admin set
 * for them, else the pincodes they delivered to in the last 30 days.
 * A rider missing from the map has no region yet (new rider): they see everything.
 */
export async function riderRegions(db: SupabaseClient, riderIds: string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (!riderIds.length) return out;
  // Before the 0082 database update the column is not there: the error is ignored.
  const { data: set } = await db.from("delivery_partners").select("id, pincodes").in("id", riderIds);
  for (const r of set ?? []) {
    const pins = ((r as { pincodes?: string[] | null }).pincodes ?? []).filter(Boolean);
    if (pins.length) out.set(r.id as string, new Set(pins));
  }
  const rest = riderIds.filter((id) => !out.has(id));
  if (!rest.length) return out;
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString();
  const { data: done } = await db.from("orders").select("rider_id, addresses(pincode)").in("rider_id", rest).eq("status", "DELIVERED").gte("created_at", since);
  for (const o of done ?? []) {
    const a = (Array.isArray(o.addresses) ? o.addresses[0] : o.addresses) as { pincode: string | null } | null;
    if (!a?.pincode) continue;
    const id = o.rider_id as string;
    if (!out.has(id)) out.set(id, new Set());
    out.get(id)!.add(a.pincode);
  }
  return out;
}

/** The delivery pincodes of these orders. */
export async function orderPincodes(db: SupabaseClient, orderIds: string[]): Promise<Set<string>> {
  if (!orderIds.length) return new Set();
  const { data } = await db.from("orders").select("addresses(pincode)").in("id", orderIds);
  const out = new Set<string>();
  for (const o of data ?? []) {
    const a = (Array.isArray(o.addresses) ? o.addresses[0] : o.addresses) as { pincode: string | null } | null;
    if (a?.pincode) out.add(a.pincode);
  }
  return out;
}

/** Does a rider without a location get an order going to one of these pincodes? */
export function inRegion(region: Set<string> | undefined, pincodes: Iterable<string | null | undefined>): boolean {
  if (!region?.size) return true; // no region known yet
  for (const p of pincodes) if (p && region.has(p)) return true;
  return false;
}
