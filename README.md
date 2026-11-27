# VERT

**Developers: start with [docs/CODE-GUIDE.md](docs/CODE-GUIDE.md) (Arabic: [docs/CODE-GUIDE.ar.md](docs/CODE-GUIDE.ar.md)).**

Arabic (RTL) web app for managing home-finishing projects. Roles: **manager, engineer, accountant, client**.
Stack: React 18 + TypeScript + Vite (static build) and Supabase (Postgres, Auth, Storage). Access is enforced by Postgres row-level security (RLS), not by the UI.

العربية: [README.ar.md](README.ar.md)

## Live deployment (current)

- Site: https://vert-projects.pages.dev (Cloudflare Pages). Start with docs/CODE-GUIDE.md
- Backend: Supabase Free project `vert` (region eu-central-1). Project URL: https://ssqlnayekqcrhpvbkjpa.supabase.co
- To redeploy: `npm run build` with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY set, then upload `dist/` to Netlify (drag and drop, or Netlify CLI).
- Delete the demo users (`*@vert.test`) and demo data before entering real data.

## What it does
- Unit page with one tab bar: plans, timeline, account, reports, 3D renders.
- Account = deposits minus expenses (remaining balance). Financial stop when the balance is below the unit's safety limit: new-work reports are blocked (enforced in the database), ongoing-work reports still allowed. Engineers see the stop alert but never any amounts.
- Reports with photos, like/dislike and comments.
- Manager pages: overview, clients (add, edit, link to units), units (add, edit, assign engineers, safety limit), staff (engineers, accountant), timeline editor.
- Roles: manager sees everything. Engineer: only assigned units, adds reports. Accountant: adds deposits/expenses on any unit. Client: only own unit(s), read plus like/comment.

## Folder structure
```
src/
  lib/api/          all database calls, one file per area (merged into one `api` object)
  lib/i18n/         ar.ts + en.ts = all text; index.ts = number/date helpers
  lib/types.ts      shared types
  auth/             login session
  components/       layout and small UI parts
  pages/            Login, Home, Unit (+ unit/ tabs), Settings, manager/ pages
supabase/
  migrations/       001 schema, 002 RLS policies, 003 storage policies, 004 ping, 005 unit code
  functions/admin-users/   edge function: manager creates users / resets passwords
  seed_data.sql     demo data (synthetic)   first_manager.sql  create the first manager
local-dev/          local test stack (real Postgres + PostgREST) and the isolation tests
scripts/seed-demo.mjs  create demo users on a real project (optional)
.github/workflows/keepalive.yml  daily ping so the free database does not pause
```

## What is in the code package (frontend, backend, database)
- **Frontend**: `src/`, `public/`, `index.html`, `vite.config.ts`, `package.json` (React + TypeScript + Vite). `npm run build` makes the static `dist/` folder.
- **Backend** (Supabase): `supabase/functions/admin-users/` (edge function: manager creates users, resets passwords, changes emails) and `supabase/config.toml`. Everything else the backend does is in the database (policies and functions), so there is no other server code.
- **Database**: `supabase/migrations/` (001 to 042, apply in order), `supabase/schema.sql` (all migrations in one file, structure and security rules only, no data), `supabase/first_manager.sql` (creates the first manager), `supabase/seed_data.sql` (synthetic demo data, demo projects only).
- **Purchase requests** (migration 021; RPCs in `src/lib/api/finance.ts`, the old standalone screen was removed): an engineer picks the unit and the timeline item, writes the details, the invoice amount and attaches the invoice photo. The accountant or manager reviews it; approving (optionally with a corrected amount and a note) records an expense in the unit account under the item name and notifies the engineer, rejecting only notifies. Invoices are visible only to staff and the engineer who sent them (not to clients). Writes go through the RPCs `submit_purchase_request` and `review_purchase_request`.
- **Suppliers** (`src/pages/Suppliers.tsx`, migration 022): the manager keeps the supplier list (code, name, phone, category, branch address). Engineers, accountants and the manager log invoices drawn from a supplier (date, person, unit code, optional description, cash or credit, hand-typed amount, invoice photo). Supplier account = minus the credit invoices (cash counts as zero); it never touches unit ledgers or clients. Engineers see the list and only their own invoices, never balances. Purchase requests pick a supplier from the list or "other supplier" (free text). Migration 023: supplier codes are unique (case-insensitive); the category is chosen from a ready list (`supplier_categories`, the manager adds more in Settings); each supplier has its own page (`#/suppliers/<id>`) with the invoices and dated payments (سداد, recorded by the accountant or manager). Supplier account = payments minus credit invoices. It also fixes the role check of the deposit review for inactive users.
- **Invoice register** (migration 024, `invoice_register`, `src/components/InvoiceRegisterExport.tsx`): every uploaded invoice (purchase request, supplier invoice, supplier payment) gets an automatic unique code `INV-000001...` from a database sequence via triggers; the table is append-only (no update or delete, enforced by a trigger). It stores code, date, type (purchase or payment), category, supplier, unit code, the person (engineer) and amount. Staff read everything, an engineer only their own rows. Settings (accountant and manager) has an Excel download with an optional date range; the .xlsx is built in the browser by `src/lib/xlsx.ts` (no library).
- **Realtime**: `src/lib/live.ts` listens to Supabase Realtime (enabled by migration 020) and also polls every 15 seconds while the tab is visible, so new chat messages, notifications and badges show without a refresh.
- **Extras**: `scripts/restore-export.mjs` (restore a JSON export), `local-dev/` (local tests), `netlify.toml`.
- Secrets (`.env*`, tokens) are never in the package. Copy `.env.example` and fill in your own Supabase URL and anon key.

