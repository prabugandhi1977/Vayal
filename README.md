# Vayal · வயல்

**Vayal (வயல்) · farm to kitchen** — a clickable web + mobile prototype of an organic farm-to-kitchen grocery store for Chennai.

## Live site

| Where | Link | AI features |
|---|---|---|
| GitHub Pages | https://prabugandhi1977.github.io/Vayal/ | Offline product guide |
| Netlify | (after setup, see below) | Full AI, via Netlify Functions once `ANTHROPIC_API_KEY` is set |
| Render | https://vayal.onrender.com | Full AI, via this repo's backend (`server.js`) once `ANTHROPIC_API_KEY` is set |
| claude.ai | https://claude.ai/artifact/8XiBMeyJ4v1YGdNKysW4t5 | Full AI (Vayal Mitra, photo list, AI meal plan) |

GitHub Pages, Netlify and Render redeploy automatically when `main` changes.

## AI backend

`ai.js` forwards the AI features to Claude (`claude-opus-5-5`) with an API key kept on the server. The browser runs the cart tools itself; the server only relays messages. On Render it runs inside `server.js`; on Netlify, as Functions.

- `GET /api/health`: says whether AI is switched on
- `POST /api/chat`: one streamed Vayal Mitra turn
- `POST /api/json`: one JSON answer, optionally about a photo (shopping list, AI meal plan)

Without a key the site still works and Mitra answers from the built-in product guide.

Settings (environment variables on Netlify or Render):

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | (none) | Required for AI |
| `AI_REQUESTS_PER_IP_PER_HOUR` | 60 | Per-visitor limit |
| `AI_REQUESTS_PER_DAY` | 2000 | Site-wide daily cap |
| `VAYAL_CLAUDE_MODEL` | `claude-opus-5-5` | Model |
| `VAYAL_CLAUDE_EFFORT` | `low` | Effort level (`low`, `medium`, `high`) |

Limits are kept in memory and reset when the service restarts. On Netlify each function instance counts on its own, so treat them as approximate there.

## Deploy on Netlify

Netlify serves the storefront, product photos and attendance pages from its CDN (`npm run build:netlify` builds `dist/`), and runs the AI features and the attendance API as Functions (`netlify/functions`). Functions use credits only while a request runs, so a normal shop fits in the Free plan's 300 credits a month.

1. In Netlify: **Add new project → Import an existing project → GitHub**, pick this repo. The build settings come from `netlify.toml`.
2. **Project configuration → Environment variables**, scope **Functions**:
   - `ANTHROPIC_API_KEY`: your Anthropic key (mark it secret)
   - for customer accounts and attendance: `ATTENDANCE_DATABASE_URL` (or `SHOP_DATABASE_URL` for accounts only) (a Postgres address, e.g. a free Neon database; Netlify has no disk to keep data on), `ATTENDANCE_ADMIN_KEY`, `ATTENDANCE_SECRET` (any long random text), and `SHOP_ADMIN_KEY` for the owner's customer list. The other settings in the tables are optional.
3. **Deploys → Trigger deploy**, because functions only see variables from the next deploy.
4. Make sure visitors don't need a Netlify login: **Team settings → Access & security → Visitor access**, protect deploy previews only, not production.

Differences from Render: the HR live map refreshes every 15 seconds instead of streaming, and a single AI answer must finish within Netlify's function time limit.

## Deploy on Render

Choose **New → Blueprint**, pick this repo, and paste your Anthropic API key when asked for `ANTHROPIC_API_KEY`. Render runs `server.js` (see `render.yaml`).

## Customer accounts

When the site has a database, customer accounts are saved on the server (`shop/index.js`, at `/api/shop`):
- **Sign up and sign in:** passwords are checked on the server and stored scrambled with scrypt, never as typed. A sign-in lasts 60 days per device.
- **Saved data:** each customer's profile, orders, subscriptions, meal plan, points and wallet follow them to any device. The browser keeps a copy, so the app opens instantly.
- **Moving old accounts:** an account made earlier in one browser moves to the server, with its orders, the first time that customer signs in.
- **Owner list:** the shop owner sees all customers and their orders under **Admin → Customers**, with the key set in `SHOP_ADMIN_KEY`.

