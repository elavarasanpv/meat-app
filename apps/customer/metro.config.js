// Learn more: https://docs.expo.dev/guides/customizing-metro/
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Use Node's file watcher instead of Watchman. Watchman needs macOS
// privacy permission for ~/Documents and crashes Metro without it.
config.resolver.useWatchman = false;

/**
 * Web only (the iPhone web app). Android and iOS resolve exactly as before.
 *  • react-native-maps is native only: on web the same components come from
 *    our Google Maps (JavaScript API) version, so the map screens need no web copies of their own.
 *  • zustand's ES-module build reads `import.meta`, which a web bundle cannot
 *    run (blank page); its CommonJS build is the same code without it.
 */
const WEB_ONLY = {
  "react-native-maps": path.resolve(__dirname, "src/web/maps.web.tsx"),
  "zustand/middleware": require.resolve("zustand/middleware", { paths: [__dirname] }).replace(/\.mjs$/, ".js"),
};
// Also web only: the safe-area package through our wrapper, which fixes its web SafeAreaView
// (see the file). The wrapper itself must reach the real package, so it is let through.
const SAFE_AREA = path.resolve(__dirname, "src/web/safe-area.web.tsx");
const baseResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === "web" && WEB_ONLY[moduleName]) return { type: "sourceFile", filePath: WEB_ONLY[moduleName] };
  if (platform === "web" && moduleName === "react-native-safe-area-context" && context.originModulePath !== SAFE_AREA) return { type: "sourceFile", filePath: SAFE_AREA };
  return (baseResolve ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
