import { useState } from "react";
import { say } from "@/components/AppDialog";
import { ActivityIndicator, Image, Linking, Pressable, ScrollView, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter, type Href } from "expo-router";
import { Header } from "@/components/Header";
import { Icon, type IconName } from "@/components/Icon";
import { useDealerMe } from "@/hooks/useDealer";
import { api, apiUpload } from "@/lib/api";
import { PhotoError, pickLogo } from "@/lib/productPhoto";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/store/auth";
import { useLang, useT } from "@/i18n";
import { Txt, useC } from "@/ui";

const SUPPORT_PHONE = "+919999999999";

/** Shop details, language and sign-out. */
export default function AccountScreen() {
  const c = useC();
  const t = useT();
  const me = useDealerMe();
  const lang = useLang((s) => s.lang);
  const toggle = useLang((s) => s.toggle);
  const signOut = useAuth((s) => s.signOut);
  const charge = me.data?.app_charge;
  const router = useRouter();
  const qc = useQueryClient();
  const bakery = me.data?.store_type === "bakery";
  const logoPath = me.data?.cover_path ?? null;
  const logoUrl = logoPath ? supabase.storage.from("product-images").getPublicUrl(logoPath).data.publicUrl : null;
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoMsg, setLogoMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  /** Put up or change the logo: the phone cuts it square and shrinks it before it goes. */
  const setLogo = async (from: "camera" | "gallery") => {
    setLogoMsg(null);
    try {
      const p = await pickLogo(from);
      if (!p) return;
      setLogoBusy(true);
      await apiUpload("/dealer/cake/logo", p);
      await qc.invalidateQueries({ queryKey: ["dealer", "me"] });
      setLogoMsg({ text: t("logoSaved") });
    } catch (e) {
      setLogoMsg({ bad: true, text: e instanceof PhotoError ? t(e.code === "denied" ? "logoCameraDenied" : "pErrPhotoBig") : e instanceof Error && e.message ? e.message : t("error") });
    } finally {
      setLogoBusy(false);
    }
  };
  const askLogo = () =>
    say(t("logoFrom"), t("logoRule"), [
      { text: t("pCamera"), onPress: () => void setLogo("camera") },
      { text: t("pGallery"), onPress: () => void setLogo("gallery") },
      { text: t("cancel"), style: "cancel" },
    ]);
  const dropLogo = () =>
    say(t("logoRemoveAsk"), t("logoRemoveSub"), [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("logoRemove"),
        style: "destructive",
        onPress: async () => {
          setLogoMsg(null);
          setLogoBusy(true);
          try {
            await api("/dealer/cake/logo", { method: "DELETE" });
            await qc.invalidateQueries({ queryKey: ["dealer", "me"] });
          } catch (e) {
            setLogoMsg({ bad: true, text: e instanceof Error && e.message ? e.message : t("error") });
          } finally {
            setLogoBusy(false);
          }
        },
      },
    ]);

  const Row = ({ icon, label, value, onPress, danger }: { icon: IconName; label: string; value?: string; onPress: () => void; danger?: boolean }) => (
    <Pressable onPress={onPress} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, padding: 16, backgroundColor: pressed ? c.surface2 : c.surface })}>
      <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: danger ? c.tint : c.surface2, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} color={danger ? c.danger : c.ink} size={20} />
      </View>
      <Txt bold size={15} color={danger ? c.danger : c.ink} style={{ flex: 1 }}>{label}</Txt>
      {value ? <Txt size={14} muted>{value}</Txt> : null}
      <Icon name="chevronRight" color={c.muted} size={18} />
    </Pressable>
  );

  return (
    <View style={{ flex: 1 }}>
      <Header title={t("tabAccount")} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
        <View style={{ padding: 18, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, flexDirection: "row", alignItems: "center", gap: 14 }}>
          <View style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: logoUrl ? "#FFFFFF" : c.primary, borderWidth: logoUrl ? 1 : 0, borderColor: c.border, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
            {logoUrl ? <Image source={{ uri: logoUrl }} style={{ width: "100%", height: "100%" }} resizeMode="cover" /> : <Icon name="shop" color="#FFFFFF" size={28} />}
          </View>
          <View style={{ flex: 1 }}>
            <Txt bold size={18} numberOfLines={1}>{me.data?.shop_name ?? "—"}</Txt>
            <Txt size={13} muted>{me.data?.is_open ? t("shopOpen") : t("shopClosed")}</Txt>
          </View>
        </View>

        {bakery ? (
          <View style={{ padding: 16, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, gap: 12 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
              <View style={{ width: 72, height: 72, borderRadius: 20, backgroundColor: c.surface2, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
                {logoBusy ? <ActivityIndicator color={c.primary} /> : logoUrl ? <Image source={{ uri: logoUrl }} style={{ width: "100%", height: "100%" }} resizeMode="cover" /> : <Icon name="shop" color={c.muted} size={30} />}
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <Txt bold size={16}>{t("logoTitle")}</Txt>
                <Txt size={13} muted>{logoUrl ? t("logoSub") : t("logoNone")}</Txt>
              </View>
            </View>
            <Txt size={12} muted>{t("logoRule")}</Txt>
            {logoMsg ? <Txt bold size={13} color={logoMsg.bad ? c.danger : c.primary}>{logoMsg.text}</Txt> : null}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable disabled={logoBusy} onPress={askLogo} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, height: 46, borderRadius: 14, backgroundColor: c.primary, opacity: logoBusy ? 0.5 : pressed ? 0.85 : 1, alignItems: "center", justifyContent: "center" })}>
                <Txt bold size={15} color="#FFFFFF">{logoUrl ? t("logoChange") : t("logoAdd")}</Txt>
              </Pressable>
              {logoUrl ? (
                <Pressable disabled={logoBusy} onPress={dropLogo} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, height: 46, borderRadius: 14, borderWidth: 1, borderColor: c.border, backgroundColor: pressed ? c.surface2 : c.surface, opacity: logoBusy ? 0.5 : 1, alignItems: "center", justifyContent: "center" })}>
                  <Txt bold size={15} color={c.danger}>{t("logoRemove")}</Txt>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        {charge ? (
          <View style={{ padding: 16, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, gap: 6 }}>
            <Txt size={13} muted>{t("appCharge")}</Txt>
            <Txt bold size={18}>{charge.mode === "percent" ? `${charge.basis} ${t("appChargePercent")}` : lang === "ta" ? `${t("appChargeFlat")} ${charge.basis}` : `${charge.basis} ${t("appChargeFlat")}`}</Txt>
            <Txt size={13} muted>{t("appChargeNote")}</Txt>
          </View>
        ) : null}

        {me.data?.store_type === "grocery" ? (
          <Pressable onPress={() => router.push("/offers" as Href)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, padding: 16, borderRadius: 22, backgroundColor: pressed ? c.tint : c.tintSoft, borderWidth: 1, borderColor: c.primary })}>
            <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" }}>
              <Txt bold size={20} color="#FFFFFF">%</Txt>
            </View>
            <View style={{ flex: 1 }}>
              <Txt bold size={16}>{t("offers")}</Txt>
              <Txt size={13} muted>{t("offersSub")}</Txt>
            </View>
            <Icon name="chevronRight" color={c.primary} size={20} />
          </Pressable>
        ) : null}

        <View style={{ borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
          <Row icon="bell" label={t("language")} value={lang === "ta" ? "தமிழ்" : "English"} onPress={toggle} />
          <View style={{ height: 1, backgroundColor: c.border }} />
          <Row icon="phone" label={t("support")} onPress={() => Linking.openURL(`tel:${SUPPORT_PHONE}`)} />
          <View style={{ height: 1, backgroundColor: c.border }} />
          <Row icon="logout" label={t("logout")} onPress={signOut} danger />
        </View>
      </ScrollView>
    </View>
  );
}
