import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { Card, ErrorBox, Field, Loading, SignedLink } from '../components/ui'
import { api, friendlyError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { fmtDate, fmtMoney, t } from '../lib/i18n'
import ImagePick from '../components/ImagePick'
import { compressImage, MAX_PHOTO_INPUT } from '../lib/media'
import { buildXlsx, type Cell } from '../lib/xlsx'
import type { Supplier, SupplierCategory, SupplierInvoice } from '../lib/types'

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })

/** Suppliers list (manager edits it), supplier invoices (engineer, accountant and manager log them) and supplier accounts.
 *  Account = minus the sum of credit invoices (cash invoices count as zero). Units and clients are never affected. */
export default function Suppliers() {
  const { profile } = useAuth()
  const role = profile?.role
  const staff = role === 'manager' || role === 'accountant'
  const sups = useAsync(() => api.suppliers(), [profile?.id])
  const invs = useAsync(() => api.supplierInvoices(), [profile?.id])
  const cats = useAsync(() => api.supplierCategories(), [])
  const bals = useAsync(() => (staff ? api.supplierBalances() : Promise.resolve([])), [profile?.id])
  const reg = useAsync(() => api.invoiceRegister(), [profile?.id])
  const codes = Object.fromEntries((reg.data ?? []).map((r) => [r.source_id, r.code]))
  const reload = () => {
    sups.reload()
    invs.reload()
    bals.reload()
    reg.reload()
  }
  if (sups.loading && !sups.data) return <Loading />
  const list = sups.data ?? []
  return (
    <div className="stack">
      <h2>{t.sup.title}</h2>
      <ErrorBox msg={sups.error || invs.error || bals.error} />
      {role === 'manager' && <SupplierForm cats={cats.data ?? []} onSaved={reload} />}
      <Card>
        {!list.length && <p className="muted">{t.sup.none}</p>}
        <ul className="pr-list">
          {list.map((s) => (
            <SupplierCard
              key={s.id}
              s={s}
              staff={staff}
              manager={role === 'manager'}
              cats={cats.data ?? []}
              codes={codes}
              bal={bals.data?.find((b) => b.supplier_id === s.id)}
              invoices={(invs.data ?? []).filter((i) => i.supplier_id === s.id)}
              onEdit={reload}
            />
          ))}
        </ul>
      </Card>
      {<InvoiceForm suppliers={list.filter((s) => s.active)} onSaved={reload} />}
    </div>
  )
}

function SupplierCard({
  s,
  staff,
  manager,
  cats,
  codes,
  bal,
  invoices,
  onEdit,
}: {
  s: Supplier
  staff: boolean
  manager: boolean
  cats: SupplierCategory[]
  codes: Record<string, string>
  bal?: { balance: number; invoices: number }
  invoices: SupplierInvoice[]
  onEdit: () => void
}) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  return (
    <li className="pr-card">
      <div className="row between wrap">
        <strong>{s.name}</strong>
        <span className="badge">{s.code}</span>
      </div>
      <small className="muted">{[s.category, !s.active && t.sup.inactive].filter(Boolean).join(' · ')}</small>
      {s.phone && (
        <a href={`tel:${s.phone}`} dir="ltr" className="sup-phone">
          {s.phone}
        </a>
      )}
      {s.branch_address && <small>{s.branch_address}</small>}
      {staff && bal && (
        <div className="row wrap">
          <span>
            {t.sup.balance}:{' '}
            <strong className={bal.balance < 0 ? 'neg' : ''} dir="ltr">
              {fmtMoney(bal.balance)}
            </strong>
          </span>
        </div>
      )}
      <div className="row wrap">
        <button className="btn small" onClick={() => setOpen(!open)}>
          {open ? t.sup.hideInv : `${t.sup.showInv} (${invoices.length})`}
        </button>
        <Link className="btn small" to={`/suppliers/${s.id}`}>
          {t.sup.page}
        </Link>
        {manager && (
          <button className="btn small" onClick={() => setEditing(!editing)}>
            {t.sup.editSup}
          </button>
        )}
      </div>
      {editing && (
        <SupplierForm
          cats={cats}
          initial={s}
          onSaved={() => {
            setEditing(false)
            onEdit()
          }}
          onCancel={() => setEditing(false)}
        />
      )}
      {open &&
        (invoices.length ? (
          <ul className="pr-list">
            {invoices.map((i) => (
              <li key={i.id} className="pr-card inner">
                <div className="row between wrap">
                  <span className="col-tight">
                    {fmtDate(i.invoice_date)}
                    {codes[i.id] && (
                      <small dir="ltr" className="inv-code">
                        {codes[i.id]}
                      </small>
                    )}
                  </span>
                  <InvStatus i={i} />
                </div>
                <small className="muted">
                  {t.sup.by}: {i.added_by_name} · {t.sup.unit}: {i.unit_code}
                </small>
                {i.description && <span>{i.description}</span>}
                {i.edited_at && <small className="muted">{t.sup.editedTag}</small>}
                <div className="row wrap">
                  <strong>{fmtMoney(i.amount)}</strong>
                  <SignedLink path={i.invoice_path}>{t.pr.viewInvoice}</SignedLink>
                </div>
                <InvActions i={i} onDone={onEdit} />
              </li>
            ))}
          </ul>
        ) : (
          <small className="muted">{t.sup.noInv}</small>
        ))}
    </li>
  )
}

