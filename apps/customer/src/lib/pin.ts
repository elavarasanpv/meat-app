import { haversineKm } from "@thanjozmart/shared";
import { create } from "zustand";

export type LatLng = { lat: number; lng: number };

/** What the map picker found at a spot: a human name for the pin plus the pincode if known. */
export type Place = {
  title: string;
  subtitle: string;
  pincode: string | null;
  /** A real street or building name, when the geocoder has one (rural spots often don't). */
  street: string | null;
  /** Village / taluk / district / state, nearest first. */
  parts: string[];
};

/** The spot confirmed on the full-screen picker, handed to the address form. */
export type PinDraft = LatLng & Pick<Place, "title" | "subtitle" | "pincode">;

type DraftState = { draft: PinDraft | null; set: (d: PinDraft) => void; clear: () => void };
export const usePinDraft = create<DraftState>((set) => ({
  draft: null,
  set: (draft) => set({ draft }),
  clear: () => set({ draft: null }),
}));

/** Chettikulam town centre — where the map opens when nothing else is known. */
export const DEFAULT_CENTER: LatLng = { lat: 8.2426, lng: 77.6759 };

export const NO_PLACE: Place = { title: "", subtitle: "", pincode: null, street: null, parts: [] };

const uniq = (parts: (string | null | undefined)[]) => {
  const out: string[] = [];
  for (const p of parts) if (p && !out.includes(p)) out.push(p);
  return out;
};

// Naming a spot and finding a place by name: the phone's geocoder on Android
// (geocode.ts), Google's JavaScript API in the web app (geocode.web.ts).
export { describePlace, findPlace } from "./geocode";

export type Zone = { pincode: string; lat: number | null; lng: number | null; area: string | null };

/** A spot this close to a served area's centre is in that area, whatever pincode the geocoder says. */
const NEAR_CENTRE_KM = 5;

/**
 * The delivery area a spot belongs to, or null when we don't deliver there.
 * A served pincode from the geocoder is enough. But the phone's geocoder is
 * coarse in villages (Chettikulam's own centre comes back as the taluk town's
 * pincode), so distance to our area centres decides everything else.
 */
export function zoneFor(p: LatLng, pincode: string | null, zones: Zone[]): Zone | null {
  const byPincode = pincode ? zones.find((z) => z.pincode === pincode) : undefined;
  if (byPincode) return byPincode;
  let best: Zone | null = null;
  let bestKm = NEAR_CENTRE_KM;
  for (const z of zones) {
    if (z.lat == null || z.lng == null) continue;
    const km = haversineKm(p, { lat: z.lat, lng: z.lng });
    if (km <= bestKm) [best, bestKm] = [z, km];
  }
  return best;
}

/** How to name a spot once its area is known: our area name and pincode win over the geocoder's guess. */
export function nameFor(place: Place, zone: Zone | null): { title: string; subtitle: string } {
  if (!zone) return { title: place.title, subtitle: place.subtitle };
  const area = zone.area ?? zone.pincode;
  const title = place.street ?? area;
  return { title, subtitle: uniq([area, ...place.parts, zone.pincode]).filter((s) => s !== title).join(", ") };
}
