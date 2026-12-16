/// <reference types="google.maps" />
/**
 * The web app's maps: the parts of react-native-maps our screens use
 * (MapView, Marker, MarkerAnimated, Polyline, AnimatedRegion), drawn with
 * Google Maps' JavaScript API, the same maps as the Android app.
 * metro.config.js hands this file out for "react-native-maps" on web only,
 * so the three map screens run unchanged and Android is untouched.
 *
 * Borders follow India's official map (loaded with region=IN, see google.web.ts).
 * Google loads only when a map first opens.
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
import { GOOGLE_KEY, loadGoogle, onAuthFailure } from "./google.web";

type Maps = typeof google.maps;
type GMap = google.maps.Map;

export const PROVIDER_GOOGLE = "google";
export const PROVIDER_DEFAULT = undefined;

export type LatLng = { latitude: number; longitude: number };
export type Region = LatLng & { latitudeDelta: number; longitudeDelta: number };
type Camera = { center: LatLng; zoom: number; heading: number; pitch: number; altitude?: number };
type EdgePadding = { top: number; right: number; bottom: number; left: number };

const toGoogle = (p: LatLng) => ({ lat: p.latitude, lng: p.longitude });
/** Where the map starts when a screen gives no place: Chettikulam. */
const HOME = { lat: 8.2426, lng: 77.6759 };

function regionBounds(r: Region): google.maps.LatLngBoundsLiteral {
  return {
    south: r.latitude - r.latitudeDelta / 2,
    north: r.latitude + r.latitudeDelta / 2,
    west: r.longitude - r.longitudeDelta / 2,
    east: r.longitude + r.longitudeDelta / 2,
  };
}

function regionOf(map: GMap): Region {
  const c = map.getCenter();
  const b = map.getBounds();
  return {
    latitude: c?.lat() ?? 0,
    longitude: c?.lng() ?? 0,
    latitudeDelta: b ? b.getNorthEast().lat() - b.getSouthWest().lat() : 0,
    longitudeDelta: b ? b.getNorthEast().lng() - b.getSouthWest().lng() : 0,
  };
}

