/**
 * react-native-safe-area-context for the web app, with its SafeAreaView fixed.
 * metro.config.js hands this file out for that package on web only.
 *
 * The package's web SafeAreaView pads every edge that is NOT listed in `edges`
 * (an unlisted edge falls through to "additive"), the opposite of the phone,
 * where only listed edges are padded. So a screen with edges={["top"]} or
 * edges={[]} also got the home-bar inset at its bottom: an empty strip above the
 * tab bar when the app is opened from the iPhone Home Screen. Here unlisted
 * edges are switched off, as on the phone.
 */
import { forwardRef, type ComponentProps } from "react";
import { SafeAreaView as PackageSafeAreaView } from "react-native-safe-area-context";

export * from "react-native-safe-area-context";

type Props = ComponentProps<typeof PackageSafeAreaView>;
const ALL = ["top", "right", "bottom", "left"] as const;

export const SafeAreaView = forwardRef<unknown, Props>(function SafeAreaView({ edges, ...rest }, ref) {
  let fixed: Props["edges"] = edges;
  if (Array.isArray(edges)) {
    fixed = Object.fromEntries(ALL.map((e) => [e, edges.includes(e) ? "additive" : "off"])) as Props["edges"];
  } else if (edges) {
    const given = edges as Partial<Record<(typeof ALL)[number], "off" | "additive" | "maximum">>;
    fixed = Object.fromEntries(ALL.map((e) => [e, given[e] ?? "off"])) as Props["edges"];
  }
  return <PackageSafeAreaView ref={ref as never} edges={fixed} {...rest} />;
});
