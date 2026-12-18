import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { gpsBlock, reportLocationOff, startGps, stopGps, type GpsMode } from "@/lib/riderGps";
import { useT } from "@/i18n";

/**
 * Riders are offered orders from shops near where they are, so location must
 * stay on while online. When it is off the strip warns in red and the server
 * falls back to the rider's usual pincodes.
 *
 * Track while the rider is online: every 20 s on a trip, every 60 s idle.
 * Uses the background task when the build allows it, else foreground only.
 * Returns the mode so screens can warn when screen-off tracking is off.
 */
export function useRiderGps(online: boolean | undefined, onTrip: boolean) {
  const t = useT();
  const [mode, setMode] = useState<GpsMode | "off">("off");
  // Coming back to the app (e.g. from Settings) re-checks, so the strip goes once location is allowed.
  const [back, setBack] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && setBack((n) => n + 1));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!online) {
      stopGps().finally(() => !cancelled && setMode("off"));
      return () => {
        cancelled = true;
      };
    }
    startGps(onTrip, {
      title: t("bgLocTitle"),
      body: t("bgLocBody"),
      notifTitle: t("gpsNotifTitle"),
      notifBody: t("gpsNotifBody"),
    })
      .then((m) => !cancelled && setMode(m))
      .catch(() => !cancelled && setMode("denied"));
    return () => {
      cancelled = true;
    };
  }, [online, onTrip, back]);

  // The rider can switch the phone's Location off (or on again) at any time while
  // online: look every 20 s, and start over when what we show no longer matches.
  useEffect(() => {
    if (!online) return;
    const id = setInterval(() => {
      void gpsBlock().then((block) => {
        const shown = mode === "denied" || mode === "disabled" ? mode : null;
        if (block !== shown) setBack((n) => n + 1);
      });
    }, 20_000);
    return () => clearInterval(id);
  }, [online, mode]);

  // No location: the server forgets the last spot and offers by the rider's usual pincodes.
  useEffect(() => {
    if (online && (mode === "denied" || mode === "disabled")) reportLocationOff();
  }, [online, mode]);

  return mode;
}
