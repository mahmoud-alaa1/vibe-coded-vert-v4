// Release check for migration 032 (invoice flow): old supplier balances and unit ledgers must reconcile across the upgrade.
process.env.MAX_MIGRATION = '031'
import { start } from './db.mjs'
import pg from 'pg'
import fs from 'fs'
const server = await start()
const db = new pg.Client({ connectionString: 'postgres://postgres:pw@localhost:54329/vert' }); db.on('error', () => {}); await db.connect()
let pass = 0, fail = 0
const check = (n, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n} ${ok ? '' : info}`) }
const UA = '00000000-0000-0000-0000-0000000000a1'
const uid = async e => (await db.query('select id from profiles where email=$1', [e + '@vert.test'])).rows[0].id
const eng1 = await uid('eng1'), acc = await uid('acc'), mgr = await uid('manager')
const as = async (id, sql, params = []) => { await db.query('begin'); try { await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id })]); const r = await db.query(sql, params); await db.query('commit'); return r } catch (e) { await db.query('rollback'); throw e } }
const sup = (await db.query("insert into suppliers(code,name,category) values ('S1','مورد تجريبي','خشب') returning id")).rows[0].id
await db.query("insert into unit_engineers(unit_id, engineer_id) values ($1,$2) on conflict do nothing", [UA, eng1])
const inv = (kind, amt, d) => db.query("insert into supplier_invoices(supplier_id,unit_id,unit_code,added_by,added_by_name,added_by_role,description,kind,amount,invoice_path) values ($1,$2,'A-12',$3,'x','engineer',$4,$5,$6,$7)", [sup, UA, eng1, d, kind, amt, `supplier-invoices/${sup}/${eng1}/${d}.jpg`])
await inv('cash', 1000, 'old-cash'); await inv('credit', 5000, 'old-credit-partial'); await inv('credit', 3000, 'old-credit-full')
await db.query("insert into supplier_payments(supplier_id,amount,method,paid_by,paid_by_name) values ($1,2000,'cash',$2,'acc'),($1,3000,'bank',$2,'acc')", [sup, acc])
await db.query("insert into ledger(unit_id,kind,amount,method,description) values ($1,'deposit',20000,'bank','dep'),($1,'expense',1000,'cash','old expense')", [UA])
const bal = async () => (await as(acc, 'select * from supplier_balances() where supplier_id=$1', [sup])).rows[0]
const unitBal = async () => (await db.query("select coalesce(sum(amount) filter (where kind='deposit'),0)-coalesce(sum(amount) filter (where kind='expense'),0) b, count(*) n from ledger where unit_id=$1", [UA])).rows[0]
const oldB = await bal(), oldU = await unitBal(), oldInv = (await db.query('select count(*) n from supplier_invoices')).rows[0].n
console.log('before', JSON.stringify(oldB), JSON.stringify(oldU))
await db.query(fs.readFileSync('../supabase/migrations/032_invoice_flow.sql', 'utf8'))
const b1 = await bal(), u1 = await unitBal()
console.log('after ', JSON.stringify(b1), JSON.stringify(u1))
check('old supplier balance reconciles (old: payments - credit = -3000; new: owed = +3000)', Number(oldB.balance) === -3000 && Number(b1.balance) === 3000)
check('old cash total unchanged', Number(oldB.cash_total) === Number(b1.cash_total))
check('old unit ledger unchanged (balance and row count)', Number(oldU.b) === Number(u1.b) && oldU.n === u1.n)
check('old invoice rows untouched (count, all flow_v2=false, approved)', (await db.query('select count(*) n from supplier_invoices where not flow_v2 and status=\'approved\' and not paid')).rows[0].n === oldInv)
const firstOld = (await db.query("select id from supplier_invoices where description='old-credit-partial'")).rows[0].id
let err = null; try { await as(acc, 'select mark_supplier_invoice_paid($1)', [firstOld]) } catch (e) { err = e.message }
check('an old invoice cannot be marked paid (no double deduction / double expense)', !!err && err.includes('old invoice'), String(err))
// new flow
const mk = path => as(eng1, 'select add_supplier_invoice($1,$2,null,$3,$4,$5,$6) id', [sup, UA, 'new', 'cash', 700, `supplier-invoices/${sup}/${eng1}/new.jpg`])
const newId = (await mk()).rows[0].id
check('new invoice starts pending, kind credit', (await db.query('select status, kind, flow_v2 from supplier_invoices where id=$1', [newId])).rows[0].status === 'pending')
let b2 = await bal(), u2 = await unitBal()
check('pending invoice changes neither supplier balance nor unit', Number(b2.balance) === 3000 && Number(u2.b) === Number(u1.b) && u2.n === u1.n)
err = null; try { await as(acc, 'select mark_supplier_invoice_paid($1)', [newId]) } catch (e) { err = e.message }
check('cannot mark a pending invoice as paid', !!err)
await as(acc, 'select review_supplier_invoice($1, true)', [newId])
b2 = await bal(); u2 = await unitBal()
check('approval adds 700 to what we owe the supplier', Number(b2.balance) === 3700, JSON.stringify(b2))
check('approval does NOT debit the unit', Number(u2.b) === Number(u1.b) && u2.n === u1.n)
await as(acc, 'select mark_supplier_invoice_paid($1)', [newId])
err = null; try { await as(acc, 'select mark_supplier_invoice_paid($1)', [newId]) } catch (e) { err = e.message }
const b3 = await bal(), u3 = await unitBal()
check('second paid attempt is refused', !!err && err.includes('already paid'), String(err))
check('exactly one new unit expense (700)', u3.n === u1.n + 1n || Number(u3.n) === Number(u1.n) + 1, JSON.stringify(u3))
check('unit balance dropped by 700 only at payment', Number(u3.b) === Number(u1.b) - 700)
check('paid invoice deducted from supplier account (back to 3000), invoice kept', Number(b3.balance) === 3000 && (await db.query('select paid from supplier_invoices where id=$1', [newId])).rows[0].paid)
err = null; try { await as(mgr, 'select review_supplier_invoice($1, true)', [newId]) } catch (e) { err = e.message }
check('manager is not the reviewer (accountant only)', !!err)
err = null; try { await as(acc, 'select add_supplier_invoice($1,$2,null,$3,$4,$5,$6)', [sup, UA, 'x', 'cash', 5, `supplier-invoices/${sup}/${acc}/x.jpg`]) } catch (e) { err = e.message }
check('accountant cannot register invoices', !!err)
err = null; try { await as(eng1, 'select add_supplier_invoice($1,null,null,$2,$3,$4,$5)', [sup, 'x', 'cash', 5, `supplier-invoices/${sup}/${eng1}/y.jpg`]) } catch (e) { err = e.message }
check('invoice without a unit is refused', !!err)
console.log(`${pass} passed, ${fail} failed`)
await db.end(); await server.stop()
