import { View } from "react-native";
import type { DealerOrderItem } from "@/hooks/useDealer";
import { useLang, useT } from "@/i18n";
import { Txt, useC } from "@/ui";

/**
 * What the customer chose on a bakery line, so the baker can make it without
 * asking: flavour and shape, egg or eggless, the words to write on the cake,
 * whether it is already on the shelf, and what a combo holds. Nothing for a
 * meat or grocery line.
 */
export function BakeryLineInfo({ it }: { it: DealerOrderItem }) {
  const c = useC();
  const t = useT();
  const ta = useLang((s) => s.lang) === "ta";
  const choices = it.choices ?? [];
  const parts = it.combo_parts ?? [];
  if (!choices.length && !it.egg_choice && !it.cake_message && !it.from_ready && !parts.length) return null;
  const pill = (label: string, fg: string, bg: string) => (
    <View key={label} style={{ paddingHorizontal: 9, minHeight: 24, borderRadius: 12, backgroundColor: bg, justifyContent: "center" }}>
      <Txt bold size={12} color={fg}>{label}</Txt>
    </View>
  );
  return (
    <View style={{ gap: 6, marginTop: 2 }}>
      {choices.length || it.egg_choice || it.from_ready ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {choices.map((ch) => pill(`${ta && ch.name_ta ? ch.name_ta : ch.name}: ${ta && ch.choice_ta ? ch.choice_ta : ch.choice}`, c.ink, c.surface2))}
          {it.egg_choice ? pill(t(it.egg_choice === "eggless" ? "ckEggless" : "ckEgg"), it.egg_choice === "eggless" ? c.success : c.warning, it.egg_choice === "eggless" ? c.successBg : c.warningBg) : null}
          {it.from_ready ? pill(t("bkFromShelf"), c.info, c.infoBg) : null}
        </View>
      ) : null}
      {it.cake_message ? (
        <View style={{ padding: 10, borderRadius: 12, backgroundColor: c.tint, borderWidth: 1, borderColor: c.primary, gap: 1 }}>
          <Txt size={12} color={c.primary}>{t("ckMessage")}</Txt>
          <Txt bold size={16}>“{it.cake_message}”</Txt>
        </View>
      ) : null}
      {parts.length ? (
        <View style={{ gap: 2, paddingLeft: 8, borderLeftWidth: 2, borderLeftColor: c.border }}>
          <Txt size={12} muted>{t("bkComboHas")}</Txt>
          {parts.map((p, i) => (
            <Txt key={i} size={13}>{p.qty} × {ta && p.name_ta ? p.name_ta : p.name}{p.pack_size ? ` · ${p.pack_size}` : ""}</Txt>
          ))}
        </View>
      ) : null}
    </View>
  );
}