/** "#E4461F40" (8-digit hex, as react-native-maps takes it) → colour + opacity, as Google takes them. */
function splitColor(color: string): { color: string; opacity: number } {
  const m = /^(#[0-9a-f]{6})([0-9a-f]{2})$/i.exec(color);
  return m ? { color: m[1], opacity: parseInt(m[2], 16) / 255 } : { color, opacity: 1 };
}

type Ctx = { map: GMap; maps: Maps; Overlay: OverlayClass } | null;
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
  const live = useRef<GMap | null>(null);
  const [ctx, setCtx] = useState<Ctx>(null);
  const [failed, setFailed] = useState(false);
  const scope = "map-" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const latest = useRef(props);
  latest.current = props;
  const typeId = mapType === "hybrid" || mapType === "satellite" ? "hybrid" : "roadmap";
  const pad = { top: mapPadding?.top ?? 0, right: mapPadding?.right ?? 0, bottom: mapPadding?.bottom ?? 0, left: mapPadding?.left ?? 0 };

  // Create the map once.
  useEffect(() => {
    if (!GOOGLE_KEY) return;
    let gone = false;
    const listeners: google.maps.MapsEventListener[] = [];
    const stopAuth = onAuthFailure(() => setFailed(true));
    loadGoogle()
      .then((maps) => {
        if (gone || !box.current) return;
        const start = region ?? initialRegion;
        const map = new maps.Map(box.current, {
          center: start ? toGoogle(start) : HOME,
          zoom: 13,
          mapTypeId: typeId,
          disableDefaultUI: true,
          keyboardShortcuts: false,
          clickableIcons: false,
          rotateControl: false,
          tilt: 0,
          // One finger moves the map, as in the phone app (no "use two fingers" notice).
          gestureHandling: scrollEnabled || zoomEnabled ? "greedy" : "none",
          ...(scrollEnabled ? {} : { draggable: false }),
          ...(zoomEnabled ? {} : { scrollwheel: false, disableDoubleClickZoom: true }),
        });
        if (start) map.fitBounds(regionBounds(start), 0);
        live.current = map;
        const Overlay = overlayClass(maps);
        let first = true;
        listeners.push(
          map.addListener("dragstart", () => latest.current.onPanDrag?.()),
          map.addListener("bounds_changed", () => !first && latest.current.onRegionChange?.(regionOf(map))),
          // "idle": the map has settled, after the first draw and after every move.
          map.addListener("idle", () => {
            if (gone) return;
            if (first) {
              first = false;
              setCtx({ map, maps, Overlay });
              latest.current.onMapReady?.();
            }
            latest.current.onRegionChangeComplete?.(regionOf(map));
          }),
        );
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      stopAuth();
      listeners.forEach((l) => l.remove());
      live.current = null;
    };
  }, []);

  // Map ⇄ Satellite.
  useEffect(() => {
    ctx?.map.setMapTypeId(typeId);
  }, [ctx, typeId]);

  // A controlled `region` (the small map on the address form) follows its prop.
  useEffect(() => {
    if (ctx && region) ctx.map.fitBounds(regionBounds(region), 0);
  }, [ctx, region?.latitude, region?.longitude, region?.latitudeDelta, region?.longitudeDelta]);

  useImperativeHandle(
    ref,
    () => ({
      animateToRegion(r) {
        live.current?.fitBounds(regionBounds(r), 0);
      },
      async getCamera() {
        const m = live.current;
        const c = m?.getCenter();
        return { center: { latitude: c?.lat() ?? 0, longitude: c?.lng() ?? 0 }, zoom: m?.getZoom() ?? 0, heading: 0, pitch: 0 };
      },
      animateCamera(cam) {
        const m = live.current;
        if (!m) return;
        if (cam.center) m.panTo(toGoogle(cam.center));
        if (cam.zoom != null) m.setZoom(Math.round(cam.zoom));
      },
      fitToCoordinates(pts, opts) {
        const m = live.current;
        if (!m || !pts.length) return;
        const lats = pts.map((p) => p.latitude);
        const lngs = pts.map((p) => p.longitude);
        const e = opts?.edgePadding ?? {};
        m.fitBounds(
          { south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lngs), east: Math.max(...lngs) },
          { top: e.top ?? 0, right: e.right ?? 0, bottom: e.bottom ?? 0, left: e.left ?? 0 },
        );
        // A single point (or two very close) would zoom in to the last level; stop at street level as on the phone.
        google.maps.event.addListenerOnce(m, "idle", () => (m.getZoom() ?? 0) > 18 && m.setZoom(18));
      },
    }),
    [],
  );

  if (!GOOGLE_KEY || failed) {
    return (
      <View style={[style, { backgroundColor: "#EBE4DA", alignItems: "center", justifyContent: "center", padding: 16 }]}>
        <Text style={{ color: "#4A403A", textAlign: "center" }}>
          {GOOGLE_KEY ? "The map could not load. Check your internet and try again." : "Map is not set up (EXPO_PUBLIC_GOOGLE_MAPS_WEB_KEY is missing)."}
        </Text>
      </View>
    );
  }

  // mapPadding: Google's web map has no padding, so the map is made taller (or wider) on the
  // padded side's opposite edge, putting its centre where the phone app's padded centre is.
  const inset = {
    top: Math.min(0, pad.top - pad.bottom),
    bottom: Math.min(0, pad.bottom - pad.top),
    left: Math.min(0, pad.left - pad.right),
    right: Math.min(0, pad.right - pad.left),
  };
  return (
    <View style={[{ overflow: "hidden" }, style]}>
      <div ref={box} className={scope} style={{ position: "absolute", ...inset }} />
      {/* Google's logo and terms must stay visible: lift them above a padded bottom (a sheet's lip). */}
      {pad.bottom > 0 ? (
        <style>{`.${scope} .gm-style > div:has(> a[href*="maps.google"]), .${scope} .gm-style .gm-style-cc { transform: translateY(-${Math.round(pad.bottom)}px) }`}</style>
      ) : null}
      <MapCtx.Provider value={ctx}>
        {ctx ? children : null}
        {ctx && showsUserLocation ? <UserDot /> : null}
      </MapCtx.Provider>
    </View>
  );
});

