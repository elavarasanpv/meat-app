import { useLocalSearchParams } from "expo-router";
import { BakeryComboForm } from "@/screens/BakeryCombo";

/** Build a combo ("new") or change one of the shop's own. */
export default function ComboScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <BakeryComboForm id={id ?? "new"} />;
}
