import { useEffect, useState } from "react";
import { create } from "zustand";
import { Alert, Pressable, View, type AlertButton } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { enableWebPush, type EnableResult, isIos, isStandalone, serviceWorker, webPushState } from "@/lib/push.web";
import { selfHandled } from "@/hooks/useKeyboard.web";
import { useSplashDone } from "@/store/splash";
// Loaded at start so its first-tap unlock is in place before any order sound is needed.
import "@/lib/sounds.web";
import { useT } from "@/i18n";
import { radius, useTheme } from "@/theme";

/**
 * Web app extras, mounted once at the root:
 *  • the service worker (notifications),
 *  • Alert.alert made to work (react-native-web's does nothing),
 *  • order sounds allowed to play (unlocked on the first tap, see sounds.web.ts),
 *  • the app fitted above the iPhone keyboard,
 *  • a card that asks, once in a while, to add the app to the Home Screen
 *    (iPhone: only then can it get notifications) or to turn notifications on.
 */

// ── Alert.alert → the browser's own dialogs ──
Alert.alert = (title: string, message?: string, buttons?: AlertButton[]) => {
  const text = [title, message].filter(Boolean).join("\n\n");
  const list = buttons?.length ? buttons : [{ text: "OK" }];
  if (list.length === 1) {
    window.alert(text);
    list[0].onPress?.();
    return;
  }
  // Two or more: OK runs the last non-cancel button, Cancel the cancel one.
  const cancel = list.find((b) => b.style === "cancel");
  const action = [...list].reverse().find((b) => b !== cancel) ?? list[list.length - 1];
  if (window.confirm(text)) action.onPress?.();
  else cancel?.onPress?.();
};

void serviceWorker();

// ── Keyboard: iPhone Safari lays the keyboard over the page instead of shrinking it, which hides
// bottom buttons ("Confirm", "Place order"). Fit the app to the space above the keyboard, as Android
// does. Screens that make their own room (useKeyboardHeight: login, OTP, cake forms) keep the full
// height and get the keyboard's height instead; doing both would take that room away twice.
const viewport = window.visualViewport;
if (viewport) {
  const root = document.getElementById("root");
  const fit = () => {
    if (!root || Math.abs(viewport.scale - 1) > 0.01) return; // pinch-zoomed: leave the layout alone
    root.style.height = selfHandled() ? "" : `${Math.round(viewport.height)}px`;
    if (window.scrollY !== 0) window.scrollTo(0, 0); // Safari scrolls the page up to show the field; the app now fits
    // Keep the box being typed in visible inside the (now shorter) screen.
    const field = document.activeElement as HTMLElement | null;
    if (field && (field.tagName === "INPUT" || field.tagName === "TEXTAREA")) {
      setTimeout(() => {
        field.scrollIntoView({ block: "center", behavior: "smooth" });
        window.scrollTo(0, 0);
      }, 250); // after a screen's own keyboard animation (login folds its picture) has settled
    }
  };
  viewport.addEventListener("resize", fit);
  viewport.addEventListener("scroll", () => window.scrollY !== 0 && window.scrollTo(0, 0));
  fit();
}

/** Android Chrome offers a real "Install" prompt; keep it for our button. */
type InstallEvent = Event & { prompt: () => Promise<void> };
let installEvent: InstallEvent | null = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvent = e as InstallEvent;
});

const SNOOZE_KEY = "thanjozmart.web-card-snoozed";
const SNOOZE_DAYS = 3;
const snoozed = () => Number(localStorage.getItem(SNOOZE_KEY) ?? 0) > Date.now();
const snooze = () => localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_DAYS * 86_400_000));

type Card = "add-ios" | "add-android" | "install" | "push" | null;

/** Which browser's steps to show for "Add to Home Screen" on iPhone. */
function iosBrowser(): "safari" | "chrome" | "other" {
  const ua = navigator.userAgent;
  if (/CriOS/.test(ua)) return "chrome";
  if (/FxiOS|EdgiOS|OPiOS/.test(ua)) return "other";
  return "safari";
}