export default MapView;

// ───────────────────────── markers ─────────────────────────

/** A DOM element pinned to a map position: Google's OverlayView, made once Google has loaded. */
type DomOverlay = google.maps.OverlayView & { moveTo(p: LatLng): void };
type OverlayClass = new (el: HTMLDivElement, at: LatLng) => DomOverlay;

const overlayClasses = new WeakMap<Maps, OverlayClass>();
function overlayClass(maps: Maps): OverlayClass {
  const made = overlayClasses.get(maps);
  if (made) return made;
  class Overlay extends maps.OverlayView {
    constructor(
      private el: HTMLDivElement,
      private at: LatLng,
    ) {
      super();
      el.style.position = "absolute";
    }
    onAdd() {
      this.getPanes()?.overlayMouseTarget.appendChild(this.el);
    }
    draw() {
      const px = this.getProjection()?.fromLatLngToDivPixel(new maps.LatLng(this.at.latitude, this.at.longitude));
      if (!px) return;
      this.el.style.left = `${px.x}px`;
      this.el.style.top = `${px.y}px`;
    }
    onRemove() {
      this.el.remove();
    }
    moveTo(p: LatLng) {
      this.at = p;
      this.draw();
    }
  }
  overlayClasses.set(maps, Overlay);
  return Overlay;
}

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
  const marker = useRef<DomOverlay | null>(null);
  useEffect(() => {
    if (!ctx) return;
    const o = new ctx.Overlay(el, start);
    o.setMap(ctx.map);
    marker.current = o;
    return () => {
      o.setMap(null);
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
    marker.current?.moveTo(coordinate);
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
      marker.current?.moveTo(coordinate);
      return;
    }
    return coordinate.subscribe((p) => marker.current?.moveTo(p));
  }, [coordinate, coordinate.latitude, coordinate.longitude]);
  return inner(image ? <Image source={image} /> : children);
}

// ───────────────────────── Polyline ─────────────────────────

type PolylineProps = {
  coordinates: LatLng[];
  strokeColor?: string;
  strokeWidth?: number;
  lineDashPattern?: number[];
  lineCap?: "round" | "butt" | "square";
  lineJoin?: "round" | "bevel" | "miter";
  zIndex?: number;
};

export function Polyline({ coordinates, strokeColor = "#000000", strokeWidth = 1, lineDashPattern, zIndex = 0 }: PolylineProps) {
  const ctx = useContext(MapCtx);
  const line = useRef<google.maps.Polyline | null>(null);
  const key = coordinates.map((p) => `${p.latitude},${p.longitude}`).join(";");

  useEffect(() => {
    if (!ctx) return;
    const l = new ctx.maps.Polyline({ map: ctx.map, clickable: false });
    line.current = l;
    return () => {
      l.setMap(null);
      line.current = null;
    };
  }, [ctx]);

  useEffect(() => {
    const l = line.current;
    if (!l) return;
    const { color, opacity } = splitColor(strokeColor);
    const [dash, gap = dash] = lineDashPattern ?? [];
    l.setOptions({
      path: coordinates.map(toGoogle),
      zIndex,
      strokeColor: color,
      strokeWeight: strokeWidth,
      // Google draws dashes as a repeated short stroke on an invisible line.
      strokeOpacity: dash ? 0 : opacity,
      icons: dash
        ? [{ icon: { path: "M 0,-1 0,1", strokeColor: color, strokeOpacity: opacity, strokeWeight: strokeWidth, scale: dash / 2 }, offset: "0", repeat: `${dash + gap}px` }]
        : [],
    });
  }, [ctx, key, strokeColor, strokeWidth, lineDashPattern?.join(","), zIndex]);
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