| Variable | Purpose |
|---|---|
| `SHOP_DATABASE_URL` | Postgres address. Falls back to `ATTENDANCE_DATABASE_URL`, then `DATABASE_URL`, so one free database can serve both. |
| `SHOP_ADMIN_KEY` | Owner key for the customer list. Leave it empty to turn the list off. |

Without a database (GitHub Pages, opening the file), accounts stay in the visitor's browser, as before.

## Product photos

`assets/products` holds WebP photos, at most 720 px, about 1.2 MB for all 42. To add more, put JPG or PNG files there and run `python3 scripts/shrink-photos.py`. It converts them and updates `index.html` and `sources.json`.

## Attendance (face + location)

Employees check in with a face check and a location stamp at `/attendance/`; HR watches live at `/attendance/hr`. Set `ATTENDANCE_ADMIN_KEY` to enable HR sign-in. With Postgres, each request takes a short database lock, so several copies of the app (Netlify Functions) share the data safely. It also runs standalone or inside other apps. See [attendance/README.md](attendance/README.md).

## Run locally

With AI: `npm install`, then `ANTHROPIC_API_KEY=... npm start` and open http://localhost:3000.

Without AI: open `index.html` in a browser. On a wide screen it works as the storefront; the **App preview** button shows the same app in a phone frame.

## What's in the prototype

- **Sign up / sign in** — customers create an account (name, mobile, email, password) from the top bar or the Account tab; placing an order asks guests to sign up first. Each account keeps its own orders, subscriptions, wallet and health profile. Browser-only, see Limitations.
- **Live from the farm** — a Live farm page per partner farm with switchable camera views (demo feed), farm location with Open in Maps, Share location and distance from you, and a farm-visit booking (date, slot, visitors, purpose, optional share-my-location, confirmation with calendar file). To show a real stream, add a `stream` URL (an embeddable YouTube or HLS player page) to the farm in `FARMS`.
- **Shop** — 43 products across 11 categories, including fish & seafood, chicken and mutton & lamb (red non-veg mark, warned against a vegetarian or vegan health profile), Tamil/Tanglish search ("thakkali", "keerai"), health-goal filters, pack sizes.
- **Product pages** — health benefits, nutrition, usage, storage, recipes and farm traceability.
- **Cart & checkout** — delivery slots, coupons, reward points, returnable crate, farmer-fund option, UPI/card/wallet/COD, sample GST invoice (no real payment).
- **Orders** — tracking with handover OTP, freshness rating, quality-issue refunds, reorder, "running low? buy again".
- **Subscriptions** — daily milk/greens, skip days, vacation mode, wallet.
- **Health profile** — diet, goals and allergies drive product badges and warnings.
- **Meal planner** — 7-day breakfast and lunch/dinner plan; add a week's ingredients scaled to household size.
- **Shop from a photo** — AI reads a handwritten list and fills the cart (sample Tanglish list included).
- **Vayal Mitra** — AI chat assistant for products, health, recipes and storage; can add items to the cart. Falls back to a built-in product guide when AI isn't available.

## Limitations

- Prototype only: no payments, delivery, real accounts or real farms (farm names, positions and camera feeds are placeholders). The only backend is the AI relay.
- Accounts, cart, profile and orders are stored in the browser's `localStorage`. Signup is a prototype: no server account, no email/OTP verification, no password reset, and nothing syncs across devices.
- Voice search is not wired up in the web preview.
- Nutrition figures are rough estimates and health text needs expert review before launch.

On claude.ai the AI features use the artifact runtime (`window.claude`); on Render and Netlify they use this repo's backend (`ai.js`). Anywhere else (GitHub Pages, opening the file directly) the app falls back to offline answers.


## Product photography

Product images are stored locally in `assets/products` and work on GitHub Pages, Netlify and Render. The catalogue, product details, cart, subscriptions, and ingredient lists share the same image renderer. Images load lazily and retain an emoji fallback if a file cannot load.

`assets/products/sources.json` records each image source. These are representative ingredient images from TheMealDB, Wikipedia, and public product listings, not photographs of Vayal stock; regional varieties, packaging, and cuts may differ. Confirm image licenses and required credits before commercial publication.

All 42 catalogue products have local photographs.
