import { useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { Card, ErrorBox, Field, Loading } from '../components/ui'
import { api, friendlyError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { t } from '../lib/i18n'
import type { Craftsman } from '../lib/types'

type UnitRow = { id: string; code: string; name: string }
type Filter = 'all' | 'free' | 'busy'

/** Craftsmen (الصنايعية): code, name, phone, trade. The manager edits the list and assigns units; engineers see who is available.
 *  Available = no unit assigned. Working = the number of assigned units (the real total, even for units an engineer cannot open). */
export default function Craftsmen() {
  const { profile } = useAuth()
  const manager = profile?.role === 'manager'
  const engineer = profile?.role === 'engineer'
  const list = useAsync(() => api.craftsmen(), [profile?.id])
  const links = useAsync(() => api.craftsmanUnits(), [profile?.id])
  const counts = useAsync(() => api.craftsmanCounts(), [profile?.id])
  const units = useAsync(() => api.unitOverview(), [profile?.id])
  const [filter, setFilter] = useState<Filter>('all')
  const reload = () => {
    list.reload()
    links.reload()
    counts.reload()
  }
  if (list.loading && !list.data) return <Loading />
  const unitById = Object.fromEntries(((units.data ?? []) as UnitRow[]).map((u) => [u.id, u]))
  const mine = (id: string) => (links.data ?? []).filter((l) => l.craftsman_id === id).map((l) => l.unit_id)
  const total = (id: string) => counts.data?.[id] ?? mine(id).length
  const shown = (list.data ?? []).filter((c) => filter === 'all' || (filter === 'free') === (total(c.id) === 0))
  return (
    <div className="stack">
      <h2>{t.cr.title}</h2>
      <p className="muted small">{t.cr.note}</p>
      <ErrorBox msg={list.error || links.error || counts.error} />
      {manager && <CraftsmanForm onSaved={reload} />}
      <div className="row wrap">
        {(['all', 'free', 'busy'] as Filter[]).map((f) => (
          <button key={f} className={`btn small${filter === f ? ' primary' : ''}`} onClick={() => setFilter(f)}>
            {f === 'all' ? t.cr.filterAll : f === 'free' ? t.cr.filterFree : t.cr.filterBusy}
          </button>
        ))}
      </div>
      <Card>
        {!shown.length && <p className="muted">{t.cr.none}</p>}
        <ul className="pr-list">
          {shown.map((c) => (
            <CraftsmanCard
              key={c.id}
              c={c}
              manager={manager}
              engineer={engineer}
              myId={profile?.id ?? ''}
              total={total(c.id)}
              unitIds={mine(c.id)}
              unitById={unitById}
              allUnits={(units.data ?? []) as UnitRow[]}
              onChange={reload}
            />
          ))}
        </ul>
      </Card>
    </div>
  )
}

function CraftsmanCard({
  c,
  manager,
  engineer,
  myId,
  total,
  unitIds,
  unitById,
  allUnits,
  onChange,
}: {
  c: Craftsman
  manager: boolean
  engineer: boolean
  myId: string
  total: number
  unitIds: string[]
  unitById: Record<string, UnitRow>
  allUnits: UnitRow[]
  onChange: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [sel, setSel] = useState<string[]>(unitIds)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const hidden = Math.max(0, total - unitIds.length)
  // A project manager may only change the units he is assigned to; the manager changes any.
  const pickable = manager
    ? allUnits
    : allUnits.filter((u) =>
        (u as UnitRow & { engineers?: { id: string }[] | null }).engineers?.some((e) => e.id === myId),
      )
  const saveUnits = async () => {
    setErr(null)
    setBusy(true)
    try {
      if (manager) await api.setCraftsmanUnits(c.id, sel)
      else
        for (const u of pickable) {
          const was = unitIds.includes(u.id),
            now = sel.includes(u.id)
          if (was !== now) await api.assignCraftsman(c.id, u.id, now)
        }
      setAssigning(false)
      onChange()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  const del = async () => {
    if (!window.confirm(t.cr.confirmDel)) return
    setErr(null)
    try {
      await api.deleteCraftsman(c.id)
      onChange()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  return (
    <li className="pr-card">
      <div className="row between wrap">
        <strong>{c.name}</strong>
        <span className="badge">{c.code}</span>
      </div>
      <div className="row wrap">
        <span className="badge">{c.trade}</span>
        <span className={`badge ${total === 0 ? 'done' : 'active'}`}>{total === 0 ? t.cr.free : t.cr.busy(total)}</span>
        {!c.active && <span className="badge danger">{t.cr.inactive}</span>}
      </div>
      {c.phone && (
        <a href={`tel:${c.phone}`} dir="ltr" className="sup-phone">
          {c.phone}
        </a>
      )}
      {(unitIds.length > 0 || hidden > 0) && (
        <small className="muted">
          {t.cr.units}:{' '}
          {unitIds
            .map((id) => unitById[id]?.code ?? '')
            .filter(Boolean)
            .join('، ')}
          {hidden > 0 && unitIds.length > 0 ? ' + ' : ''}
          {hidden > 0 && `${hidden} ${t.cr.otherUnits}`}
        </small>
      )}
      <ErrorBox msg={err} />
      {(manager || engineer) && (
        <div className="row wrap">
          <button
            className="btn small"
            onClick={() => {
              setSel(unitIds)
              setAssigning(!assigning)
            }}
          >
            {t.cr.assign}
          </button>
          {manager && (
            <button className="btn small" onClick={() => setEditing(!editing)}>
              {t.cr.edit}
            </button>
          )}
          {manager && (
            <button className="btn small danger" onClick={del}>
              {t.cr.del}
            </button>
          )}
        </div>
      )}
      {assigning && (
        <div className="stack">
          <strong>{t.cr.assignTitle}</strong>
          {!pickable.length && <small className="muted">{t.cr.noUnits}</small>}
          {pickable.map((u) => (
            <label key={u.id} className="row">
              <input
                type="checkbox"
                checked={sel.includes(u.id)}
                onChange={(e) => setSel(e.target.checked ? [...sel, u.id] : sel.filter((x) => x !== u.id))}
              />{' '}
              [{u.code}] {u.name}
            </label>
          ))}
          <div className="row">
            <button className="btn primary" disabled={busy} onClick={saveUnits}>
              {t.cr.saveUnits}
            </button>
            <button className="btn" onClick={() => setAssigning(false)}>
              {t.cr.cancel}
            </button>
          </div>
        </div>
      )}
      {editing && (
        <CraftsmanForm
          initial={c}
          onSaved={() => {
            setEditing(false)
            onChange()
          }}
          onCancel={() => setEditing(false)}
        />
      )}
    </li>
  )
}

function CraftsmanForm({
  initial,
  onSaved,
  onCancel,
}: {
  initial?: Craftsman
  onSaved: () => void
  onCancel?: () => void
}) {
  const blank = { code: '', name: '', phone: '', trade: '', active: true }
  const [f, setF] = useState(
    initial
      ? {
          code: initial.code,
          name: initial.name,
          phone: initial.phone ?? '',
          trade: initial.trade,
          active: initial.active,
        }
      : blank,
  )
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string | boolean) => setF({ ...f, [k]: v })
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    setBusy(true)
    try {
      await api.saveCraftsman({ id: initial?.id, ...f })
      if (!initial) setF(blank)
      onSaved()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  const tr = useAsync(() => api.craftsmanTrades(), [])
  const trades = (tr.data ?? []).map((x) => x.name)
  const body = (
    <form onSubmit={save} className="stack">
      <Field label={t.cr.code}>
        <input required dir="ltr" value={f.code} onChange={(e) => set('code', e.target.value)} />
      </Field>
      <Field label={t.cr.name}>
        <input required value={f.name} onChange={(e) => set('name', e.target.value)} />
      </Field>
      <Field label={t.cr.phone}>
        <input type="tel" dir="ltr" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
      </Field>
      <Field label={t.cr.trade}>
        <select required value={f.trade} onChange={(e) => set('trade', e.target.value)}>
          <option value="">{t.cr.pickTrade}</option>
          {f.trade && !trades.includes(f.trade) && <option value={f.trade}>{f.trade}</option>}
          {trades.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
      </Field>
      {initial && (
        <label className="row">
          <input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> {t.cr.active}
        </label>
      )}
      <ErrorBox msg={err} />
      <div className="row">
        <button className="btn primary" disabled={busy}>
          {t.cr.save}
        </button>
        {onCancel && (
          <button type="button" className="btn" onClick={onCancel}>
            {t.cr.cancel}
          </button>
        )}
      </div>
    </form>
  )
  return initial ? body : <Card title={t.cr.new}>{body}</Card>
}
