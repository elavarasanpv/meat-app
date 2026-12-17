import type { LatLng, Place } from "./pin";
import { loadGoogle } from "@/web/google.web";

/**
 * Web app geocoder: browsers have no built-in one (expo-location's is phone
 * only), so names come from Google, the same source Android's geocoder uses,
 * through the Maps JavaScript API (a browser key cannot call Google's web
 * service directly). Same answers as geocode.ts: a Place for the spot under
 * the pin, a point for a typed name. Rural pincodes are often missing or
 * coarse; pin.ts' near-centre rule (zoneFor) still decides the delivery area.
 */

/** Chettikulam: searches prefer places near our area. */
const NEAR = { lat: 8.2426, lng: 77.6759 };

const NO_PLACE: Place = { title: "", subtitle: "", pincode: null, street: null, parts: [] };

const uniq = (parts: (string | null | undefined)[]) => {
  const out: string[] = [];
  for (const p of parts) if (p && !out.includes(p)) out.push(p);
  return out;
};

/** Plus-codes, "Unnamed Road" and bare numbers are not names a person would recognise. */
const useless = (s: string | null | undefined) => !s || /^[A-Z0-9]{4,}\+[A-Z0-9]{2,}/.test(s) || /unnamed road/i.test(s) || /^[\d\/-]+$/.test(s);

async function geocode(request: google.maps.GeocoderRequest) {
  const maps = await loadGoogle();
  try {
    const { results } = await new maps.Geocoder().geocode(request);
    return results;
  } catch (e) {
    // ZERO_RESULTS comes back as an error; it just means "nothing here".
    if ((e as { code?: string }).code === "ZERO_RESULTS") return [];
    throw e;
  }
}

export async function describePlace(p: LatLng): Promise<Place> {
  const results = await geocode({ location: p });
  // The first answer is often only a plus-code; the first real address carries the names.
  const best = results.find((r) => !r.types.includes("plus_code")) ?? results[0];
  if (!best) return NO_PLACE;
  const pick = (type: string, from = best) => from.address_components.find((c) => c.types.includes(type))?.long_name ?? null;
  const any = (type: string) => results.map((r) => pick(type, r)).find(Boolean) ?? null;

  const streetName = pick("premise") ?? pick("route");
  const street = useless(streetName) ? null : streetName;
  // As Android names them: area, district, town, state.
  const parts = uniq([pick("sublocality_level_1") ?? pick("neighborhood"), pick("administrative_area_level_3") ?? pick("administrative_area_level_2"), pick("locality"), pick("administrative_area_level_1")]);
  const code = pick("postal_code") ?? any("postal_code");
  const pincode = code && /^\d{6}$/.test(code) ? code : null;
  const title = street ?? parts[0] ?? "";
  return { title, subtitle: uniq([...parts, pincode]).filter((s) => s !== title).join(", "), pincode, street, parts };
}

export async function findPlace(query: string): Promise<LatLng | null> {
  const q = query.trim();
  if (!q) return null;
  const near = { south: NEAR.lat - 0.5, north: NEAR.lat + 0.5, west: NEAR.lng - 0.5, east: NEAR.lng + 0.5 };
  const [r] = await geocode({ address: q, bounds: near, componentRestrictions: { country: "IN" } });
  const at = r?.geometry.location;
  return at ? { lat: at.lat(), lng: at.lng() } : null;
}
