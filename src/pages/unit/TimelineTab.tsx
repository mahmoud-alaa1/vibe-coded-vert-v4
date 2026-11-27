import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { fmtDate, itemState, t } from '../../lib/i18n'
import type { Role } from '../../lib/types'
import Gantt from '../../components/Gantt'
import { Empty, ErrorBox, Loading, Progress } from '../../components/ui'

export default function TimelineTab({
  unitId,
  role,
  readOnly = false,
}: {
  unitId: string
  role: Role
  readOnly?: boolean
}) {
  const { data, error, loading } = useAsync(() => api.timeline(unitId), [unitId])
  if (loading) return <Loading />
  return (
    <>
      <ErrorBox msg={error} />
      {!readOnly && (role === 'manager' || role === 'engineer') && (
        <p>
          <Link className="btn small" to={`${role === 'manager' ? '/manager/timeline' : '/timeline'}/${unitId}`}>
            {t.edit}
          </Link>
        </p>
      )}
      {!data?.length && <Empty>{t.none}</Empty>}
      {!!data?.length && (
        <>
          <h3>{t.ganttTitle}</h3>
          <Gantt items={data} />
        </>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t.itemTitle}</th>
              <th className="hm">{t.startDate}</th>
              <th className="hm">{t.durationDays}</th>
              <th className="hm">{t.endDate}</th>
              <th>{t.status}</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((i) => (
              <tr key={i.id}>
                <td>
                  {i.title}
                  {i.description && <small className="item-extra">{i.description}</small>}
                  <small className="sub">
                    {fmtDate(i.start_date)} ← {fmtDate(i.end_date)}
                  </small>
                </td>
                <td className="hm">{fmtDate(i.start_date)}</td>
                <td className="hm">{i.duration_days ?? '—'}</td>
                <td className="hm">{fmtDate(i.end_date)}</td>
                <td>
                  <span className={`stage ${itemState(i).cls}`}>{itemState(i).label}</span>
                  {!i.stage && i.progress > 0 && <Progress value={i.progress} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
