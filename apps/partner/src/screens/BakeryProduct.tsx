import { useEffect, useRef, useState } from "react";
import { say } from "@/components/AppDialog";
import { ActivityIndicator, Image, Keyboard, Modal, Pressable, ScrollView, Switch, TextInput, View } from "react-native";
import { keyRoom } from "@/hooks/useKeyboardScroll";
import { useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "@/components/Icon";
import { useBakeryActions, useBakeryProduct, useBakerySetup, type BakeryGroup, type BakeryProductBody, type BakeryProductDoc, type ShopPhotos, type SizeUnit } from "@/hooks/useDealer";
import { ApiError } from "@/lib/api";
import { useLang, useT, type TKey } from "@/i18n";
import { productImage } from "@/lib/images";
import { PhotoError, pickProductPhoto, type PickedPhoto } from "@/lib/productPhoto";
import { Btn, Chip, Txt, useC } from "@/ui";

const UNITS: SizeUnit[] = ["g", "kg", "ml", "L", "pcs"];
const MAX_PHOTOS = 3;
type TimeUnit = "min" | "hr";
type Time = { n: string; unit: TimeUnit };
type Photo = { old: number; path: string } | { file: PickedPhoto };
type SizeRow = { key: string; id?: string; label?: string | null; qty: string; unit: SizeUnit; price: string; ready: string; eggless: string; locked: boolean; agreed: number | null };
type ChoiceRow = { key: string; name: string; nameTa: string; price: string; time: Time };
type GroupRow = { key: string; name: string; nameTa: string; choices: ChoiceRow[] };
/** How the product is sold: one piece, one packet, fixed sizes, or loose by weight at a price per kg. */
type SellMode = "piece" | "pack" | "sizes" | "weight";
const STEPS_G = [50, 100, 250, 500];
const MIN_CHIPS_G = [100, 200, 250, 500, 1000];
const grams = (g: number) => (g < 1000 ? `${g} g` : `${Math.round(g) / 1000} kg`);
type Err = "photo" | "name" | "category" | "subCategory" | "flavour" | "sizes" | "groups";

let seq = 0;
const key = () => `k${++seq}`;
const digits = (s: string) => s.replace(/[^0-9]/g, "");
const decimal = (s: string) => s.replace(/[^0-9.]/g, "");
const num = (s: string) => {
  const n = Number(s.replace(",", ".").trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};
const show = (n: number | null | undefined) => (n == null || !Number(n) ? "" : String(Number(n)));
const clean = (s: string) => s.trim() || null;
/** 90 → 90 min, 180 → 3 hr. */
const timeOf = (minutes: number | null | undefined): Time => (!minutes ? { n: "", unit: "hr" } : minutes % 60 === 0 ? { n: String(minutes / 60), unit: "hr" } : { n: String(minutes), unit: "min" });
const minutesOf = (t: Time) => {
  const n = num(t.n);
  return n == null ? null : Math.round(t.unit === "hr" ? n * 60 : n);
};
const sizeKey = (qty: number, unit: SizeUnit) => (unit === "kg" ? `${qty * 1000}g` : unit === "L" ? `${qty * 1000}ml` : `${qty}${unit}`);
const newSize = (qty = "", unit: SizeUnit = "g"): SizeRow => ({ key: key(), qty, unit, price: "", ready: "", eggless: "", locked: false, agreed: null });
const newChoice = (): ChoiceRow => ({ key: key(), name: "", nameTa: "", price: "", time: { n: "", unit: "hr" } });
const groupRow = (g?: BakeryGroup): GroupRow => ({
  key: key(),
  name: g?.name ?? "",
  nameTa: g?.name_ta ?? "",
  choices: g ? g.choices.map((ch) => ({ key: key(), name: ch.name, nameTa: ch.name_ta ?? "", price: show(ch.extra_price), time: timeOf(ch.extra_minutes) })) : [newChoice()],
});

export function Label({ text, optional }: { text: string; optional?: boolean }) {
  const t = useT();
  return <Txt bold size={14}>{text}{optional ? <Txt size={13} muted>  ({t("optional")})</Txt> : null}</Txt>;
}

/** A text box; `small` is the compact one used inside a row of several. */
/**
 * The open form's way to bring the box being typed in above the keyboard. Set while a form is open; a box
 * calls it when it gets the cursor, so moving to the next box with the keyboard already up is covered too.
 */
let revealFocused: (() => void) | null = null;

export function Box({ small, bad, style, ...input }: { small?: boolean; bad?: boolean } & React.ComponentProps<typeof TextInput>) {
  const c = useC();
  const off = input.editable === false;
  return (
    <TextInput
      allowFontScaling={false}
      placeholderTextColor={c.muted}
      {...input}
      onFocus={(e) => {
        input.onFocus?.(e);
        revealFocused?.();
      }}
      style={[
        { minHeight: small ? 46 : 52, paddingHorizontal: small ? 10 : 14, paddingVertical: small ? 8 : 12, borderRadius: 14, borderWidth: 1.5, borderColor: bad ? c.danger : c.border, backgroundColor: off ? c.surface2 : c.surface, fontFamily: "Manrope_500Medium", fontSize: small ? 15 : 16, color: c.ink },
        input.multiline ? { minHeight: 96, textAlignVertical: "top" } : null,
        style,
      ]}
    />
  );
}

/** A length of time: a number and min or hr. */
function TimeBox({ value, onChange, placeholder }: { value: Time; onChange: (t: Time) => void; placeholder?: string }) {
  const c = useC();
  const t = useT();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Box small value={value.n} onChangeText={(v) => onChange({ ...value, n: decimal(v).slice(0, 5) })} keyboardType="decimal-pad" placeholder={placeholder ?? "0"} style={{ flex: 1, minWidth: 54 }} />
      <View style={{ flexDirection: "row", padding: 3, borderRadius: 12, backgroundColor: c.surface2 }}>
        {(["min", "hr"] as TimeUnit[]).map((u) => (
          <Pressable key={u} onPress={() => onChange({ ...value, unit: u })} accessibilityRole="button" accessibilityState={{ selected: value.unit === u }} style={{ minWidth: 40, height: 40, paddingHorizontal: 8, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: value.unit === u ? c.surface : "transparent" }}>
            <Txt bold size={13} color={value.unit === u ? c.primary : c.muted}>{t(u === "min" ? "bpMin" : "bpHr")}</Txt>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/**
 * A bakery adds a product, or changes one it sells: photos, name, category and
 * flavour, each size with its price, what the customer chooses (a choice can
 * add time and money), the time to make, and how many are ready today.
 * A product that is not the shop's own shows its prices and ready count only.
 */
export function BakeryProductForm({ id }: { id: string }) {
  const c = useC();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isNew = id === "new";
  const setup = useBakerySetup();
  const doc = useBakeryProduct(isNew ? undefined : id);
  const act = useBakeryActions();
  const own = isNew || !!doc.data?.own;
  const local = (g: { name: string; name_ta: string | null }) => (lang === "ta" && g.name_ta ? g.name_ta : g.name);
  const tv = (k: TKey, v: string | number) => t(k).replace("{v}", String(v));

  const [photos, setPhotos] = useState<Photo[]>([]);
  const gone = useRef<number[]>([]);
  const [name, setName] = useState("");
  const [nameTa, setNameTa] = useState("");
  const [desc, setDesc] = useState("");
  const [descTa, setDescTa] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [food, setFood] = useState<"veg" | "nonveg" | null>(null);
  const [mode, setMode] = useState<SellMode>("piece");
  const sized = mode === "pack" || mode === "sizes";
  const weight = mode === "weight";
  const [minG, setMinG] = useState("200");
  const [stepG, setStepG] = useState(50);
  const [sizes, setSizes] = useState<SizeRow[]>([newSize()]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [egg, setEgg] = useState<"egg" | "eggless" | "both" | null>(null);
  const [message, setMessage] = useState(false);
  const [messageMax, setMessageMax] = useState(30);
  const [prep, setPrep] = useState<Time>({ n: "", unit: "hr" });
  const [active, setActive] = useState(true);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // A Thanjozmart product: the shop's own photos of it. Each change is sent at once, apart from Save.
  const [shopPhotos, setShopPhotos] = useState<ShopPhotos | null>(null);
  const [shopBusy, setShopBusy] = useState(false);
  /** The own photo whose menu is open (replace or remove). */
  const [photoMenu, setPhotoMenu] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(isNew);
  // A flavour the list does not have yet: typed here and added to the category.
  const [flavourOpen, setFlavourOpen] = useState(false);
  const [flavourName, setFlavourName] = useState("");
  const [flavourTa, setFlavourTa] = useState("");
  const [flavourBusy, setFlavourBusy] = useState(false);
  const [flavourErr, setFlavourErr] = useState<string | null>(null);
  // The keyboard is laid over the screen on Android, so the form gives it its room itself: it ends where the keys
  // begin, and the Save bar sits just above them, slimmer while typing.
  const [keys, setKeys] = useState(0);
  const typing = keys > 0;
  const scroll = useRef<ScrollView>(null);
  const scrolledTo = useRef(0);
  // Where the keys begin on the screen; 0 while the keyboard is down.
  const keyTop = useRef(0);
  // The Save bar's height: it sits on the keys, so a box is scrolled to above it.
  const barH = useRef(0);
  // The box with the cursor, scrolled to sit a little above the keys (and below the header when it is hidden up there).
  const reveal = () => {
    const box = TextInput.State.currentlyFocusedInput() as unknown as { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void } | null;
    if (!box?.measureInWindow || !keyTop.current) return;
    box.measureInWindow((_x, y, _w, h) => {
      const room = 20;
      const below = y + h + room - (keyTop.current - barH.current);
      const above = insets.top + 70 - y;
      const by = below > 0 ? below : above > 0 ? -above : 0;
      if (by) scroll.current?.scrollTo({ y: Math.max(0, scrolledTo.current + by), animated: true });
    });
  };
  useEffect(() => {
    // After the layout has made room for the keys, so the box is measured where it now is.
    const later = () => setTimeout(reveal, 120);
    const up = Keyboard.addListener("keyboardDidShow", (e) => {
      keyTop.current = e.endCoordinates.screenY;
      // The room the keys take from the bottom of the screen: their reported height leaves out the
      // phone's own bar under them, so it is measured from where they start.
      setKeys(keyRoom(e));
      later();
    });
    const down = Keyboard.addListener("keyboardDidHide", () => {
      keyTop.current = 0;
      setKeys(0);
    });
    revealFocused = later;
    return () => {
      up.remove();
      down.remove();
      if (revealFocused === later) revealFocused = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const openFlavour = () => {
    setFlavourOpen(true);
    setFlavourErr(null);
  };

  useEffect(() => {
    const p = doc.data;
    if (loaded || !p) return;
    setPhotos(p.photos.map((path, i) => ({ old: i, path })));
    setShopPhotos(p.shop_photos ?? null);
    setName(p.name);
    setNameTa(p.name_ta ?? "");
    setDesc(p.description ?? "");
    setDescTa(p.description_ta ?? "");
    setCategoryId(p.category_id);
    setTagIds(p.tag_ids);
    setFood(p.food_type);
    setMode(p.by_weight ? "weight" : p.packet ? "pack" : !p.sizes.some((s) => s.size) ? "piece" : p.sizes.length === 1 ? "pack" : "sizes");
    if (p.by_weight) {
      setMinG(String(p.by_weight.min_g));
      setStepG(p.by_weight.step_g);
    }
    setSizes(
      p.sizes.map((s) => ({
        key: key(),
        id: s.id,
        label: s.pack_size,
        qty: s.size ? String(s.size.qty) : "",
        unit: s.size?.unit ?? "g",
        price: show(s.listing?.selling_price),
        ready: show(s.listing?.ready_qty),
        eggless: show(s.listing?.eggless_extra),
        locked: !!s.listing?.locked,
        agreed: s.listing && s.listing.shop_price < s.listing.selling_price ? s.listing.shop_price : null,
      })),
    );
    setGroups((p.options?.groups ?? []).map(groupRow));
    setEgg(p.options?.egg ?? null);
    setMessage(!!p.options?.message_max);
    if (p.options?.message_max) setMessageMax(p.options.message_max);
    setPrep(timeOf(p.prep_minutes));
    setActive(p.sizes.some((s) => s.listing?.is_active) || !p.sizes.some((s) => s.listing));
    setLoaded(true);
  }, [doc.data, loaded]);

  const cats = setup.data?.categories ?? [];
  const bySort = (a: { sort: number; name: string }, b: { sort: number; name: string }) => a.sort - b.sort || a.name.localeCompare(b.name);
  const top = cats.filter((x) => !x.parent_id).sort(bySort);
  const picked = cats.find((x) => x.id === categoryId);
  const topId = picked?.parent_id ?? picked?.id ?? null;
  const children = cats.filter((x) => x.parent_id && x.parent_id === topId).sort(bySort);
  const presets = picked?.presets ?? cats.find((x) => x.id === topId)?.presets ?? null;
  const flavours = (setup.data?.tags ?? []).filter((x) => x.kind === "taste" && x.category_id === categoryId).sort(bySort);
  const occasions = (setup.data?.tags ?? []).filter((x) => x.kind === "occasion").sort(bySort);
  // Made to order: its own time, or its category's. Only then is "ready today" a thing.
  const categoryPrep = own ? (picked?.prep_minutes ?? null) : (doc.data?.category_prep_minutes ?? null);
  const makeMinutes = (own ? minutesOf(prep) : (doc.data?.prep_minutes ?? null)) ?? categoryPrep ?? 0;
  const byKg = own ? weight : !!doc.data?.by_weight;
  // The ready count is in pieces: not for what is sold by weight.
  const toOrder = makeMinutes > 0 && !doc.data?.is_combo && !byKg;
  const eggBoth = (own ? egg : doc.data?.options?.egg) === "both";
  const rows = own && mode !== "sizes" ? sizes.slice(0, 1) : sizes;
  const minGrams = Number(digits(minG)) || 0;
  const weightOk = minGrams >= 10 && minGrams <= 50000 && minGrams % stepG === 0;

  const pickCategory = (cid: string) => {
    setCategoryId(cid);
    // Flavours belong to a category: the ones of another category go.
    const keep = new Set((setup.data?.tags ?? []).filter((x) => x.kind !== "taste" || x.category_id === cid).map((x) => x.id));
    setTagIds((ids) => ids.filter((i) => keep.has(i)));
  };
  const toggleTag = (tid: string) => setTagIds((ids) => (ids.includes(tid) ? ids.filter((i) => i !== tid) : [...ids, tid]));
  const setSize = (k: string, patch: Partial<SizeRow>) => setSizes((list) => list.map((s) => (s.key === k ? { ...s, ...patch } : s)));
  const setGroup = (k: string, patch: Partial<GroupRow>) => setGroups((list) => list.map((g) => (g.key === k ? { ...g, ...patch } : g)));
  const setChoice = (gk: string, ck: string, patch: Partial<ChoiceRow>) => setGroups((list) => list.map((g) => (g.key === gk ? { ...g, choices: g.choices.map((ch) => (ch.key === ck ? { ...ch, ...patch } : ch)) } : g)));
  const hasSize = (qty: number, unit: SizeUnit) => sizes.some((s) => num(s.qty) != null && sizeKey(num(s.qty)!, s.unit) === sizeKey(qty, unit));
  const hasGroup = (n: string) => groups.some((g) => g.name.trim().toLowerCase() === n.trim().toLowerCase());

  const errors: Partial<Record<Err, TKey>> = {};
  if (own) {
    if (!photos.length) errors.photo = "pErrPhoto";
    if (name.trim().length < 2) errors.name = "pErrName";
    if (!categoryId) errors.category = "pErrCategory";
    else if (children.length > 0 && categoryId === topId) errors.subCategory = "pErrSubCategory";
    else if (flavours.length && !flavours.some((f) => tagIds.includes(f.id))) errors.flavour = "bpErrFlavour";
    const keys = rows.map((s) => (num(s.qty) != null ? sizeKey(num(s.qty)!, s.unit) : ""));
    if (rows.some((s) => (!s.locked && !num(s.price)) || (mode === "sizes" && !num(s.qty)))) errors.sizes = "bpErrSize";
    else if (mode === "sizes" && new Set(keys).size !== keys.length) errors.sizes = "bpErrSameSize";
    else if (weight && !weightOk) errors.sizes = "bpErrWeight";
    const names = (list: { name: string }[]) => list.map((x) => x.name.trim().toLowerCase());
    if (groups.some((g) => !g.name.trim() || !g.choices.length || g.choices.some((ch) => !ch.name.trim()) || new Set(names(g.choices)).size !== g.choices.length) || new Set(names(groups)).size !== groups.length) errors.groups = "bpErrGroup";
  } else if (rows.some((s) => !s.locked && s.price.trim() && !num(s.price))) errors.sizes = "pErrPrice";
  const err = (k: Err) => (tried && errors[k] ? t(errors[k]!) : undefined);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/stock"));

  const addFlavour = async () => {
    if (flavourName.trim().length < 2 || !categoryId) return setFlavourErr(t("bpErrFlavourName"));
    setFlavourBusy(true);
    setFlavourErr(null);
    try {
      const tag = await act.addFlavour({ categoryId, name: flavourName.trim(), nameTa: clean(flavourTa) });
      setTagIds((ids) => (ids.includes(tag.id) ? ids : [...ids, tag.id]));
      setFlavourOpen(false);
      setFlavourName("");
      setFlavourTa("");
    } catch (e) {
      setFlavourErr(e instanceof Error && e.message ? e.message : t("error"));
    } finally {
      setFlavourBusy(false);
    }
  };

  const pick = async (from: "camera" | "gallery") => {
    setPicking(true);
    try {
      const p = await pickProductPhoto(from);
      if (p) setPhotos((list) => (list.length < MAX_PHOTOS ? [...list, { file: p }] : list));
    } catch (e) {
      say(t(e instanceof PhotoError && e.code === "denied" ? "cameraDenied" : e instanceof PhotoError ? "pErrPhotoBig" : "error"));
    } finally {
      setPicking(false);
    }
  };
  const dropPhoto = (i: number) =>
    setPhotos((list) => {
      const p = list[i];
      if (p && "old" in p) gone.current.push(p.old);
      return list.filter((_, at) => at !== i);
    });

  /** New photos take the place of removed ones first (a product may not be left without a photo), then the rest. */
  const savePhotos = async (pid: string) => {
    const news = photos.flatMap((p) => ("file" in p ? [p.file] : []));
    const out = [...gone.current].sort((a, b) => b - a);
    while (out.length && news.length) await act.replacePhoto(pid, out.pop()!, news.shift()!);
    for (const i of out) await act.removePhoto(pid, i);
    for (const f of news) await act.addPhoto(pid, f);
  };

  const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("error"));
  /** Add a photo, or put one in the place of the photo at `at`. */
  const pickShopPhoto = async (from: "camera" | "gallery", at?: number) => {
    setShopBusy(true);
    try {
      const p = await pickProductPhoto(from);
      if (p) setShopPhotos(await (at === undefined ? act.addShopPhoto(id, p) : act.replaceShopPhoto(id, at, p)));
    } catch (e) {
      say(e instanceof PhotoError ? t(e.code === "denied" ? "cameraDenied" : "pErrPhotoBig") : said(e));
    } finally {
      setShopBusy(false);
    }
  };
  const changeShopPhotos = async (go: () => Promise<ShopPhotos>) => {
    setShopBusy(true);
    try {
      setShopPhotos(await go());
    } catch (e) {
      say(said(e));
    } finally {
      setShopBusy(false);
    }
  };
  /** A choice in the photo menu: the menu closes first, then the picker opens. */
  const fromMenu = (go: (i: number) => void) => {
    const i = photoMenu;
    setPhotoMenu(null);
    if (i !== null) go(i);
  };
  const resetShopPhotos = () =>
    say(t("bpOwnPhotosReset"), t("bpOwnPhotosResetAsk"), [
      { text: t("cancel"), style: "cancel" },
      { text: t("bpRemove"), style: "destructive", onPress: () => void changeShopPhotos(() => act.resetShopPhotos(id)) },
    ]);

  /** Orders still waiting for the shop's answer have this product: going on takes it off them, so the shop is asked first. */
  const askWaiting = (e: ApiError, go: () => void) => {
    const ids = ((e.data?.orders as string[] | undefined) ?? []).join(", ");
    say(t("bpWaitingTitle"), t("bpWaitingAsk").replace("{v}", ids), [
      { text: t("cancel"), style: "cancel" },
      { text: t("bpWaitingYes"), style: "destructive", onPress: go },
    ]);
  };

  const remove = async (confirm = false) => {
    setFailed(null);
    setBusy(true);
    try {
      await act.removeProduct(id, confirm);
      await act.done();
      back();
    } catch (e) {
      const code = e instanceof ApiError ? e.data?.code : null;
      if (e instanceof ApiError && code === "orders_waiting") askWaiting(e, () => void remove(true));
      else if (e instanceof ApiError && code === "orders_accepted") say(t("bpAcceptedTitle"), t("bpAcceptedBlock").replace("{v}", ((e.data?.orders as string[] | undefined) ?? []).join(", ")));
      else if (code === "in_combo") say(t("bpInCombo"));
      else setFailed(said(e));
    } finally {
      setBusy(false);
    }
  };
  const askRemove = () =>
    say(t("bpRemoveProduct"), t(own ? "bpRemoveAskOwn" : "bpRemoveAskCat"), [
      { text: t("cancel"), style: "cancel" },
      { text: t("bpRemove"), style: "destructive", onPress: () => void remove() },
    ]);

  const save = async (confirmOrders = false) => {
    setTried(true);
    setFailed(null);
    if (Object.keys(errors).length) return setFailed(t("pFix"));
    setBusy(true);
    try {
      const extras = (s: SizeRow) => ({ ...(eggBoth ? { egglessExtra: num(s.eggless) } : {}), ...(toOrder ? { readyQty: Number(digits(s.ready)) || 0 } : {}) });
      let pid = id;
      let saved: BakeryProductDoc | null = null;
      if (own) {
        const body: BakeryProductBody = {
          name: name.trim(),
          nameTa: clean(nameTa),
          description: clean(desc),
          descriptionTa: clean(descTa),
          categoryId: categoryId!,
          foodType: food,
          options: {
            groups: groups.map((g) => ({ name: g.name.trim(), nameTa: clean(g.nameTa), choices: g.choices.map((ch) => ({ name: ch.name.trim(), nameTa: clean(ch.nameTa), extraMinutes: minutesOf(ch.time), extraPrice: num(ch.price) })) })),
            egg,
            messageMax: message ? messageMax : null,
          },
          tagIds,
          prepMinutes: prep.n.trim() === "" ? null : (minutesOf(prep) ?? 0),
          // A price set by Thanjozmart is sent as it is: the server keeps it.
          sizes: rows.map((s) => ({ size: sized && num(s.qty) ? { qty: num(s.qty)!, unit: s.unit } : null, price: num(s.price) ?? 1, ...extras(s) })),
          packet: mode === "pack" && !num(rows[0]?.qty ?? ""),
          byWeight: weight ? { minG: minGrams, stepG } : null,
          isActive: active,
          ...(confirmOrders ? { confirmOrders } : {}),
        };
        saved = isNew ? await act.create(body) : await act.update(id, body);
        pid = saved.id;
      } else {
        saved = await act.setPrices(id, { sizes: rows.filter((s) => s.id).map((s) => ({ id: s.id!, ...(s.locked || !num(s.price) ? {} : { price: num(s.price)! }), ...extras(s) })), isActive: active, ...(confirmOrders ? { confirmOrders } : {}) });
      }
      let photoFailed = false;
      if (own) {
        try {
          await savePhotos(pid);
        } catch {
          photoFailed = true;
        }
      }
      await act.done();
      if (photoFailed) say(t("pPhotoFailed"));
      // Hidden, but an order the shop accepted has it: that one is still to be delivered.
      if (saved?.accepted_orders?.length) say(t("bpAcceptedTitle"), t("bpHiddenAccepted").replace("{v}", saved.accepted_orders.join(", ")));
      back();
    } catch (e) {
      if (e instanceof ApiError && e.data?.code === "orders_waiting") askWaiting(e, () => void save(true));
      else setFailed(said(e));
    } finally {
      setBusy(false);
    }
  };

  const card = { padding: 14, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, gap: 14 } as const;
  const add = { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1.5, borderColor: c.primary, borderStyle: "dashed", alignItems: "center", justifyContent: "center", alignSelf: "flex-start" } as const;
  const missing = !isNew && (doc.isError || (doc.isSuccess && !doc.data));
  const sizeSuggestions = (presets?.sizes ?? []).filter((s) => !hasSize(s.qty, s.unit));
  const groupSuggestions = (presets?.groups ?? []).filter((g) => !hasGroup(g.name));

  return (
    <View style={{ flex: 1, backgroundColor: c.ground }}>
      <SafeAreaView edges={["top"]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingTop: 6, paddingBottom: 6 }}>
          <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Icon name="chevronLeft" color={c.ink} size={26} />
          </Pressable>
          <Txt bold size={22} style={{ flex: 1 }}>{t(isNew ? "addProduct" : "editProduct")}</Txt>
        </View>
      </SafeAreaView>
      {missing || (setup.isError && !setup.data) ? (
        <Txt muted style={{ textAlign: "center", margin: 32 }}>{t(missing ? "bpCantOpen" : "bpLoadFailed")}</Txt>
      ) : !loaded || !setup.data ? (
        <ActivityIndicator color={c.primary} style={{ marginTop: 48 }} />
      ) : (
        <View style={{ flex: 1, paddingBottom: keys }}>
          <ScrollView
            ref={scroll}
            onScroll={(e) => (scrolledTo.current = e.nativeEvent.contentOffset.y)}
            scrollEventThrottle={32}
            contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 32 }}
            keyboardShouldPersistTaps="handled"
          >
            {!own ? (
              <View style={{ padding: 14, borderRadius: 16, backgroundColor: c.infoBg }}>
                <Txt size={14} color={c.info}>{t("bpPricesNote")}</Txt>
              </View>
            ) : null}

            {/* photos */}
            <View style={{ gap: 10 }}>
              <Label text={t(own ? "bpPhotos" : "pPhoto")} />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {photos.map((p, i) => {
                  const src = "file" in p ? { uri: p.file.uri } : productImage(name, p.path);
                  return (
                    <View key={"file" in p ? p.file.uri : p.path} style={{ width: 96, height: 96, borderRadius: 18, borderWidth: 1.5, borderColor: c.border, backgroundColor: c.surface, overflow: "hidden" }}>
                      {src ? <Image source={src} resizeMode="cover" style={{ width: "100%", height: "100%" }} /> : null}
                      {own ? (
                        <Pressable onPress={() => dropPhoto(i)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("bpRemove")} style={{ position: "absolute", top: 4, right: 4, width: 28, height: 28, borderRadius: 14, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" }}>
                          <Icon name="x" color="#FFFFFF" size={14} strokeWidth={3} />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
                {!photos.length ? (
                  <View style={{ width: 96, height: 96, borderRadius: 18, borderWidth: 1.5, borderColor: err("photo") ? c.danger : c.border, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
                    <Icon name="camera" color={c.muted} size={32} />
                  </View>
                ) : null}
              </View>
              {own && photos.length < MAX_PHOTOS ? (
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <Btn label={t("pCamera")} icon="camera" kind="outline" onPress={() => pick("camera")} disabled={picking || busy} style={{ flex: 1 }} />
                  <Btn label={t("pGallery")} kind="soft" onPress={() => pick("gallery")} disabled={picking || busy} style={{ flex: 1 }} />
                </View>
              ) : null}
              {err("photo") ? <Txt size={13} color={c.danger}>{err("photo")}</Txt> : null}
            </View>

            {/* A Thanjozmart product: the shop's own photos of it, shown to customers once Thanjozmart approves */}
            {!own && shopPhotos ? (
              <View style={[card, { gap: 10 }]}>
                <View style={{ gap: 2 }}>
                  <Txt bold size={15}>{t("bpOwnPhotos")}  <Txt size={13} muted>({t("optional")})</Txt></Txt>
                  <Txt size={13} muted>{t("bpOwnPhotosHint")}</Txt>
                </View>
                {(shopPhotos.pending ?? shopPhotos.live).length ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                    {(shopPhotos.pending ?? shopPhotos.live).map((path, i) => {
                      const src = productImage(name, path);
                      return (
                        <Pressable key={path} onPress={() => setPhotoMenu(i)} disabled={shopBusy} accessibilityRole="button" accessibilityLabel={t("bpOwnPhotoTitle")} style={{ width: 96, height: 96, borderRadius: 18, borderWidth: 1.5, borderColor: c.border, backgroundColor: c.surface, overflow: "hidden" }}>
                          {src ? <Image source={src} resizeMode="cover" style={{ width: "100%", height: "100%" }} /> : null}
                          <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, paddingVertical: 3, backgroundColor: "rgba(0,0,0,0.55)" }}>
                            <Txt size={11} bold color="#FFFFFF" style={{ textAlign: "center" }}>{t("bpChange")}</Txt>
                          </View>
                          <Pressable onPress={() => void changeShopPhotos(() => act.removeShopPhoto(id, i))} disabled={shopBusy} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("bpRemove")} style={{ position: "absolute", top: 4, right: 4, width: 28, height: 28, borderRadius: 14, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" }}>
                            <Icon name="x" color="#FFFFFF" size={14} strokeWidth={3} />
                          </Pressable>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
                {shopPhotos.pending ? (
                  <View style={{ padding: 10, borderRadius: 12, backgroundColor: c.infoBg }}>
                    <Txt size={13} color={c.info}>{t("bpOwnPhotosWaiting")}</Txt>
                  </View>
                ) : shopPhotos.status === "rejected" ? (
                  <Txt size={13} color={c.danger}>{t("bpOwnPhotosRejected").replace("{v}", shopPhotos.reason ?? "")}</Txt>
                ) : shopPhotos.live.length ? (
                  <Txt size={13} color={c.success}>{t("bpOwnPhotosLive")}</Txt>
                ) : null}
                {shopBusy ? <ActivityIndicator color={c.primary} /> : null}
                {(shopPhotos.pending ?? shopPhotos.live).length < shopPhotos.max ? (
                  <View style={{ flexDirection: "row", gap: 10 }}>
                    <Btn label={t("pCamera")} icon="camera" kind="outline" onPress={() => void pickShopPhoto("camera")} disabled={shopBusy || busy} style={{ flex: 1 }} />
                    <Btn label={t("pGallery")} kind="soft" onPress={() => void pickShopPhoto("gallery")} disabled={shopBusy || busy} style={{ flex: 1 }} />
                  </View>
                ) : null}
                {shopPhotos.live.length || shopPhotos.pending?.length ? (
                  <Pressable onPress={resetShopPhotos} disabled={shopBusy} hitSlop={8} accessibilityRole="button" style={{ minHeight: 44, justifyContent: "center", alignSelf: "flex-start" }}>
                    <Txt bold size={14} color={c.primary}>{t("bpOwnPhotosReset")}</Txt>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            <View style={{ gap: 6 }}>
              <Label text={t("pName")} />
              <Box value={name} onChangeText={setName} editable={own} bad={!!err("name")} maxLength={120} />
              {err("name") ? <Txt size={13} color={c.danger}>{err("name")}</Txt> : null}
            </View>
            {own ? (
              <View style={{ gap: 6 }}>
                <Label text={t("pNameTa")} optional />
                <Box value={nameTa} onChangeText={setNameTa} maxLength={120} />
              </View>
            ) : null}

            {own ? (
              <View style={{ gap: 8 }}>
                <Label text={t("pCategory")} />
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {top.map((x) => <Chip key={x.id} label={local(x)} selected={topId === x.id} onPress={() => pickCategory(x.id)} />)}
                </View>
                {err("category") ? <Txt size={13} color={c.danger}>{err("category")}</Txt> : null}
                {children.length ? (
                  <>
                    <Txt bold size={14} style={{ paddingTop: 8 }}>{t("pSubCategory")}</Txt>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      {children.map((x) => <Chip key={x.id} label={local(x)} selected={categoryId === x.id} onPress={() => pickCategory(x.id)} />)}
                    </View>
                    {err("subCategory") ? <Txt size={13} color={c.danger}>{err("subCategory")}</Txt> : null}
                  </>
                ) : null}
                {flavours.length ? (
                  <>
                    <Txt bold size={14} style={{ paddingTop: 8 }}>{t("bpFlavour")}</Txt>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      {flavours.map((x) => <Chip key={x.id} label={local(x)} selected={tagIds.includes(x.id)} onPress={() => toggleTag(x.id)} />)}
                      {!flavourOpen ? (
                        <Pressable onPress={openFlavour} accessibilityRole="button" style={add}>
                          <Txt bold size={14} color={c.primary}>{t("bpNewFlavour")}</Txt>
                        </Pressable>
                      ) : null}
                    </View>
                    {/* One line, so the box and its two buttons all stay above the keyboard. */}
                    {flavourOpen ? (
                      <View style={{ gap: 6 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Box small value={flavourName} onChangeText={setFlavourName} placeholder={t("bpFlavourName")} maxLength={40} autoFocus returnKeyType="done" onSubmitEditing={addFlavour} bad={!!flavourErr && flavourName.trim().length < 2} style={{ flex: 1.2 }} />
                          <Box small value={flavourTa} onChangeText={setFlavourTa} placeholder={t("bpInTamil")} maxLength={40} returnKeyType="done" onSubmitEditing={addFlavour} style={{ flex: 1 }} />
                          <Pressable onPress={addFlavour} disabled={flavourBusy} accessibilityRole="button" accessibilityLabel={t("bpAddFlavour")} style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: c.primary, alignItems: "center", justifyContent: "center", opacity: flavourBusy ? 0.5 : 1 }}>
                            <Icon name="check" color="#FFFFFF" size={22} strokeWidth={3} />
                          </Pressable>
                          <Pressable onPress={() => setFlavourOpen(false)} disabled={flavourBusy} hitSlop={6} accessibilityRole="button" accessibilityLabel={t("cancel")} style={{ width: 34, height: 46, alignItems: "center", justifyContent: "center" }}>
                            <Icon name="x" color={c.muted} size={18} strokeWidth={2.6} />
                          </Pressable>
                        </View>
                        {flavourErr ? <Txt size={13} color={c.danger}>{flavourErr}</Txt> : <Txt size={12} muted>{t("bpNewFlavourHint")}</Txt>}
                      </View>
                    ) : null}
                    {err("flavour") ? <Txt size={13} color={c.danger}>{err("flavour")}</Txt> : null}
                  </>
                ) : null}
              </View>
            ) : null}

            {own ? (
              <View style={{ gap: 8 }}>
                <Label text={t("bpFood")} />
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <Chip label={t("bpVeg")} selected={food === "veg"} onPress={() => setFood(food === "veg" ? null : "veg")} />
                  <Chip label={t("bpNonveg")} selected={food === "nonveg"} onPress={() => setFood(food === "nonveg" ? null : "nonveg")} />
                </View>
              </View>
            ) : null}

            {/* time to make */}
            {own ? (
              <View style={card}>
                <View style={{ gap: 4 }}>
                  <Label text={t("bpMakeTime")} />
                  <Txt size={13} muted>{categoryPrep ? tv("bpMakeTimeCat", `${timeOf(categoryPrep).n} ${t(timeOf(categoryPrep).unit === "hr" ? "bpHr" : "bpMin")}`) : t("bpMakeTimeHint")}</Txt>
                </View>
                <TimeBox value={prep} onChange={setPrep} placeholder={categoryPrep ? timeOf(categoryPrep).n : "0"} />
              </View>
            ) : null}

            {/* sizes and prices */}
            <View style={card}>
              <Label text={t("bpSizesPrices")} />
              {own ? (
                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <Chip label={t("bpPerPiece")} selected={mode === "piece"} onPress={() => setMode("piece")} />
                    <Chip label={t("bpPerPacket")} selected={mode === "pack"} onPress={() => { setMode("pack"); setSizes((list) => (list[0].qty ? list : [{ ...list[0], unit: "pcs" }, ...list.slice(1)])); }} />
                    <Chip label={t("bpBySize")} selected={mode === "sizes"} onPress={() => setMode("sizes")} />
                    <Chip label={t("bpPerKg")} selected={weight} onPress={() => setMode("weight")} />
                  </View>
                  <Txt size={13} muted>{t(mode === "piece" ? "bpHintPiece" : mode === "pack" ? "bpHintPacket" : mode === "sizes" ? "bpHintSizes" : "bpHintKg")}</Txt>
                </View>
              ) : byKg && doc.data?.by_weight ? (
                <Txt size={13} muted>{tv("bpSoldByWeight", grams(doc.data.by_weight.min_g))}</Txt>
              ) : null}
              {rows.map((s, i) => (
                <View key={s.key} style={{ gap: 8, paddingTop: i ? 12 : 0, borderTopWidth: i ? 1 : 0, borderTopColor: c.border }}>
                  {own && sized ? (
                    <View style={{ gap: 8 }}>
                      {mode === "pack" ? <Txt size={12} muted>{t("bpPacketHas")}</Txt> : null}
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <Box small value={s.qty} onChangeText={(v) => setSize(s.key, { qty: decimal(v).slice(0, 6) })} keyboardType="decimal-pad" placeholder={t("bpSize")} bad={tried && mode === "sizes" && !num(s.qty)} style={{ width: 84 }} />
                        <View style={{ flex: 1, flexDirection: "row", padding: 3, borderRadius: 12, backgroundColor: c.surface2 }}>
                          {UNITS.map((u) => (
                            <Pressable key={u} onPress={() => setSize(s.key, { unit: u })} accessibilityRole="button" accessibilityState={{ selected: s.unit === u }} style={{ flex: 1, height: 40, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: s.unit === u ? c.surface : "transparent" }}>
                              <Txt bold size={13} color={s.unit === u ? c.primary : c.muted}>{u}</Txt>
                            </Pressable>
                          ))}
                        </View>
                        {mode === "sizes" && sizes.length > 1 ? (
                          <Pressable onPress={() => setSizes((list) => list.filter((x) => x.key !== s.key))} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("bpRemove")} style={{ width: 36, height: 40, alignItems: "center", justifyContent: "center" }}>
                            <Icon name="x" color={c.danger} size={18} strokeWidth={2.6} />
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  ) : !own && s.label ? (
                    <Txt bold size={15}>{s.label}</Txt>
                  ) : null}
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <View style={{ flex: 1.2, gap: 4 }}>
                      <Txt size={12} muted>{t(byKg ? "bpKgPrice" : !own ? "bpPrice" : mode === "pack" ? "bpPacketPrice" : mode === "piece" ? "bpPiecePrice" : "bpPrice")}</Txt>
                      <Box small value={s.price} onChangeText={(v) => setSize(s.key, { price: decimal(v).slice(0, 8) })} editable={!s.locked} keyboardType="decimal-pad" placeholder="₹" bad={tried && !s.locked && !num(s.price) && (own || !!s.price.trim())} />
                    </View>
                    {eggBoth ? (
                      <View style={{ flex: 1, gap: 4 }}>
                        <Txt size={12} muted>{t("bpEgglessExtra")}</Txt>
                        <Box small value={s.eggless} onChangeText={(v) => setSize(s.key, { eggless: decimal(v).slice(0, 6) })} keyboardType="decimal-pad" placeholder="0" />
                      </View>
                    ) : null}
                    {toOrder ? (
                      <View style={{ flex: 1, gap: 4 }}>
                        <Txt size={12} color={c.success}>{t("bpReadyToday")}</Txt>
                        <Box small value={s.ready} onChangeText={(v) => setSize(s.key, { ready: digits(v).slice(0, 3) })} keyboardType="number-pad" placeholder="0" />
                      </View>
                    ) : null}
                  </View>
                  {s.locked ? <Txt size={12} muted>{t("bpLocked")}</Txt> : s.agreed != null && num(s.price) ? <Txt size={12} muted>{tv("bpYouGet", Math.min(s.agreed, num(s.price)!))}</Txt> : null}
                </View>
              ))}
              {own && weight ? (
                <View style={{ gap: 10 }}>
                  <View style={{ gap: 6 }}>
                    <Txt size={12} muted>{t("bpMinOrder")}</Txt>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Box small value={minG} onChangeText={(v) => setMinG(digits(v).slice(0, 5))} keyboardType="number-pad" placeholder="200" bad={tried && !weightOk} style={{ width: 96 }} />
                      <Txt size={14} muted>{t("bpGrams")}</Txt>
                    </View>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      {MIN_CHIPS_G.map((g) => <Chip key={g} label={grams(g)} selected={minGrams === g} onPress={() => { setMinG(String(g)); if (g % stepG) setStepG(STEPS_G.filter((x) => g % x === 0).pop() ?? 50); }} />)}
                    </View>
                  </View>
                  <View style={{ gap: 6 }}>
                    <Txt size={12} muted>{t("bpStep")}</Txt>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      {STEPS_G.map((g) => <Chip key={g} label={grams(g)} selected={stepG === g} onPress={() => setStepG(g)} />)}
                    </View>
                  </View>
                  {weightOk ? <Txt size={13} muted>{tv("bpWeightEg", [0, 1, 2].map((i) => grams(minGrams + i * stepG)).join(", "))}</Txt> : null}
                </View>
              ) : null}
              {err("sizes") ? <Txt size={13} color={c.danger}>{err("sizes")}</Txt> : null}
              {own && mode === "sizes" ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {sizes.length < 12 ? (
                    <Pressable onPress={() => setSizes((list) => [...list, newSize("", list[list.length - 1]?.unit ?? "g")])} accessibilityRole="button" style={add}>
                      <Txt bold size={14} color={c.primary}>{t("bpAddSize")}</Txt>
                    </Pressable>
                  ) : null}
                  {sizes.length < 12 ? sizeSuggestions.slice(0, 6).map((p) => (
                    <Chip key={`${p.qty}${p.unit}`} label={`+ ${p.qty} ${p.unit}`} onPress={() => setSizes((list) => (list.length === 1 && !list[0].qty && !list[0].price ? [newSize(String(p.qty), p.unit)] : [...list, newSize(String(p.qty), p.unit)]))} />
                  )) : null}
                </View>
              ) : null}
              {toOrder ? <Txt size={13} muted>{t("bpReadyHint")}</Txt> : null}
            </View>

            {/* what the customer chooses */}
            {own ? (
              <View style={card}>
                <View style={{ gap: 4 }}>
                  <Label text={t("bpChoices")} optional />
                  <Txt size={13} muted>{t("bpChoicesHint")}</Txt>
                </View>
                {groups.map((g) => (
                  <View key={g.key} style={{ gap: 10, padding: 12, borderRadius: 16, backgroundColor: c.ground }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Box small value={g.name} onChangeText={(v) => setGroup(g.key, { name: v })} placeholder={t("bpGroupName")} maxLength={40} bad={tried && !g.name.trim()} style={{ flex: 1 }} />
                      <Box small value={g.nameTa} onChangeText={(v) => setGroup(g.key, { nameTa: v })} placeholder={t("bpInTamil")} maxLength={40} style={{ flex: 1 }} />
                      <Pressable onPress={() => setGroups((list) => list.filter((x) => x.key !== g.key))} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("bpRemove")} style={{ width: 32, height: 40, alignItems: "center", justifyContent: "center" }}>
                        <Icon name="x" color={c.danger} size={18} strokeWidth={2.6} />
                      </Pressable>
                    </View>
                    {g.choices.map((ch, i) => (
                      <View key={ch.key} style={{ gap: 6, padding: 10, borderRadius: 14, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <Box small value={ch.name} onChangeText={(v) => setChoice(g.key, ch.key, { name: v })} placeholder={t("bpChoiceName")} maxLength={60} bad={tried && !ch.name.trim()} style={{ flex: 1 }} />
                          <Box small value={ch.nameTa} onChangeText={(v) => setChoice(g.key, ch.key, { nameTa: v })} placeholder={t("bpInTamil")} maxLength={60} style={{ flex: 1 }} />
                          {g.choices.length > 1 ? (
                            <Pressable onPress={() => setGroup(g.key, { choices: g.choices.filter((x) => x.key !== ch.key) })} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("bpRemove")} style={{ width: 28, height: 40, alignItems: "center", justifyContent: "center" }}>
                              <Icon name="x" color={c.muted} size={16} strokeWidth={2.6} />
                            </Pressable>
                          ) : null}
                        </View>
                        {i === 0 ? (
                          <Txt size={12} color={c.success}>{t("bpStandard")}</Txt>
                        ) : (
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                            <View style={{ width: 92, gap: 2 }}>
                              <Txt size={12} muted>{t("bpExtraPrice")}</Txt>
                              <Box small value={ch.price} onChangeText={(v) => setChoice(g.key, ch.key, { price: decimal(v).slice(0, 6) })} keyboardType="decimal-pad" placeholder="0" />
                            </View>
                            <View style={{ flex: 1, gap: 2 }}>
                              <Txt size={12} muted>{t("bpExtraTime")}</Txt>
                              <TimeBox value={ch.time} onChange={(v) => setChoice(g.key, ch.key, { time: v })} />
                            </View>
                          </View>
                        )}
                      </View>
                    ))}
                    {g.choices.length < 20 ? (
                      <Pressable onPress={() => setGroup(g.key, { choices: [...g.choices, newChoice()] })} accessibilityRole="button" style={add}>
                        <Txt bold size={14} color={c.primary}>{t("bpAddChoice")}</Txt>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
                {err("groups") ? <Txt size={13} color={c.danger}>{err("groups")}</Txt> : null}
                {groups.length < 6 ? (
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <Pressable onPress={() => setGroups((list) => [...list, groupRow()])} accessibilityRole="button" style={add}>
                      <Txt bold size={14} color={c.primary}>{t("bpAddGroup")}</Txt>
                    </Pressable>
                    {groupSuggestions.slice(0, 4).map((g) => <Chip key={g.name} label={`+ ${local(g)}`} onPress={() => setGroups((list) => [...list, groupRow(g)])} />)}
                  </View>
                ) : null}

                <View style={{ gap: 8, paddingTop: 4 }}>
                  <Label text={t("bpEgg")} />
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {([[null, "bpEggNone"], ["egg", "bpEggOnly"], ["eggless", "bpEgglessOnly"], ["both", "bpEggBoth"]] as const).map(([v, k]) => <Chip key={k} label={t(k)} selected={egg === v} onPress={() => setEgg(v)} />)}
                  </View>
                </View>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <View style={{ flex: 1 }}>
                    <Txt bold size={14}>{t("bpMessage")}</Txt>
                    <Txt size={13} muted>{t("bpMessageHint")}</Txt>
                  </View>
                  <Switch value={message} onValueChange={setMessage} trackColor={{ true: c.success, false: c.border }} thumbColor="#FFFFFF" />
                </View>
              </View>
            ) : null}

            {own ? (
              <>
                <View style={{ gap: 8 }}>
                  <Label text={t("bpOccasions")} optional />
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {occasions.map((x) => <Chip key={x.id} label={local(x)} selected={tagIds.includes(x.id)} onPress={() => toggleTag(x.id)} />)}
                  </View>
                </View>
                <View style={{ gap: 6 }}>
                  <Label text={t("pDescription")} optional />
                  <Box value={desc} onChangeText={setDesc} multiline maxLength={600} />
                </View>
                <View style={{ gap: 6 }}>
                  <Label text={t("pDescriptionTa")} optional />
                  <Box value={descTa} onChangeText={setDescTa} multiline maxLength={600} />
                </View>
              </>
            ) : null}

            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border }}>
              <View style={{ flex: 1 }}>
                <Txt bold size={15}>{t("pShow")}</Txt>
                <Txt size={13} muted>{t("pShowHint")}</Txt>
              </View>
              <Switch value={active} onValueChange={setActive} trackColor={{ true: c.success, false: c.border }} thumbColor="#FFFFFF" />
            </View>

            {/* Off the shop for good. Hiding (the switch above) keeps it for later. */}
            {!isNew && !doc.data?.is_combo ? (
              <View style={{ gap: 6 }}>
                <Btn label={t("bpRemoveProduct")} kind="outlineDanger" onPress={askRemove} disabled={busy} />
                <Txt size={13} muted style={{ textAlign: "center" }}>{t(own ? "bpRemoveHintOwn" : "bpRemoveHintCat")}</Txt>
              </View>
            ) : null}
          </ScrollView>
          {/* Save stays in reach while typing too: a slimmer bar sits just above the keys. */}
          <View onLayout={(e) => (barH.current = e.nativeEvent.layout.height)} style={{ paddingHorizontal: 16, paddingTop: typing ? 6 : 10, paddingBottom: typing ? 6 : Math.max(insets.bottom, 12), gap: 8, backgroundColor: c.ground, borderTopWidth: 1, borderTopColor: c.border }}>
            {failed && (failed !== t("pFix") || Object.keys(errors).length) ? <Txt size={14} color={c.danger} style={{ textAlign: "center" }}>{failed}</Txt> : null}
            <Btn label={t("save")} big={!typing} kind="success" onPress={() => { Keyboard.dismiss(); void save(); }} loading={busy} />
          </View>

          {/* One of the shop's own photos: put another in its place, or remove it */}
          <Modal visible={photoMenu !== null} transparent animationType="slide" onRequestClose={() => setPhotoMenu(null)} statusBarTranslucent>
            <Pressable onPress={() => setPhotoMenu(null)} accessibilityLabel={t("cancel")} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)" }} />
            <View style={{ backgroundColor: c.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 14 }}>
              <View style={{ alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: c.border }} />
              <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                {photoMenu !== null && shopPhotos ? (
                  <Image source={productImage(name, (shopPhotos.pending ?? shopPhotos.live)[photoMenu]) ?? undefined} resizeMode="cover" style={{ width: 64, height: 64, borderRadius: 14, backgroundColor: c.surface }} />
                ) : null}
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt bold size={18}>{t("bpOwnPhotoTitle")}</Txt>
                  <Txt size={13} muted>{t("bpOwnPhotoAsk")}</Txt>
                </View>
              </View>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <Btn label={t("pCamera")} icon="camera" kind="outline" onPress={() => fromMenu((i) => void pickShopPhoto("camera", i))} style={{ flex: 1 }} />
                <Btn label={t("pGallery")} kind="soft" onPress={() => fromMenu((i) => void pickShopPhoto("gallery", i))} style={{ flex: 1 }} />
              </View>
              <Btn label={t("bpRemovePhoto")} kind="outlineDanger" onPress={() => fromMenu((i) => void changeShopPhotos(() => act.removeShopPhoto(id, i)))} />
              <Pressable onPress={() => setPhotoMenu(null)} accessibilityRole="button" hitSlop={8} style={{ minHeight: 44, alignItems: "center", justifyContent: "center" }}>
                <Txt bold size={15} muted>{t("cancel")}</Txt>
              </Pressable>
            </View>
          </Modal>
        </View>
      )}
    </View>
  );
}
