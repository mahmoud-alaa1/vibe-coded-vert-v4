import { useEffect, useState } from 'react'
import { api, friendlyError } from '../lib/api'
import { t } from '../lib/i18n'
import type { PaymentMethod } from '../lib/types'
import { Card, ErrorBox, Field } from './ui'

export const methodLabel = (m: { method: string; kind?: string; label?: string | null } | undefined, key?: string) =>
  m?.label ? m.label : (t.depMethod[m?.method ?? key ?? ''] ?? key ?? '')
export const methodIcon = (kind?: string) => (kind === 'bank' ? '🏦 ' : kind === 'instapay' ? '📲 ' : '💳 ')
/** Same rule as the database function payment_method_complete(). */
export const methodComplete = (
  kind: string,
  v: { label: string; bank_name: string; account_name: string; account_number: string },
) =>
  !!v.account_number.trim() &&
  !!v.account_name.trim() &&
  (kind !== 'bank' || !!v.bank_name.trim()) &&
  (kind !== 'other' || !!v.label.trim())

function Row({
  m,
  onChanged,
  note,
  setNote,
}: {
  m: PaymentMethod
  onChanged: () => void
  note: string | null
  setNote: (k: string, v: string | null) => void
}) {
  const base = {
    label: m.label ?? '',
    bank_name: m.bank_name ?? '',
    account_name: m.account_name ?? '',
    account_number: m.account_number ?? '',
  }
  const [v, setV] = useState(base)
  const [err, setErr] = useState<string | null>(null)
  const ok = note
  const setOk = (v: string | null) => setNote(m.method, v)
  const dirty = (Object.keys(base) as (keyof typeof base)[]).some((k) => v[k] !== base[k])
  const savedComplete = methodComplete(m.kind, base)
  const canToggle = savedComplete && !dirty
  const clean = () => {
    setErr(null)
    setOk(null)
  }
  const save = async () => {
    clean()
    if (m.kind === 'other' && !v.label.trim()) {
      setErr(t.pm.needLabel)
      return
    }
    try {
      await api.savePaymentMethod(m.method, {
        bank_name: v.bank_name.trim() || null,
        account_name: v.account_name.trim() || null,
        account_number: v.account_number.trim() || null,
        ...(m.kind === 'other' ? { label: v.label.trim() } : {}),
      })
      const wasOn = m.enabled
      const fresh = (await api.paymentMethods()).find((x) => x.method === m.method)
      if (wasOn && fresh && !fresh.enabled) setOk(t.pm.autoOff)
      else setOk(t.saved)
      onChanged()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  const toggle = async (on: boolean) => {
    clean()
    if (on && !canToggle) {
      setErr(dirty ? t.pm.unsaved : t.pm.saveFirst)
      return
    }
    try {
      await api.setPaymentEnabled(m.method, on)
      onChanged()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  const del = async () => {
    if (!window.confirm(t.pm.confirmDel)) return
    try {
      await api.deletePaymentMethod(m.method)
      onChanged()
    } catch (x) {
      const msg = friendlyError(x)
      setErr(msg.includes('deposit') ? t.pm.delBlocked : msg)
    }
  }
  const builtin = m.method === 'bank' || m.method === 'instapay'
  return (
    <div className="pay-row">
      <div className="row between">
        <h4>
          {methodIcon(m.kind)}
          {methodLabel(m)}
        </h4>
        <button
          type="button"
          className="pay-switch"
          role="switch"
          aria-checked={m.enabled}
          aria-disabled={!canToggle && !m.enabled}
          aria-label={t.pm.toggle}
          onClick={() => toggle(!m.enabled)}
        >
          <span>{t.payEnabled}</span>
          <span className={'switch ' + (m.enabled ? 'on' : 'off')} aria-hidden="true">
            <b>{m.enabled ? 'ON' : 'OFF'}</b>
            <i />
          </span>
        </button>
      </div>
      {m.kind === 'other' && (
        <Field label={t.pm.label}>
          <input value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />
        </Field>
      )}
      {m.kind === 'bank' && (
        <Field label={t.depBankName}>
          <input value={v.bank_name} onChange={(e) => setV({ ...v, bank_name: e.target.value })} />
        </Field>
      )}
      <Field label={t.depAccountName}>
        <input value={v.account_name} onChange={(e) => setV({ ...v, account_name: e.target.value })} />
      </Field>
      <Field
        label={m.kind === 'bank' ? t.depAccountNumber : m.kind === 'instapay' ? t.depInstapayNumber : t.pm.accountNo}
      >
        <input value={v.account_number} onChange={(e) => setV({ ...v, account_number: e.target.value })} dir="ltr" />
      </Field>
      <ErrorBox msg={err} />
      {ok && <div className={`alert ${ok === t.saved ? 'ok' : 'warn'}`}>{ok}</div>}
      <div className="row wrap">
        <button type="button" className="btn primary small" onClick={save}>
          {t.save}
        </button>
        {!builtin && (
          <button type="button" className="btn small danger" onClick={del}>
            {t.pm.del}
          </button>
        )}
      </div>
    </div>
  )
}

function AddMethod({ onAdded }: { onAdded: () => void }) {
  const [kind, setKind] = useState('other')
  const [label, setLabel] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const add = async () => {
    setErr(null)
    setMsg(null)
    if (kind === 'other' && !label.trim()) {
      setErr(t.pm.needLabel)
      return
    }
    try {
      await api.addPaymentMethod(kind, label)
      setLabel('')
      setMsg(t.pm.newlyAdded)
      onAdded()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  return (
    <div className="pay-row">
      <h4>➕ {t.pm.add}</h4>
      <Field label={t.pm.kind}>
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="bank">{t.pm.kBank}</option>
          <option value="instapay">{t.pm.kInstapay}</option>
          <option value="other">{t.pm.kOther}</option>
        </select>
      </Field>
      <Field label={t.pm.label}>
        <input value={label} placeholder={t.pm.labelPh} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <ErrorBox msg={err} />
      {msg && <div className="alert ok">{msg}</div>}
      <button type="button" className="btn primary small" onClick={add}>
        {t.pm.create}
      </button>
    </div>
  )
}

/** Accountant / manager: add payment methods, enter their data, and switch each on or off.
 *  A method can only be on while its data is complete and saved; the database also switches it off by itself when data is missing. */
export default function PaymentSettings() {
  const [list, setList] = useState<PaymentMethod[] | null>(null)
  const [tick, setTick] = useState(0)
  const [notes, setNotes] = useState<Record<string, string | null>>({})
  useEffect(() => {
    api
      .paymentMethods()
      .then(setList)
      .catch(() => setList([]))
  }, [tick])
  return (
    <Card title={t.payTitle}>
      <p className="muted">{t.payHint}</p>
      {list?.map((m) => (
        <Row
          key={[m.method, m.enabled, m.label, m.bank_name, m.account_name, m.account_number].join('|')}
          m={m}
          onChanged={() => setTick((x) => x + 1)}
          note={notes[m.method] ?? null}
          setNote={(k, v) => setNotes((n) => ({ ...n, [k]: v }))}
        />
      ))}
      <AddMethod onAdded={() => setTick((x) => x + 1)} />
    </Card>
  )
}
