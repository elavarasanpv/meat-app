import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText } from "./AppText";
import { Icon } from "./Icon";
import { canAddToHomeScreen, explainPushResult, openInstallCard } from "./WebShell.web";
import { enableWebPush, webPushState, type WebPushState } from "@/lib/push.web";
import { useT } from "@/i18n";
import { useTheme } from "@/theme";

/**
 * Profile rows for the web app (the phone app shows nothing here):
 *  • in a browser tab: "Add to Home Screen". A website can't add itself, so this opens the
 *    card with the steps for the browser in use (or Android Chrome's own install prompt);
 *  • opened from the Home Screen: "Order updates", to turn notifications on at any time
 *    (the login card may have been dismissed), or say where to switch them back on.
 */
export function WebInstallRow() {
  const { c } = useTheme();
  const t = useT();
  const [push, setPush] = useState<WebPushState>(webPushState);
  const [busy, setBusy] = useState(false);

  if (canAddToHomeScreen()) {
    return (
      <Row icon="home" title={t("webAddRow")} sub={t("webAddRowSub")} onPress={openInstallCard} right={<Icon name="chevronRight" color={c.muted} size={16} />} />
    );
  }
  if (push === "unsupported" || push === "needs-home-screen") return null;

  const turnOn = async () => {
    setBusy(true);
    const result = await enableWebPush();
    setPush(result.state);
    setBusy(false);
    explainPushResult(result, t);
  };
  const sub = push === "on" ? t("webPushRowOn") : push === "blocked" ? t("webPushRowBlocked") : t("webPushBody");
  return (
    <Row
      icon="bell"
      title={t("webPushTitle")}
      sub={sub}
      onPress={push === "ask" && !busy ? turnOn : undefined}
      right={
        push === "ask" ? (
          <View style={{ paddingHorizontal: 14, height: 34, borderRadius: 17, backgroundColor: c.primary, justifyContent: "center", opacity: busy ? 0.6 : 1 }}>
            <AppText variant="label" color="#FFFFFF">{t("webPushOn")}</AppText>
          </View>
        ) : push === "on" ? (
          <Icon name="check" color={c.success} size={18} strokeWidth={2.6} />
        ) : null
      }
    />
  );
}

function Row({ icon, title, sub, onPress, right }: { icon: "home" | "bell"; title: string; sub: string; onPress?: () => void; right: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <>
      <View style={{ height: 1, backgroundColor: c.border, marginHorizontal: 14 }} />
      <Pressable onPress={onPress} disabled={!onPress} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14 }}>
        <Icon name={icon} color={c.ink} size={20} />
        <View style={{ flex: 1 }}>
          <AppText variant="subtitle">{title}</AppText>
          <AppText variant="caption" muted>{sub}</AppText>
        </View>
        {right}
      </Pressable>
    </>
  );
}
