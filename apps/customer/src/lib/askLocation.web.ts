/**
 * Web app: ask the browser for the location directly. expo-location's web version needs the
 * Permissions API (missing on older iPhones) and asks for a coarse fix. Here iPhone shows its
 * "Allow Thanjozmart to use your location?" popup and we ask for precise GPS.
 */
export function askLocation(): Promise<"granted" | "denied" | "undetermined"> {
  if (!("geolocation" in navigator)) return Promise.resolve("denied");
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve("granted"),
      // Refused → denied. A timeout or no signal still means the person allowed it: the watch keeps trying.
      (e) => resolve(e.code === e.PERMISSION_DENIED ? "denied" : "granted"),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  });
}

/** Browsers give a rough Wi-Fi guess unless asked for GPS; the pin needs the real spot. */
export const WATCH_EXTRA = { enableHighAccuracy: true, maximumAge: 0 };
