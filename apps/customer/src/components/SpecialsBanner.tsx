import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, View, useWindowDimensions, type StyleProp, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { AppText } from "./AppText";
import { Icon } from "./Icon";
import { Photo } from "./Photo";
import { useMeatSpecials, type Product } from "@/hooks/useCatalog";
import { useLang, useLocalName, useT, type TKey } from "@/i18n";
import { productImage } from "@/lib/images";
import { radius, useTheme } from "@/theme";

/** The campaign colours: the brand ember, deepening to a festive dark red. */
const CAMPAIGN = ["#E4461F", "#B8361A", "#7E1F0D"] as const;
const GOLD = "#FFD27A";
const GOLD_DEEP = "#F2A93B";
const CREAM = "#FFF3E4";
const INK = "#4A1206";

/** One value that runs 0 → 1 → 0 for ever. */
function useLoop(ms: number, delay = 0) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const run = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(v, { toValue: 1, duration: ms, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: ms, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    run.start();
    return () => run.stop();
  }, []);
  return v;
}

/** A light that sweeps across its box every few seconds. */
function Shimmer({ width, every = 2600, band = 70 }: { width: number; every?: number; band?: number }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const run = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.quad), useNativeDriver: true }), Animated.delay(every)]));
    run.start();
    return () => run.stop();
  }, []);
  if (!width) return null;
  return (
    <Animated.View pointerEvents="none" style={{ position: "absolute", top: -40, bottom: -40, width: band, transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-band * 1.5, width + band] }) }, { rotate: "20deg" }] }}>
      <LinearGradient colors={["rgba(255,255,255,0)", "rgba(255,255,255,0.32)", "rgba(255,255,255,0)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flex: 1 }} />
    </Animated.View>
  );
}

function Sparkle({ left, top, size, delay, color = GOLD }: { left: number; top: number; size: number; delay: number; color?: string }) {
  const v = useLoop(900, delay);
  return (
    <Animated.View pointerEvents="none" style={{ position: "absolute", left, top, opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1.15] }) }, { rotate: v.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "45deg"] }) }] }}>
      <Icon name="sparkle" color={color} size={size} />
    </Animated.View>
  );
}

/** A round cream plate holding something, floating up and down. */
function Floater({ size, delay, children, tilt = 4 }: { size: number; delay: number; children: React.ReactNode; tilt?: number }) {
  const v = useLoop(1500, delay);
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: CREAM,
        borderWidth: 2.5,
        borderColor: GOLD,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        elevation: 6,
        transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [4, -6] }) }, { rotate: v.interpolate({ inputRange: [0, 1], outputRange: [`-${tilt}deg`, `${tilt}deg`] }) }],
      }}
    >
      {children}
    </Animated.View>
  );
}

/** Text that runs right to left without end, like a shop's ticker board. */
function Ticker({ text }: { text: string }) {
  const [w, setW] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!w) return;
    x.setValue(0);
    const run = Animated.loop(Animated.timing(x, { toValue: -w, duration: w * 28, easing: Easing.linear, useNativeDriver: true }));
    run.start();
    return () => run.stop();
  }, [w]);
  const line = (key: string, measure?: boolean) => (
    <AppText key={key} variant="label" color={GOLD} numberOfLines={1} onLayout={measure ? (e) => setW(e.nativeEvent.layout.width) : undefined} style={{ fontSize: 11.5, lineHeight: 26, letterSpacing: 0.6 }}>
      {text}
    </AppText>
  );
  return (
    <View style={{ height: 26, overflow: "hidden", backgroundColor: "rgba(0,0,0,0.22)" }}>
      <Animated.View style={{ flexDirection: "row", width: 4000, transform: [{ translateX: x }] }}>
        {line("a", true)}
        {line("b")}
        {line("c")}
      </Animated.View>
    </View>
  );
}

/** The big title: gold letters on a dark offset, tilted a little and breathing, like a sale poster. */
function PosterTitle({ text }: { text: string }) {
  const lang = useLang((x) => x.lang);
  const v = useLoop(1400);
  const size = lang === "ta" ? 30 : 40;
  const style = { fontSize: size, lineHeight: Math.round(size * 1.35), textAlign: "center" as const, letterSpacing: lang === "ta" ? 0 : -0.5 };
  return (
    <Animated.View style={{ alignSelf: "stretch", paddingHorizontal: 4, transform: [{ rotate: "-3deg" }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.04] }) }] }}>
      <AppText variant="display" color={INK} numberOfLines={1} adjustsFontSizeToFit style={[style, { position: "absolute", left: 4, right: 4, top: 4 }]}>{text}</AppText>
      <AppText variant="display" color={GOLD} numberOfLines={1} adjustsFontSizeToFit style={[style, { textShadowColor: GOLD_DEEP, textShadowOffset: { width: 0, height: 1.5 }, textShadowRadius: 0 }]}>{text}</AppText>
    </Animated.View>
  );
}

