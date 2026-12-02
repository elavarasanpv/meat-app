import { View, type StyleProp, type ViewStyle } from "react-native";
import { AppText } from "./AppText";
import { ClosedBadge } from "./ClosedSign";
import { Icon } from "./Icon";
import { SplitBasketNote, useSplitBasket } from "./SplitBasket";
import { useShopsClosed } from "@/hooks/useCatalog";
import { useShopDays, useSlots } from "@/hooks/useOrders";
import { useT } from "@/i18n";
import { dayLabel } from "@/lib/format";
import { useTheme } from "@/theme";

/**
 * Shown while the meat or grocery shop near the chosen address is closed for today: a
 * one-line strip with the small door sign that says so and when an order can be for (the next open day
 * with a delivery time, or the day the shop opens again). With the shop open
 * but an item out of stock right now, the small note stays: that order can
 * still be placed and waits for the shop. A basket with something that is not
 * sold today (a shop that works only some days) says which day it comes, or,
 * when no day takes all of it, asks the customer to order it in two goes.
 */
export function ShopClosedNote({ style, productIds, vertical = "meat" }: { style?: StyleProp<ViewStyle>; /** The basket, when there is one. */ productIds?: string[]; vertical?: "meat" | "grocery" }) {
  const { c } = useTheme();
  const t = useT();
  // The "shop not taking orders right now" note is for meat items; grocery hides closed shops' items.
  const waiting = useShopsClosed(productIds) && vertical === "meat";
  const { closedToday, nextOpen } = useShopDays(vertical);
  // The basket's own days: a product from a shop that works only some days can leave today out.
  const basket = useShopDays(vertical, productIds);
  const slots = useSlots(vertical, productIds);
  const next = slots.data?.[0];
  const names = { today: t("today"), tomorrow: t("tomorrow") };
  // Today's items and tomorrow's specials together, with no day that takes both.
  const split = useSplitBasket(vertical === "meat" ? productIds : undefined);

  if (closedToday) {
    // A delivery time on an open day: the order can be placed now for that day.
    const day = next ? dayLabel(next.startsAt, names) : nextOpen ? dayLabel(`${nextOpen}T12:00:00+05:30`, names) : null;
    return (
      <View style={[{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, paddingLeft: 10, paddingRight: 14, borderRadius: 18, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }, style]}>
        <ClosedBadge color={c.primary} />
        <View style={{ flex: 1, gap: 1 }}>
          <AppText variant="bodyBold" style={{ fontSize: 14, lineHeight: 20 }}>
            {next ? t("closedStrip", { day: day! }) : t("shopClosedTitle")}
          </AppText>
          {next ? null : <AppText variant="caption" muted>{day ? t("shopClosedOpens", { day }) : t("shopClosedLater")}</AppText>}
        </View>
      </View>
    );
  }
  if (split && !next) return <SplitBasketNote split={split} style={style} />;
  if (productIds?.length && basket.closedToday && slots.data) {
    return (
      <View style={[{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12, borderRadius: 14, backgroundColor: c.tintSoft, borderWidth: 1, borderColor: c.tint }, style]}>
        <Icon name="clock" color={c.price} size={18} />
        <AppText variant={next ? "bodyBold" : "caption"} style={next ? { flex: 1, fontSize: 13.5, lineHeight: 19 } : { flex: 1 }}>
          {next ? t("cartDayStrip", { day: dayLabel(next.startsAt, names) }) : t("cartNoDay")}
        </AppText>
      </View>
    );
  }
  if (!waiting) return null;
  return (
    <View style={[{ flexDirection: "row", gap: 10, padding: 12, borderRadius: 14, backgroundColor: c.surface2, borderWidth: 1, borderColor: c.border }, style]}>
      <Icon name="clock" color={c.price} size={18} />
      <AppText variant="caption" style={{ flex: 1 }}>{t("shopClosedNote")}</AppText>
    </View>
  );
}
