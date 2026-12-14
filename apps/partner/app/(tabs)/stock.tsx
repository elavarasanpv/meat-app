import { View } from "react-native";
import { Header } from "@/components/Header";
import { useDealerMe } from "@/hooks/useDealer";
import { useT } from "@/i18n";
import { StockScreen } from "@/screens/Stock";

export default function StockTab() {
  const t = useT();
  const me = useDealerMe();
  // The admin looks after a meat shop's stock: the shop only keeps its market price current.
  const meat = me.data?.store_type === "meat";
  return (
    <View style={{ flex: 1 }}>
      <Header title={t(meat ? "tabPrices" : "tabStock")} sub={t(meat ? "pricesHint" : "stockHint")} />
      {me.data ? <StockScreen dealerId={me.data.id} canEdit={!meat} bakery={me.data.store_type === "bakery"} /> : null}
    </View>
  );
}