## Cloudflare Pages (free)
The app is a static build with hash routing, so no rewrite rules are needed. Option A (no tools): Cloudflare dashboard > Workers & Pages > Create > Pages > Upload assets, drop the contents of `dist/`. Option B: `npm run build` (with your `.env.production.local`), then `npx wrangler pages deploy dist --project-name vert-projects` (`wrangler.toml` is included). `public/_headers` works on Cloudflare as is. After the first deploy, add the new site address to Supabase > Authentication > URL configuration (Site URL and Redirect URLs).

## Moving the site to another host: quick checklist
Moving only the website (same Supabase) takes 5 minutes and no code changes:
1. Install Node 20+. In the project folder: `npm install`.
2. Create `.env.production.local` with `VITE_SUPABASE_URL=...` and `VITE_SUPABASE_ANON_KEY=...` (Supabase > Project Settings > API; the anon key is public by design). Never use the service-role key.
3. `npm run build` creates `dist/`.
4. Upload the contents of `dist/` to the new host (or connect the repo with build command `npm run build`, output `dist`, and the two env vars). No redirect or rewrite rules are needed (hash routing). `public/_headers` is optional security headers (Netlify/Cloudflare format; other hosts can ignore it).
5. Supabase > Authentication > URL Configuration: add the new site address (only matters if you use e-mail links; password login works without it).
Moving the database too (new Supabase project): create it, run all `supabase/migrations/*.sql` in order, turn off sign-ups, create the first manager (`supabase/first_manager.sql`), deploy the `admin-users` function (also needed for changing e-mails), copy your data with `pg_dump`, and use the new URL and key in step 2. Files (photos, proofs) live in the Storage bucket and must be copied separately.

## Run locally against a Supabase project
```bash
npm install
cp .env.example .env.local     # fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev
```
Env vars (both are public by design; security comes from RLS): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Never put the service-role key in the app.

## Set up Supabase (free plan, no card needed at signup)
1. Create a project at supabase.com.
2. SQL editor: run **every** file in `supabase/migrations/` in numeric order (001 to 019 now; always run all of them, new ones are added over time).
3. Authentication > Sign In / Providers: turn **off** "Allow new users to sign up" (only a manager creates accounts).
4. Authentication > Users > Add user (tick Auto Confirm) for the first manager, then run `supabase/first_manager.sql` with that email.
5. Deploy the edge function (needed for the "add client / add staff / reset password" buttons):
   `npx supabase login && npx supabase link --project-ref YOUR_REF && npx supabase functions deploy admin-users`
6. (Optional demo data) run `scripts/seed-demo.mjs`, then paste `supabase/seed_data.sql` in the SQL editor.
7. Copy Project URL and anon key to the app env vars.

## Deploy (any static host)
`npm run build` produces `dist/`. It uses hash routing and relative paths, so it needs no rewrite rules and works from any folder.
- **Netlify**: connect the repo (or drag `dist/`). `netlify.toml` is included. Add the two env vars in Site settings.
- **Cloudflare Pages**: build command `npm run build`, output `dist`, add the two env vars.
- **Any host** (GitHub Pages, S3, nginx, shared hosting): build locally with the env vars set, upload `dist/`.
Vercel's free Hobby plan is for non-commercial use only, so avoid it for a business app unless you pay.
Changing host never touches the database: only the two env vars matter.

