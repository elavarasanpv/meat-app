import { Image } from "expo-image";

/** The two pictures for when the app cannot load: no internet, and something went wrong. */
const OFFLINE = require("@thanjozmart/assets/images/net-offline-3d.webp");
const ERROR = require("@thanjozmart/assets/images/net-error-3d.webp");

/** No internet: the rider under the banana tree, his phone without signal. */
export function OfflineArt({ size = 180 }: { size?: number }) {
  return <Image source={OFFLINE} contentFit="contain" style={{ width: size, height: Math.round((size * 558) / 640) }} accessibilityIgnoresInvertColors />;
}

/** Something went wrong: the shopping bag, a little hurt, its things spilled. */
export function ErrorArt({ size = 180 }: { size?: number }) {
  return <Image source={ERROR} contentFit="contain" style={{ width: size, height: Math.round((size * 552) / 640) }} accessibilityIgnoresInvertColors />;
}