function SupplierForm({
  initial,
  cats,
  onSaved,
  onCancel,
}: {
  initial?: Supplier
  cats: SupplierCategory[]
  onSaved: () => void
  onCancel?: () => void
}) {
  const [f, setF] = useState({
    code: initial?.code ?? '',
    name: initial?.name ?? '',
    phone: initial?.phone ?? '',
    category: initial?.category ?? '',
    branch: initial?.branch_address ?? '',
    active: initial?.active ?? true,
  })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string | boolean) => setF({ ...f, [k]: v })
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    setBusy(true)
    try {
      await api.saveSupplier({ id: initial?.id, ...f })
      if (!initial) setF({ code: '', name: '', phone: '', category: '', branch: '', active: true })
      onSaved()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  const body = (
    <form onSubmit={save} className="stack">
      <Field label={t.sup.code}>
        <input required dir="ltr" value={f.code} onChange={(e) => set('code', e.target.value)} />
      </Field>
      <Field label={t.sup.name}>
        <input required value={f.name} onChange={(e) => set('name', e.target.value)} />
      </Field>
      <Field label={t.sup.phone}>
        <input type="tel" dir="ltr" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
      </Field>
      <Field label={t.sup.category}>
        <select required value={f.category} onChange={(e) => set('category', e.target.value)}>
          <option value="">{t.sup.pickCat}</option>
          {f.category && !cats.some((c) => c.name === f.category) && <option value={f.category}>{f.category}</option>}
          {cats.map((c) => (
            <option key={c.id} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t.sup.branch}>
        <input value={f.branch} onChange={(e) => set('branch', e.target.value)} />
      </Field>
      {initial && (
        <label className="row">
          <input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> {t.sup.active}
        </label>
      )}
      <ErrorBox msg={err} />
      <div className="row">
        <button className="btn primary" disabled={busy}>
          {t.sup.save}
        </button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel}>
            {t.sup.cancel}
          </button>
        )}
      </div>
    </form>
  )
  return initial ? body : <Card title={t.sup.newSup}>{body}</Card>
}

