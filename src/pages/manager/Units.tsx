import { PhotoPicker, UnitPhoto, refreshPhotos, usePhotos } from '../../components/Avatar'
import { UNIT_PHOTO_PX } from '../../lib/media'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, friendlyError } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { fmtMoney, t } from '../../lib/i18n'
import type { Profile, UnitOverview } from '../../lib/types'
import { matchUnit } from '../../lib/search'
import { Card, ErrorBox, Field, Loading } from '../../components/ui'

interface Draft {
  id?: string
  code: string
  name: string
  address: string
  client_id: string
  safety_limit: string
  status: string
  engineers: string[]
}
const blank: Draft = {
  code: '',
  name: '',
  address: '',
  client_id: '',
  safety_limit: '0',
  status: 'active',
  engineers: [],
}

export default function Units() {
  const { data, error, loading, reload } = useAsync(async () => {
    const [units, clients, engineers] = await Promise.all([
      api.unitOverview(),
      api.people(['client']),
      api.people(['engineer', 'tech_engineer', 'supervisor']),
    ])
    return { units, clients, engineers }
  }, [])
  const photos = usePhotos()
  const [q, setQ] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const edit = (u: UnitOverview) =>
    setDraft({
      id: u.id,
      code: u.code,
      name: u.name,
      address: u.address ?? '',
      client_id: u.client_id ?? '',
      safety_limit: String(u.safety_limit ?? 0),
      status: u.status,
      engineers: u.engineers?.map((e) => e.id) ?? [],
    })
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft) return
    setErr(null)
    try {
      const id = await api.saveUnit({
        id: draft.id,
        code: draft.code.trim(),
        name: draft.name,
        address: draft.address || null,
        client_id: draft.client_id || null,
        safety_limit: Number(draft.safety_limit) || 0,
        status: draft.status,
      })
      await api.setEngineers(id!, draft.engineers)
      setDraft(null)
      reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  if (loading) return <Loading />
  return (
    <>
      <div className="row between">
        <h2>{t.nav.units}</h2>
        <button className="btn primary" onClick={() => setDraft({ ...blank })}>
          {t.addUnit}
        </button>
      </div>
      <ErrorBox msg={error || err} />
      {draft && (
        <Card title={draft.id ? t.edit : t.addUnit}>
          <form onSubmit={save} className="form-grid">
            <Field label={t.unitCode}>
              <input
                required
                dir="ltr"
                value={draft.code}
                onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                placeholder="A-101"
              />
            </Field>
            <Field label={t.unitName}>
              <input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field label={t.address}>
              <input value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} />
            </Field>
            <Field label={t.client}>
              <select value={draft.client_id} onChange={(e) => setDraft({ ...draft, client_id: e.target.value })}>
                <option value="">{t.noClient}</option>
                {data?.clients.map((c: Profile) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t.safetyLimit}>
              <input
                type="number"
                min="0"
                step="any"
                value={draft.safety_limit}
                onChange={(e) => setDraft({ ...draft, safety_limit: e.target.value })}
                dir="ltr"
              />
            </Field>
            <Field label={t.status}>
              <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                {Object.entries(t.unitStatus).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            {draft.id && (
              <div className="field wide">
                <PhotoPicker
                  round={false}
                  current={photos.units[draft.id] ?? null}
                  max={UNIT_PHOTO_PX}
                  label={t.addUnitPhoto}
                  preview={<UnitPhoto unitId={draft.id} className="unit-photo thumb" />}
                  onUpload={async (b) => {
                    await api.setUnitPhoto(draft.id!, b, photos.units[draft.id!] ?? null)
                    refreshPhotos()
                    reload()
                  }}
                  onRemove={async () => {
                    await api.setUnitPhoto(draft.id!, null, photos.units[draft.id!] ?? null)
                    refreshPhotos()
                    reload()
                  }}
                />
              </div>
            )}
            <fieldset className="field wide">
              <legend>{t.assignEngineers}</legend>
              {data?.engineers.map((en) => (
                <label key={en.id} className="check">
                  <input
                    type="checkbox"
                    checked={draft.engineers.includes(en.id)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        engineers: e.target.checked
                          ? [...draft.engineers, en.id]
                          : draft.engineers.filter((x) => x !== en.id),
                      })
                    }
                  />{' '}
                  {en.full_name}
                </label>
              ))}
            </fieldset>
            <div className="form-actions row">
              <button className="btn primary">{t.save}</button>
              <button type="button" className="btn" onClick={() => setDraft(null)}>
                {t.cancel}
              </button>
            </div>
          </form>
        </Card>
      )}
      <input className="search" type="search" placeholder={t.search} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="hm">{t.unitCode}</th>
              <th>{t.unitName}</th>
              <th className="hm">{t.client}</th>
              <th className="hm">{t.engineers}</th>
              <th className="hm">{t.safetyLimit}</th>
              <th>{t.balance}</th>
              <th className="hm">{t.status}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data?.units
              .filter((u) => matchUnit(u, q))
              .map((u) => (
                <tr key={u.id}>
                  <td className="hm" dir="ltr">
                    {u.code}
                  </td>
                  <td>
                    <UnitPhoto unitId={u.id} className="unit-photo row-thumb" />
                    <Link to={`/unit/${u.id}`}>{u.name}</Link>
                    <small className="sub">
                      {u.code} · {u.client_name ?? '—'} · {t.unitStatus[u.status]}
                    </small>
                  </td>
                  <td className="hm">{u.client_name ?? '—'}</td>
                  <td className="hm">{u.engineers?.map((e) => e.name).join(t.sep) || '—'}</td>
                  <td className="hm">{fmtMoney(u.safety_limit)}</td>
                  <td>
                    <span className="nowrap">
                      {fmtMoney(u.balance)} {u.stopped && <span className="badge danger">{t.stopBadge}</span>}
                    </span>
                  </td>
                  <td className="hm">{t.unitStatus[u.status]}</td>
                  <td className="row">
                    <button className="btn small" onClick={() => edit(u)}>
                      {t.edit}
                    </button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
