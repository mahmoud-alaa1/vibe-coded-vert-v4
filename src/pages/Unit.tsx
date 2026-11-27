import { PhotoPicker, UnitPhoto, refreshPhotos, usePhotos } from '../components/Avatar'
import { UNIT_PHOTO_PX } from '../lib/media'
import { Link, NavLink, Navigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { fmtMoney, t } from '../lib/i18n'
import { Empty, ErrorBox, Loading, Progress } from '../components/ui'
import PlansTab from './unit/PlansTab'
import TimelineTab from './unit/TimelineTab'
import AccountTab from './unit/AccountTab'
import ReportsTab from './unit/ReportsTab'
import RendersTab from './unit/RendersTab'

type Tab = 'plans' | 'timeline' | 'account' | 'reports' | 'renders'

export default function Unit() {
  const { id = '', tab } = useParams()
  const { profile } = useAuth()
  const { data, error, loading, reload } = useAsync(() => api.unitOverview(id), [id])
  const paused = useAsync(() => api.unitPaused(id), [id])
  const photos = usePhotos()
  if (!profile) return null
  if (loading) return <Loading />
  if (error) return <ErrorBox msg={error} />
  const u = data?.[0]
  if (!u) return <Empty>{t.unavailable}</Empty>

  // An engineer sees every unit but may act only on his own (the database enforces it too).
  const readOnly =
    (profile.role === 'engineer' || profile.role === 'tech_engineer' || profile.role === 'supervisor') &&
    !u.engineers?.some((e) => e.id === profile.id)
  const pausedQ = paused.data === true
  const canSetPhoto = profile.role === 'manager' || (profile.role === 'engineer' && !readOnly)
  const canSeeFinance = u.balance != null
  // Technical-office engineer: plans, 3D and the account (read-only). Supervisor: daily reports and the account (read-only). Everyone else: all the tabs the data allows.
  const allowed: Tab[] =
    profile.role === 'tech_engineer'
      ? ['plans', 'renders', 'account']
      : profile.role === 'supervisor'
        ? ['reports', 'account']
        : ['plans', 'timeline', 'account', 'reports', 'renders']
  const tabs: Tab[] = allowed.filter((x) => x !== 'account' || canSeeFinance)
  const current = (tabs.includes(tab as Tab) ? tab : tabs[0]) as Tab
  if (!tab) return <Navigate to={`/unit/${id}/${current}`} replace />

  return (
    <>
      {profile.role !== 'client' && (
        <Link to="/" className="muted">
          ← {t.back}
        </Link>
      )}
      <section className="card unit-head">
        <UnitPhoto unitId={u.id} className="unit-photo head" />
        {canSetPhoto && (
          <PhotoPicker
            round={false}
            current={photos.units[u.id] ?? null}
            max={UNIT_PHOTO_PX}
            label={t.addUnitPhoto}
            preview={null}
            onUpload={async (b) => {
              await api.setUnitPhoto(u.id, b, photos.units[u.id] ?? null)
              refreshPhotos()
            }}
            onRemove={async () => {
              await api.setUnitPhoto(u.id, null, photos.units[u.id] ?? null)
              refreshPhotos()
            }}
          />
        )}
        <div className="row between wrap">
          <div>
            <h2>
              {u.name}{' '}
              <span className="code-chip" dir="ltr">
                {u.code}
              </span>
            </h2>
            <p className="muted">{u.address}</p>
            {u.client_name && profile.role !== 'client' && (
              <p>
                {t.client}: <strong>{u.client_name}</strong>
              </p>
            )}
            {profile.role === 'manager' && u.engineers && u.engineers.length > 0 && (
              <p>
                {t.engineers}: {u.engineers.map((e) => e.name).join(t.sep)}
              </p>
            )}
          </div>
          <div className="stats">
            <div>
              <small>{t.progress}</small>
              <Progress value={u.progress} />
            </div>
            {canSeeFinance && (
              <>
                <div>
                  <small>{t.deposits}</small>
                  <strong>{fmtMoney(u.deposits)}</strong>
                </div>
                <div>
                  <small>{t.expenses}</small>
                  <strong>{fmtMoney(u.expenses)}</strong>
                </div>
                <div className={u.stopped ? 'stat-danger' : 'stat-ok'}>
                  <small>{t.balance}</small>
                  <strong>{fmtMoney(u.balance)}</strong>
                </div>
              </>
            )}
          </div>
        </div>
        {pausedQ && (
          <div className="alert warn" role="status">
            ⏸ {t.nx.pausedBanner}
          </div>
        )}
        {readOnly && <div className="alert warn">{t.viewOnlyUnit}</div>}
        {u.stopped && (
          <div className="alert danger" role="alert">
            {canSeeFinance ? t.stopClient : t.stopEngineer}
          </div>
        )}
      </section>

      <nav className="tabs" aria-label="unit sections">
        {tabs.map((x) => (
          <NavLink key={x} to={`/unit/${id}/${x}`} className={({ isActive }) => (isActive ? 'active' : '')}>
            {t.tabs[x]}
          </NavLink>
        ))}
      </nav>

      {current === 'plans' && <PlansTab unitId={id} role={profile.role} readOnly={readOnly} />}
      {current === 'timeline' && <TimelineTab unitId={id} role={profile.role} readOnly={readOnly} />}
      {current === 'account' && canSeeFinance && <AccountTab unitId={id} role={profile.role} onChange={reload} />}
      {current === 'reports' && <ReportsTab unitId={id} stopped={u.stopped} onChange={reload} readOnly={readOnly} />}
      {current === 'renders' && <RendersTab unitId={id} role={profile.role} readOnly={readOnly} />}
    </>
  )
}
