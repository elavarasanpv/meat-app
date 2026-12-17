import { isNewReply, useCakeSeen } from "@/store/cakeSeen";
import { NewReply } from "@/components/CakeBits";
import { Pressable, ScrollView, View } from "react-native";
import { Image } from "expo-image";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { CakeArt, CakeChip, kilo, rupee, useWhen } from "@/components/CakeBits";
import { Icon } from "@/components/Icon";
import { ErrorState, ListSkeleton } from "@/components/States";
import { useCakeShops, useMyCakeRequests } from "@/hooks/useCake";
import { useSelectedAddress } from "@/hooks/useOrders";
import { useT } from "@/i18n";
import { Accent, useTheme } from "@/theme";

/** "My cake requests": every custom cake the customer asked for, newest first. */
/** In bakery's own colours, like the rest of the bakery pages. */
export default function CakeRequestsScreen() {
  return (
    <Accent value="bakery">
      <CakeRequestsScreenBody />
    </Accent>
  );
}

function CakeRequestsScreenBody() {
  const { c } = useTheme();
  const t = useT();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const when = useWhen();
  const list = useMyCakeRequests();
  const address = useSelectedAddress();
  const shops = useCakeShops(address?.id);
  const canAsk = (shops.data ?? []).length > 0;
  const rows = list.data ?? [];
  const seen = useCakeSeen((x) => x.seen);

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: c.ground }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 10 }}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="back" color={c.ink} size={20} />
        </Pressable>
        <AppText variant="title" style={{ flex: 1 }}>{t("ck_myRequests")}</AppText>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 4, gap: 12, paddingBottom: 24 + insets.bottom }}>
        {list.isLoading ? (
          <ListSkeleton rows={3} height={104} />
        ) : list.isError ? (
          <ErrorState onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <View style={{ alignItems: "center", gap: 10, paddingVertical: 40 }}>
            <CakeArt size={84} />
            <AppText variant="body" muted style={{ textAlign: "center" }}>{t("ck_listEmpty")}</AppText>
          </View>
        ) : (
          rows.map((r) => {
            const fresh = isNewReply(r, seen);
            return (
            <Pressable key={r.id} onPress={() => router.push(`/bakery/custom/${r.id}`)} accessibilityRole="button" style={{ flexDirection: "row", gap: 12, padding: 12, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
              {r.photo ? (
                <Image source={{ uri: r.photo }} style={{ width: 80, height: 80, borderRadius: 14, backgroundColor: c.surface2 }} contentFit="cover" />
              ) : (
                <View style={{ width: 80, height: 80, borderRadius: 14, backgroundColor: c.surface2, alignItems: "center", justifyContent: "center" }}><CakeArt size={48} /></View>
              )}
              <View style={{ flex: 1, gap: 3 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <AppText variant="bodyBold" numberOfLines={1} style={{ flex: 1, fontSize: 14.5 }}>{r.flavour} · {kilo(r.weightKg)}</AppText>
                  {r.price != null ? <AppText variant="bodyBold" color={c.price} style={{ fontSize: 14.5 }}>{rupee(r.price)}</AppText> : null}
                </View>
                <AppText variant="caption" muted numberOfLines={1}>{r.shopName} · {r.displayId}</AppText>
                <AppText variant="caption" muted numberOfLines={1}>{when(r.deliver ?? r.need)}</AppText>
                <View style={{ marginTop: 2, flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <CakeChip status={r.status} />
                  {fresh ? <NewReply /> : null}
                </View>
                {fresh && r.status !== "declined" && r.price != null ? (
                  <AppText variant="caption" color={c.primary} numberOfLines={1} style={{ fontSize: 12 }}>{t("ck_replyLine", { price: rupee(r.price), advance: rupee(r.advance ?? 0) })}</AppText>
                ) : null}
              </View>
              {fresh ? <View style={{ position: "absolute", left: 6, top: 6, width: 14, height: 14, borderRadius: 7, backgroundColor: "#E4461F", borderWidth: 2, borderColor: c.surface }} /> : null}
            </Pressable>
            );
          })
        )}
        {canAsk ? <Button label={t("ck_homeCta")} variant={rows.length ? "outline" : "primary"} onPress={() => router.push("/bakery/custom/new")} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}
