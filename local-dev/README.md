Local test stack: embedded Postgres 17 + PostgREST + a tiny Supabase stand-in (auth, storage, edge function).
Setup: `npm install`, then download the PostgREST static binary for your OS from https://github.com/PostgREST/postgrest/releases into this folder as `postgrest` (chmod +x).
Run: `node test-rls.mjs` (DB isolation), `cd .. && npm run build` then `node test-e2e.mjs` (browser, needs Chrome at /usr/bin/google-chrome).
