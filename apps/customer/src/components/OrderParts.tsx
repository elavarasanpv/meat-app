import { Pressable, View } from "react-native";
import { AppText } from "@/components/AppText";
import { ShopLogo } from "@/components/BakeryShops";
import { Icon } from "@/components/Icon";
import { StatusBadge } from "@/components/StatusBadge";
import type { OrderPart } from "@/hooks/useOrders";
import { useT } from "@/i18n";
import { useTheme } from "@/theme";

/**
 * A bakery order bought at two bakeries: the customer placed one order, and
 * each bakery prepares and delivers its part. This card says so, shows where
 * each part is, and switches the page between them. Nothing for one bakery.
 */
export function OrderParts({ parts, total, current, onOpen }: { parts: OrderPart[]; total: number; /** The part the page is showing. */ current?: string; onOpen: (id: string) => void }) {
  const { c } = useTheme();
  const t = useT();
  if (parts.length < 2) return null;
  // Once the rider has both parts, they travel as one: no separate status per bakery, just what came from where.
  const TOGETHER = ["OUT_FOR_DELIVERY", "DELIVERED"];
  const together = parts.every((p) => TOGETHER.includes(p.status)) && parts.every((p) => p.status === parts[0].status);
  return (
    <View style={{ borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 14, paddingBottom: 10 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyBold" style={{ fontSize: 15 }}>{t("bk_orderParts", { n: parts.length })}</AppText>
          <AppText variant="caption" muted style={{ lineHeight: 16 }}>{t(together ? "bk_orderPartsTogether" : "bk_orderPartsSub")}</AppText>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <AppText variant="caption" muted style={{ fontSize: 11 }}>{t("bk_orderWhole")}</AppText>
          <AppText variant="price" color={c.price} style={{ fontSize: 18, lineHeight: 22 }}>₹{total}</AppText>
        </View>
      </View>
      {parts.map((p, i) => {
        const sel = p.id === current;
        return (
          <Pressable key={p.id} onPress={() => !sel && onOpen(p.id)} accessibilityRole="button" accessibilityState={{ selected: sel }} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: 1, borderTopColor: c.border, backgroundColor: sel ? c.tintSoft : pressed ? c.surface2 : c.surface })}>
<ShopLogo dealerId={p.dealer_id} size={36} />
            <View style={{ flex: 1, gap: 1 }}>
              <AppText variant="bodyBold" numberOfLines={1} style={{ fontSize: 14 }}>{p.shopName ?? t("bk_partOf", { n: i + 1, of: parts.length })}</AppText>
              <AppText variant="caption" muted numberOfLines={1} style={{ fontSize: 11.5 }}>{p.display_id} · ₹{p.amount}{sel ? ` · ${t("bk_partShown")}` : ""}</AppText>
            </View>
            {together ? null : <StatusBadge status={p.status} vertical="bakery" />}
            {sel ? null : <Icon name="chevronRight" color={c.muted} size={15} />}
          </Pressable>
        );
      })}
    </View>
  );
}
