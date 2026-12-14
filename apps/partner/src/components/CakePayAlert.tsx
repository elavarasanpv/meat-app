import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Pressable, View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "@/components/Icon";
import { useCakeRequests } from "@/hooks/useCake";
import { useDealerMe } from "@/hooks/useDealer";
import { useT } from "@/i18n";
import { Txt, useC } from "@/ui";

/** Swiped away, it stays away this long (the reminders keep coming as notifications). */
const HIDE_MS = 10 * 60_000;

/**
 * A bakery's "check the payment and confirm the order" card. It drops in over
 * whatever screen the shop is on while a customer's payment screenshot waits
 * for an answer; a tap opens the request, a swipe up hides it for a while.
 * Nothing for other shops.
 */
export function CakePayAlert() {
  const c = useC();
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const me = useDealerMe();
  const list = useCakeRequests(me.data?.store_type === "bakery");
  const [hidden, setHidden] = useState<Record<string, number>>({});
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(h);
  }, []);

  const waiting = useMemo(
    () => (list.data?.requests ?? []).filter((r) => r.status === "paid" && (hidden[r.id] ?? 0) < now && pathname !== `/cake/${r.id}`),
    [list.data, hidden, now, pathname],
  );
  const first = waiting[0];
  const y = useRef(new Animated.Value(-220)).current;
  useEffect(() => {
    if (first) Animated.spring(y, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
    else y.setValue(-220);
  }, [first?.id]);

  const hide = () => {
    const until = Date.now() + HIDE_MS;
    Animated.timing(y, { toValue: -220, duration: 180, useNativeDriver: true }).start(() => {
      setHidden((h) => ({ ...h, ...Object.fromEntries(waiting.map((r) => [r.id, until])) }));
    });
  };
  const hideRef = useRef(hide);
  hideRef.current = hide;
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dy < -6 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => y.setValue(Math.min(0, g.dy)),
      onPanResponderRelease: (_e, g) => {
        if (g.dy < -30 || g.vy < -0.5) hideRef.current();
        else Animated.spring(y, { toValue: 0, useNativeDriver: true }).start();
      },
      onPanResponderTerminate: () => Animated.spring(y, { toValue: 0, useNativeDriver: true }).start(),
    }),
  ).current;

  if (!first) return null;
  const amount = `₹${Math.round(Number(first.advance ?? 0)).toLocaleString("en-IN")}`;
  return (
    <Animated.View
      {...pan.panHandlers}
      style={{ position: "absolute", left: 12, right: 12, top: insets.top + 8, zIndex: 50, elevation: 12, transform: [{ translateY: y }] }}
      accessibilityRole="alert"
    >
      <Pressable
        onPress={() => router.push(`/cake/${first.id}`)}
        accessibilityRole="button"
        accessibilityLabel={t("ckPayCheck")}
        style={{ borderRadius: 22, backgroundColor: c.surface, borderWidth: 2, borderColor: c.warning, paddingTop: 12, paddingHorizontal: 12, paddingBottom: 6, gap: 8, shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: c.warningBg, alignItems: "center", justifyContent: "center" }}>
            <Icon name="wallet" color={c.warning} size={24} />
          </View>
          <View style={{ flex: 1, gap: 1 }}>
            <Txt bold size={15}>{t("ckPayCheck")}</Txt>
            <Txt size={13} muted numberOfLines={2}>
              {first.displayId} · {t("ckPayCheckSub").replace("{v}", amount)}
              {waiting.length > 1 ? ` · ${t("ckPayCheckMore").replace("{v}", String(waiting.length - 1))}` : ""}
            </Txt>
          </View>
          <Icon name="chevronRight" color={c.warning} size={20} />
        </View>
        <View style={{ alignItems: "center", gap: 3 }}>
          <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: c.border }} />
          <Txt size={11} muted>{t("ckPayCheckSwipe")}</Txt>
        </View>
      </Pressable>
    </Animated.View>
  );
}
