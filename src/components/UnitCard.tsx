import { Link } from 'react-router-dom'
import type { UnitOverview } from '../lib/types'
import { fmtMoney, t } from '../lib/i18n'
import { Progress } from './ui'
import { UnitPhoto, usePhotos } from './Avatar'

/** Importance order on the home page: financially frozen first, then my own units, then units in progress (closest to done first), finished last. */
export function rankUnits(units: UnitOverview[], myId?: string): UnitOverview[] {
  const mine = (u: UnitOverview) => !!myId && !!u.engineers?.some((e) => e.id === myId)
  const group = (u: UnitOverview) => (u.stopped ? 0 : u.progress >= 100 ? 3 : mine(u) ? 1 : 2)
  return [...units].sort(
    (a, b) => group(a) - group(b) || (group(a) === 3 ? 0 : b.progress - a.progress) || a.code.localeCompare(b.code),
  )
}

/** Wide unit card: photo on top; under it the name and the smaller address; on the side the status, project manager, available balance and progress. */
export default function UnitCard({ u, mine = false, big = false }: { u: UnitOverview; mine?: boolean; big?: boolean }) {
  const photos = usePhotos()
  const pms = (u.engineers ?? []).filter((e) => e.role === 'engineer' || e.role === undefined)
  return (
    <Link
      to={`/unit/${u.id}`}
      className={'card unit-card wide' + (big ? ' big' : '') + (u.stopped ? ' frozen' : '')}
      data-testid="unit-card"
    >
      <div className="uc-photo">
        {photos.units[u.id] ? (
          <UnitPhoto unitId={u.id} className="uc-img" />
        ) : (
          <div className="uc-ph" aria-hidden="true">
            🏠
          </div>
        )}
        {mine && <span className="badge active uc-mine">{t.myUnit}</span>}
      </div>
      <div className="uc-head">
        <div className="uc-name">
          <h3>{u.name}</h3>
          <span className="code-chip" dir="ltr">
            {u.code}
          </span>
        </div>
        <span className={'badge ' + (u.stopped ? 'danger' : u.progress >= 100 ? 'done' : 'active')}>
          {u.stopped ? t.hcFrozen : u.progress >= 100 ? t.hcDone : t.hcActive}
        </span>
      </div>
      <p className="uc-addr">{u.address}</p>
      <dl className="uc-meta">
        <div>
          <dt>{t.hcPm}</dt>
          <dd>{pms.length ? pms.map((e) => e.name).join(t.sep) : <span className="muted">{t.hcNoPm}</span>}</dd>
        </div>
        {u.balance != null && (
          <div>
            <dt>{t.hcAvail}</dt>
            <dd className={u.stopped ? 'stat-danger' : ''}>
              <strong>{fmtMoney(u.balance)}</strong>
            </dd>
          </div>
        )}
      </dl>
      <div className="uc-prog">
        <span className="uc-prog-label">{t.hcProgress}</span>
        <Progress value={u.progress} />
      </div>
    </Link>
  )
}
