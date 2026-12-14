import { useEffect } from "react";
import { useRouter } from "expo-router";
import { Notifications, registerForPush } from "@/lib/push";
import { syncLangToProfile, useLang, useT } from "@/i18n";

/** Logged in: register this phone for delivery alerts; a tap opens that order. */
export function PushBridge() {
  const router = useRouter();
  const t = useT();
  const lang = useLang((s) => s.lang);
  useEffect(() => {
    registerForPush(t("pushChannelName")).catch(() => {});
    void syncLangToProfile(lang); // pushes come in the language chosen on this phone
    if (!Notifications) return;
    const open = (data: Record<string, unknown> | undefined) => {
      if (!data) return;
      // promos: the offer's products, or just Home
      if (data.kind === "promo") return data.offerId ? router.push(`/offer/${String(data.offerId)}`) : router.push("/(tabs)");
      // a shop's grocery offer: that product, the offer's products, or grocery Home
      if (data.kind === "grocery_offer") return data.productId ? router.push(`/grocery/item/${String(data.productId)}`) : data.list && data.offerId ? router.push(`/grocery/offer/${String(data.offerId)}`) : router.push("/(tabs)");
      // "order again": the Orders list, where last week's order has its Order again button
      if (data.kind === "reorder") return router.push("/(tabs)/orders");
      // a custom cake: its order once there is one, the request (the bakery's reply, the advance) until then
      if (data.kind === "cake" && data.requestId && !data.orderId) return router.push(`/bakery/custom/${String(data.requestId)}`);
      if (data.orderId) router.push(`/order/${String(data.orderId)}`);
    };
    const sub = Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data));
    Notifications.getLastNotificationResponseAsync()
      .then((r) => r && open(r.notification.request.content.data))
      .catch(() => {});
    return () => sub.remove();
  }, []);
  return null;
}
