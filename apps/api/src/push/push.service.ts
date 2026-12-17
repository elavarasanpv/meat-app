import { Injectable } from "@nestjs/common";
import webpush from "web-push";
import { SupabaseService } from "../supabase.service";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

export type PushMessage = {
  title: string;
  body: string;
  /** Tamil title/body, used for readers whose profile language is Tamil. */
  ta?: { title: string; body: string };
  /** Read by the app when the notification is tapped (e.g. { kind: "offer", orderId }). */
  data?: Record<string, unknown>;
  /**
   * Android channel: "orders" is the partner app's loud chop-and-chime ring,
   * "delivery" the customer app's happy parcel jingle.
   */
  channelId?: "orders" | "delivery" | "offers" | "default";
};

/**
 * Sends notifications through Expo's push service (which relays to Google's
 * FCM on Android), and to the customer web app (iPhone Home Screen app,
 * browsers) with standard Web Push. Fire-and-forget: a push failure never
 * blocks an order. Tokens Expo reports as no longer registered, and web
 * subscriptions the browser has dropped, are deleted. The native iOS app is
 * on hold and has no Apple push key, so "ios" tokens are skipped.
 *
 * Web rows: push_tokens.platform = "web", token = the browser's subscription
 * as JSON. Sent only when VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set.
 */
type Row = { token: string; platform?: string; profiles: unknown };
const NONE = { sent: 0, failed: 0 };

@Injectable()
export class PushService {
  constructor(private readonly supabase: SupabaseService) {}

  async toProfiles(profileIds: string[], msg: PushMessage): Promise<{ sent: number; failed: number }> {
    const ids = [...new Set(profileIds)].filter(Boolean);
    if (!ids.length) return { sent: 0, failed: 0 };
    const { data: rows } = await this.supabase.admin.from("push_tokens").select("token, platform, profiles(lang)").in("profile_id", ids).in("platform", ["android", "web"]);
    return this.split((rows ?? []) as Row[], msg);
  }

  /** Everyone with a given role (promos): tokens are read straight off the role, no id list needed. */
  async toRoles(roles: string[], msg: PushMessage): Promise<{ sent: number; failed: number }> {
    const { data: rows } = await this.supabase.admin.from("push_tokens").select("token, platform, profiles!inner(lang, role)").in("profiles.role", roles).in("platform", ["android", "web"]);
    return this.split((rows ?? []) as Row[], msg);
  }

  /** Sends English or Tamil to each token by its profile language: Expo tokens to Expo, web subscriptions by Web Push. */
  private async split(rows: Row[], msg: PushMessage) {
    const seen = new Set<string>();
    const en: string[] = [];
    const ta: string[] = [];
    const webEn: string[] = [];
    const webTa: string[] = [];
    for (const r of rows) {
      const token = r.token;
      if (seen.has(token)) continue;
      const web = r.platform === "web";
      if (!web && !token.startsWith("ExponentPushToken[")) continue;
      seen.add(token);
      const tamil = (r.profiles as { lang?: string } | null)?.lang === "ta" && !!msg.ta;
      (web ? (tamil ? webTa : webEn) : tamil ? ta : en).push(token);
    }
    const inTamil = msg.ta ? { ...msg, title: msg.ta.title, body: msg.ta.body } : msg;
    const results = await Promise.all([
      this.toTokens(en, msg),
      ta.length ? this.toTokens(ta, inTamil) : NONE,
      webEn.length ? this.toWeb(webEn, msg) : NONE,
      webTa.length ? this.toWeb(webTa, inTamil) : NONE,
    ]);
    return results.reduce((s, r) => ({ sent: s.sent + r.sent, failed: s.failed + r.failed }), NONE);
  }

  private vapid: boolean | null = null;
  /** Web Push needs our VAPID key pair (see .env.example); without it web rows are skipped. */
  private webReady() {
    if (this.vapid !== null) return this.vapid;
    const pub = process.env.VAPID_PUBLIC_KEY;
    const priv = process.env.VAPID_PRIVATE_KEY;
    this.vapid = !!(pub && priv);
    if (this.vapid) webpush.setVapidDetails(process.env.VAPID_SUBJECT || "https://thanjozmart.com", pub!, priv!);
    else console.warn("[push] VAPID keys not set: web app notifications are off");
    return this.vapid;
  }

  /** Web app notifications. public/sw.js in the customer app shows { title, body, data }. */
  async toWeb(tokens: string[], msg: PushMessage): Promise<{ sent: number; failed: number }> {
    if (!tokens.length || !this.webReady()) return NONE;
    const payload = JSON.stringify({ title: msg.title, body: msg.body, data: msg.data ?? {} });
    const ttl = msg.channelId === "offers" ? 6 * 3600 : 300; // as on Android: an order alert is useless after 5 minutes
    let sent = 0;
    let failed = 0;
    const dead: string[] = [];
    await Promise.all(
      tokens.map(async (token) => {
        try {
          const sub = JSON.parse(token) as webpush.PushSubscription;
          await webpush.sendNotification(sub, payload, { TTL: ttl, urgency: msg.channelId === "offers" ? "normal" : "high" });
          sent += 1;
        } catch (e) {
          failed += 1;
          const status = (e as { statusCode?: number }).statusCode;
          // 404/410: the browser dropped this subscription (app removed, permission taken back).
          if (status === 404 || status === 410 || e instanceof SyntaxError) dead.push(token);
          else console.warn("[push] web", status ?? "", (e as Error).message);
        }
      }),
    );
    if (dead.length) await this.supabase.admin.from("push_tokens").delete().in("token", dead);
    return { sent, failed };
  }

  async toTokens(tokens: string[], msg: PushMessage): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < tokens.length; i += 100) {
      const batch = tokens.slice(i, i + 100);
      const messages = batch.map((to) => ({
        to,
        title: msg.title,
        body: msg.body,
        data: msg.data ?? {},
        sound: "default",
        priority: "high",
        channelId: msg.channelId ?? "orders",
        ttl: msg.channelId === "offers" ? 6 * 3600 : 300, // an order alert is useless after 5 minutes; a promo can wait for the phone
      }));
      try {
        const res = await fetch(EXPO_PUSH_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(messages),
        });
        const json = (await res.json()) as { data?: { status: string; details?: { error?: string }; message?: string }[] };
        const tickets = json.data ?? [];
        const dead: string[] = [];
        tickets.forEach((t, k) => {
          if (t.status === "ok") sent += 1;
          else {
            failed += 1;
            if (t.details?.error === "DeviceNotRegistered") dead.push(batch[k]);
            else console.warn("[push]", t.details?.error ?? t.message);
          }
        });
        if (dead.length) await this.supabase.admin.from("push_tokens").delete().in("token", dead);
      } catch (e) {
        failed += batch.length;
        console.warn("[push] send failed", (e as Error).message);
      }
    }
    return { sent, failed };
  }
}
