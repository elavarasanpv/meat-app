import * as Location from "expo-location";

/** Ask for the phone's location (the pin screen). The web app has its own version (askLocation.web.ts). */
export async function askLocation(): Promise<"granted" | "denied" | "undetermined"> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  return status;
}

/** Extra watch options for the web app only; the phone app's watch is unchanged. */
export const WATCH_EXTRA = {};
