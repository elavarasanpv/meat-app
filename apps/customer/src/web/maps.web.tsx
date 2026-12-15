/**
 * The web app's maps: the parts of react-native-maps our screens use
 * (MapView, Marker, MarkerAnimated, Polyline, AnimatedRegion), drawn with
 * Mapbox GL. metro.config.js hands this file out for "react-native-maps" on
 * web only, so the three map screens run unchanged and Android keeps Google Maps.
 *
 * Borders follow India's official map (worldview "IN"). Zoom levels are given
 * and taken in Google's numbers (Mapbox's are one lower), so screen code that
 * steps or clamps the zoom behaves as it does on Android.
 * Mapbox itself (~450 KB) loads only when a map first opens.
 */
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Image, Text, View, type ImageSourcePropType, type StyleProp, type ViewStyle } from "react-native";
import type { GeoJSONSource, LngLatBoundsLike, Map as MbMap, Marker as MbMarker } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";

type MapboxModule = typeof import("mapbox-gl");

const TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? "";
const STYLES = {
  standard: "mapbox://styles/mapbox/streets-v12",
  hybrid: "mapbox://styles/mapbox/satellite-streets-v12",
} as const;
/** Mapbox draws 512 px tiles where Google draws 256 px ones: the same view is one zoom level lower. */
const ZOOM_SHIFT = 1;

let loading: Promise<MapboxModule> | null = null;
function loadMapbox() {
  loading ??= import("mapbox-gl").then((m) => {
    return ((m as unknown as { default?: MapboxModule }).default ?? m) as MapboxModule;
  });
  return loading;
}

export const PROVIDER_GOOGLE = "google";
export const PROVIDER_DEFAULT = undefined;

export type LatLng = { latitude: number; longitude: number };
export type Region = LatLng & { latitudeDelta: number; longitudeDelta: number };
type Camera = { center: LatLng; zoom: number; heading: number; pitch: number; altitude?: number };
type EdgePadding = { top: number; right: number; bottom: number; left: number };

const toLngLat = (p: LatLng): [number, number] => [p.longitude, p.latitude];

function regionBounds(r: Region): LngLatBoundsLike {
  return [
    [r.longitude - r.longitudeDelta / 2, r.latitude - r.latitudeDelta / 2],
    [r.longitude + r.longitudeDelta / 2, r.latitude + r.latitudeDelta / 2],
  ];
}

function regionOf(map: MbMap): Region {
  const c = map.getCenter();
  const b = map.getBounds();
  return {
    latitude: c.lat,
    longitude: c.lng,
    latitudeDelta: b ? b.getNorth() - b.getSouth() : 0,
    longitudeDelta: b ? b.getEast() - b.getWest() : 0,
  };
}

