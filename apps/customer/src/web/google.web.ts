/// <reference types="google.maps" />
/**
 * Google Maps for the web app (the phone app uses Google Maps through react-native-maps).
 * Loaded only when a map or a place lookup is first needed. `region=IN` makes Google
 * draw India's official borders and prefer Indian answers.
 *
 * The key is a browser key: in Google Cloud it is limited to our web addresses and to
 * the Maps JavaScript and Geocoding APIs, so it is safe inside the page.
 */

export const GOOGLE_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_WEB_KEY ?? "";

type Maps = typeof google.maps;

let loading: Promise<Maps> | null = null;
let authFailed = false;
const authListeners = new Set<() => void>();

/** Google calls this when the key is wrong or not allowed on this address. */
(window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => {
  authFailed = true;
  console.warn("[map] Google refused the key (check EXPO_PUBLIC_GOOGLE_MAPS_WEB_KEY and its website list)");
  authListeners.forEach((fn) => fn());
};

/** For the map: hear about a refused key, to say so instead of showing a grey box. */
export function onAuthFailure(fn: () => void) {
  if (authFailed) fn();
  authListeners.add(fn);
  return () => void authListeners.delete(fn);
}

export function loadGoogle(): Promise<Maps> {
  if (!GOOGLE_KEY) return Promise.reject(new Error("no key"));
  loading ??= new Promise<Maps>((resolve, reject) => {
    const callback = "__thanjozmartMapsReady";
    (window as unknown as Record<string, unknown>)[callback] = () => {
      Promise.all([google.maps.importLibrary("maps"), google.maps.importLibrary("geocoding")])
        .then(() => resolve(google.maps))
        .catch(reject);
    };
    const s = document.createElement("script");
    const q = new URLSearchParams({ key: GOOGLE_KEY, v: "weekly", region: "IN", language: "en", loading: "async", callback });
    s.src = `https://maps.googleapis.com/maps/api/js?${q}`;
    s.async = true;
    s.onerror = () => {
      loading = null; // offline: try again next time
      reject(new Error("maps script"));
    };
    document.head.appendChild(s);
  });
  return loading;
}
