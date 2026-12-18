import { Image } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

/** Line-art cleaver on a board (supplied artwork); black on transparent so it tints to any colour. */
const CUTTING = require("@thanjozmart/assets/images/icon-cutting.webp");
/** Delivery rider on a scooter (supplied artwork), tinted the same way. */
const RIDER = require("@thanjozmart/assets/images/icon-rider.webp");

export type IconName =
  | "home" | "inbox" | "clock" | "history" | "stock" | "shop" | "check" | "logout" | "scooter" | "phone" | "chevronRight" | "chevronLeft" | "bell" | "cut" | "x" | "camera" | "wallet" | "navigate" | "user" | "box" | "rider" | "search" | "hourglass" | "packing" | "baking";

type Props = { name: IconName; size?: number; color: string; strokeWidth?: number; filled?: boolean };

/** Rounded stroke icons on a 24×24 grid, matching the customer app. */
export function Icon({ name, size = 22, color, strokeWidth = 2.2, filled }: Props) {
  // Raster artwork: tintColor recolours the black strokes to the requested colour.
  if (name === "cut") return <Image source={CUTTING} style={{ width: size, height: size, tintColor: color }} resizeMode="contain" />;
  // "scooter" (shop screens) and "rider" (rider screens) share the delivery-rider artwork.
  if (name === "rider" || name === "scooter") return <Image source={RIDER} style={{ width: size, height: size, tintColor: color }} resizeMode="contain" />;
  const p = { stroke: color, strokeWidth, fill: filled ? color : "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const line = { ...p, fill: "none" };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === "home" && <Path d="M3.5 11 12 3.5l8.5 7.5V20a1 1 0 0 1-1 1h-5v-6h-5v6h-5a1 1 0 0 1-1-1z" {...p} />}
      {name === "inbox" && (<><Path d="M4 5h16v14H4z" {...p} /><Path d="M4 14h5l1.5 2h3L15 14h5" {...line} stroke={filled ? "#FFFFFF" : color} /></>)}
      {name === "clock" && (<><Circle cx={12} cy={12} r={9} {...p} /><Path d="M12 7v5l3 2" {...line} stroke={filled ? "#FFFFFF" : color} /></>)}
      {name === "history" && (<><Path d="M5.5 3.5h13v17l-2.6-1.8-2.6 1.8-1.3-1-1.3 1-2.6-1.8-2.6 1.8z" {...p} /><Path d="M9 8.5h6M9 12h6" {...line} stroke={filled ? "#FFFFFF" : color} /></>)}
      {name === "stock" && (<><Path d="M3.5 10h17l-1.8 9a1.5 1.5 0 0 1-1.5 1.2H6.8A1.5 1.5 0 0 1 5.3 19z" {...p} /><Path d="M8 10l3-5.5M16 10l-3-5.5" {...line} /><Path d="M9.5 14v3M14.5 14v3" {...line} stroke={filled ? "#FFFFFF" : color} /></>)}
      {name === "shop" && (<><Path d="M3 9.5 4.5 5h15L21 9.5" {...line} /><Path d="M3 9.5a2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0 2.25 2.25 0 0 0 4.5 0" {...line} /><Path d="M4.5 12v8h15v-8" {...p} /><Rect x={7} y={13.5} width={4.5} height={3.5} rx={0.8} {...line} stroke={filled ? "#FFFFFF" : color} /><Path d="M14 20v-6h3.5v6" {...line} stroke={filled ? "#FFFFFF" : color} /></>)}
      {/* A grocery order being packed: a basket with a bottle and a packet standing in it */}
      {name === "packing" && (<><Path d="M4.5 11.5h15l-1.4 7.8a1.5 1.5 0 0 1-1.5 1.2H7.4a1.5 1.5 0 0 1-1.5-1.2z" {...p} /><Path d="M3 11.5h18" {...line} /><Path d="M7.5 11.5V8l.9-1.4V4.5h1.7v2.1L11 8v3.5" {...line} /><Path d="M13.5 11.5V7.2a1.7 1.7 0 0 1 3.4 0v4.3" {...line} /><Path d="M9 15v2.5M12 15v2.5M15 15v2.5" {...line} stroke={filled ? "#FFFFFF" : color} /></>)}
      {/* A bakery order being made: a mixing bowl with a whisk in it */}
      {name === "baking" && (<><Path d="M3 12h14.5a7.25 7.25 0 0 1-14.5 0z" {...p} /><Path d="M7.5 20.5h5.5" {...line} /><Path d="M20.5 3.5 16.8 7.2" {...line} strokeWidth={strokeWidth + 0.8} /><Path d="M16.8 7.2c-3.2-.4-5.6 1.6-6 4.8M16.8 7.2c.4 2.4-.6 4-2.4 4.8M16.8 7.2 12.6 12" {...line} strokeWidth={Math.max(1.4, strokeWidth - 0.6)} /></>)}
      {name === "search" && (<><Circle cx={11} cy={11} r={6.5} {...line} /><Path d="M16 16l4.5 4.5" {...line} /></>)}
      {name === "check" && <Path d="M5 12.5l4.5 4.5L19 7.5" {...line} />}
      {name === "x" && <Path d="M6 6l12 12M18 6L6 18" {...line} />}
      {name === "wallet" && (<><Path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h12.5v3" {...line} /><Path d="M3.5 7.5v10A2.5 2.5 0 0 0 6 20h14v-9H6a2.5 2.5 0 0 1-2.5-2.5z" {...p} /><Circle cx={16} cy={15.5} r={1.3} {...line} stroke={filled ? "#FFFFFF" : color} /></>)}
      {name === "navigate" && <Path d="M20.5 3.5 10 13.5M20.5 3.5 14 20.5l-4-7-7-4z" {...p} />}
      {name === "user" && (<><Circle cx={12} cy={8} r={4} {...p} /><Path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" {...line} /></>)}
      {name === "box" && (<><Path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4z" {...p} /><Path d="M3.5 7.5 12 11.5l8.5-4M12 11.5v9" {...line} stroke={filled ? "#FFFFFF" : color} /></>)}
      {name === "camera" && (<><Path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.3l1.4-2h5.6l1.4 2h2.3A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" {...line} /><Circle cx={12} cy={13} r={3.5} {...line} /></>)}
      {name === "logout" && (<><Path d="M15 4h4v16h-4" {...line} /><Path d="M10 8l-4 4 4 4" {...line} /><Path d="M6 12h10" {...line} /></>)}
      {name === "phone" && <Path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" {...line} />}
      {name === "chevronRight" && <Path d="M9 6l6 6-6 6" {...line} />}
      {name === "chevronLeft" && <Path d="M15 6l-6 6 6 6" {...line} />}
      {name === "hourglass" && (<><Path d="M6 3.5h12M6 20.5h12" {...line} /><Path d="M7.5 3.5v2.8c0 2.2 4.5 3.6 4.5 5.7s-4.5 3.5-4.5 5.7v2.8M16.5 3.5v2.8c0 2.2-4.5 3.6-4.5 5.7s4.5 3.5 4.5 5.7v2.8" {...line} /><Path d="M9.6 20.5c0-1.8 2.4-2.6 2.4-4 0 1.4 2.4 2.2 2.4 4z" stroke={color} strokeWidth={1} strokeLinejoin="round" fill={color} /></>)}
      {name === "bell" && (<><Path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z" {...line} /><Path d="M10 21h4" {...line} /></>)}
    </Svg>
  );
}