function InvoiceForm({ suppliers, onSaved, fixed }: { suppliers: Supplier[]; onSaved: () => void; fixed?: string }) {
  const units = useAsync(() => api.unitOverview(), [])
  const [sup, setSup] = useState(fixed ?? '')
  const [unit, setUnit] = useState('')
  const [date, setDate] = useState(today())
  const [amount, setAmount] = useState('')
  const [desc, setDesc] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    setDone(false)
    if (!file) {
      setErr(t.sup.photoRequired)
      return
    }
    if (!file.type.startsWith('image/')) {
      setErr(t.photoNotImage)
      return
    }
    if (file.size > MAX_PHOTO_INPUT) {
      setErr(t.photoTooBig)
      return
    }
    setBusy(true)
    try {
      await api.addSupplierInvoice(
        sup,
        unit,
        date,
        desc,
        'credit',
        Number(amount),
        await compressImage(file, 1600, 0.8),
      )
      setDone(true)
      setAmount('')
      setDesc('')
      setFile(null)
      ;(e.target as HTMLFormElement).reset()
      onSaved()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  if (!suppliers.length) return null
  return (
    <Card title={t.sup.addInv}>
      <p className="muted small">{t.sup.note}</p>
      {done && <div className="alert ok">{t.sup.saved}</div>}
      <form onSubmit={send} className="stack">
        {!fixed && (
          <Field label={t.sup.supplier}>
            <select required value={sup} onChange={(e) => setSup(e.target.value)}>
              <option value="">{t.sup.pick}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t.sup.unit}>
          <select required value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="">{t.sup.pick}</option>
            {units.data?.map((u) => (
              <option key={u.id} value={u.id}>
                [{u.code}] {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t.sup.date}>
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={t.sup.amount}>
          <input
            type="number"
            min="1"
            step="any"
            required
            dir="ltr"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label={t.sup.desc}>
          <input value={desc} maxLength={500} onChange={(e) => setDesc(e.target.value)} />
        </Field>
        <Field label={t.sup.photo}>
          <ImagePick onFiles={(f) => setFile(f[0] ?? null)} />
          {file && <small className="muted"> {file.name}</small>}
        </Field>
        <ErrorBox msg={err} />
        <div className="row">
          <button className="btn primary" disabled={busy}>
            {busy ? t.uploading : t.sup.send}
          </button>
        </div>
      </form>
    </Card>
  )
}

/** One supplier's own page: details, account, invoices, payments (سداد) and, for staff, the form to record a payment. */
export function SupplierPage() {
  const { id = '' } = useParams()
  const { profile } = useAuth()
  const staff = profile?.role === 'manager' || profile?.role === 'accountant'
  const sups = useAsync(() => api.suppliers(), [profile?.id])
  const invs = useAsync(() => api.supplierInvoices(), [profile?.id])
  const bals = useAsync(() => (staff ? api.supplierBalances() : Promise.resolve([])), [profile?.id])
  const reg = useAsync(() => api.invoiceRegister(), [profile?.id])
  const codes = Object.fromEntries((reg.data ?? []).map((r) => [r.source_id, r.code]))
  const reload = () => {
    invs.reload()
    bals.reload()
    reg.reload()
  }
  if (sups.loading && !sups.data) return <Loading />
  const s = sups.data?.find((x) => x.id === id)
  if (!s)
    return (
      <div className="stack">
        <Link to="/suppliers">{t.sup.back}</Link>
        <p className="muted">{t.sup.notFound}</p>
      </div>
    )
  const bal = bals.data?.find((b) => b.supplier_id === id)
  const invoices = (invs.data ?? []).filter((i) => i.supplier_id === id)
  return (
    <div className="stack">
      <Link to="/suppliers">{t.sup.back}</Link>
      <Card title={s.name}>
        <div className="row between wrap">
          <span className="badge">{s.code}</span>
          <small className="muted">{[s.category, !s.active && t.sup.inactive].filter(Boolean).join(' · ')}</small>
        </div>
        {s.phone && (
          <a href={`tel:${s.phone}`} dir="ltr" className="sup-phone">
            {s.phone}
          </a>
        )}
        {s.branch_address && <small>{s.branch_address}</small>}
        {staff && bal && (
          <div className="pr-card">
            <span>
              {t.sup.balance}:{' '}
              <strong className={bal.balance < 0 ? 'neg' : ''} dir="ltr">
                {fmtMoney(bal.balance)}
              </strong>
            </span>
            <small className="muted">
              {t.sup.credit_total}: {fmtMoney(bal.credit_total)} · {t.sup.paid}: {fmtMoney(bal.paid_total)}
            </small>
          </div>
        )}
      </Card>
      <Card title={t.sup.invoices}>
        {!invoices.length && <p className="muted">{t.sup.noInv}</p>}
        <ul className="pr-list">
          {invoices.map((i) => (
            <li key={i.id} className="pr-card inner">
              <div className="row between wrap">
                <span className="col-tight">
                  {fmtDate(i.invoice_date)}
                  {codes[i.id] && (
                    <small dir="ltr" className="inv-code">
                      {codes[i.id]}
                    </small>
                  )}
                </span>
                <InvStatus i={i} />
              </div>
              <small className="muted">
                {t.sup.by}: {i.added_by_name} · {t.sup.unit}: {i.unit_code}
              </small>
              {i.description && <span>{i.description}</span>}
              {i.edited_at && <small className="muted">{t.sup.editedTag}</small>}
              <div className="row wrap">
                <strong>{fmtMoney(i.amount)}</strong>
                <SignedLink path={i.invoice_path}>{t.pr.viewInvoice}</SignedLink>
              </div>
              <InvActions i={i} onDone={reload} />
            </li>
          ))}
        </ul>
      </Card>
      {s.active && <InvoiceForm suppliers={[s]} fixed={s.id} onSaved={reload} />}
      <ExportInvoices supplier={s} invoices={invoices} codes={codes} />
    </div>
  )
}

/** Excel sheet of one supplier's invoices: code, date, unit, amount, description, status, paid or not, and the invoice photo. */
function ExportInvoices({
  supplier,
  invoices,
  codes,
}: {
  supplier: Supplier
  invoices: SupplierInvoice[]
  codes: Record<string, string>
}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    setErr(null)
    if (!invoices.length) {
      setErr(t.sup.xNone)
      return
    }
    setBusy(true)
    try {
      const list = [...invoices].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date))
      const st = (i: SupplierInvoice) =>
        i.status === 'pending' ? t.sup.stPending : i.status === 'rejected' ? t.sup.stRejected : t.sup.stApproved
      const header = [
        t.sup.xInvoice,
        t.sup.date,
        t.sup.unit,
        t.sup.amount,
        t.sup.desc.replace(' (اختياري)', '').replace(' (optional)', ''),
        t.sup.xStatus,
        t.sup.xPaid,
        t.sup.xPaidAt,
        t.sup.by,
        t.sup.xImage,
      ]
      const data: Cell[][] = list.map((i) => [
        codes[i.id] ?? '',
        i.invoice_date,
        i.unit_code ?? '',
        Number(i.amount),
        i.description ?? '',
        st(i),
        i.paid ? t.sup.xYes : t.sup.xNo,
        i.paid_at ? i.paid_at.slice(0, 10) : '',
        i.added_by_name ?? '',
        null,
      ])
      const images: (Uint8Array | null)[] = new Array(list.length).fill(null)
      let next = 0
      const worker = async () => {
        for (;;) {
          const k = next++
          if (k >= list.length) return
          const p = list[k].invoice_path
          if (p) images[k] = await api.invoiceImage(p)
        }
      }
      await Promise.all([worker(), worker(), worker(), worker()])
      const blob = buildXlsx(t.sup.xSheet, header, data, [14, 12, 12, 12, 36, 18, 12, 12, 20, 26], images)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `supplier-${supplier.code}-invoices.xlsx`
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
    <div className="stack">
      <ErrorBox msg={err} />
      <div className="row">
        <button type="button" className="btn primary export-inv" disabled={busy} onClick={go}>
          {busy ? t.uploading : t.sup.exportInv}
        </button>
      </div>
    </div>
  )
}

export function InvStatus({ i }: { i: SupplierInvoice }) {
  if (i.status === 'pending') return <span className="badge">{t.sup.stPending}</span>
  if (i.status === 'rejected') return <span className="badge danger">{t.sup.stRejected}</span>
  return <span className="badge done">{i.paid ? t.sup.paidTag : t.sup.stApproved}</span>
}

/** Accountant only: edit a pending invoice, approve or reject it; mark an approved one as paid ("تم الدفع"). */
export function InvActions({ i, onDone }: { i: SupplierInvoice; onDone: () => void }) {
  const { profile } = useAuth()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [f, setF] = useState({
    supplier: i.supplier_id,
    unit: i.unit_id ?? '',
    date: i.invoice_date,
    amount: String(i.amount),
    desc: i.description ?? '',
  })
  const sups = useAsync(() => (editing ? api.suppliers() : Promise.resolve([] as Supplier[])), [editing])
  const units = useAsync(() => (editing ? api.unitOverview() : Promise.resolve([])), [editing])
  if (profile?.role !== 'accountant') return null
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setErr(null)
    try {
      await fn()
      onDone()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="row wrap">
        {i.status === 'pending' && (
          <>
            <button
              type="button"
              className="btn small primary"
              disabled={busy}
              onClick={() => run(() => api.reviewSupplierInvoice(i.id, true))}
            >
              {t.sup.approve}
            </button>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => run(() => api.reviewSupplierInvoice(i.id, false))}
            >
              {t.sup.reject}
            </button>
            <button type="button" className="btn small" disabled={busy} onClick={() => setEditing(!editing)}>
              {t.sup.edit}
            </button>
          </>
        )}
        {i.status === 'approved' && !i.paid && (
          <button
            type="button"
            className="btn small primary"
            disabled={busy}
            onClick={() => run(() => api.markSupplierInvoicePaid(i.id))}
          >
            {t.sup.markPaid}
          </button>
        )}
      </div>
      {editing && i.status === 'pending' && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            run(async () => {
              await api.editSupplierInvoice(i.id, f.supplier, f.unit, f.date, f.desc, Number(f.amount))
              setEditing(false)
            })
          }}
        >
          <strong>{t.sup.editTitle}</strong>
          <Field label={t.sup.supplier}>
            <select required value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })}>
              {sups.data
                ?.filter((s) => s.active || s.id === i.supplier_id)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
            </select>
          </Field>
          <Field label={t.sup.unit}>
            <select required value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>
              {units.data?.map((u) => (
                <option key={u.id} value={u.id}>
                  [{u.code}] {u.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t.sup.date}>
            <input type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </Field>
          <Field label={t.sup.amount}>
            <input
              type="number"
              min="1"
              step="any"
              required
              dir="ltr"
              value={f.amount}
              onChange={(e) => setF({ ...f, amount: e.target.value })}
            />
          </Field>
          <Field label={t.sup.desc}>
            <input value={f.desc} maxLength={500} onChange={(e) => setF({ ...f, desc: e.target.value })} />
          </Field>
          <div className="row">
            <button className="btn primary small" disabled={busy}>
              {t.sup.editSave}
            </button>
          </div>
        </form>
      )}
      <ErrorBox msg={err} />
    </>
  )
}
