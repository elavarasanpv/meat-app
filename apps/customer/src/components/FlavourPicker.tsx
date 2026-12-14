import { Modal, Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppText } from "@/components/AppText";
import { PictureTile } from "@/components/BakeryBits";
import { Icon } from "@/components/Icon";
import type { BakeryTag } from "@/hooks/useBakery";
import { useLocalName, useT } from "@/i18n";
import { Accent, useTheme, withAccent } from "@/theme";

/**
 * The flavours of a category as a full screen of big picture tiles, for a
 * customer who would rather point at a picture than read a list: Chocolate,
 * Red Velvet, Black Forest… Picking one closes the screen and shows only that
 * flavour; "All flavours" shows everything again.
 */
export function FlavourPicker({ visible, title, flavours, counts, picked, onPick, onClose }: { visible: boolean; title: string; flavours: BakeryTag[]; /** How many products each flavour has here. */ counts: Map<string, number>; picked: string | null; onPick: (id: string | null) => void; onClose: () => void }) {
  const theme = useTheme();
  const c = withAccent(theme.c, "bakery", theme.dark);
  const t = useT();
  const localName = useLocalName();
  const { width } = useWindowDimensions();
  const tileW = Math.floor((width - 40 - 2 * 14) / 3);
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Accent value="bakery">
        <SafeAreaView style={{ flex: 1, backgroundColor: c.ground }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, height: 56 }}>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}>
              <Icon name="close" color={c.ink} size={18} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <AppText variant="title" numberOfLines={1}>{t("bk_chooseFlavour")}</AppText>
              <AppText variant="caption" muted numberOfLines={1}>{title}</AppText>
            </View>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 32, flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 18 }}>
            <PictureTile name={t("bk_allFlavours")} imagePath={null} width={tileW} selected={picked === null} onPress={() => onPick(null)} />
            {flavours.map((f) => (
              <PictureTile key={f.id} name={localName(f)} imagePath={f.image_path} width={tileW} selected={picked === f.id} sub={(counts.get(f.id) ?? 0) === 1 ? t("bk_oneItem") : t("bk_nItems", { n: counts.get(f.id) ?? 0 })} onPress={() => onPick(f.id)} />
            ))}
          </ScrollView>
        </SafeAreaView>
      </Accent>
    </Modal>
  );
}
