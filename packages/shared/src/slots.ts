import { SLOT_LEAD_MINUTES, SLOT_WINDOWS } from "./constants";

const IST_OFFSET_MIN = 330;

export type DeliverySlot = {
  startsAt: string; // ISO
  endsAt: string;   // ISO
  /** "today" | "tomorrow" */
  day: "today" | "tomorrow";
  /** e.g. "5–7 PM" */
  label: string;
};

function hourLabel(h: number): string {
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${suffix}`;
}

/** UTC timestamp for an IST wall-clock hour on a given IST calendar day. */
function istDateAt(istYear: number, istMonth: number, istDay: number, hour: number): Date {
  return new Date(Date.UTC(istYear, istMonth - 1, istDay, hour, 0) - IST_OFFSET_MIN * 60_000);
}

/**
 * Upcoming delivery windows for today and tomorrow (IST), skipping ones that
 * have started. `windows` are [start hour, end hour] pairs, set by the admin.
 * `open`: when a window can still be picked (the server keeps one open past
 * its start, until near its end).
 */
export function upcomingSlots(
  now: Date = new Date(),
  windows: ReadonlyArray<readonly [number, number]> = SLOT_WINDOWS,
  open?: (start: Date, end: Date) => boolean,
): DeliverySlot[] {
  // IST calendar date for "now"
  const ist = new Date(now.getTime() + IST_OFFSET_MIN * 60_000);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth() + 1;
  const d = ist.getUTCDate();
  const cutoff = now.getTime() + SLOT_LEAD_MINUTES * 60_000;

  const out: DeliverySlot[] = [];
  for (const [dayOffset, day] of [[0, "today"], [1, "tomorrow"]] as const) {
    for (const [sh, eh] of [...windows].sort((x, y) => x[0] - y[0])) {
      const start = istDateAt(y, m, d + dayOffset, sh);
      const end = istDateAt(y, m, d + dayOffset, eh);
      if (open ? !open(start, end) : start.getTime() < cutoff) continue;
      out.push({
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        day,
        label: `${hourLabel(sh)} – ${hourLabel(eh)}`.replace(" AM –", " –").replace(" PM – ", " – "),
      });
    }
  }
  return out;
}

/** A delivery window on a named day: bakery orders are taken many days ahead. */
export type DatedSlot = Omit<DeliverySlot, "day"> & {
  day: "today" | "tomorrow" | "later";
  /** The Indian calendar day, YYYY-MM-DD. */
  date: string;
};

/**
 * Every window from today to `days` days ahead (Indian time) that has not
 * ended. Which of them a basket may pick (preparation time, notice, selling
 * hours, order limit) is decided by the server.
 */
export function slotsAhead(now: Date, windows: ReadonlyArray<readonly [number, number]>, days: number): DatedSlot[] {
  const ist = new Date(now.getTime() + IST_OFFSET_MIN * 60_000);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth() + 1;
  const d = ist.getUTCDate();
  const sorted = [...windows].sort((a, b) => a[0] - b[0]);
  const out: DatedSlot[] = [];
  for (let off = 0; off <= days; off++) {
    for (const [sh, eh] of sorted) {
      const start = istDateAt(y, m, d + off, sh);
      const end = istDateAt(y, m, d + off, eh);
      if (end.getTime() <= now.getTime()) continue;
      out.push({
        startsAt: start.toISOString(),
        endsAt: end.toISOString(),
        day: off === 0 ? "today" : off === 1 ? "tomorrow" : "later",
        date: new Date(start.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10),
        label: `${hourLabel(sh)} – ${hourLabel(eh)}`.replace(" AM –", " –").replace(" PM – ", " – "),
      });
    }
  }
  return out;
}
