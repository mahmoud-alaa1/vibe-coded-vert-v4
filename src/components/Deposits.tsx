import ImagePick from '../components/ImagePick'
import { useRef, useState, type FormEvent } from 'react'
import { api, friendlyError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { fmtDate, fmtMoney, t } from '../lib/i18n'
import { compressImage, MAX_PHOTO_INPUT } from '../lib/media'
import type { DepositRequest, PaymentMethod } from '../lib/types'
import { Card, ErrorBox, Field, SignedLink } from './ui'
import { methodIcon, methodLabel } from './PaymentSettings'

const statusCls = { pending: 'pending', confirmed: 'done', rejected: 'danger' } as const

function History({ list, methods }: { list: DepositRequest[]; methods: PaymentMethod[] }) {
  if (!list.length) return null
  return (
    <ul className="dep-list">
      {list.map((d) => (
        <li key={d.id}>
          <span>
            {fmtMoney(d.amount)} ·{' '}
            {methodLabel(
              methods.find((x) => x.method === d.method),
              d.method,
            )}{' '}
            · {fmtDate(d.created_at)}
          </span>
          <span className={`badge ${statusCls[d.status]}`}>{t.depStatus[d.status]}</span>
          {d.review_note && <small className="muted">{d.review_note}</small>}
        </li>
      ))}
    </ul>
  )
}

/** Client: choose bank account or InstaPay, see where to transfer, upload the proof, send. */
export function ClientDeposit({ unitId }: { unitId: string }) {
  const methods = useAsync(() => api.paymentMethods(), [])
  const mine = useAsync(() => api.depositRequests(unitId), [unitId])
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [ref, setRef] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [copied, setCopied] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const m = methods.data?.find((x) => x.method === pick)

  const send = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    if (!file) {
      setErr(null)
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
      await api.submitDeposit(unitId, pick!, Number(amount), ref, await compressImage(file, 1600, 0.8))
      setDone(true)
      setAmount('')
      setRef('')
      setFile(null)
      form.current?.reset()
      setPick(null)
      setOpen(false)
      mine.reload()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m?.account_number ?? '')
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* ignore */
    }
  }

  return (
    <Card title={t.depTitle}>
      {done && <div className="alert ok">{t.depSent}</div>}
      {!open && (
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            setOpen(true)
            setDone(false)
          }}
        >
          {t.depButton}
        </button>
      )}
      {open && (
        <div className="stack">
          <p className="muted">{t.depChoose}</p>
          <div className="choice dep-methods">
            {(methods.data ?? []).map((x) => (
              <button
                key={x.method}
                type="button"
                className={`btn ${pick === x.method ? 'on' : ''}`}
                onClick={() => {
                  setPick(x.method)
                  setErr(null)
                }}
              >
                {methodIcon(x.kind)}
                {methodLabel(x)}
              </button>
            ))}
          </div>
          {pick && m && !m.enabled && <div className="alert warn dep-off">{t.depUnavailable}</div>}
          {pick && m?.enabled && (
            <>
              <div className="dep-details">
                {m.kind === 'bank' && m.bank_name && (
                  <div>
                    <small>{t.depBankName}</small>
                    <strong>{m.bank_name}</strong>
                  </div>
                )}
                {m.account_name && (
                  <div>
                    <small>{t.depAccountName}</small>
                    <strong>{m.account_name}</strong>
                  </div>
                )}
                <div>
                  <small>
                    {m.kind === 'bank'
                      ? t.depAccountNumber
                      : m.kind === 'instapay'
                        ? t.depInstapayNumber
                        : t.pm.accountNo}
                  </small>
                  <strong dir="ltr" className="dep-number">
                    {m.account_number}
                  </strong>
                </div>
                <button type="button" className="btn small" onClick={copy}>
                  {copied ? t.copied : t.depCopy}
                </button>
              </div>
              <p className="muted">{t.depAfter}</p>
              <form ref={form} onSubmit={send} className="stack">
                <Field label={t.amount}>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    dir="ltr"
                  />
                </Field>
                <Field label={t.depRef}>
                  <input value={ref} onChange={(e) => setRef(e.target.value)} dir="ltr" />
                </Field>
                <Field label={t.depProof}>
                  <ImagePick
                    onFiles={(f) => {
                      setFile(f[0] ?? null)
                      setErr(null)
                    }}
                  />
                  {!file && (
                    <div className="alert warn dep-proof-warn" role="alert">
                      ⚠ {t.depProofRequired}
                    </div>
                  )}
                </Field>
                <ErrorBox msg={err} />
                <div className="row">
                  <button className="btn primary" disabled={busy}>
                    {busy ? t.uploading : t.depSend}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setOpen(false)
                      setPick(null)
                    }}
                  >
                    {t.cancel}
                  </button>
                </div>
              </form>
            </>
          )}
          {!pick && err && <ErrorBox msg={err} />}
        </div>
      )}
      {mine.data && mine.data.length > 0 && (
        <>
          <h4>{t.depMine}</h4>
          <History list={mine.data} methods={methods.data ?? []} />
        </>
      )}
    </Card>
  )
}

