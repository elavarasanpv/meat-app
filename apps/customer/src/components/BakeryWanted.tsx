import { View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useT } from "@/i18n";
import { useTheme } from "@/theme";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { Icon } from "./Icon";

/**
 * Bakery is switched on for this pincode but no bakery delivers here yet.
 * The customer can ask for one; we count the asks per pincode to see where
 * to bring a bakery next. One ask per customer and pincode.
 */
export function BakeryWanted({ addressId, pincode }: { addressId: string; pincode: string }) {
  const { c } = useTheme();
  const t = useT();
  const qc = useQueryClient();
  const key = ["bakery", "wanted", addressId];
  const asked = useQuery({ queryKey: key, queryFn: () => api<{ asked: boolean }>(`/cake/wanted?addressId=${addressId}`), staleTime: 10 * 60_000, retry: false });
  const ask = useMutation({
    mutationFn: () => api<{ asked: boolean }>("/cake/wanted", { method: "POST", body: { addressId } }),
    onSuccess: (r) => qc.setQueryData(key, r),
  });
  const done = !!asked.data?.asked;
  return (
    <View style={{ alignItems: "center", gap: 10, padding: 24, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
      <View style={{ width: 56, height: 56, borderRadius: 20, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
        <Icon name={done ? "check" : "pin"} color={c.primary} size={26} />
      </View>
      <AppText variant="subtitle" style={{ textAlign: "center" }}>{t(done ? "bk_wantedDoneTitle" : "bk_wantedTitle")}</AppText>
      <AppText variant="caption" muted style={{ textAlign: "center" }}>{t(done ? "bk_wantedDoneBody" : "bk_wantedBody", { pincode })}</AppText>
      {done ? null : <Button label={t("bk_wantedAsk")} size="sm" loading={ask.isPending} onPress={() => ask.mutate()} style={{ marginTop: 4 }} />}
      {ask.isError ? <AppText variant="caption" style={{ color: c.danger, textAlign: "center" }}>{t("bk_wantedFailed")}</AppText> : null}
    </View>
  );
}
