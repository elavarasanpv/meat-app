import { useState } from "react";
import { View } from "react-native";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { usePriceAnswer, type PriceChange } from "@/hooks/useOrders";
import { useLocalName, useT } from "@/i18n";
import { formatQty } from "@/store/cart";
import { useTheme } from "@/theme";

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/**
 * A meat order placed for a later day, on its order page:
 *  • waiting for the customer (price went up): old and new price of each
 *    changed item, the new total, the time to answer by, Keep and Cancel free;
 *  • price final or still watched: a one-line note (dropped, kept, or "may change").
 */
export function PriceChangeCard({ orderId, state, change }: { orderId: string; state: "advance" | "asked" | null; change: PriceChange | null }) {
  const { c } = useTheme();
  const t = useT();
  const localName = useLocalName();
  const answer = usePriceAnswer(orderId);
  const [failed, setFailed] = useState(false);

  if (state === "asked" && change?.kind === "up") {
    const send = (a: "keep" | "cancel") => {
      setFailed(false);
      answer.mutate(a, { onError: () => setFailed(true) });
    };
    return (
      <View style={{ padding: 16, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1.5, borderColor: c.primary, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 44, height: 44, borderRadius: 16, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
            <Icon name="tag" color={c.primary} size={22} />
          </View>
          <AppText variant="subtitle" style={{ flex: 1 }}>{t("priceUpTitle")}</AppText>
        </View>
        <AppText variant="body" muted>{t("priceUpBody")}</AppText>

        <View style={{ gap: 8 }}>
          {change.lines.map((l) => (
            <View key={l.id} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <AppText variant="body" style={{ flex: 1 }}>
                {localName({ name: l.name, name_ta: l.nameTa })} · {formatQty(l.qty, l.unit === "piece" ? "piece" : "kg")}
              </AppText>
              <AppText variant="caption" muted style={{ textDecorationLine: "line-through" }}>₹{l.from}</AppText>
              <AppText variant="bodyBold" color={c.price}>₹{l.to}/{l.unit === "piece" ? "pc" : "kg"}</AppText>
            </View>
          ))}
        </View>

        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: c.border }}>
          <AppText variant="bodyBold" style={{ flex: 1 }}>{t("priceNewTotal")}</AppText>
          <AppText variant="caption" muted>{t("priceWasTotal", { amount: Math.round(change.fromTotal) })}</AppText>
          <AppText variant="price" color={c.price} style={{ fontSize: 20, lineHeight: 25 }}>₹ {Math.round(change.toTotal)}</AppText>
        </View>

        {change.deadline ? <AppText variant="caption" muted>{t("priceAnswerBy", { time: clock(change.deadline) })}</AppText> : null}
        {failed ? <AppText variant="caption" color={c.danger}>{t("priceAnswerFailed")}</AppText> : null}

        <Button label={t("priceKeep", { amount: Math.round(change.toTotal) })} onPress={() => send("keep")} loading={answer.isPending && answer.variables === "keep"} disabled={answer.isPending} />
        <Button label={t("priceCancelFree")} variant="outline" danger onPress={() => send("cancel")} loading={answer.isPending && answer.variables === "cancel"} disabled={answer.isPending} />
      </View>
    );
  }

  const note =
    change?.kind === "down" ? t("priceDownNote", { amount: Math.round(change.fromTotal - change.toTotal) })
    : change?.kind === "kept_old" ? t("priceKeptOldNote")
    : change?.kind === "kept" ? t("priceKeptNote")
    : state === "advance" ? t("priceMayChange")
    : null;
  if (!note) return null;
  const good = change?.kind === "down" || change?.kind === "kept_old";
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 18, backgroundColor: good ? c.successBg : c.surface, borderWidth: 1, borderColor: good ? c.success : c.border }}>
      <Icon name={good ? "sparkle" : "tag"} color={good ? c.successText : c.muted} size={18} />
      <AppText variant="caption" color={good ? c.successText : undefined} muted={!good} style={{ flex: 1 }}>{note}</AppText>
    </View>
  );
}
