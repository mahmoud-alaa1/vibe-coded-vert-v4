import { Avatar, PhotoPicker, refreshPhotos } from '../../components/Avatar'
import { AVATAR_PX } from '../../lib/media'
import { useState, type FormEvent } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { api, friendlyError } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { t } from '../../lib/i18n'
import type { Profile, Role, UnitOverview } from '../../lib/types'
import { Card, ErrorBox, Field, Loading } from '../../components/ui'

/** Team order: manager, project managers, technical-office engineers, accountants, supervisors. */
const ORDER: Record<string, number> = { manager: 0, engineer: 1, tech_engineer: 2, accountant: 3, supervisor: 4 }
const cnt = (label: string, v: number, danger = false) => (
  <div className={`stat-card ${danger && v > 0 ? 'stat-danger' : ''}`}>
    <small>{label}</small>
    <strong>{v.toLocaleString('ar-EG')}</strong>
  </div>
)

/** One page for both "clients" and "staff" (engineers + accountant): same fields, different roles. */
export default function People({ kind }: { kind: 'clients' | 'staff' }) {
  const { profile: me } = useAuth()
  const roles: Role[] =
    kind === 'clients' ? ['client'] : ['engineer', 'tech_engineer', 'supervisor', 'accountant', 'manager']
  const { data, error, loading, reload } = useAsync(async () => {
    const [people, units] = await Promise.all([api.people(roles), api.unitOverview()])
    return { people, units }
  }, [kind])
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)

  const [f, setF] = useState({
    email: '',
    full_name: '',
    phone: '',
    password: '',
    role: (kind === 'clients' ? 'client' : 'engineer') as Role,
  })
  const create = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    setMsg(null)
    try {
      await api.createUser({ ...f, email: f.email.trim().toLowerCase() })
      setMsg(`${t.accountCreated} · ${t.tempPassword}: ${f.password}`)
      setAdding(false)
      setF({ ...f, email: '', full_name: '', phone: '', password: '' })
      reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  if (loading) return <Loading />
  return (
    <>
      {data && (
        <div className="stat-row people-counts">
          {kind === 'clients' ? (
            (() => {
              const by = (id: string) => data.units.filter((u) => u.client_id === id)
              const cl = data.people.map((p) => by(p.id)).filter((l) => l.length)
              const stopped = cl.filter((l) => l.some((u) => u.stopped)).length
              const fin = (u: { status: string; progress: number }) => u.status === 'done' || u.progress >= 100
              const done = cl.filter((l) => l.every(fin)).length
              const active = cl.filter((l) => !l.some((u) => u.stopped) && !l.every(fin)).length
              return (
                <>
                  {cnt(t.cliTotal, data.people.length)}
                  {cnt(t.cliActive, active)}
                  {cnt(t.cliStopped, stopped, true)}
                  {cnt(t.cliDone, done)}
                </>
              )
            })()
          ) : (
            <>
              {cnt(t.cntManagers, data.people.filter((p) => p.role === 'manager').length)}
              {cnt(t.cntPms, data.people.filter((p) => p.role === 'engineer').length)}
              {cnt(t.cntTech, data.people.filter((p) => p.role === 'tech_engineer').length)}
              {cnt(t.cntSups, data.people.filter((p) => p.role === 'supervisor').length)}
            </>
          )}
        </div>
      )}
      <div className="row between">
        <h2>{kind === 'clients' ? t.nav.clients : t.nav.staff}</h2>
        <button className="btn primary" onClick={() => setAdding(!adding)}>
          {kind === 'clients' ? t.addClient : t.addStaff}
        </button>
      </div>
      <ErrorBox msg={error || err} />
      {msg && <div className="alert ok">{msg}</div>}
      {adding && (
        <Card>
          <form onSubmit={create} className="form-grid">
            <Field label={t.fullName}>
              <input required value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} />
            </Field>
            <Field label={t.email}>
              <input
                type="email"
                required
                value={f.email}
                onChange={(e) => setF({ ...f, email: e.target.value })}
                dir="ltr"
              />
            </Field>
            <Field label={t.phone}>
              <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} dir="ltr" />
            </Field>
            {kind === 'staff' && (
              <Field label={t.role}>
                <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
                  <option value="engineer">{t.roles.engineer}</option>
                  <option value="tech_engineer">{t.roles.tech_engineer}</option>
                  <option value="supervisor">{t.roles.supervisor}</option>
                  <option value="accountant">{t.roles.accountant}</option>
                  <option value="manager">{t.roles.manager}</option>
                </select>
              </Field>
            )}
            <Field label={t.tempPassword}>
              <input
                type="text"
                minLength={8}
                required
                value={f.password}
                onChange={(e) => setF({ ...f, password: e.target.value })}
                dir="ltr"
                autoComplete="off"
              />
            </Field>
            <div className="form-actions">
              <button className="btn primary">{t.add}</button>
            </div>
          </form>
        </Card>
      )}
      <div className="grid">
        {(kind === 'staff'
          ? [...(data?.people ?? [])].sort(
              (a, b) => (ORDER[a.role] ?? 9) - (ORDER[b.role] ?? 9) || a.full_name.localeCompare(b.full_name, 'ar'),
            )
          : data?.people
        )?.map((p) =>
          editing === p.id ? (
            <EditPerson
              key={p.id}
              p={p}
              isSelf={p.id === me?.id}
              onDone={() => {
                setEditing(null)
                reload()
              }}
            />
          ) : (
            <PersonCard
              key={p.id}
              p={p}
              units={data!.units}
              kind={kind}
              onEdit={() => setEditing(p.id)}
              reload={reload}
            />
          ),
        )}
      </div>
    </>
  )
}

