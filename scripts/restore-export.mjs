// Restore a VERT data export (vert-export-*.json) into an EMPTY Postgres whose migrations (supabase/migrations/*.sql) are already applied.
// Usage:  npm i pg  &&  DATABASE_URL=postgres://... node scripts/restore-export.mjs vert-export-2026-11-26.json
// Needs a role that may `set session_replication_role = replica` (the Supabase `postgres` role can). Triggers are switched off on purpose:
// with them on, author columns are overwritten by auth.uid() and the financial-stop rule blocks the inserts.
// NOT in the export (must be recreated by hand): login accounts (create the same users with the SAME ids in auth.users, or profiles cannot be loaded),
// and uploaded files in Storage (copy the bucket separately).
import fs from 'fs'
import pg from 'pg'
const file = process.argv[2]; if (!file || !process.env.DATABASE_URL) { console.error('usage: DATABASE_URL=... node scripts/restore-export.mjs export.json'); process.exit(1) }
const tables = JSON.parse(fs.readFileSync(file, 'utf8')).tables
const order = ['profiles', 'units', 'unit_engineers', 'work_items', 'ledger', 'timeline_items', 'plans', 'renders', 'reports', 'report_reactions', 'report_comments', 'media_reactions', 'media_comments', 'support_messages', 'chat_messages', 'chat_reads', 'payment_settings', 'deposit_requests', 'purchase_requests', 'suppliers', 'supplier_invoices', 'supplier_categories', 'supplier_payments', 'invoice_register', 'craftsmen', 'craftsman_units']
const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect()
await c.query("set time zone 'UTC'"); await c.query('begin'); await c.query('set session_replication_role = replica')
await c.query('delete from public.payment_settings') // the migration seeds two empty rows; the export holds the real ones
for (const t of order) {
  const rows = tables[t] ?? []; if (!rows.length) continue
  await c.query(`insert into public.${t} select * from jsonb_populate_recordset(null::public.${t}, $1::jsonb)`, [JSON.stringify(rows)])
  console.log(t, rows.length)
}
await c.query("select setval('public.invoice_code_seq', coalesce((select max(substr(code, 5)::bigint) from public.invoice_register), 0) + 1, false)") // next code continues after the restored ones
await c.query('commit'); await c.end(); console.log('done')
