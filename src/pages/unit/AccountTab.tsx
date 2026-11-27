import { useState, type FormEvent } from 'react'
import { api, friendlyError } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { fmtDate, fmtMoney, t } from '../../lib/i18n'
import type { Role } from '../../lib/types'
import { ClientDeposit, StaffDeposits } from '../../components/Deposits'
import { Card, ConfirmButton, Empty, ErrorBox, Field, Loading, SignedLink } from '../../components/ui'

const today = () => new Date().toISOString().slice(0, 10)

export default function AccountTab({ unitId, role, onChange }: { unitId: string; role: Role; onChange: () => void }) {
  const { data, error, loading, reload } = useAsync(
    async () => ({
      ledger: await api.ledger(unitId),
      items: await api.timeline(unitId),
      legacy: await api.workItems(unitId),
    }),
    [unitId],
  )
  const [kind, setKind] = useState<'deposit' | 'expense'>('deposit')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today())
  const [method, setMethod] = useState<'cash' | 'bank'>('cash')
  const [reference, setReference] = useState('')
  const [description, setDescription] = useState('')
  const [itemId, setItemId] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const canAdd = role === 'manager' || role === 'accountant'

  const add = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    if (kind === 'expense' && !itemId) {
      setErr(t.itemRequired)
      return
    }
    setBusy(true)
    try {
      const attachment_path = file ? await api.upload(unitId, 'ledger', file) : null
      await api.addLedger({
        unit_id: unitId,
        kind,
        amount: Number(amount),
        entry_date: date,
        method,
        reference: reference || null,
        description: description || null,
        attachment_path,
        timeline_item_id: kind === 'expense' && itemId !== 'none' ? itemId : null,
      })
      setAmount('')
      setItemId('')
      setReference('')
      setDescription('')
      setFile(null)
      ;(e.target as HTMLFormElement).reset()
      reload()
      onChange()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  if (loading) return <Loading />
  const ledger = data?.ledger ?? []
  const itemName = (e: { timeline_item_id?: string | null; work_item_id?: string | null }) =>
    data?.items.find((i) => i.id === e.timeline_item_id)?.title ??
    data?.legacy.find((i) => i.id === e.work_item_id)?.title
  const sums = new Map<string, number>()
  for (const e of ledger)
    if (e.kind === 'expense') {
      const k = itemName(e) ?? t.generalExpense
      sums.set(k, (sums.get(k) ?? 0) + Number(e.amount))
    }
  const byItem = [...sums.entries()].sort((a, b) => b[1] - a[1])
  return (
    <>
      <ErrorBox msg={error || err} />
      {role === 'client' && <ClientDeposit unitId={unitId} />}
      {canAdd && (
        <StaffDeposits
          unitId={unitId}
          onChange={() => {
            reload()
            onChange()
          }}
        />
      )}
      {canAdd && (
        <Card title={t.addEntry}>
          <form onSubmit={add} className="form-grid">
            <Field label={t.type}>
              <select value={kind} onChange={(e) => setKind(e.target.value as 'deposit' | 'expense')}>
                <option value="deposit">{t.deposit}</option>
                <option value="expense">{t.expense}</option>
              </select>
            </Field>
            {kind === 'expense' && (
              <Field label={t.pickItem}>
                <select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
                  <option value="">{t.chooseItem}</option>
                  {data?.items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.title}
                    </option>
                  ))}
                  <option value="none">{t.generalExpense}</option>
                </select>
              </Field>
            )}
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
            <Field label={t.date}>
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label={t.method}>
              <select value={method} onChange={(e) => setMethod(e.target.value as 'cash' | 'bank')}>
                <option value="cash">{t.cash}</option>
                <option value="bank">{t.bank}</option>
              </select>
            </Field>
            <Field label={t.reference}>
              <input value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
            <Field label={t.description}>
              <input value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <Field label={t.attachment}>
              <input
                type="file"
                accept="application/pdf,image/*"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </Field>
            <div className="form-actions">
              <button className="btn primary" disabled={busy}>
                {busy ? t.uploading : t.add}
              </button>
            </div>
          </form>
        </Card>
      )}
      {byItem.length > 0 && (
        <>
          <h3>{t.spentByItem}</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t.item}</th>
                  <th>{t.amount}</th>
                </tr>
              </thead>
              <tbody>
                {byItem.map(([name, sum]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td className="neg">{fmtMoney(sum)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h3>{t.statement}</h3>
      {!ledger.length && <Empty>{t.none}</Empty>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t.date}</th>
              <th>{t.description}</th>
              <th className="hm">{t.item}</th>
              <th>{t.type}</th>
              <th className="hm">{t.method}</th>
              <th className="hm">{t.reference}</th>
              <th className="hm">{t.attachment}</th>
              <th>{t.amount}</th>
              {role === 'manager' && <th></th>}
            </tr>
          </thead>
          <tbody>
            {ledger.map((e) => (
              <tr key={e.id}>
                <td>{fmtDate(e.entry_date)}</td>
                <td>
                  {e.description}
                  <small className="sub">
                    {e.kind === 'expense' ? (itemName(e) ?? t.generalExpense) : ''} {t[e.method]}
                    {e.reference ? ` · ${e.reference}` : ''}{' '}
                    {e.attachment_path && <SignedLink path={e.attachment_path}>{t.open}</SignedLink>}
                  </small>
                </td>
                <td className="hm">{e.kind === 'expense' ? (itemName(e) ?? t.generalExpense) : '—'}</td>
                <td>
                  <span className={`badge ${e.kind}`}>{t[e.kind]}</span>
                </td>
                <td className="hm">{t[e.method]}</td>
                <td className="hm" dir="ltr">
                  {e.reference}
                </td>
                <td className="hm">
                  {e.attachment_path ? <SignedLink path={e.attachment_path}>{t.open}</SignedLink> : ''}
                </td>
                <td className={e.kind === 'deposit' ? 'pos' : 'neg'}>
                  {e.kind === 'deposit' ? '+' : '−'}
                  {fmtMoney(e.amount)}
                </td>
                {role === 'manager' && (
                  <td>
                    <ConfirmButton
                      onConfirm={async () => {
                        await api.deleteLedger(e.id)
                        reload()
                        onChange()
                      }}
                    >
                      {t.delete}
                    </ConfirmButton>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
