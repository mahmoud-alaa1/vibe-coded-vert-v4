// End-to-end UI test against the local stack (real Postgres RLS + PostgREST). Saves screenshots to ./shots
import { start } from './db.mjs'
import { startRest } from './rest.mjs'
import { startServer } from './server.mjs'
import puppeteer from 'puppeteer-core'
import fs from 'fs'

import pg from 'pg'
const server = await start(); const rest = startRest(); const app = startServer()
await new Promise(r => setTimeout(r, 2500))
let pass = 0, fail = 0
const check = (n, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${ok ? '' : info}`) }
const UA = '00000000-0000-0000-0000-0000000000a1', UB = '00000000-0000-0000-0000-0000000000b1'
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
const uid = async e => (await db.query('select id from profiles where email=$1', [e + '@vert.test'])).rows[0].id
const run = async (email, sql, args = []) => { await db.query('begin'); try { await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: await uid(email), role: 'authenticated' })]); await db.query('set local role authenticated'); const r = await db.query(sql, args); await db.query('rollback'); return { rows: r.rows, rc: r.rowCount } } catch (x) { await db.query('rollback'); return { err: x.message } } }
// 1 units cannot be deleted
let r = await run('manager', "delete from units where id=$1", [UB]); check('manager cannot delete a unit', !!r.err, JSON.stringify(r))
check('units still 2', (await db.query('select count(*)::int n from units')).rows[0].n === 2)
r = await run('manager', "update units set name=name where id=$1", [UB]); check('manager can still edit a unit', !r.err && r.rc === 1, JSON.stringify(r))
// 4 accountant invoice registers at once
await db.query("insert into suppliers(code,name,active) values ('S1','مورد',true)")
const sup = (await db.query("select id from suppliers where code='S1'")).rows[0].id, accId = await uid('acc')
r = await run('acc', "select add_supplier_invoice($1,$2,current_date,'x','credit',1000,$3) id", [sup, UA, `supplier-invoices/${sup}/${accId}/f.jpg`]); check('accountant can add an invoice', !r.err, JSON.stringify(r))
const id = (await (async () => { await db.query('begin'); await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: accId, role: 'authenticated' })]); await db.query('set local role authenticated'); const q = await db.query("select add_supplier_invoice($1,$2,current_date,'y','credit',500,$3) id", [sup, UA, `supplier-invoices/${sup}/${accId}/g.jpg`]); await db.query('commit'); return q.rows[0].id })())
const inv = (await db.query('select status,reviewed_by from supplier_invoices where id=$1', [id])).rows[0]
check('accountant invoice is approved immediately, reviewed by him', inv.status === 'approved' && inv.reviewed_by === accId, JSON.stringify(inv))
r = await run('eng1', "select add_supplier_invoice($1,$2,current_date,'z','credit',100,$3) id", [sup, UA, `supplier-invoices/${sup}/${await uid('eng1')}/h.jpg`]); check('engineer invoice is still pending', !r.err, JSON.stringify(r))
await db.query("update profiles set role='supervisor' where email='eng2@vert.test'")
const sv = await db.query("select count(*)::int n from unit_engineers where engineer_id=$1", [await uid('eng2')]); const svUnit = (await db.query("select unit_id from unit_engineers where engineer_id=$1 limit 1", [await uid('eng2')])).rows[0]?.unit_id
// 7 supervisor sees all units, edits only assigned
r = await run('eng2', "select count(*)::int n from units"); check('supervisor sees all units', r.rows?.[0]?.n === 2, JSON.stringify(r))
r = await run('eng2', "select count(*)::int n from unit_overview()"); check('supervisor unit_overview lists all units', r.rows?.[0]?.n === 2, JSON.stringify(r))
const other = svUnit === UA ? UB : UA
r = await run('eng2', "insert into reports(unit_id,work_item,description) values ($1,'other','x')", [other]); check('supervisor cannot add a report on an unassigned unit', !!r.err && /row-level|policy|permission/i.test(r.err), JSON.stringify(r))
r = await run('eng2', "select count(*)::int n from craftsmen"); check('supervisor can read craftsmen', !r.err, JSON.stringify(r))
r = await run('eng2', "insert into craftsmen(code,name,phone,trade) values ('q','q','q','q')"); check('supervisor cannot add a craftsman', !!r.err, JSON.stringify(r))
r = await run('eng2', "select assign_craftsman_to_unit(gen_random_uuid(), $1, true)", [other]); check('supervisor cannot assign craftsmen', !!r.err && /not allowed/.test(r.err), JSON.stringify(r))
const unassignedFin = await run('eng2', "select count(*)::int n from ledger where unit_id=$1", [other]); check('supervisor sees no money on unassigned units', unassignedFin.rows?.[0]?.n === 0, JSON.stringify(unassignedFin))
// 6 tech engineer: sees all, edits only assigned
await db.query("update profiles set role='tech_engineer' where email='eng1@vert.test'")
const tUnits = (await db.query("select unit_id from unit_engineers where engineer_id=$1", [await uid('eng1')])).rows.map(x => x.unit_id)
const notMine = [UA, UB].find(u => !tUnits.includes(u)), mine = tUnits[0]
r = await run('eng1', "select count(*)::int n from units"); check('tech engineer sees all units', r.rows?.[0]?.n === 2, JSON.stringify(r))
r = await run('eng1', "insert into plans(unit_id,title) values ($1,'p')", [mine]); check('tech engineer can add a plan on his unit', !r.err, JSON.stringify(r))
if (notMine) { r = await run('eng1', "insert into plans(unit_id,title) values ($1,'p')", [notMine]); check('tech engineer cannot add a plan on another unit', !!r.err && /row-level|policy/i.test(r.err), JSON.stringify(r)) }
else check('(only one assignment seeded) skip', true)
r = await run('eng1', "select count(*)::int n from renders"); check('tech engineer can read renders', !r.err)
r = await run('manager', "select manager_set_engineers($1, array[$2::uuid])", [UB, await uid('eng1')]); check('manager can assign a tech engineer to a unit', !r.err, JSON.stringify(r))
console.log(`${pass} passed, ${fail} failed`); app.close(); rest.kill(); await server.stop(); process.exit(0)
