import { View } from "react-native";
import { useT } from "@/i18n";
import { Txt } from "@/ui";

export type Kind = "meat" | "grocery" | "bakery";

/** One colour per kind of order, the same as the customer app's sections: meat orange, grocery green, bakery brown. */
export const KIND: Record<Kind, { color: string; bg: string; soft: string; label: "kindMeat" | "kindGrocery" | "kindBakery" }> = {
  meat: { color: "#E4461F", bg: "#FDE6DF", soft: "#FEF3EF", label: "kindMeat" },
  grocery: { color: "#1E8A4F", bg: "#DDF3E6", soft: "#F1F8F3", label: "kindGrocery" },
  bakery: { color: "#6B3A1E", bg: "#F0E2D5", soft: "#FAF4EE", label: "kindBakery" },
};

export const kindOf = (o: { vertical_type?: Kind | null }): Kind => o.vertical_type ?? "meat";

/** Meat / Grocery / Bakery in its own colour, on every order the rider sees. */
export function KindTag({ kind, small }: { kind: Kind; small?: boolean }) {
  const t = useT();
  const k = KIND[kind];
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: small ? 8 : 10, minHeight: small ? 20 : 26, borderRadius: 13, backgroundColor: k.color, justifyContent: "center" }}>
      <Txt bold size={small ? 11 : 12} color="#FFFFFF">{t(k.label)}</Txt>
    </View>
  );
}

/** The heading over one kind's orders: a bar and the name in the kind's colour, with how many. */
export function KindHeader({ kind, count }: { kind: Kind; count: number }) {
  const t = useT();
  const k = KIND[kind];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 12, backgroundColor: k.bg }}>
      <View style={{ width: 5, height: 18, borderRadius: 3, backgroundColor: k.color }} />
      <Txt bold size={15} color={k.color} style={{ flex: 1 }}>{t(k.label)}</Txt>
      <View style={{ minWidth: 24, height: 24, paddingHorizontal: 7, borderRadius: 12, backgroundColor: k.color, alignItems: "center", justifyContent: "center" }}>
        <Txt bold size={12} color="#FFFFFF">{count}</Txt>
      </View>
    </View>
  );
}