/** One product in the hero: cream card, name, price, the cut-out and an Add button. */
function Tile({ p, width, wide }: { p: Product; width: number; wide?: boolean }) {
  const t = useT();
  const localName = useLocalName();
  const router = useRouter();
  const { c } = useTheme();
  const open = () => router.push(`/product/${p.id}`);
  const price = `₹${Number(p.base_price_per_kg)}`;
  const unit = t(p.unit === "piece" ? "perPiece" : "perKg");
  const img = productImage(p.name, p.image_path);
  const add = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 14, height: 32, borderRadius: radius.pill, backgroundColor: c.primary }}>
      <AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 13, lineHeight: 18 }}>{t("add")}</AppText>
      <AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 16, lineHeight: 18 }}>+</AppText>
    </View>
  );
  if (wide) {
    return (
      <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={localName(p)} style={{ width, minHeight: 124, flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 22, backgroundColor: CREAM, overflow: "hidden" }}>
        <View style={{ width: 108, height: 100, borderRadius: 18, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
          <Photo source={img} style={{ width: 100, height: 92 }} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <AppText variant="title" color={INK} numberOfLines={2} style={{ fontSize: 17, lineHeight: 23 }}>{localName(p)}</AppText>
          <AppText variant="price" color={c.price} numberOfLines={1}>{price} <AppText variant="caption" muted>{unit}</AppText></AppText>
          <View style={{ alignSelf: "flex-start", marginTop: 4 }}>{add}</View>
        </View>
      </Pressable>
    );
  }
  return (
    <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={localName(p)} style={{ width, height: 176, padding: 10, borderRadius: 20, backgroundColor: CREAM, overflow: "hidden" }}>
      <AppText variant="bodyBold" color={INK} numberOfLines={2} style={{ fontSize: 13.5, lineHeight: 18, minHeight: 36 }}>{localName(p)}</AppText>
      <AppText variant="price" color={c.price} numberOfLines={1} style={{ fontSize: 14, lineHeight: 20 }}>{price}<AppText variant="caption" muted>{unit}</AppText></AppText>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "flex-end" }}>
        <Photo source={img} style={{ width: width - 24, height: 74 }} />
      </View>
      <View style={{ position: "absolute", right: 8, bottom: 8 }}>
        <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" }}>
          <AppText variant="bodyBold" color="#FFFFFF" style={{ fontSize: 18, lineHeight: 20 }}>+</AppText>
        </View>
      </View>
    </Pressable>
  );
}

/** The last box of the row when there are more than three: the next faces stacked, "+N more". */
function MoreTile({ rest, width, onPress }: { rest: Product[]; width: number; onPress: () => void }) {
  const t = useT();
  const pulse = useLoop(900);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t("specialsMore", { n: rest.length })} style={{ width, height: 176, borderRadius: 20, borderWidth: 1.5, borderColor: GOLD, borderStyle: "dashed", backgroundColor: "rgba(0,0,0,0.18)", alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: 8 }}>
      <View style={{ flexDirection: "row" }}>
        {rest.slice(0, 3).map((p, i) => (
          <View key={p.id} style={{ width: 40, height: 40, borderRadius: 20, marginLeft: i ? -14 : 0, backgroundColor: CREAM, borderWidth: 2, borderColor: GOLD, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
            <Photo source={productImage(p.name, p.image_path)} style={{ width: 34, height: 34 }} />
          </View>
        ))}
      </View>
      <AppText variant="title" color={GOLD} numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 18, lineHeight: 26, textAlign: "center" }}>{t("specialsMore", { n: rest.length })}</AppText>
      <Animated.View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: GOLD, alignItems: "center", justifyContent: "center", transform: [{ translateX: pulse.interpolate({ inputRange: [0, 1], outputRange: [-3, 3] }) }] }}>
        <Icon name="chevronRight" color={INK} size={18} />
      </Animated.View>
    </Pressable>
  );
}

