import { View } from "react-native";
import { AppText } from "@/components/AppText";
import { useTheme, withAccent } from "@/theme";

/** Until brands have logos: the brand's first letter on a soft tile. */
export function BrandMark({ brand, size = 44 }: { brand: string; size?: number }) {
  const theme = useTheme();
  const c = withAccent(theme.c, "grocery", theme.dark);
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: c.tint, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" }}>
      <AppText variant="title" color={c.primary} style={{ fontSize: size * 0.45, lineHeight: size * 0.56 }}>{brand.trim().charAt(0).toUpperCase()}</AppText>
    </View>
  );
}