function PersonCard({
  p,
  units,
  kind,
  onEdit,
  reload,
}: {
  p: Profile
  units: UnitOverview[]
  kind: string
  onEdit: () => void
  reload: () => void
}) {
  const mine = units.filter((u) =>
    kind === 'clients' ? u.client_id === p.id : u.engineers?.some((e) => e.id === p.id),
  )
  const [link, setLink] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const free = units.filter((u) => u.client_id !== p.id)
  return (
    <Card
      title={
        <>
          <Avatar name={p.full_name} size={36} path={p.avatar_path ?? null} /> {p.full_name}{' '}
          {!p.active && <span className="badge danger">{t.disabled}</span>}
        </>
      }
      actions={
        <button className="btn small" onClick={onEdit}>
          {t.edit}
        </button>
      }
    >
      <p dir="ltr" className="muted">
        {p.email}
      </p>
      {p.phone && (
        <p dir="ltr" className="muted">
          {p.phone}
        </p>
      )}
      <p>
        <span className="badge">{t.roles[p.role]}</span>
      </p>
      <h4>{kind === 'clients' ? t.linkedUnits : t.nav.units}</h4>
      {mine.length ? (
        <ul>
          {mine.map((u) => (
            <li key={u.id}>
              {u.name}
              {kind === 'clients' && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="btn small danger unlink"
                    onClick={async () => {
                      if (!confirm(t.unlinkConfirm)) return
                      try {
                        await api.linkUnitToClient(u.id, null)
                        reload()
                      } catch (x) {
                        setErr(friendlyError(x))
                      }
                    }}
                  >
                    {t.unlinkUnit}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t.none}</p>
      )}
      {kind === 'clients' && (
        <div className="row">
          <select value={link} onChange={(e) => setLink(e.target.value)}>
            <option value="">{t.linkUnit}</option>
            {free.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
                {u.client_name ? ` (${u.client_name})` : ''}
              </option>
            ))}
          </select>
          <button
            className="btn small"
            disabled={!link}
            onClick={async () => {
              try {
                await api.linkUnitToClient(link, p.id)
                setLink('')
                reload()
              } catch (x) {
                setErr(friendlyError(x))
              }
            }}
          >
            {t.add}
          </button>
        </div>
      )}
      <ErrorBox msg={err} />
    </Card>
  )
}

function EditPerson({ p, isSelf, onDone }: { p: Profile; isSelf: boolean; onDone: () => void }) {
  const [v, setV] = useState(p)
  const [pw, setPw] = useState('')
  const [shown, setShown] = useState<string | null>(null)
  const [mail, setMail] = useState(p.email)
  const [err, setErr] = useState<string | null>(null)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    try {
      await api.managerUpdateProfile(v)
      const nm = mail.trim().toLowerCase()
      if (nm !== p.email.toLowerCase()) await api.updateUserEmail(p.id, nm)
      if (pw) {
        if (pw.length < 8) throw new Error(t.pwMin)
        await api.resetUserPassword(p.id, pw)
        setShown(pw)
        return
      }
      onDone()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  if (shown)
    return (
      <Card title={p.email}>
        <p>{t.pwShownOnce}</p>
        <p>
          <strong className="pw-shown" dir="ltr">
            {shown}
          </strong>
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(shown)}>
            {t.pwCopy}
          </button>
          <button type="button" className="btn primary pw-done" onClick={onDone}>
            {t.pwClose}
          </button>
        </div>
      </Card>
    )
  return (
    <Card title={p.email}>
      <PhotoPicker
        current={p.avatar_path ?? null}
        max={AVATAR_PX}
        label={t.addProfilePhoto}
        preview={<Avatar name={p.full_name} size={64} path={p.avatar_path ?? null} />}
        onUpload={async (b) => {
          await api.setAvatar(p.id, b, p.avatar_path ?? null)
          refreshPhotos()
          onDone()
        }}
        onRemove={async () => {
          await api.setAvatar(p.id, null, p.avatar_path ?? null)
          refreshPhotos()
          onDone()
        }}
      />
      <form onSubmit={save} className="stack">
        <Field label={t.fullName}>
          <input required value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} />
        </Field>
        <Field label={t.email}>
          <input type="email" required value={mail} onChange={(e) => setMail(e.target.value)} dir="ltr" />
        </Field>
        <Field label={t.phone}>
          <input value={v.phone ?? ''} onChange={(e) => setV({ ...v, phone: e.target.value || null })} dir="ltr" />
        </Field>
        {p.role !== 'client' && (
          <Field label={t.role}>
            <select disabled={isSelf} value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as Role })}>
              <option value="engineer">{t.roles.engineer}</option>
              <option value="tech_engineer">{t.roles.tech_engineer}</option>
              <option value="supervisor">{t.roles.supervisor}</option>
              <option value="accountant">{t.roles.accountant}</option>
              <option value="manager">{t.roles.manager}</option>
            </select>
          </Field>
        )}
        <label className="check">
          <input
            type="checkbox"
            disabled={isSelf}
            checked={v.active}
            onChange={(e) => setV({ ...v, active: e.target.checked })}
          />{' '}
          {t.active}
        </label>
        <Field label={t.resetPassword}>
          <input
            type="text"
            autoComplete="off"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            dir="ltr"
            placeholder="••••••••"
          />
          <small className="muted">{t.pwUnavailable}</small>
        </Field>
        <ErrorBox msg={err} />
        <div className="row">
          <button className="btn primary">{t.save}</button>
          <button type="button" className="btn" onClick={onDone}>
            {t.cancel}
          </button>
          {!isSelf && p.role !== 'client' && (
            <button
              type="button"
              className="btn danger del-user"
              onClick={async () => {
                if (!confirm(t.delUserConfirm.replace('%s', p.full_name))) return
                try {
                  await api.deleteUser(p.id)
                  onDone()
                } catch (x) {
                  setErr(friendlyError(x))
                }
              }}
            >
              {t.delUser}
            </button>
          )}
        </div>
      </form>
    </Card>
  )
}
