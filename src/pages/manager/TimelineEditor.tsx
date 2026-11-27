import Gantt from '../../components/Gantt'
import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { api, friendlyError } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { fmtDate, fmtNum, itemState, t } from '../../lib/i18n'
import type { TimelineItem } from '../../lib/types'
import { Card, ConfirmButton, Empty, ErrorBox, Field, Loading } from '../../components/ui'

const blank = { title: '', start_date: '', duration: '', progress: 'waiting_design', description: '', craftsman_id: '' }
const STAGES = ['waiting_design', 'waiting_payments', 'ready', 'started']
const CHOICES = ['25', '50', '75', '100']

export default function TimelineEditor() {
  const { unitId } = useParams()
  const nav = useNavigate()
  const { profile } = useAuth()
  const base = profile?.role === 'manager' ? '/manager/timeline' : '/timeline'
  const allUnits = useAsync(() => api.unitOverview(), [])
  const units = {
    ...allUnits,
    data:
      profile?.role === 'engineer'
        ? (allUnits.data?.filter((u) => u.engineers?.some((e) => e.id === profile.id)) ?? null)
        : allUnits.data,
  }
  const items = useAsync(() => (unitId ? api.timeline(unitId) : Promise.resolve([] as TimelineItem[])), [unitId])
  const [draft, setDraft] = useState<(typeof blank & { id?: string }) | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const crafts = useAsync(() => api.craftsmen(), [])
  const craftName = (id?: string | null) => crafts.data?.find((c) => c.id === id)?.name
  const names = useAsync(() => api.itemNames(), [])
  const paused = useAsync(() => (unitId ? api.unitPaused(unitId) : Promise.resolve(false)), [unitId])
  const togglePause = async () => {
    if (!unitId) return
    setErr(null)
    try {
      await api.setUnitPaused(unitId, !paused.data)
      paused.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft || !unitId) return
    setErr(null)
    try {
      await api.saveTimelineItem({
        id: draft.id,
        unit_id: unitId,
        title: draft.title,
        start_date: draft.start_date,
        duration_days: Number(draft.duration),
        description: draft.description.trim() || null,
        craftsman_id: draft.craftsman_id || null,
        progress: STAGES.includes(draft.progress) ? 0 : Number(draft.progress),
        stage: STAGES.includes(draft.progress) ? (draft.progress as TimelineItem['stage']) : null,
        ...(draft.id ? {} : { sort: (items.data?.length ?? 0) + 1 }),
      })
      setDraft(null)
      items.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  if (units.loading) return <Loading />
  return (
    <>
      <h2>{t.nav.timeline}</h2>
      <Field label={t.selectUnit}>
        <select value={unitId ?? ''} onChange={(e) => nav(`${base}/${e.target.value}`)}>
          <option value="">—</option>
          {units.data?.map((u) => (
            <option key={u.id} value={u.id}>
              [{u.code}] {u.name}
            </option>
          ))}
        </select>
      </Field>
      <ErrorBox msg={units.error || items.error || err} />
      {unitId && units.data && profile?.role === 'engineer' && !units.data.some((u) => u.id === unitId) && (
        <div className="alert warn">{t.viewOnlyUnit}</div>
      )}
      {unitId && !(units.data && profile?.role === 'engineer' && !units.data.some((u) => u.id === unitId)) && (
        <>
          {paused.data && (
            <div className="alert warn" role="status">
              ⏸ {t.nx.pausedBanner}
            </div>
          )}
          <p className="row wrap">
            <button className="btn primary" onClick={() => setDraft({ ...blank })}>
              {t.addItem}
            </button>
            {profile?.role === 'manager' && (
              <button className="btn" data-testid="pause-toggle" aria-pressed={!!paused.data} onClick={togglePause}>
                {paused.data ? `▶ ${t.nx.resume}` : `⏸ ${t.nx.pause}`}
              </button>
            )}
          </p>
          {draft && (
            <Card>
              <form onSubmit={save} className="form-grid">
                <Field label={t.itemTitle}>
                  <select required value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })}>
                    <option value="">{t.sel.pickItem}</option>
                    {draft.title && !names.data?.some((n) => n.name === draft.title) && (
                      <option value={draft.title}>{draft.title}</option>
                    )}
                    {names.data?.map((n) => (
                      <option key={n.id} value={n.name}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                  {names.data && !names.data.length && <small className="muted">{t.sel.noItems}</small>}
                </Field>
                <Field label={t.startDate}>
                  <input
                    type="date"
                    required
                    value={draft.start_date}
                    onChange={(e) => setDraft({ ...draft, start_date: e.target.value })}
                  />
                </Field>
                <Field label={t.durationDays}>
                  <input
                    type="number"
                    required
                    min="1"
                    max="3650"
                    step="1"
                    value={draft.duration}
                    onChange={(e) => setDraft({ ...draft, duration: e.target.value })}
                    dir="ltr"
                  />
                </Field>
                <Field label={t.status}>
                  <select value={draft.progress} onChange={(e) => setDraft({ ...draft, progress: e.target.value })}>
                    {STAGES.map((s) => (
                      <option key={s} value={s}>
                        {t.stages[s]}
                      </option>
                    ))}
                    {!CHOICES.includes(draft.progress) && !STAGES.includes(draft.progress) && (
                      <option value={draft.progress}>{t.donePct(fmtNum(Number(draft.progress)))}</option>
                    )}
                    {CHOICES.map((c) => (
                      <option key={c} value={c}>
                        {c === '100' ? t.allDone : t.donePct(fmtNum(Number(c)))}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t.sel.descOpt}>
                  <textarea
                    rows={3}
                    maxLength={2000}
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </Field>
                <Field label={t.sel.craftOpt}>
                  <select
                    value={draft.craftsman_id}
                    onChange={(e) => setDraft({ ...draft, craftsman_id: e.target.value })}
                  >
                    <option value="">{t.sel.craftNone}</option>
                    {crafts.data
                      ?.filter((c) => c.active || c.id === draft.craftsman_id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.trade}
                        </option>
                      ))}
                  </select>
                </Field>
                <div className="form-actions row">
                  <button className="btn primary">{t.save}</button>
                  <button type="button" className="btn" onClick={() => setDraft(null)}>
                    {t.cancel}
                  </button>
                </div>
              </form>
            </Card>
          )}
          {!!items.data?.length && (
            <>
              <h3>{t.ganttTitle}</h3>
              <Gantt items={items.data} />
            </>
          )}
          {items.loading ? (
            <Loading />
          ) : !items.data?.length ? (
            <Empty>{t.none}</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t.itemTitle}</th>
                    <th className="hm">{t.startDate}</th>
                    <th className="hm">{t.durationDays}</th>
                    <th className="hm">{t.endDate}</th>
                    <th>{t.status}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {items.data.map((i) => (
                    <tr key={i.id}>
                      <td>
                        {i.title}
                        {i.description && <small className="item-extra">{i.description}</small>}
                        {craftName(i.craftsman_id) && (
                          <small className="item-extra">
                            {t.sel.craftLabel}: {craftName(i.craftsman_id)}
                          </small>
                        )}
                        <small className="sub">
                          {fmtDate(i.start_date)} ← {fmtDate(i.end_date)}
                        </small>
                      </td>
                      <td className="hm">{fmtDate(i.start_date)}</td>
                      <td className="hm">{i.duration_days ?? '—'}</td>
                      <td className="hm">{fmtDate(i.end_date)}</td>
                      <td>
                        <span className={`stage ${itemState(i).cls}`}>{itemState(i).label}</span>
                      </td>
                      <td className="row">
                        <button
                          className="btn small"
                          onClick={() =>
                            setDraft({
                              id: i.id,
                              description: i.description ?? '',
                              craftsman_id: i.craftsman_id ?? '',
                              title: i.title,
                              start_date: i.start_date ?? '',
                              duration: i.duration_days ? String(i.duration_days) : '',
                              progress: i.stage ?? String(i.progress),
                            })
                          }
                        >
                          {t.edit}
                        </button>
                        <ConfirmButton
                          onConfirm={async () => {
                            await api.deleteTimelineItem(i.id)
                            items.reload()
                          }}
                        >
                          {t.delete}
                        </ConfirmButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  )
}
