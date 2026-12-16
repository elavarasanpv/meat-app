import { Pressable, View } from "react-native";
import { AppText } from "./AppText";
import { Icon } from "./Icon";
import { canAddToHomeScreen, openInstallCard } from "./WebShell.web";
import { useT } from "@/i18n";
import { useTheme } from "@/theme";

/**
 * "Add to Home Screen" in Profile, for anyone who skipped the card or wants it again. A website
 * can't add itself to an iPhone's Home Screen, so this opens the card with the steps for the
 * browser in use (or Android Chrome's own install prompt). Hidden once opened from the Home Screen.
 */
export function WebInstallRow() {
  const { c } = useTheme();
  const t = useT();
  if (!canAddToHomeScreen()) return null;
  return (
    <>
      <View style={{ height: 1, backgroundColor: c.border, marginHorizontal: 14 }} />
      <Pressable onPress={openInstallCard} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14 }}>
        <Icon name="home" color={c.ink} size={20} />
        <View style={{ flex: 1 }}>
          <AppText variant="subtitle">{t("webAddRow")}</AppText>
          <AppText variant="caption" muted>{t("webAddRowSub")}</AppText>
        </View>
        <Icon name="chevronRight" color={c.muted} size={16} />
      </Pressable>
    </>
  );
}
