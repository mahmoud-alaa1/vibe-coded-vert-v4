import { useState } from 'react'
import { api, friendlyError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { t } from '../lib/i18n'
import { buildXlsx, type Cell } from '../lib/xlsx'
import { Card, ErrorBox, Field } from './ui'

const how = (m: string | null) =>
  m === 'cash' ? t.nx.cash : m === 'bank' ? t.nx.bank : m === 'instapay' ? t.nx.instapay : (m ?? '')

function save(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
const safe = (s: string) => s.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 30)

/** Settings, data export (accountant + manager): an Excel statement for one client or one supplier. */
export default function PartyStatements() {
  // Clients come from the unit overview (an accountant cannot read the profiles table, but sees each unit's client).
  const clients = useAsync(async () => {
    const m = new Map<string, string>()
    for (const u of await api.unitOverview()) if (u.client_id) m.set(u.client_id, u.client_name ?? '')
    return [...m]
      .map(([id, full_name]) => ({ id, full_name }))
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'ar'))
  }, [])
  const suppliers = useAsync(() => api.suppliers(), [])
  const [client, setClient] = useState('')
  const [supplier, setSupplier] = useState('')
  const [busy, setBusy] = useState<'c' | 's' | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const clientSheet = async () => {
    setErr(null)
    setBusy('c')
    try {
      const c = clients.data?.find((x) => x.id === client)
      if (!c) return
      const units = (await api.unitOverview()).filter((u) => u.client_id === client)
      const rows: {
        date: string
        unit: string
        kind: 'deposit' | 'expense'
        desc: string
        amount: number
        method: string
        ref: string
        at: string
      }[] = []
      for (const u of units)
        for (const l of await api.ledger(u.id))
          rows.push({
            date: l.entry_date,
            unit: u.code,
            kind: l.kind,
            desc: l.description ?? '',
            amount: Number(l.amount),
            method: how(l.method),
            ref: l.reference ?? '',
            at: l.entry_date,
          })
      if (!rows.length) {
        setErr(t.nx.stNone)
        return
      }
      rows.sort((a, b) => a.date.localeCompare(b.date))
      let bal = 0
      let dep = 0
      let exp = 0
      const data: Cell[][] = rows.map((r) => {
        if (r.kind === 'deposit') {
          bal += r.amount
          dep += r.amount
        } else {
          bal -= r.amount
          exp += r.amount
        }
        return [r.date, r.unit, r.kind === 'deposit' ? t.nx.dep : t.nx.exp, r.desc, r.amount, r.method, r.ref, bal]
      })
      data.push(
        [t.nx.totals, '', t.nx.dep, '', dep, '', '', null],
        ['', '', t.nx.exp, '', exp, '', '', null],
        ['', '', t.nx.running, '', bal, '', '', null],
      )
      save(
        buildXlsx(
          t.nx.sheetClient,
          [t.nx.date, t.nx.unit, t.nx.type, t.nx.desc, t.nx.amount, t.nx.how, t.nx.ref, t.nx.running],
          data,
          [12, 12, 12, 36, 14, 14, 16, 14],
        ),
        `vert-client-${safe(c.full_name)}-${today()}.xlsx`,
      )
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(null)
    }
  }

  const supplierSheet = async () => {
    setErr(null)
    setBusy('s')
    try {
      const s = suppliers.data?.find((x) => x.id === supplier)
      if (!s) return
      const [inv, pay] = await Promise.all([api.supplierInvoices(), api.supplierPayments()])
      const rows: {
        date: string
        unit: string
        type: string
        desc: string
        amount: number
        method: string
        delta: number
      }[] = []
      for (const i of inv.filter((x) => x.supplier_id === supplier))
        rows.push({
          date: i.invoice_date,
          unit: i.unit_code ?? '',
          type: i.kind === 'credit' ? t.nx.credInv : t.nx.cashInv,
          desc: i.description ?? '',
          amount: Number(i.amount),
          method: i.kind === 'credit' ? '' : t.nx.cash,
          delta: i.kind === 'credit' ? Number(i.amount) : 0,
        })
      for (const p of pay.filter((x) => x.supplier_id === supplier))
        rows.push({
          date: p.payment_date,
          unit: '',
          type: t.nx.pay,
          desc: p.note ?? '',
          amount: Number(p.amount),
          method: how(p.method),
          delta: -Number(p.amount),
        })
      if (!rows.length) {
        setErr(t.nx.stNone)
        return
      }
      rows.sort((a, b) => a.date.localeCompare(b.date))
      let bal = 0
      const data: Cell[][] = rows.map((r) => {
        bal += r.delta
        return [r.date, r.type, r.unit, r.desc, r.amount, r.method, bal]
      })
      data.push([t.nx.owed, '', '', '', null, '', bal])
      save(
        buildXlsx(
          t.nx.sheetSupplier,
          [t.nx.date, t.nx.type, t.nx.unit, t.nx.desc, t.nx.amount, t.nx.how, t.nx.running],
          data,
          [12, 16, 12, 36, 14, 14, 14],
        ),
        `vert-supplier-${safe(s.name)}-${today()}.xlsx`,
      )
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card title={t.nx.stTitle}>
      <p className="muted small">{t.nx.stNote}</p>
      <div className="stack">
        <Field label={t.nx.stClient}>
          <select data-testid="stmt-client" value={client} onChange={(e) => setClient(e.target.value)}>
            <option value="">{t.nx.pickClient}</option>
            {clients.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.full_name}
              </option>
            ))}
          </select>
        </Field>
        <div className="row">
          <button className="btn primary" disabled={!client || busy !== null} onClick={clientSheet}>
            {t.nx.stDownload}
          </button>
        </div>
        <Field label={t.nx.stSupplier}>
          <select data-testid="stmt-supplier" value={supplier} onChange={(e) => setSupplier(e.target.value)}>
            <option value="">{t.nx.pickSupplier}</option>
            {suppliers.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>
        </Field>
        <div className="row">
          <button className="btn primary" disabled={!supplier || busy !== null} onClick={supplierSheet}>
            {t.nx.stDownload}
          </button>
        </div>
        <ErrorBox msg={err} />
      </div>
    </Card>
  )
}