/** Accountant / manager: pending requests of this unit with the proof; approve (with the amount that really arrived) or reject. */
export function StaffDeposits({
  unitId,
  onChange,
  always,
}: {
  unitId?: string
  onChange: () => void
  always?: boolean
}) {
  const { data, error, reload } = useAsync(() => api.depositRequests(unitId), [unitId])
  const methods = useAsync(() => api.paymentMethods(), [])
  const [err, setErr] = useState<string | null>(null)
  const [amt, setAmt] = useState<Record<string, string>>({})
  const [note, setNote] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const pending = (data ?? []).filter((d) => d.status === 'pending')
  const old = (data ?? []).filter((d) => d.status !== 'pending')
  if (!data?.length && !always) return null
  const act = async (d: DepositRequest, approve: boolean) => {
    setErr(null)
    setBusy(d.id)
    try {
      await api.reviewDeposit(d.id, approve, note[d.id] ?? '', amt[d.id] ? Number(amt[d.id]) : undefined)
      reload()
      onChange()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(null)
    }
  }
  return (
    <Card title={`${t.depRequests}${pending.length ? ` (${pending.length})` : ''}`}>
      <ErrorBox msg={error || err} />
      {pending.map((d) => (
        <div key={d.id} className="dep-req">
          <div className="row between wrap">
            <strong>
              {d.client_name} ·{' '}
              {methodLabel(
                methods.data?.find((x) => x.method === d.method),
                d.method,
              )}
            </strong>
            <span>{fmtDate(d.created_at)}</span>
          </div>
          <div className="dep-req-main">
            <span>
              {t.depClaimed}: <strong>{fmtMoney(d.amount)}</strong>
            </span>
            {d.reference && (
              <span dir="ltr" className="muted">
                {d.reference}
              </span>
            )}
            <SignedLink path={d.proof_path}>{t.depViewProof}</SignedLink>
          </div>
          <div className="form-grid">
            <Field label={t.depReceived}>
              <input
                type="number"
                min="1"
                step="any"
                dir="ltr"
                placeholder={String(d.amount)}
                value={amt[d.id] ?? ''}
                onChange={(e) => setAmt({ ...amt, [d.id]: e.target.value })}
              />
            </Field>
            <Field label={t.depNote}>
              <input value={note[d.id] ?? ''} onChange={(e) => setNote({ ...note, [d.id]: e.target.value })} />
            </Field>
          </div>
          <div className="row">
            <button className="btn primary small" disabled={busy === d.id} onClick={() => act(d, true)}>
              {t.depApprove}
            </button>
            <button className="btn small danger" disabled={busy === d.id} onClick={() => act(d, false)}>
              {t.depReject}
            </button>
          </div>
        </div>
      ))}
      {!pending.length && <p className="muted">{t.depNone}</p>}
      {old.length > 0 && (
        <>
          <h4>{t.depReviewed}</h4>
          <History list={old.slice(0, 8)} methods={methods.data ?? []} />
        </>
      )}
    </Card>
  )
}