const STEPS = { safari: "webAddSteps", chrome: "webAddStepsChrome", other: "webAddStepsOther" } as const;

/** `asked`: the person tapped "Add to Home Screen" in Profile, so show it even if snoozed. */
function pickCard(asked = false): Card {
  if (!asked && snoozed()) return null;
  if (!isStandalone()) {
    if (installEvent) return "install";
    if (isIos()) return "add-ios";
    if (asked) return "add-android";
  }
  return webPushState() === "ask" ? "push" : null;
}

/** After "Turn on": say plainly when it didn't work (closed popup, switched off in Settings, or a fault, with its detail for support). */
export function explainPushResult(r: EnableResult, t: ReturnType<typeof useT>) {
  if (r.state === "on" && !r.problem) return;
  if (r.state === "blocked") window.alert(t("webPushRowBlocked"));
  else if (r.problem === "dismissed") window.alert(t("webPushDismissed"));
  else window.alert(`${t("webPushFailed")}\n\n(${r.problem ?? r.state})`);
}

/** Profile's "Add to Home Screen" row opens the card through this. */
const useCardRequest = create<{ n: number }>(() => ({ n: 0 }));
export const openInstallCard = () => useCardRequest.setState((s) => ({ n: s.n + 1 }));
/** Whether that row is worth showing: not already opened from the Home Screen. */
export const canAddToHomeScreen = () => !isStandalone();

export function WebShell({ signedIn }: { signedIn: boolean }) {
  const { c } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const splashDone = useSplashDone((s) => s.done);
  const [card, setCard] = useState<Card>(null);
  const [busy, setBusy] = useState(false);

  // A few seconds after the app is up (never over the opening animation or the login).
  useEffect(() => {
    if (!signedIn || !splashDone) return;
    const id = setTimeout(() => setCard(pickCard()), 4000);
    return () => clearTimeout(id);
  }, [signedIn, splashDone]);

  // Asked for from Profile: at once, snoozed or not.
  const asked = useCardRequest((s) => s.n);
  useEffect(() => {
    if (asked) setCard(pickCard(true));
  }, [asked]);

  if (!card) return null;

  const close = () => {
    snooze();
    setCard(null);
  };
  const turnOn = async () => {
    setBusy(true);
    const result = await enableWebPush();
    setBusy(false);
    setCard(null);
    explainPushResult(result, t);
  };
  const install = async () => {
    await installEvent?.prompt().catch(() => {});
    installEvent = null;
    setCard(null);
  };

  const title = card === "push" ? t("webPushTitle") : t("webAddTitle");
  const body = card === "push" ? t("webPushBody") : t("webAddBody");

  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: 0, top: 0, justifyContent: "flex-end", zIndex: 1000 }}>
      <Pressable onPress={close} accessibilityLabel={t("webNotNow")} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.35)" }} />
      <View style={{ margin: 12, marginBottom: 12 + insets.bottom, padding: 20, gap: 12, borderRadius: radius.card, backgroundColor: c.surface, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 16 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
            <Icon name={card === "push" ? "bell" : "home"} color={c.primary} size={22} />
          </View>
          <AppText variant="title" style={{ flex: 1, fontSize: 18 }}>{title}</AppText>
        </View>
        <AppText variant="body" muted>{body}</AppText>
        {card === "add-ios" || card === "add-android" ? (
          <View style={{ padding: 12, borderRadius: 14, backgroundColor: c.tint }}>
            <AppText variant="bodyBold">
              {t(card === "add-android" ? "webAddStepsAndroid" : STEPS[iosBrowser()])}
            </AppText>
          </View>
        ) : null}
        {card === "push" ? <Button label={t("webPushOn")} onPress={turnOn} loading={busy} /> : null}
        {card === "install" ? <Button label={t("webInstall")} onPress={install} /> : null}
        <Button label={t("webNotNow")} variant="soft" onPress={close} />
      </View>
    </View>
  );
}