## Free-plan notes (checked Nov 2026, limits change, re-check)
- Supabase Free: 500 MB database, 1 GB file storage, 50,000 monthly users, 2 projects. **Projects pause after ~7 days of no activity.** The included GitHub Action `keepalive.yml` pings `rpc/ping` daily (add repo secrets `SUPABASE_URL`, `SUPABASE_ANON_KEY`). If it ever pauses, press Restore in the dashboard. No automatic backups on Free: export regularly (`pg_dump`, see below).
- Netlify Free: 300 credits/month; commercial use allowed.

## Moving away from Supabase
The data layer is plain Postgres. What Supabase provides and what replaces it:
| Piece | Used for | Replacement |
|---|---|---|
| Postgres + `supabase/migrations/*.sql` | all data and the security rules | any Postgres 15+ (Neon, self-hosted, RDS). Keep the SQL; `auth.uid()` must exist (see below) |
| PostgREST (auto API) | `from()` / `rpc()` calls | run PostgREST yourself, or rewrite `src/lib/api/` against your own API |
| Auth (GoTrue) | email + password login, JWT with `sub` | any JWT provider; RLS reads `auth.uid()` = JWT `sub` |
| Storage | photos, PDFs (private bucket `vert-files`) | S3/R2 with signed URLs; edit `upload` and `signedUrl` in `api/` |
| Edge function | create users / reset password | any small server with the same checks (see `supabase/functions/admin-users`) |
Backup/move (the in-app export button is a data export, not a full backup: no files, no login accounts. Restoring the JSON into an empty database was tested on Nov 26 with `scripts/restore-export.mjs`: all tables came back identical, 0 broken links): `pg_dump "$DATABASE_URL" --schema=public > vert.sql` then restore elsewhere. The frontend only needs `api/` changed.
`local-dev/db.mjs` shows a working minimal stand-in for `auth.uid()` on plain Postgres.

## Security model (summary)
Every table has RLS on. Helper functions `my_role()`, `can_see_unit()`, `can_see_finance()` decide access. Engineers cannot read the ledger table at all; they get only a "stopped" flag from `unit_overview()`. Roles can only be changed by a manager through `manager_update_profile()`. Storage paths are `<unit_id>/<kind>/<file>` with matching policies. Sign-ups are closed.

## Tests
```bash
npm run test:rls            # 120+ database-level isolation checks for every role (real Postgres + PostgREST)
cd local-dev && node test-e2e.mjs   # browser end-to-end test with screenshots (needs Chrome)
```
(The first run downloads PostgREST: see `local-dev/README`.)

## Customize
- Wording: `src/lib/i18n/ (ar.ts, en.ts)`. Colors/layout: `src/styles.css`. Numbers use Arabic-Indic digits; change `ar-EG` to `en-EG` in `i18n/en.ts`/`ar.ts` for Western digits.
- Work-item list: the `reports.work_item` check in `001_schema.sql` plus `t.workItems` in `i18n/en.ts`/`ar.ts`.

## Safety rule for tests
Tests in `local-dev/` run only against a local throwaway database. Never run them, or any reset or seed script, against your live Supabase project. `supabase/seed_data.sql` and `scripts/seed-demo.mjs` are for demo or test projects only. Migrations never delete data.

