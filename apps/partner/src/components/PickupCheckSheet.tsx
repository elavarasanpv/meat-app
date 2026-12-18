import { Modal, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "@/components/Icon";
import { KIND, kindOf } from "@/components/KindTag";
import type { RiderOrder } from "@/hooks/useRider";
import { useLang, useT } from "@/i18n";
import { Btn, Txt, useC } from "@/ui";

/**
 * The handover check at the shop counter. Before an order counts as picked
 * up, the rider holds this up to the shop: the order number in large type
 * and what is in the packet. The shop matches the number with the packet it
 * is about to hand over, so a rider never leaves with someone else's order.
 * Only then does the rider confirm, and the trip to the customer starts.
 */
export function PickupCheckSheet({ orders, onClose, onConfirm }: { orders: RiderOrder[] | null; onClose: () => void; onConfirm: (orders: RiderOrder[]) => void }) {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const insets = useSafeAreaInsets();
  const list = orders ?? [];
  const first = list[0];
  const k = first ? KIND[kindOf(first)] : KIND.bakery;
  return (
    <Modal visible={!!orders} animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: c.ground, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 14 }}>
        <View style={{ paddingHorizontal: 18, gap: 4, paddingBottom: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: k.bg, alignItems: "center", justifyContent: "center" }}>
              <Icon name="shop" color={k.color} size={23} />
            </View>
            <View style={{ flex: 1 }}>
              <Txt bold size={20}>{t("checkTitle")}</Txt>
              <Txt size={14} muted numberOfLines={1}>{first?.dealers?.shop_name ?? ""}</Txt>
            </View>
          </View>
          <Txt size={13} muted style={{ marginTop: 6 }}>{t(list.length > 1 ? "checkSubN" : "checkSub")}</Txt>
        </View>

        <ScrollView contentContainerStyle={{ paddingHorizontal: 18, gap: 14, paddingBottom: 16 }}>
          {list.map((o) => {
            const items = o.order_items.filter((i) => !i.unavailable);
            return (
              <View key={o.id} style={{ borderRadius: 24, borderWidth: 2, borderColor: k.color, backgroundColor: c.surface, overflow: "hidden" }}>
                <View style={{ backgroundColor: k.color, paddingVertical: 16, paddingHorizontal: 14, alignItems: "center", gap: 2 }}>
                  <Txt size={12} color="#FFFFFF" style={{ opacity: 0.85 }}>{t("checkOrderNo")}</Txt>
                  <Txt bold size={34} color="#FFFFFF" allowFontScaling={false} style={{ letterSpacing: 1 }}>{o.display_id}</Txt>
                </View>
                <View style={{ padding: 14, gap: 6 }}>
                  {items.map((it) => (
                    <View key={it.id} style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                      <Txt size={15} style={{ flex: 1 }}>{lang === "ta" && it.products.name_ta ? it.products.name_ta : it.products.name}</Txt>
                      <Txt bold size={15}>{it.products.unit === "kg" ? `${it.requested_kg} ${t("kg")}` : `${Math.round(it.requested_kg)} ${t("pieces")}`}</Txt>
                    </View>
                  ))}
                  <Txt size={12} muted style={{ marginTop: 4 }}>{items.length} {t(items.length === 1 ? "item" : "items")}</Txt>
                </View>
              </View>
            );
          })}
        </ScrollView>

        <View style={{ paddingHorizontal: 18, gap: 10 }}>
          <Txt size={12} muted style={{ textAlign: "center" }}>{t("checkHint")}</Txt>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Btn label={t("back")} kind="soft" big onPress={onClose} style={{ flex: 1 }} />
            <Btn label={t("checkConfirm")} icon="check" kind="success" big onPress={() => onConfirm(list)} style={{ flex: 1.6 }} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
