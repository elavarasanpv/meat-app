import * as Location from "expo-location";
import type { LatLng, Place } from "./pin";

// Kept apart from pin.ts so the web app can use its own geocoder (geocode.web.ts).
const NO_PLACE: Place = { title: "", subtitle: "", pincode: null, street: null, parts: [] };

const uniq = (parts: (string | null | undefined)[]) => {
  const out: string[] = [];
  for (const p of parts) if (p && !out.includes(p)) out.push(p);
  return out;
};

/**
 * Name the spot under the pin ("Main Road · Chettikulam, Tirunelveli 627120").
 * Uses the phone's own geocoder (Google on Android), so no API key is needed.
 */
export async function describePlace(p: LatLng): Promise<Place> {
  const [r] = await Location.reverseGeocodeAsync({ latitude: p.lat, longitude: p.lng });
  if (!r) return NO_PLACE;
  // On rural roads `name` is often just the plus-code; prefer a street or village.
  const useless = (s: string | null) => !s || /^[A-Z0-9]{4,}\+[A-Z0-9]{2,}/.test(s) || /unnamed road/i.test(s) || /^[\d\/-]+$/.test(s);
  const street = (useless(r.name) ? null : r.name) ?? (useless(r.street) ? null : r.street) ?? null;
  const parts = uniq([r.district, r.subregion, r.city, r.region]);
  const pincode = r.postalCode && /^\d{6}$/.test(r.postalCode) ? r.postalCode : null;
  const title = street ?? parts[0] ?? "";
  return { title, subtitle: uniq([...parts, pincode]).filter((s) => s !== title).join(", "), pincode, street, parts };
}

/** Find a village / street by name, biased to our area. Returns null when nothing matched. */
export async function findPlace(query: string): Promise<LatLng | null> {
  const q = query.trim();
  if (!q) return null;
  const biased = /tamil nadu|india/i.test(q) ? q : `${q}, Tirunelveli, Tamil Nadu, India`;
  let [r] = await Location.geocodeAsync(biased);
  if (!r) [r] = await Location.geocodeAsync(q);
  return r ? { lat: r.latitude, lng: r.longitude } : null;
}
