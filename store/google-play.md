# Vayal வயல் on Google Play

The Android app is the live website in an app shell (a **Trusted Web Activity**): full screen, with Vayal's icon, and it updates whenever the site does. There's no separate app code to keep up to date.

## Before you start
- **Web address:** the app opens one address for good. Pick it before building: today it's `https://vayal-fblk.netlify.app`. If you want your own domain (e.g. `vayal.in`), connect it in Netlify first.
- **Server accounts on:** set `ATTENDANCE_DATABASE_URL` (or `SHOP_DATABASE_URL`) in Netlify, so accounts and deletion work for the reviewer.
- **A Google Play developer account:** https://play.google.com/console, US$25 once. New personal accounts must run a **closed test with at least 12 testers for 14 days** before going public. Line up 12 friends or customers with Android phones and Gmail addresses.

## 1. Build the app (no coding, works on Windows)
1. Open https://www.pwabuilder.com and enter the web address. It should find the manifest, service worker and icons.
2. Choose **Package for stores → Android → Google Play**, then **Options**:
   - Package ID: the name you picked (permanent, e.g. `in.vayal.app`)
   - App name: `Vayal வயல்` · Short name: `Vayal`
   - Start URL: `/?source=play` (this hides the Deepavali crackers page inside the app, which Google Play doesn't allow)
   - Theme colour `#1E5C38`, background `#F2F5EC`
   - Signing key: **Create new**, then download the package
3. The zip has the app file (`.aab`), a **signing key file with its passwords**, and `assetlinks.json`. **Keep the key file and passwords safe for good** (e.g. in Google Drive): without them you can never update the app.

## 2. Let the app open full screen
Android only drops the browser bar once the site lists the app's signing fingerprints:
1. In Play Console, after the first upload: **Test and release → App integrity → App signing**. Copy both **SHA-256 certificate fingerprints** (the app signing key and the upload key).
2. In Netlify (vayal-fblk) → Environment variables, scope **Builds**, add:
   - `TWA_PACKAGE` = your package ID
   - `TWA_SHA256` = both fingerprints, separated by a comma
3. Redeploy. Check that `https://<your address>/.well-known/assetlinks.json` shows them.

## 3. Store listing (copy and paste)
- **App name:** Vayal வயல் · Organic groceries
- **Short description (80 characters):** Organic vegetables, milk and millets from Tamil Nadu farms, delivered in Chennai
- **Full description:**
  > Vayal (வயல், "farm field") brings organic produce from partner farms in Tamil Nadu to your kitchen in Chennai, usually within 36 hours of harvest.
  >
  > • Shop vegetables, greens, fruits, A2 milk, millets, cold-pressed oils and traditional snacks
  > • Subscribe to daily milk or a weekly vegetable box; pause or skip anytime
  > • Health profile: mark diabetic-friendly, high-protein or allergy-safe products and filter the shop
  > • Weekly meal plans with Tamil home recipes, adding ingredients to the cart in one tap
  > • Quality companion: check tomatoes, greens or fish with your camera before you buy
  > • Vayal Mitra, an AI assistant for recipes, nutrition and orders, in English or Tamil
  > • Meet the farms: see who grew your food and book a farm visit
  > • Order on WhatsApp if you prefer
- **Category:** Food & Drink · **Contact email:** your shop email · **Privacy policy:** `https://<your address>/privacy.html`
- **Graphics:** icon `assets/app/icon-512.png`, feature graphic `store/play-feature-1024x500.png`, and 2–8 phone screenshots (Home, Shop, a product, Meal plan, Quality check).

## 4. App content answers
- **Ads:** No ads.
- **Target audience:** 18 and over.
- **Account deletion:** in the app (Account → Delete my account) and on the web at `https://<your address>/delete-account.html`.
- **Government / financial / health app:** No. (Health tips are general nutrition information, not medical advice.)
- **Data safety:**

| Data type | Collected | Shared | Purpose | Optional |
|---|---|---|---|---|
| Name, email, phone number | Yes | No | Account management, app functionality | No |
| Purchase history (orders, subscriptions) | Yes | No | App functionality | No |
| Health info (diet, goals, allergies you enter) | Yes | No | App functionality, personalisation | Yes |
| Approximate/precise location | Yes, only if allowed | No | App functionality (farm distance, visit booking) | Yes |
| Photos | Yes, only when you use the camera | No* | App functionality (quality check, list reading) | Yes |
| Messages to the assistant | Yes | No* | App functionality | Yes |

  \* Sent to the AI service provider (Anthropic) only to produce an answer, which counts as a "service provider", not sharing. Data is **encrypted in transit** (HTTPS), and users **can request deletion**.

## 5. Release
1. **Testing → Closed testing:** upload the `.aab`, add your 12+ testers by email, and send them the opt-in link. Keep it running for 14 days.
2. Then **Apply for production** in the Dashboard. Review usually takes 1–7 days.
3. Later updates: most changes go live on the website and appear in the app at once. A new `.aab` is only needed to change the app's name, icon or settings.