/**
 * The banner's name from the week days the products are sold on: one day,
 * "Thursday Special"; Saturday and Sunday, "Weekend Special"; any other mix,
 * "Tomorrow's Special" or "Today's Special".
 */
function heroTitle(t: ReturnType<typeof useT>, weekdays: number[], tomorrow: boolean) {
  if (weekdays.length === 1) return t("specialsHeroTitle", { day: t(`weekday${weekdays[0]}` as TKey) });
  if (weekdays.length === 2 && weekdays[0] === 0 && weekdays[1] === 6) return t("specialsHeroWeekend");
  return t(tomorrow ? "specialsHeroTomorrowPlain" : "specialsHeroTodayPlain");
}
const shortDate = (date: string) => new Date(`${date}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/**
 * The campaign block under the Home search bar for products a shop sells only
 * on some days: "Thursday Special", with tomorrow's (order today, delivered
 * tomorrow) or, on the day, today's. It carries on the header's colour into a
 * festive ember, with a poster title, floating plates, sparkles, a light
 * sweep, the products in cream cards and a running ticker. Nothing to show:
 * nothing is drawn. `tuck` is how far it slides up under the search block;
 * `onHeight` tells Home how tall it is, for the strip.
 */
export function SpecialsHero({ tuck = 0, onHeight }: { tuck?: number; onHeight?: (h: number) => void }) {
  const t = useT();
  const router = useRouter();
  const { tone } = useTheme();
  const { width: screen } = useWindowDimensions();
  const { day, date, products, weekdays } = useMeatSpecials();
  const [w, setW] = useState(0);
  const pulse = useLoop(800);
  const zoom = useLoop(700);

  const none = !products.length;
  useEffect(() => {
    if (none) onHeight?.(0);
  }, [none]);
  if (none) return null;
  const tomorrow = day === "tomorrow";
  const title = heroTitle(t, weekdays, tomorrow);
  const first = products[0];
  const second = products[1] ?? products[0];
  // One row, never more than three boxes: up to three products, or two and a "+N more" box.
  const shown = products.length > 3 ? products.slice(0, 2) : products;
  const more = products.length - shown.length;
  const cols = shown.length + (more ? 1 : 0);
  const tileW = Math.floor((screen - 40 - 10 * (cols - 1)) / cols);
  const openAll = () => router.push({ pathname: "/specials", params: { day } });

  return (
    <View
      onLayout={(e) => {
        setW(e.nativeEvent.layout.width);
        onHeight?.(e.nativeEvent.layout.height);
      }}
      style={{ marginTop: -tuck, marginBottom: 10, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: "hidden" }}
    >
      {/* Carries on from the header wash, then deepens into the campaign colour */}
      <LinearGradient colors={[tone.header[2], CAMPAIGN[0], CAMPAIGN[1], CAMPAIGN[2]]} locations={[0, 0.16, 0.55, 1]} style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }} />
      <View pointerEvents="none" style={{ position: "absolute", left: -60, top: 60, width: 180, height: 180, borderRadius: 90, backgroundColor: "rgba(255,210,122,0.10)" }} />
      <View pointerEvents="none" style={{ position: "absolute", right: -50, top: 20, width: 200, height: 200, borderRadius: 100, backgroundColor: "rgba(255,255,255,0.07)" }} />
      <Shimmer width={w} every={3200} band={90} />
      {w ? (
        <>
          <Sparkle left={w * 0.22} top={tuck + 38} size={14} delay={0} />
          <Sparkle left={w * 0.74} top={tuck + 32} size={12} delay={450} />
          <Sparkle left={w * 0.12} top={tuck + 130} size={10} delay={900} color={CREAM} />
          <Sparkle left={w * 0.86} top={tuck + 126} size={11} delay={1300} color={CREAM} />
          <Sparkle left={w * 0.5} top={tuck + 14} size={9} delay={700} color={CREAM} />
        </>
      ) : null}

      <Pressable onPress={() => router.push({ pathname: "/specials", params: { day } })} accessibilityRole="button" accessibilityLabel={title} style={{ paddingTop: tuck + 14, paddingHorizontal: 16, alignItems: "center" }}>
        {/* Kicker ribbon */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: INK }}>
          <Animated.View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: GOLD, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.3] }) }] }} />
          <AppText variant="label" color={GOLD} style={{ fontSize: 11.5, lineHeight: 17, letterSpacing: 1 }}>{t(tomorrow ? "specialsTomorrowTag" : "specialsTodayTag").toUpperCase()}</AppText>
        </View>

        {/* Poster row: scooter, title, product plate */}
        <View style={{ flexDirection: "row", alignItems: "center", alignSelf: "stretch", marginTop: 6 }}>
          <Animated.View style={{ transform: [{ translateX: zoom.interpolate({ inputRange: [0, 1], outputRange: [-3, 4] }) }] }}>
            <Floater size={52} delay={300} tilt={6}>
              <Icon name={tomorrow ? "scooter" : "cut"} color={CAMPAIGN[1]} size={28} />
            </Floater>
          </Animated.View>
          <View style={{ flex: 1, paddingHorizontal: 6 }}>
            <PosterTitle text={title} />
          </View>
          <Floater size={58} delay={0}>
            <Photo source={productImage(second.name, second.image_path)} style={{ width: 50, height: 50 }} />
          </Floater>
        </View>

        {/* Date pill, like a sale's "ends on" tag */}
        <View style={{ marginTop: 8, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: GOLD, borderWidth: 2, borderColor: INK }}>
          <Icon name={tomorrow ? "truck" : "clock"} color={INK} size={14} />
          <AppText variant="bodyBold" color={INK} numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 17 }}>
            {tomorrow ? t("specialsHeroTomorrow", { date: shortDate(date) }) : t("specialsHeroToday")}
          </AppText>
        </View>
      </Pressable>

      {/* The products: one wide card, or one row of up to three */}
      {products.length === 1 ? (
        <View style={{ paddingHorizontal: 20, paddingTop: 14, paddingBottom: 14 }}>
          <Tile p={first} width={screen - 40} wide />
        </View>
      ) : (
        <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 14 }}>
          {shown.map((p) => <Tile key={p.id} p={p} width={tileW} />)}
          {more ? <MoreTile rest={products.slice(2)} width={tileW} onPress={openAll} /> : null}
        </View>
      )}

      <Ticker text={t(tomorrow ? "specialsTickerTomorrow" : "specialsTickerToday")} />
    </View>
  );
}

/**
 * The hero, folded: once Home is scrolled past it, a slim strip under the
 * search bar keeps saying the specials are there, with a light sweeping
 * across it. Tapping it opens them.
 */
export function SpecialsStrip({ style }: { style?: StyleProp<ViewStyle> }) {
  const t = useT();
  const router = useRouter();
  const { day, products } = useMeatSpecials();
  const [w, setW] = useState(0);
  const pulse = useLoop(800);
  const enter = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(enter, { toValue: 1, useNativeDriver: true, friction: 7, tension: 80 }).start();
  }, []);
  if (!products.length) return null;
  const tomorrow = day === "tomorrow";
  const faces = products.slice(0, 3);

  return (
    <Animated.View style={[{ opacity: enter, transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }) }, { scale: enter.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }, style]}>
      <Pressable onPress={() => router.push({ pathname: "/specials", params: { day } })} accessibilityRole="button" accessibilityLabel={t(tomorrow ? "specialsStripTomorrow" : "specialsStripToday")}>
        <LinearGradient
          colors={[CAMPAIGN[0], CAMPAIGN[1], CAMPAIGN[2]]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          onLayout={(e) => setW(e.nativeEvent.layout.width)}
          style={{ minHeight: 42, borderRadius: radius.pill, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 6, paddingRight: 12, paddingVertical: 4, overflow: "hidden" }}
        >
          <Shimmer width={w} every={1800} band={60} />
          <View style={{ flexDirection: "row" }}>
            {faces.map((p, i) => (
              <View key={p.id} style={{ width: 32, height: 32, borderRadius: 16, marginLeft: i ? -12 : 0, backgroundColor: CREAM, borderWidth: 1.5, borderColor: GOLD, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                <Photo source={productImage(p.name, p.image_path)} style={{ width: 28, height: 28 }} />
              </View>
            ))}
          </View>
          <Animated.View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: GOLD, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.3] }) }] }} />
          <AppText variant="bodyBold" color="#FFFFFF" numberOfLines={2} style={{ flex: 1, fontSize: 13, lineHeight: 17 }}>{t(tomorrow ? "specialsStripTomorrow" : "specialsStripToday")}</AppText>
          <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: GOLD, alignItems: "center", justifyContent: "center" }}>
            <Icon name="chevronRight" color={INK} size={14} />
          </View>
        </LinearGradient>
      </Pressable>
    </Animated.View>
  );
}

/** True when Home has a specials hero to show. */
export function useHasSpecials() {
  return useMeatSpecials().products.length > 0;
}
