import { View, type ImageSourcePropType } from "react-native";
import { Photo } from "@/components/Photo";
import { sourceIsCutout } from "@/lib/photo";

/**
 * A product's photo in its box, whichever kind the shop uploaded:
 *   - a full photo (the cake on a table, a plain or coloured background) fills
 *     the whole box edge to edge, so none of our own colour shows round it;
 *   - a cut-out (the product alone, see-through background) sits whole inside
 *     the box with a little room round it, on the box's own colour.
 * It fills its parent, which gives the size, the round corners
 * (overflow: "hidden") and the colour behind a cut-out.
 * `width` is the box width in dp (it picks the stored size to download);
 * `inset` is the room left round a cut-out, as a part of the box. `keepClear`
 * is the part of the box other things lie over (the status bar at the top of
 * the product page, the sheet over its bottom): a full photo runs under them,
 * a cut-out stays out of them.
 */
export function ProductPhoto({ source, width, inset = 0.08, priority, keepClear }: { source: ImageSourcePropType | undefined; width: number; inset?: number; priority?: "low" | "normal" | "high"; keepClear?: { top?: number; bottom?: number } }) {
  const cutout = sourceIsCutout(source) === true;
  const part = `${Math.round((1 - inset * 2) * 100)}%` as const;
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", paddingTop: cutout ? keepClear?.top ?? 0 : 0, paddingBottom: cutout ? keepClear?.bottom ?? 0 : 0 }}>
      <Photo source={source} width={width} priority={priority} contentFit={cutout ? "contain" : "cover"} style={cutout ? { width: part, height: part } : { width: "100%", height: "100%" }} />
    </View>
  );
}
