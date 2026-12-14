import { useLocalSearchParams } from "expo-router";
import { CakeRequestView } from "@/screens/CakeRequests";

/** One custom cake request: reply with a price, or check the advance. */
export default function CakeRequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <CakeRequestView id={id} />;
}