/** "#E4461F40" (8-digit hex, as react-native-maps takes it) → rgba(), which Mapbox understands. */
function cssColor(color: string) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${(parseInt(m[2], 16) / 255).toFixed(3)})`;
}

// ───────────────────────── lines (Polyline) ─────────────────────────

type LineSpec = { coords: LatLng[]; color: string; width: number; dash?: number[]; z: number; cap: "round" | "butt" | "square"; join: "round" | "bevel" | "miter" };

/** Lines live in the map's style, which a Map ⇄ Satellite switch throws away: keep them here and redraw. */
class Lines {
  private specs = new Map<string, LineSpec>();
  /** Our own flag: Mapbox's isStyleLoaded() also waits for tiles, which would skip drawing. */
  private ready = false;
  constructor(private map: MbMap) {}

  styleLoaded() {
    this.ready = true;
    this.draw();
  }
  styleChanging() {
    this.ready = false;
  }
  /** The map is being taken down (leaving the screen): lines unmount after it, so they must not touch it. */
  destroy() {
    this.ready = false;
    this.specs.clear();
  }

  set(id: string, spec: LineSpec) {
    this.specs.set(id, spec);
    this.draw();
  }
  remove(id: string) {
    this.specs.delete(id);
    if (!this.ready) return;
    if (this.map.getLayer(id)) this.map.removeLayer(id);
    if (this.map.getSource(id)) this.map.removeSource(id);
  }
  draw() {
    if (!this.ready) return;
    const ordered = [...this.specs.entries()].sort((a, b) => a[1].z - b[1].z);
    for (const [id, s] of ordered) {
      const data = { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: s.coords.map(toLngLat) } };
      const src = this.map.getSource(id) as GeoJSONSource | undefined;
      if (src) src.setData(data);
      else this.map.addSource(id, { type: "geojson", data });
      if (!this.map.getLayer(id)) {
        this.map.addLayer({ id, type: "line", source: id, layout: { "line-cap": s.cap, "line-join": s.join }, paint: { "line-color": cssColor(s.color), "line-width": s.width } });
      } else {
        this.map.setPaintProperty(id, "line-color", cssColor(s.color));
        this.map.setPaintProperty(id, "line-width", s.width);
      }
      // react-native-maps dashes are in pixels; Mapbox's are in line widths.
      this.map.setPaintProperty(id, "line-dasharray", s.dash?.length ? s.dash.map((d) => d / Math.max(1, s.width)) : undefined);
      this.map.moveLayer(id); // in z order, on top of the base map
    }
  }
}

type Ctx = { map: MbMap; mb: MapboxModule; lines: Lines } | null;
const MapCtx = createContext<Ctx>(null);

// ───────────────────────── MapView ─────────────────────────

/** Props the screens pass that only mean something on the phone (provider, customMapStyle, liteMode, …) are ignored here. */
type MapViewProps = {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  initialRegion?: Region;
  region?: Region;
  mapType?: "standard" | "hybrid" | "satellite" | string;
  mapPadding?: Partial<EdgePadding>;
  scrollEnabled?: boolean;
  zoomEnabled?: boolean;
  showsUserLocation?: boolean;
  onMapReady?: () => void;
  onPanDrag?: () => void;
  onRegionChange?: (r: Region) => void;
  onRegionChangeComplete?: (r: Region) => void;
};

export type MapViewRef = {
  animateToRegion: (r: Region, ms?: number) => void;
  getCamera: () => Promise<Camera>;
  animateCamera: (cam: Partial<Camera>, opts?: { duration?: number }) => void;
  fitToCoordinates: (pts: LatLng[], opts?: { edgePadding?: Partial<EdgePadding>; animated?: boolean }) => void;
};

const MapView = forwardRef<MapViewRef, MapViewProps>(function MapView(props, ref) {
  const { style, children, initialRegion, region, mapType = "standard", mapPadding, scrollEnabled = true, zoomEnabled = true, showsUserLocation } = props;
  const box = useRef<HTMLDivElement | null>(null);
  /** The map itself, for camera calls: set as soon as it exists, so onMapReady can already move it. */
  const live = useRef<MbMap | null>(null);
  const [ctx, setCtx] = useState<Ctx>(null);
  const [failed, setFailed] = useState(false);
  /** How far down the map starts on screen: decides where Mapbox's logo can sit (see the style below). */
  const [mapTop, setMapTop] = useState(0);
  const scope = "map-" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const latest = useRef(props);
  latest.current = props;
  const styleName = mapType === "hybrid" || mapType === "satellite" ? "hybrid" : "standard";
  const padding = { top: mapPadding?.top ?? 0, right: mapPadding?.right ?? 0, bottom: mapPadding?.bottom ?? 0, left: mapPadding?.left ?? 0 };

  // Create the map once.
  useEffect(() => {
    if (!TOKEN) return;
    let map: MbMap | null = null;
    let lines: Lines | null = null;
    let gone = false;
    loadMapbox()
      .then((mb) => {
        if (gone || !box.current) return;
        const start = region ?? initialRegion;
        map = new mb.Map({
          container: box.current,
          accessToken: TOKEN,
          style: STYLES[styleName],
          worldview: "IN",
          ...(start ? { bounds: regionBounds(start) } : { center: [77.6759, 8.2426], zoom: 13 }),
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          interactive: scrollEnabled || zoomEnabled,
          attributionControl: false,
          logoPosition: "top-right",
          cooperativeGestures: false,
        });
        live.current = map;
        setMapTop(box.current.getBoundingClientRect().top);
        map.setPadding(padding);
        map.touchZoomRotate.disableRotation();
        if (!scrollEnabled) map.dragPan.disable();
        if (!zoomEnabled) {
          map.scrollZoom.disable();
          map.touchZoomRotate.disable();
          map.doubleClickZoom.disable();
        }
        map.addControl(new mb.AttributionControl({ compact: true }), "top-right");
        lines = new Lines(map);
        const m = map;
        const l = lines;
        m.on("style.load", () => l.styleLoaded());
        m.on("load", () => {
          if (gone) return;
          setCtx({ map: m, mb, lines: l });
          latest.current.onMapReady?.();
          // Google Maps reports where it settled once it is up; screens wait for that to name the spot.
          latest.current.onRegionChangeComplete?.(regionOf(m));
        });
        m.on("dragstart", () => latest.current.onPanDrag?.());
        m.on("move", () => latest.current.onRegionChange?.(regionOf(m)));
        m.on("moveend", () => latest.current.onRegionChangeComplete?.(regionOf(m)));
        m.on("error", (e) => console.warn("[map]", e.error?.message));
      })
      .catch(() => setFailed(true));
    return () => {
      gone = true;
      live.current = null;
      lines?.destroy();
      map?.remove();
    };
  }, []);

  // Map ⇄ Satellite.
  const shownStyle = useRef(styleName);
  useEffect(() => {
    if (!ctx || shownStyle.current === styleName) return;
    shownStyle.current = styleName;
    ctx.lines.styleChanging();
    // A full reload (no in-place diff), so "style.load" fires and our lines are drawn again.
    ctx.map.setStyle(STYLES[styleName], { diff: false } as Parameters<MbMap["setStyle"]>[1]);
  }, [ctx, styleName]);

  useEffect(() => {
    ctx?.map.setPadding(padding);
  }, [ctx, padding.top, padding.right, padding.bottom, padding.left]);

  // A controlled `region` (the small map on the address form) follows its prop.
  useEffect(() => {
    if (ctx && region) ctx.map.fitBounds(regionBounds(region), { duration: 0 });
  }, [ctx, region?.latitude, region?.longitude, region?.latitudeDelta, region?.longitudeDelta]);

  useImperativeHandle(
    ref,
    () => ({
      animateToRegion(r, ms = 500) {
        live.current?.fitBounds(regionBounds(r), { duration: ms });
      },
      async getCamera() {
        const m = live.current;
        const c = m?.getCenter();
        return { center: { latitude: c?.lat ?? 0, longitude: c?.lng ?? 0 }, zoom: (m?.getZoom() ?? 0) + ZOOM_SHIFT, heading: 0, pitch: 0 };
      },
      animateCamera(cam, opts) {
        live.current?.easeTo({
          ...(cam.center ? { center: toLngLat(cam.center) } : {}),
          ...(cam.zoom != null ? { zoom: cam.zoom - ZOOM_SHIFT } : {}),
          duration: opts?.duration ?? 500,
        });
      },
      fitToCoordinates(pts, opts) {
        const m = live.current;
        if (!m || !pts.length) return;
        const lngs = pts.map((p) => p.longitude);
        const lats = pts.map((p) => p.latitude);
        const e = opts?.edgePadding ?? {};
        m.fitBounds(
          [
            [Math.min(...lngs), Math.min(...lats)],
            [Math.max(...lngs), Math.max(...lats)],
          ],
          { padding: { top: e.top ?? 0, right: e.right ?? 0, bottom: e.bottom ?? 0, left: e.left ?? 0 }, duration: opts?.animated === false ? 0 : 600, maxZoom: 18 },
        );
      },
    }),
    [],
  );

  if (!TOKEN || failed) {
    return (
      <View style={[style, { backgroundColor: "#EBE4DA", alignItems: "center", justifyContent: "center", padding: 16 }]}>
        <Text style={{ color: "#4A403A", textAlign: "center" }}>{TOKEN ? "The map could not load. Check your internet and try again." : "Map is not set up (EXPO_PUBLIC_MAPBOX_TOKEN is missing)."}</Text>
      </View>
    );
  }

  return (
    <View style={[{ overflow: "hidden" }, style]}>
      <div ref={box} className={scope} style={{ position: "absolute", inset: 0 }} />
      {/* Mapbox's logo and credit must stay visible. Our screens put their own buttons in the bottom
          corners and the top-left, so they go top-right; a map that starts at the very top of the screen
          (the order screen) has a floating header there, so they drop just below it. */}
      <style>{`.${scope} .mapboxgl-ctrl-top-right{top:max(0px, calc(env(safe-area-inset-top, 0px) + 56px - ${Math.round(mapTop)}px))}`}</style>
      <MapCtx.Provider value={ctx}>
        {ctx ? children : null}
        {ctx && showsUserLocation ? <UserDot /> : null}
      </MapCtx.Provider>
    </View>
  );
});

export default MapView;

// ───────────────────────── markers ─────────────────────────

type MarkerProps = {
  coordinate: LatLng;
  anchor?: { x: number; y: number };
  image?: ImageSourcePropType;
  zIndex?: number;
  children?: ReactNode;
};

/** A DOM marker whose content is ordinary React Native (an Image or any view), placed by its anchor point. */
function useDomMarker(start: LatLng, anchor: { x: number; y: number }, zIndex: number) {
  const ctx = useContext(MapCtx);
  const [el] = useState(() => {
    const d = document.createElement("div");
    d.style.width = "0";
    d.style.height = "0";
    return d;
  });
  const marker = useRef<MbMarker | null>(null);
  useEffect(() => {
    if (!ctx) return;
    marker.current = new ctx.mb.Marker({ element: el, anchor: "top-left" }).setLngLat(toLngLat(start)).addTo(ctx.map);
    return () => {
      marker.current?.remove();
      marker.current = null;
    };
  }, [ctx]);
  el.style.zIndex = String(zIndex);
  const inner = (content: ReactNode) =>
    createPortal(
      <div style={{ position: "absolute", left: 0, top: 0, transform: `translate(${-anchor.x * 100}%, ${-anchor.y * 100}%)`, pointerEvents: "none" }}>{content}</div>,
      el,
    );
  return { marker, inner };
}

export function Marker({ coordinate, anchor = { x: 0.5, y: 1 }, image, zIndex = 1, children }: MarkerProps) {
  const { marker, inner } = useDomMarker(coordinate, anchor, zIndex);
  useEffect(() => {
    marker.current?.setLngLat(toLngLat(coordinate));
  }, [coordinate.latitude, coordinate.longitude]);
  return inner(image ? <Image source={image} /> : children);
}

/** Glides between positions like react-native-maps' AnimatedRegion (only what MarkerAnimated needs). */
export class AnimatedRegion {
  latitude: number;
  longitude: number;
  private listeners = new Set<(p: LatLng) => void>();
  private frame = 0;
  constructor(r: Partial<Region> & LatLng) {
    this.latitude = r.latitude;
    this.longitude = r.longitude;
  }
  subscribe(fn: (p: LatLng) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  timing(to: LatLng & { duration?: number }) {
    return {
      start: (done?: (r: { finished: boolean }) => void) => {
        cancelAnimationFrame(this.frame);
        const from = { latitude: this.latitude, longitude: this.longitude };
        const ms = to.duration ?? 500;
        const t0 = performance.now();
        const step = (now: number) => {
          const k = Math.min(1, (now - t0) / ms);
          const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; // ease in-out
          this.latitude = from.latitude + (to.latitude - from.latitude) * e;
          this.longitude = from.longitude + (to.longitude - from.longitude) * e;
          this.listeners.forEach((fn) => fn({ latitude: this.latitude, longitude: this.longitude }));
          if (k < 1) this.frame = requestAnimationFrame(step);
          else done?.({ finished: true });
        };
        this.frame = requestAnimationFrame(step);
      },
      stop: () => cancelAnimationFrame(this.frame),
    };
  }
}

export function MarkerAnimated({ coordinate, anchor = { x: 0.5, y: 1 }, image, zIndex = 1, children }: Omit<MarkerProps, "coordinate"> & { coordinate: AnimatedRegion | LatLng }) {
  const start = { latitude: coordinate.latitude, longitude: coordinate.longitude };
  const { marker, inner } = useDomMarker(start, anchor, zIndex);
  useEffect(() => {
    if (!(coordinate instanceof AnimatedRegion)) {
      marker.current?.setLngLat(toLngLat(coordinate));
      return;
    }
    return coordinate.subscribe((p) => marker.current?.setLngLat(toLngLat(p)));
  }, [coordinate, coordinate.latitude, coordinate.longitude]);
  return inner(image ? <Image source={image} /> : children);
}

// ───────────────────────── Polyline ─────────────────────────

type PolylineProps = {
  coordinates: LatLng[];
  strokeColor?: string;
  strokeWidth?: number;
  lineDashPattern?: number[];
  lineCap?: LineSpec["cap"];
  lineJoin?: LineSpec["join"];
  zIndex?: number;
};

export function Polyline({ coordinates, strokeColor = "#000000", strokeWidth = 1, lineDashPattern, lineCap = "round", lineJoin = "round", zIndex = 0 }: PolylineProps) {
  const ctx = useContext(MapCtx);
  const id = "line-" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const key = coordinates.map((p) => `${p.latitude},${p.longitude}`).join(";");
  useEffect(() => {
    ctx?.lines.set(id, { coords: coordinates, color: strokeColor, width: strokeWidth, dash: lineDashPattern, z: zIndex, cap: lineCap, join: lineJoin });
  }, [ctx, key, strokeColor, strokeWidth, lineDashPattern?.join(","), zIndex]);
  useEffect(() => () => ctx?.lines.remove(id), [ctx]);
  return null;
}

// ───────────────────────── the blue "you are here" dot ─────────────────────────

/** Shown once the person has allowed location (the screen asks for it itself; this never prompts). */
function UserDot() {
  const [pos, setPos] = useState<LatLng | null>(null);
  useEffect(() => {
    if (!("geolocation" in navigator)) return;
    let watch: number | null = null;
    let status: PermissionStatus | null = null;
    const startWatch = () => {
      if (watch != null) return;
      watch = navigator.geolocation.watchPosition(
        (p) => setPos({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
        () => {},
        { enableHighAccuracy: true, maximumAge: 10_000 },
      );
    };
    navigator.permissions
      ?.query({ name: "geolocation" })
      .then((s) => {
        status = s;
        if (s.state === "granted") startWatch();
        s.onchange = () => s.state === "granted" && startWatch();
      })
      .catch(() => {});
    return () => {
      if (watch != null) navigator.geolocation.clearWatch(watch);
      if (status) status.onchange = null;
    };
  }, []);
  if (!pos) return null;
  return (
    <Marker coordinate={pos} anchor={{ x: 0.5, y: 0.5 }} zIndex={0}>
      <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: "#1A73E8", borderWidth: 3, borderColor: "#FFFFFF", shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 3 }} />
    </Marker>
  );
}