- 007_media_feedback.sql: engineers add plans/renders; clients like/comment on plans and renders; engineers edit the timeline.
- 008_reports_timeline_items.sql: reports and expenses link to timeline items; place field; automatic report date.
- 011_staff_chat_engineer_view.sql: every engineer sees all units (read only) but can act (reports, plans, renders, timeline, likes, comments) only on his own units; staff chat (manager, engineers, accountants) with optional unit tag. Clients are not in the chat.
- 012_chat_mentions_unread.sql: chat @mentions (units and people), member list for the picker, per-user last-read marker for the unread badge.
- 013_chat_replies_receipts_media.sql: chat replies, seen receipts (staff can read each others read markers), image and voice attachments stored in the private bucket under chat/<user id>/ (author-only write and delete).
- 014_timeline_stage.sql: timeline execution status (waiting for design / ready to start / started) in `timeline_items.stage`; a stage forces progress 0 and sets the status (pending or active). Not yet applied to the live database.
- 015_notifications.sql: in-app bell. `my_notifications()` computes the list from existing tables (RLS-scoped, SECURITY INVOKER); `notif_reads` stores when each user last opened the bell. Not yet applied to the live database.
- 016_photos.sql: `profiles.avatar_path`, `units.photo_path`; storage rules for `avatars/<user>/` (read: any signed-in user; write: yourself or the manager) and `unitphotos/<unit>/` (read: who can see the unit; write: manager only); RPCs `set_avatar` and `profile_avatars`. All earlier storage branches kept. Photos are shrunk in the browser (avatar 512 px, unit 1280 px, input max 10 MB). Not yet applied to the live database.
- 017_status_merge.sql: one "الحالة" field on timeline items with 8 choices (waiting for design, waiting for payments, ready, started, 25/50/75% done, completed). Only widens the allowed `stage` values (adds waiting_payments); no rows change. Not yet applied to the live database.
- 018_deposit_requests.sql: client deposit requests. `payment_settings` (bank / InstaPay number + on/off switch, edited by accountant/manager), `deposit_requests` (client claim + proof photo; RPC-only writes), `payment_methods()` (hides the number of a switched-off method from clients), `submit_deposit_request()` (client) and `review_deposit_request()` (accountant/manager: approve writes a normal ledger deposit, reject keeps the balance). Proofs in storage `deposits/<unit id>/`. Notifications updated. Not yet applied to the live database.
- 019_email_manager_only.sql: only the manager can change an e-mail (extra database guard on top of the column grant; the actual change runs in the `admin-users` Edge Function action `update_email`, which also updates the login). Not yet applied to the live database.

- 009_support_messages.sql: support inbox. Dark mode and digit style are stored per device (localStorage). Support contact details: edit src/lib/config.ts.
- Language (AR/EN) is stored per device; numbers follow the language. All texts live in src/lib/i18n/ (ar.ts, en.ts) (ar and en). Engineers have a Reports page (/reports).
- 010_timeline_duration.sql: timeline items have a duration in days; the database computes the end date (Fridays skipped) and the status.

- **Craftsmen** (migration 025, tables `craftsmen` and `craftsman_units`, `src/pages/Craftsmen.tsx`): the manager records craftsmen (code, name, phone, trade) and assigns units; manager and engineers see who is available and who is working on how many units. Accountants and clients see nothing.

- **Payment methods** (migration 026, `src/components/PaymentSettings.tsx`): accountant and manager add methods (bank, InstaPay or other with a name) and switch each on or off. A method can only be on while its data is complete and saved; a database trigger switches it off automatically when data is missing.
- **Settings** (`src/pages/Settings.tsx`): four collapsible categories (personal, payment, data export, general). Payment and data export show for accountant and manager only. Data export holds the invoice register and the Excel client or supplier statements (`src/components/PartyStatements.tsx`). **Craftsman trades** (migration 027, `src/components/CraftsmanTrades.tsx`) are a manager-managed list that feeds the craftsman form. The manager can also create purchase requests (027).
- **Roles** (migration 028): manager, project manager (database value `engineer`), technical-office engineer (`tech_engineer`: plans and 3D tours only), supervisor (`supervisor`: purchase requests and daily reports on assigned units), accountant, client. Pausing a unit (`set_unit_paused`, button in the manager timeline) is manager only. The `admin-users` edge function must be redeployed to create the two new roles.

## Phone push notifications (migration 040)
Web Push, free. The app is a PWA (`public/manifest.webmanifest`, `public/sw.js`). Each user turns it on from the settings menu (on iPhone the app must first be added to the Home Screen). Devices are stored in `push_subscriptions`; database triggers choose who gets each push (same people as the bell, never the person who did the action) and call the `push-send` Edge Function through pg_net (`push_config` holds its URL and a shared secret). Function secrets: VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY, VAPID_SUBJECT, PUSH_SECRET. Deploy: `supabase functions deploy push-send --no-verify-jwt`. The public key is in `src/lib/push.ts`. To move to a new project: generate new VAPID keys (`npx web-push generate-vapid-keys`), set the secrets, put the new public key in `push.ts`, insert the `push_config` row.
- 038: client reactions and comments notify the manager, project manager and supervisor of the unit. 039: faster realtime (more tables broadcast, targeted refresh).
