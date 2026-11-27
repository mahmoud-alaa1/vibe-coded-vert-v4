# VERT code guide (read this first)

Arabic (RTL) app for managing home-finishing projects. React 18 + TypeScript + Vite (static build) on Supabase (Postgres, Auth, Storage, Realtime, one Edge Function for admin, one for push). Hosted on Cloudflare Pages. Arabic version: `CODE-GUIDE.ar.md`. Keep both files in the project; update them when you change structure.

## The one rule
Security lives in the database (Row Level Security + SECURITY DEFINER functions), not in the UI. Hiding a button is cosmetic. If you change who can see or do something, change a migration and run the isolation tests.

## Folder map
```
src/
  main.tsx, App.tsx      entry, hash routes, role-based route guard
  styles.css             all CSS (one file, logical properties for RTL, dark theme via [data-theme=dark])
  auth/AuthProvider.tsx  session + profile (role) context
  lib/
    api/                 EVERY database / storage / RPC call. Pages never call supabase directly. index.ts merges the area files
                         (people, units, chat, reports, finance, suppliers, catalogs, craftsmen, announcements, exports) into one `api` object.
                         Add a call to the file of its area; callers still write `api.something()`. util.ts = `ok()` helper, friendlyError.ts = error texts.
    types.ts             shared types (Role, Unit, Report ...)
    i18n/                ar.ts and en.ts = ALL text (same keys, enforced by the type check); index.ts = language pick, number/date/money helpers
    live.ts              Realtime + 15 s polling (bumpLive) so screens refresh
    push.ts              Web Push subscribe (public VAPID key only)
    media.ts config.ts hooks.ts prefs.ts search.ts export.ts xlsx.ts   helpers (xlsx is built in-browser, no library)
  components/            reusable parts (Layout, Notifications, Announcements, PaymentSettings, Deposits ...)
  pages/                 one file per screen: Home, Unit (tabs in pages/unit/), Chat, Craftsmen, Suppliers, Settings, Support, Login,
                         AccountantRequests, EngineerReports; manager/ = manager-only screens (Units, People, Overview, TimelineEditor, Announcements, Messages)
public/                  PWA: manifest, sw.js (service worker + push), icons, _headers
supabase/
  migrations/            001..042, apply in order. NEVER edit an applied one; add a new number.
  schema.sql             all migrations in one file (structure only)
  functions/admin-users  manager creates users / resets passwords / changes e-mail
  functions/push-send    sends Web Push (called by DB triggers through pg_net)
  first_manager.sql seed_data.sql   bootstrap / demo data
local-dev/               local test stack (embedded Postgres 17 + PostgREST + tiny Supabase stand-in) and all tests
scripts/                 restore-export.mjs, seed-demo.mjs
docs/                    this guide + screenshots
```

## Roles
manager, engineer (project manager), supervisor (sees non-money info of all units), accountant, client, tech_engineer. Role is in `profiles.role`. Helper SQL functions: `is_manager()`, `is_staff()` etc. (see migrations 002, 028). Engineers only see assigned units and never amounts. Clients see only their own units. The project manager assigns craftsmen only on his own units.

## Storage
One bucket. The first path segment decides access: `avatars`, `chat`, `deposits`, `purchases`, `unitphotos`, `announcements` (plus unit folders). Rules are in functions `storage_can_read/storage_can_write`. To add a prefix, write a new migration that patches those functions with `pg_get_functiondef` + `replace` (see 030, 041, 042). Do not overwrite the whole function.

## Features that need explanation
- **Financial stop**: when a unit balance is below its safety limit, new-work reports are blocked (database trigger).
- **Payment methods** (026, PaymentSettings): a method cannot be switched on until its data is complete.
- **Invoice register** (024): automatic `INV-000001` codes, append-only.
- **Announcements** (041, 042): table `announcements` (media jsonb `[{path,kind}]`, max 10 items, max 3 videos, 15 MB per video, `slide_secs`, `aspect`, `audience` all|team) and `announcement_settings` (master switch). Manager tab in `pages/manager/Announcements.tsx`, display card `components/Announcements.tsx`.
- **Push** (040): DB triggers -> pg_net -> `push-send` Edge Function -> browser/phone. Private VAPID key is only in Edge Function secrets.
- **Realtime** (020, 039): `lib/live.ts`.
- **Android app**: a TWA wrapper of the site (separate project, not in this repo); `/.well-known/assetlinks.json` must stay on the site.

## How to add a feature
1. Need new data or a permission? New migration `0NN_name.sql` (table, RLS policies, RPC). Enable RLS on every table.
2. Add the call to the right file in `lib/api/`, types to `lib/types.ts`.
3. Add text to BOTH `lib/i18n/ar.ts` and `lib/i18n/en.ts`.
4. Build the screen in `pages/` or `components/`; register the route in `App.tsx` if new.
5. Add a test in `local-dev/` and run the suite (below).

## Run and test locally
```
npm install && (cd local-dev && npm install)      # local-dev needs a PostgREST binary, see local-dev/README.md
npm run typecheck && npm run lint && npm run format:check
VITE_SUPABASE_URL=http://localhost:54340 VITE_SUPABASE_ANON_KEY=local-anon npm run build
npm test                       # builds against the local backend and runs every maintained test (~15 min)
# or one at a time: cd local-dev && node test-rls.mjs   # also test-roles, test-e2e-bc, test-e2e-a (~3 min), test-v41 .. test-v49, test-payments, test-deposit, test-settings
```
Before each run kill leftover postgres/postgrest/node/chrome and delete `local-dev/pgdata/postmaster.pid`. `local-dev/chain6.sh` runs a chain. Older tests (for example `test-suppliers.mjs`, `test-settings.mjs`, some `test-v3x`) are stale: a failure there is not automatically a regression.

## Deploy (Cloudflare Pages project `vert-projects`)
1. Back up the database and note row counts first.
2. Apply new migrations to Supabase (SQL editor or Management API), in order.
3. Create `.env.production.local` with `VITE_SUPABASE_URL=https://ssqlnayekqcrhpvbkjpa.supabase.co` and the anon key (public). Never the service-role key.
4. `npm run build`; check `dist` contains the Supabase ref and no `54340`.
5. `npx wrangler pages deploy dist --project-name vert-projects --branch main` (needs a Cloudflare API token in `CLOUDFLARE_API_TOKEN`).
6. Open the site; users with an old screen must fully close and reopen the app.
Secrets (tokens, keystore, service key) never go into the repo.

## Known cleanups left on purpose
Code style: Prettier (`npm run format`, config `.prettierrc.json`) and ESLint (`npm run lint`, config `eslint.config.js`). Run both before sending changes. `i18n/ar.ts` and `en.ts` import `fmtMoney` from `i18n/index.ts` and the index imports them back: this circular import is safe because it is only used inside text functions at run time. Purchase-request RPCs exist in `api.ts`/DB; their old standalone screen was removed.
