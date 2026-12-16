# Customer web app (iPhone)

iPhone customers use Thanjozmart as a web app: they open it in Safari and add it to their Home Screen. Android customers keep the Play Store app, and nothing in that app changed. The partner app (shops and riders) stays Android only.

## What is web-only

On the web the app loads these files instead of the phone versions. Android never loads them.

| File | What it does on the web |
|---|---|
| `apps/customer/src/web/maps.web.tsx` | Maps drawn with Google Maps (JavaScript API), with India's official borders (`region=IN`). `src/web/google.web.ts` loads Google once, when first needed. The 3 map screens (set location, address form, order tracking) use it unchanged. |
| `apps/customer/src/lib/geocode.web.ts` | Names the spot under the pin and finds a typed village, using Google's geocoder through the JavaScript API. The rule "near a served area's centre counts as that area" is shared with Android. |
| `apps/customer/src/lib/push.web.ts` | Web Push. The browser's subscription is saved in `push_tokens` with `platform = "web"`. No database change was needed. |
| `apps/customer/src/lib/sounds.web.ts` | Order sounds that iPhone Safari allows after the first tap. |
| `apps/customer/src/components/WebShell.web.tsx` | Turns on the background helper (service worker). Makes pop-up messages work, fits the app above the keyboard, and shows the "Add to Home Screen" and "Turn on order updates" card. |
| `apps/customer/public/` | Page settings: Home Screen name, icons and theme colour (`manifest.webmanifest`), iPhone settings (`index.html`) and the service worker (`sw.js`). |
| `apps/customer/metro.config.js` | On web only, swaps in the Google web maps and a browser-safe copy of one library. |

The API (`apps/api/src/push/push.service.ts`) sends to web subscriptions next to the Expo pushes. It sends only when the VAPID keys are set. The live API ignores web rows until this version is deployed.

## Run it on this Mac

1. Set these in `apps/customer/.env` (git ignores this file):

   - `EXPO_PUBLIC_GOOGLE_MAPS_WEB_KEY=…`: the Google browser key (see "Google Maps key" below).
   - `EXPO_PUBLIC_VAPID_PUBLIC_KEY=…`: the public key from `apps/api/.env`.

2. Set the push keys in `apps/api/.env`: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`. To make a pair:

   ```bash
   npx web-push generate-vapid-keys
   ```

3. Start the app with live reload:

   ```bash
   pnpm --filter customer web
   ```

   Or build it the way it will be hosted, and serve that build:

   ```bash
   pnpm --filter customer web:build
   pnpm --filter customer web:serve
   ```

   The first opens on port 8081, the second on port 8090.

## Test on your iPhone (local only)

1. The Mac and the iPhone must be on the same Wi-Fi. Find the Mac's address:

   ```bash
   ipconfig getifaddr en0
   ```

2. In `apps/customer/.env`, set `EXPO_PUBLIC_API_URL=http://<that address>:3001`. On the iPhone, "localhost" means the phone itself, not the Mac.
3. Start the API, then run `pnpm --filter customer web:build` and `pnpm --filter customer web:serve`.
4. In Safari on the iPhone, open `http://<that address>:8090`.

Over this plain `http://` address you can test:

- logging in
- browsing, the cart and checkout
- the map pin, dragging and search
- tracking
- Tamil
- the layout and the keyboard

Safari allows three things only on an `https://` address. Without it, they don't work:

- "Use my location" (GPS)
- notifications
- the background helper (service worker)

Testing those needs an `https://` address for both the web app and the API. That means a temporary tunnel or a test deployment; it's your choice, and nothing is set up for it.

If you refresh while on an inner page (for example an order), the local server shows "not found". Open the main address again. Hosting fixes this (see the rewrite step below).

## What is different from Android

- **Notifications.** They need "Add to Home Screen" and iOS 16.4 or later; plain Safari gets none. They use the iPhone's standard sound, not the custom jingle.
- **Sounds.** They play only after the customer's first tap. The silent switch mutes them.
- **No vibration** on iPhone.
- **No automatic SMS reading.** iPhone offers the code above the keyboard instead (one tap).
- **The arrival chime.** The order screen's "arrived" sound plays. The doorbell chime inside the arrived panel may be blocked by Safari.

## Going live later (not done)

1. **Google Maps key** (Google Cloud, the same project as the Android key)
   1. Enable **Maps JavaScript API** and **Geocoding API**.
   2. Create a new API key, `Thanjozmart web`. Application restrictions: **Websites**, `https://app.thanjozmart.com/*` and `http://localhost:8081/*`. API restrictions: those two APIs.
   3. The Android key can't be reused: it is limited to the Android app.
2. **Push keys**
   1. Make one VAPID pair, as above.
   2. On Render, add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`mailto:` plus your email, or the website address).
   3. Never change the pair later: changing it stops every saved web subscription.
3. **API.** Merge, then deploy the API to Render. It adds the `web-push` package. There is no migration.
4. **Hosting.** Make a new Vercel project, separate from admin, for `apps/customer`.
   - **Build command:**

     ```bash
     pnpm --filter @thanjozmart/shared build && pnpm --filter customer web:build
     ```

   - **Output folder:** `apps/customer/dist`.
   - **Environment:**
     - `EXPO_PUBLIC_SUPABASE_URL`
     - `EXPO_PUBLIC_SUPABASE_ANON_KEY`
     - `EXPO_PUBLIC_API_URL=https://api.thanjozmart.com`
     - `EXPO_PUBLIC_IMAGE_CDN`
     - `EXPO_PUBLIC_GOOGLE_MAPS_WEB_KEY`
     - `EXPO_PUBLIC_VAPID_PUBLIC_KEY`
   - **Rewrite:** every path that isn't a file goes to `/index.html`, so links to inner pages open.
   - **Header:** `/sw.js` gets `Cache-Control: no-cache`, so phones pick up a new version.
5. **Domain.** Add a record such as `app.thanjozmart.com` pointing to Vercel, at your DNS provider.
6. **Check on a real iPhone.**
   1. Open the address in Safari.
   2. Add it to the Home Screen.
   3. Open it from the icon and log in.
   4. Tap "Turn on" for order updates.
   5. Place an order.
   6. Accept it in the partner app, and check that the notification arrives and opens the order.
