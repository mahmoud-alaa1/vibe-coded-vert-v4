// Regression test for supabase/patches/001 on a database that has only migrations 001..020 (the live state). Local only.
import { start } from './db.mjs'
import pg from 'pg'
import fs from 'fs'
process.env.MAX_MIGRATION = '020'
const server = await start()
const c = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); await c.connect()
let pass = 0, fail = 0
const check = (n, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${ok ? '' : info}`) }
const id = async e => (await c.query('select id from public.profiles where email=$1', [e + '@vert.test'])).rows[0].id
const UA = '00000000-0000-0000-0000-0000000000a1'
const acc = await id('acc'), cl = (await c.query("select id,full_name from profiles where email='clienta@vert.test'")).rows[0]
check('database is at migration 020 (no purchase_requests table)', (await c.query("select to_regclass('public.purchase_requests') t")).rows[0].t === null)
const newReq = async () => (await c.query("insert into deposit_requests(unit_id,client_id,client_name,method,amount,proof_path) values ($1,$2,$3,'bank',10,'deposits/x/z.jpg') returning id", [UA, cl.id, cl.full_name])).rows[0].id
const review = async (who, rid, approve = false) => {
  await c.query('begin'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: who })])
  let ok = true, err = ''
  try { await c.query('select public.review_deposit_request($1,$2,null,null)', [rid, approve]) } catch (e) { ok = false; err = e.message }
  await c.query('rollback'); return { ok, err }
}
const apply = f => c.query(fs.readFileSync(new URL('../supabase/patches/' + f, import.meta.url), 'utf8'))
const setActive = v => c.query('update profiles set active=$2 where id=$1', [acc, v])
const sums = async () => JSON.stringify((await c.query("select (select count(*) from ledger) l,(select count(*) from deposit_requests) d,(select count(*) from profiles) p,(select count(*) from units) u")).rows[0])
const r1 = await newReq(); const before = await sums()
await setActive(false)
check('BEFORE patch: inactive accountant gets past the role check (gap reproduced)', (await review(acc, r1)).ok === true)
await setActive(true)
check('BEFORE patch: active accountant can review', (await review(acc, r1)).ok === true)
await apply('001_review_deposit_inactive_user_fix.sql')
await setActive(false)
const x = await review(acc, r1); check('AFTER patch: inactive accountant is refused (not allowed)', x.ok === false && /not allowed/.test(x.err), x.err)
await setActive(true)
check('AFTER patch: active accountant can still review', (await review(acc, r1)).ok === true)
check('AFTER patch: active accountant can approve (writes a deposit)', (await (async () => { await c.query('begin'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: acc })]); await c.query('select public.review_deposit_request($1,true,null,null)', [r1]); const n = (await c.query("select count(*)::int n from ledger where description like 'Bank transfer (client request)'")).rows[0].n; await c.query('rollback'); return n === 1 })()))
const mgr = await id('manager'); check('AFTER patch: manager can review', (await review(mgr, r1)).ok === true)
check('AFTER patch: client cannot review', (await review(cl.id, r1)).ok === false)
check('patch did not change any data (counts equal, only the test request added)', before === await sums())
await apply('001_ROLLBACK.sql'); await setActive(false)
check('ROLLBACK restores the previous body (gap is back)', (await review(acc, r1)).ok === true)
await apply('001_review_deposit_inactive_user_fix.sql')
check('re-applying the patch after a rollback works', (await review(acc, r1)).ok === false)
await apply('001_review_deposit_inactive_user_fix.sql')
check('patch is idempotent (applied twice)', (await review(acc, r1)).ok === false)
console.log(`\n${pass} passed, ${fail} failed`)
await c.end(); await server.stop(); process.exit(fail ? 1 : 0)
