import type { LatLng, Place } from "./pin";

/**
 * Web app geocoder: browsers have no built-in one (expo-location's is phone
 * only), so names come from Mapbox, with India's worldview. Same answers as
 * geocode.ts: a Place for the spot under the pin, a point for a typed name.
 * Rural pincodes are often missing or coarse here too; pin.ts' near-centre
 * rule (zoneFor) still decides the delivery area.
 */

const TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? "";
const API = "https://api.mapbox.com/search/geocode/v6";
/** Chettikulam: searches prefer places near our area. */
const NEAR = "77.6759,8.2426";

const NO_PLACE: Place = { title: "", subtitle: "", pincode: null, street: null, parts: [] };

const uniq = (parts: (string | null | undefined)[]) => {
  const out: string[] = [];
  for (const p of parts) if (p && !out.includes(p)) out.push(p);
  return out;
};

type Named = { name?: string } | undefined;
type Feature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    feature_type?: string;
    name?: string;
    coordinates?: { longitude: number; latitude: number };
    context?: { address?: Named; street?: Named; neighborhood?: Named; postcode?: Named; locality?: Named; place?: Named; district?: Named; region?: Named };
  };
};

async function get(path: string, params: Record<string, string>): Promise<Feature[]> {
  if (!TOKEN) return [];
  const q = new URLSearchParams({ ...params, language: "en", worldview: "in", access_token: TOKEN });
  const res = await fetch(`${API}/${path}?${q}`);
  if (!res.ok) throw new Error(`geocoder ${res.status}`);
  const json = (await res.json()) as { features?: Feature[] };
  return json.features ?? [];
}

/** Plus-codes, "Unnamed Road" and bare numbers are not names a person would recognise. */
const useless = (s: string | null | undefined) => !s || /^[A-Z0-9]{4,}\+[A-Z0-9]{2,}/.test(s) || /unnamed road/i.test(s) || /^[\d\/-]+$/.test(s);

export async function describePlace(p: LatLng): Promise<Place> {
  const [f] = await get("reverse", { longitude: String(p.lng), latitude: String(p.lat), limit: "1" });
  const props = f?.properties;
  if (!props) return NO_PLACE;
  const kind = props.feature_type ?? "";
  const ctx = props.context ?? {};
  const own = (types: string[]) => (types.includes(kind) ? props.name : undefined);
  const streetName = own(["address", "street"]) ?? ctx.street?.name;
  const street = useless(streetName) ? null : streetName!;
  const parts = uniq([own(["neighborhood", "locality"]) ?? ctx.neighborhood?.name, ctx.locality?.name, own(["place"]) ?? ctx.place?.name, own(["district"]) ?? ctx.district?.name, ctx.region?.name]);
  const code = own(["postcode"]) ?? ctx.postcode?.name;
  const pincode = code && /^\d{6}$/.test(code) ? code : null;
  const title = street ?? parts[0] ?? "";
  return { title, subtitle: uniq([...parts, pincode]).filter((s) => s !== title).join(", "), pincode, street, parts };
}

export async function findPlace(query: string): Promise<LatLng | null> {
  const q = query.trim();
  if (!q) return null;
  const [f] = await get("forward", { q, country: "in", proximity: NEAR, limit: "1" });
  const c = f?.properties?.coordinates;
  if (c) return { lat: c.latitude, lng: c.longitude };
  const g = f?.geometry?.coordinates;
  return g ? { lat: g[1], lng: g[0] } : null;
}
