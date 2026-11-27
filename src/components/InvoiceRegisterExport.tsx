import { useState } from 'react'
import { api, friendlyError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { t } from '../lib/i18n'
import { buildXlsx, type Cell } from '../lib/xlsx'
import { Card, ErrorBox, Field } from './ui'

const how = (p: string | null) =>
  p === 'cash'
    ? t.inv.cash
    : p === 'credit'
      ? t.inv.credit
      : p === 'bank'
        ? t.inv.bank
        : p === 'instapay'
          ? t.inv.instapay
          : ''
const role = (r: string | null) =>
  r === 'engineer'
    ? t.inv.eng
    : r === 'supervisor'
      ? t.inv.sup
      : r === 'tech_engineer'
        ? t.inv.tech
        : r === 'accountant'
          ? t.inv.acc
          : r === 'manager'
            ? t.inv.mgr
            : ''
const source = (s: string) => (s === 'purchase_request' ? t.inv.sPR : s === 'supplier_invoice' ? t.inv.sSI : t.inv.sSP)

/** Settings (accountant and manager): download the invoice register as an Excel sheet. */
export default function InvoiceRegisterExport() {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const all = useAsync(() => api.invoiceRegister(), [])
  const download = async () => {
    setErr(null)
    setBusy(true)
    try {
      const rows = await api.invoiceRegister(from || undefined, to || undefined)
      if (!rows.length) {
        setErr(t.inv.none)
        return
      }
      const header = [
        t.inv.code,
        t.inv.date,
        t.inv.type,
        t.inv.category,
        t.inv.supplier,
        t.inv.unit,
        t.inv.person,
        t.inv.role,
        t.inv.amount,
        t.inv.how,
        t.inv.desc,
        t.inv.source,
        t.inv.image,
      ]
      const data: Cell[][] = rows.map((r) => [
        r.code,
        r.invoice_date,
        r.kind === 'payment' ? t.inv.payment : t.inv.purchase,
        r.category,
        r.supplier_name,
        r.unit_code,
        r.person_name,
        role(r.person_role),
        r.amount === null ? null : Number(r.amount),
        how(r.pay_type),
        r.description,
        source(r.source),
        null,
      ])
      // Fetch the uploaded invoice pictures (a few at a time) so each one sits in its own row of the sheet.
      const images: (Uint8Array | null)[] = new Array(rows.length).fill(null)
      let next = 0
      const worker = async () => {
        for (;;) {
          const i = next++
          if (i >= rows.length) return
          const p = rows[i].invoice_path
          if (p) images[i] = await api.invoiceImage(p)
        }
      }
      await Promise.all([worker(), worker(), worker(), worker()])
      const blob = buildXlsx(t.inv.sheet, header, data, [14, 12, 14, 16, 22, 12, 22, 10, 12, 18, 40, 14, 26], images)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `vert-invoices-${new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })}.xlsx`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title={t.inv.title}>
      <p className="muted small">{t.inv.note}</p>
      {all.data && (
        <p>
          <strong>{t.inv.count(all.data.length)}</strong>
        </p>
      )}
      <div className="stack">
        <Field label={t.inv.from}>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t.inv.to}>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <ErrorBox msg={err} />
        <div className="row">
          <button className="btn primary" disabled={busy} onClick={download}>
            {t.inv.download}
          </button>
        </div>
      </div>
    </Card>
  )
}
