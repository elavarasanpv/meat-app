import { Pressable, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { type ShopFestival } from "@/hooks/useDealer";
import { useLang, useT } from "@/i18n";
import { festivalDayText, festivalFrom, festivalLeaf, festivalLook } from "@/lib/festival";
import { Txt, useC } from "@/ui";

/** The day of a festival on a small calendar leaf. */
export function FestivalLeaf({ day, theme }: { day: string; theme: string | null }) {
  const L = festivalLook(theme);
  const leaf = festivalLeaf(day);
  return (
    <View style={{ width: 46, borderRadius: 12, overflow: "hidden", backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: L.border }}>
      <View style={{ height: 16, backgroundColor: L.leaf, alignItems: "center", justifyContent: "center" }}>
        <Txt bold size={9} color="#FFFFFF" style={{ letterSpacing: 1, lineHeight: 12 }}>{leaf.month}</Txt>
      </View>
      <View style={{ height: 30, alignItems: "center", justifyContent: "center" }}>
        <Txt bold size={18} color={L.ink} style={{ lineHeight: 22 }}>{leaf.day}</Txt>
      </View>
    </View>
  );
}

/**
 * On the bakery's Stock page: the festival cards Thanjozmart has open (Christmas, New Year),
 * each saying how many of this shop's products are on it. A tap opens the card to tick products.
 */
export function FestivalCards({ list }: { list: ShopFestival[] }) {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const router = useRouter();
  if (!list.length) return null;
  return (
    <View style={{ gap: 10 }}>
      <View>
        <Txt bold size={20}>{t("fsTitle")}</Txt>
        <Txt size={13} muted>{t("fsSub")}</Txt>
      </View>
      {list.map((f) => {
        const L = festivalLook(f.theme);
        const name = lang === "ta" && f.name_ta ? f.name_ta : f.name;
        return (
          <Pressable key={f.id} onPress={() => router.push(`/festival/${f.id}`)} accessibilityRole="button" accessibilityLabel={`${name}. ${t(f.mine.length ? "fsChange" : "fsAdd")}`} style={({ pressed }) => ({ borderRadius: 20, overflow: "hidden", borderWidth: 1, borderColor: L.border, opacity: pressed ? 0.85 : 1 })}>
            <LinearGradient colors={[...L.bg]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12 }}>
              <FestivalLeaf day={f.festival_day} theme={f.theme} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt bold size={16} color={L.ink} numberOfLines={1}>{name}</Txt>
                <Txt bold size={12.5} color={f.mine.length ? c.success : L.sub} numberOfLines={1}>{f.mine.length ? t("fsMine").replace("{n}", String(f.mine.length)) : t("fsNone")}</Txt>
                <Txt size={12} color={L.sub} numberOfLines={1}>{t("fsShows").replace("{from}", festivalDayText(festivalFrom(f), lang)).replace("{day}", festivalDayText(f.festival_day, lang))}</Txt>
              </View>
              <View style={{ minHeight: 36, paddingHorizontal: 13, borderRadius: 18, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: L.border, alignItems: "center", justifyContent: "center" }}>
                <Txt bold size={13} color={L.ink} numberOfLines={1}>{f.mine.length ? t("fsChange") : `+ ${t("fsAdd")}`}</Txt>
              </View>
            </LinearGradient>
          </Pressable>
        );
      })}
    </View>
  );
}
