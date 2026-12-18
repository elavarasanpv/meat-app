import { useEffect, useState } from "react";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { OfflineBanner } from "@/components/OfflineBanner";
import { CrashScreen, OfflineScreen } from "@/components/OfflineScreen";
import { PushBridge } from "@/components/PushBridge";
import { WebShell } from "@/components/WebShell";
import { WebSafeArea } from "@/components/WebSafeArea";
import { BakeryShopAsk } from "@/components/BakeryShopAsk";
import { ExpandSheet } from "@/components/ExpandSheet";
import { BrandSplash } from "@/components/BrandSplash";
import { useSplashDone } from "@/store/splash";
import { bindFocusManager, bindOnlineManager } from "@/lib/network";
import { useFonts } from "expo-font";
import { Outfit_700Bold, Outfit_800ExtraBold } from "@expo-google-fonts/outfit";
import {
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from "@expo-google-fonts/manrope";
import { NotoSansTamil_600SemiBold, NotoSansTamil_700Bold } from "@expo-google-fonts/noto-sans-tamil";
import { useAuth } from "@/store/auth";
import { useLang } from "@/i18n";
import { useTheme } from "@/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});

// Signed-in users land on the tabs; signed-out users are redirected to (auth)/login.
export const unstable_settings = { initialRouteName: "(tabs)" };

// Queries pause while offline and resume on reconnect; cached data survives restarts
// so the catalog and recent orders still show with no signal.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 2, staleTime: 60_000, gcTime: 24 * 60 * 60_000, refetchOnReconnect: true, refetchOnWindowFocus: false, networkMode: "offlineFirst" },
    mutations: { networkMode: "online" },
  },
});
bindOnlineManager(queryClient);
bindFocusManager(queryClient);
const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: "thanjozmart.query-cache" });

export default function RootLayout() {
  const { c, scheme } = useTheme();
  const [fontsLoaded] = useFonts({
    Outfit_700Bold,
    Outfit_800ExtraBold,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
    NotoSansTamil_600SemiBold,
    NotoSansTamil_700Bold,
  });
  const session = useAuth((s) => s.session);
  const authReady = useAuth((s) => s.ready);

  useEffect(() => useAuth.getState().init(), []);
  useEffect(() => {
    useLang.getState().load();
  }, []);

  const ready = fontsLoaded && authReady;
  // The native splash (plain brand red) hands over to the animated one the frame the app is ready.
  const [splash, setSplash] = useState(true);
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return null;

  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: 24 * 60 * 60_000 }}
      // Opened from closed: the saved copy shows at once, and everything is fetched fresh behind it.
      onSuccess={() => queryClient.invalidateQueries()}
    >
      {/* web app only: a slimmer home-bar gap at the bottom (the phone app passes straight through) */}
      <WebSafeArea>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <OfflineBanner />
      {session ? <PushBridge /> : null}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.ground } }}>
        <Stack.Protected guard={!!session}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="product/[id]" />
          <Stack.Screen name="grocery/item/[id]" />
          <Stack.Screen name="grocery/category/[id]" />
          <Stack.Screen name="grocery/offer/[id]" />
          <Stack.Screen name="grocery/bought" />
          <Stack.Screen name="grocery/cart" />
          <Stack.Screen name="meat/cart" />
          <Stack.Screen name="search" />
          <Stack.Screen name="profile" />
          <Stack.Screen name="checkout" />
          <Stack.Screen name="address/new" />
          <Stack.Screen name="address/location" />
          <Stack.Screen name="order/[id]" />
          <Stack.Screen name="placed/[id]" options={{ animation: "fade", gestureEnabled: false }} />
          <Stack.Screen name="rate/[id]" options={{ presentation: "modal" }} />
          <Stack.Screen name="offer/[id]" />
          <Stack.Screen name="specials" />
          <Stack.Screen name="support/new" />
          <Stack.Screen name="support/[id]" />
        </Stack.Protected>
        <Stack.Protected guard={!session}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
      </Stack>
      {/* the cart bar grows into this sheet; it lives here so it covers the tab bar too */}
      <ExpandSheet />
      {/* bakery: adding from a second bakery is asked about first */}
      {session ? <BakeryShopAsk /> : null}
      {/* no internet: the whole screen says so (over the sheet and the tab bar), until it is back */}
      <OfflineScreen />
      {/* web app only (nothing on the phone): Home Screen / notifications card, browser dialogs */}
      <WebShell signedIn={!!session} />
      {splash ? <BrandSplash onDone={() => { setSplash(false); useSplashDone.getState().finish(); }} /> : null}
      </WebSafeArea>
    </PersistQueryClientProvider>
  );
}

/** A page that breaks while it is drawn shows this instead of closing the app. */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return <CrashScreen onRetry={retry} />;
}
