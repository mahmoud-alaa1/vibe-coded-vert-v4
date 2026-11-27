// Restore test: load a data export into a FRESH EMPTY local database (migrations only, no seed). Never touches live.
import { start, PGPORT } from './db-empty.mjs'
import pg from 'pg'
import fs from 'fs'
const server = await start()
const c = new pg.Client({ connectionString: `postgres://postgres:pw@localhost:${PGPORT}/vert` }); await c.connect()
const exp = JSON.parse(fs.readFileSync('/tmp/live-export.json', 'utf8')).tables
const order = ['profiles','units','unit_engineers','work_items','ledger','timeline_items','plans','renders','reports','report_reactions','report_comments','media_reactions','media_comments','support_messages','chat_messages','chat_reads','payment_settings','deposit_requests','notif_reads']
const res = []
await c.query("set time zone 'UTC'")
const MODE = process.argv[2] || 'replica'
if (MODE === 'replica') await c.query('set session_replication_role = replica')
console.log('MODE', MODE)
// auth accounts are NOT in the export: recreate empty stubs so profiles can point at them
for (const p of exp.profiles) await c.query('insert into auth.users(id,email,pw) values ($1,$2,$3)', [p.id, p.email, 'x'])
await c.query('delete from public.payment_settings')
for (const t of order) {
  const rows = exp[t] || []
  if (!rows.length) { res.push([t, 0, 0, 'ok(empty)']); continue }
  try {
    await c.query(`insert into public.${t} select * from jsonb_populate_recordset(null::public.${t}, $1::jsonb)`, [JSON.stringify(rows)])
    const back = (await c.query(`select coalesce(jsonb_agg(to_jsonb(x)),'[]') j from public.${t} x`)).rows[0].j
    const norm = a => a.map(r => JSON.stringify(Object.fromEntries(Object.entries(r).sort()))).sort()
    const A = norm(rows), B = norm(back)
    const same = A.length === B.length && A.every((v, i) => v === B[i])
    const diff = same ? '' : 'DIFF ' + A.filter(v => !B.includes(v)).slice(0, 1).join('').slice(0, 300) + ' => ' + B.filter(v => !A.includes(v)).slice(0, 1).join('').slice(0, 300)
    res.push([t, rows.length, back.length, same ? 'identical' : diff])
  } catch (e) { res.push([t, rows.length, 0, 'ERROR ' + e.message]) }
}
for (const r of res) console.log(r.join(' | '))
if (MODE === 'replica') {
  await c.query('set session_replication_role = origin')
  const fks = (await c.query(`select conrelid::regclass::text t, pg_get_constraintdef(oid) d, conname, (select string_agg(quote_ident(attname),',') from pg_attribute where attrelid=conrelid and attnum=any(conkey)) cols, confrelid::regclass::text ft, (select string_agg(quote_ident(attname),',') from pg_attribute where attrelid=confrelid and attnum=any(confkey)) fcols from pg_constraint where contype='f' and connamespace='public'::regnamespace`)).rows
  let orphans = 0
  for (const f of fks) { if (f.ft.startsWith('auth.') ) continue; const n = (await c.query(`select count(*) from ${f.t} a where (${f.cols}) is not null and not exists (select 1 from ${f.ft} b where (${f.fcols}) = (${f.cols.split(',').map(x => 'a.' + x).join(',')}))`)).rows[0].count; if (+n) { orphans += +n; console.log('ORPHAN', f.conname, n) } }
  console.log('FK orphan rows:', orphans, 'of', fks.length, 'constraints')
  const bal = (await c.query(`select count(*) n from public.units`)).rows[0].n; console.log('units', bal)
}
await c.end(); await server.stop()
