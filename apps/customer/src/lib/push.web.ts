import type * as NotificationsT from "expo-notifications";
import { supabase } from "./supabase";

/**
 * Web app push (the phone app uses push.ts). Standard Web Push: the browser
 * gives a subscription, saved in push_tokens with platform "web" (the token
 * is the subscription as JSON); the API sends to it with our VAPID key and
 * public/sw.js shows the notification.
 *
 * iPhone: only an app added to the Home Screen (iOS 16.4+) can get push, and
 * the permission prompt only appears after a tap, so registerForPush never
 * asks by itself: it re-saves an existing permission, and enableWebPush (a
 * button) asks. The sound is the phone's standard one.
 */

const VAPID_KEY = process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY ?? "";
const OPEN_MSG = "thanjozmart-push-open";

export const DELIVERY_CHANNEL = "delivery";
export const OFFERS_CHANNEL = "offers";
export const pushAvailable = true;

export type WebPushState = "unsupported" | "needs-home-screen" | "ask" | "on" | "blocked";

const hasWindow = typeof window !== "undefined";
const swSupported = hasWindow && "serviceWorker" in navigator;

/** iPhone/iPad Safari (iPadOS reports itself as a Mac with touch). */
export function isIos() {
  if (!hasWindow) return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** Opened from the Home Screen icon rather than a browser tab. */
export function isStandalone() {
  if (!hasWindow) return false;
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

let registration: Promise<ServiceWorkerRegistration | null> | null = null;
/** The service worker carries push; registered once, at start. */
export function serviceWorker() {
  registration ??= swSupported ? navigator.serviceWorker.register("/sw.js").catch(() => null) : Promise.resolve(null);
  return registration;
}

export function webPushState(): WebPushState {
  if (!hasWindow || !swSupported || !VAPID_KEY) return "unsupported";
  if (!("PushManager" in window) || !("Notification" in window)) return isIos() && !isStandalone() ? "needs-home-screen" : "unsupported";
  if (Notification.permission === "granted") return "on";
  if (Notification.permission === "denied") return "blocked";
  return "ask";
}

function keyBytes(base64url: string) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
}

async function subscription() {
  const reg = await serviceWorker();
  if (!reg) return null;
  await navigator.serviceWorker.ready;
  return (await reg.pushManager.getSubscription()) ?? reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_KEY) });
}

async function save(token: string) {
  const { data: session } = await supabase.auth.getSession();
  const uid = session.session?.user.id;
  if (!uid) throw new Error("not signed in");
  // This browser alerts only the account signed in on it; plain save if the database function isn't there.
  const { error } = await supabase.rpc("claim_push_token", { p_token: token, p_platform: "web" });
  if (!error) return;
  const { error: upsertError } = await supabase.from("push_tokens").upsert({ profile_id: uid, token, platform: "web", updated_at: new Date().toISOString() });
  if (upsertError) throw new Error(`save: ${upsertError.message}`);
}

async function subscribeAndSave(): Promise<{ token: string | null; reason?: string }> {
  const sub = await subscription();
  if (!sub) return { token: null, reason: "no-service-worker" };
  const token = JSON.stringify(sub.toJSON());
  await save(token);
  return { token };
}

/** On every launch while signed in: keeps an already-allowed browser saved. Never shows a prompt. */
export async function registerForPush(_channelName?: string): Promise<{ token: string | null; reason?: string }> {
  try {
    const state = webPushState();
    if (state !== "on") return { token: null, reason: state };
    return await subscribeAndSave();
  } catch (e) {
    return { token: null, reason: (e as Error).message };
  }
}

export type EnableResult = {
  state: WebPushState;
  /** Why it isn't on: "dismissed" (the popup was closed without Allow) or what failed while subscribing. */
  problem?: string;
};

/** From a tap ("Turn on"): asks for permission, then subscribes. Says what went wrong, so the screen can tell the person. */
export async function enableWebPush(): Promise<EnableResult> {
  const before = webPushState();
  if (before !== "ask" && before !== "on") return { state: before };
  try {
    // Nothing may be awaited before this: iPhone shows the popup only straight from the tap.
    const answer = before === "on" ? "granted" : await Notification.requestPermission();
    if (answer === "default") return { state: webPushState(), problem: "dismissed" };
    if (answer !== "granted") return { state: webPushState() };
    const { token, reason } = await subscribeAndSave();
    return token ? { state: webPushState() } : { state: webPushState(), problem: reason ?? "no subscription" };
  } catch (e) {
    return { state: webPushState(), problem: (e as Error)?.message || String(e) };
  }
}

/** Signing out: this browser stops getting the leaving account's notifications. */
export async function unregisterPush() {
  try {
    const reg = await serviceWorker();
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    await supabase.from("push_tokens").delete().eq("token", JSON.stringify(sub.toJSON()));
    await sub.unsubscribe();
  } catch {
    /* nothing registered */
  }
}

// ── Taps: the same two calls PushBridge uses on the phone, fed by the service worker ──

type Data = Record<string, unknown>;
type Response = { notification: { request: { content: { data: Data } } } };
const asResponse = (data: Data): Response => ({ notification: { request: { content: { data } } } });

/** Opened from a notification while closed: sw.js put its data in the address (?push=…). Read before the router moves on. */
let launchData: Data | null = null;
if (hasWindow) {
  const raw = new URLSearchParams(window.location.search).get("push");
  if (raw) {
    try {
      launchData = JSON.parse(raw) as Data;
    } catch {
      launchData = null;
    }
    window.history.replaceState(null, "", window.location.pathname);
  }
  void serviceWorker();
}

const webNotifications = {
  addNotificationResponseReceivedListener(fn: (r: Response) => void) {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === OPEN_MSG) fn(asResponse((e.data.data ?? {}) as Data));
    };
    if (swSupported) navigator.serviceWorker.addEventListener("message", onMessage);
    return { remove: () => swSupported && navigator.serviceWorker.removeEventListener("message", onMessage) };
  },
  async getLastNotificationResponseAsync() {
    const data = launchData;
    launchData = null;
    return data ? asResponse(data) : null;
  },
};

/** Only what PushBridge calls; it handles a tap exactly as on the phone. */
export const Notifications = webNotifications as unknown as typeof NotificationsT;
