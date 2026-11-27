import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { fmtMoney, t } from '../lib/i18n'
import { Empty, ErrorBox, Loading } from '../components/ui'
import UnitCard, { rankUnits } from '../components/UnitCard'
import { Link } from 'react-router-dom'
import AnnouncementsSection from '../components/Announcements'
import ManagerOverview from './manager/Overview'

export default function Home() {
  const { profile } = useAuth()
  const { data, error, loading } = useAsync(() => api.unitOverview(), [profile?.id])
  if (!profile) return null
  if (profile.role === 'manager')
    return (
      <>
        <ManagerOverview />
        <AnnouncementsSection />
      </>
    )
  if (loading) return <Loading />
  if (error) return <ErrorBox msg={error} />
  const units = data ?? []
  const isMine = (u: { engineers: { id: string }[] | null }) => !!u.engineers?.some((e) => e.id === profile.id)
  if (!units.length)
    return (
      <>
        <Empty>{t.noUnits}</Empty>
        <AnnouncementsSection />
      </>
    )
  if (profile.role === 'accountant') {
    return (
      <>
        <h2>{t.nav.units}</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="hm">{t.unitCode}</th>
                <th>{t.unitName}</th>
                <th className="hm">{t.client}</th>
                <th>{t.deposits}</th>
                <th>{t.expenses}</th>
                <th>{t.balance}</th>
                <th className="hm"></th>
              </tr>
            </thead>
            <tbody>
              {units.map((u) => (
                <tr key={u.id}>
                  <td className="hm" dir="ltr">
                    {u.code}
                  </td>
                  <td>
                    <Link to={`/unit/${u.id}/account`}>{u.name}</Link>
                    <small className="sub">
                      {u.code}
                      {u.client_name ? ` · ${u.client_name}` : ''}
                      {u.stopped && <span className="badge danger">{t.stopBadge}</span>}
                    </small>
                  </td>
                  <td className="hm">{u.client_name}</td>
                  <td>{fmtMoney(u.deposits)}</td>
                  <td>{fmtMoney(u.expenses)}</td>
                  <td>
                    <strong>{fmtMoney(u.balance)}</strong>
                  </td>
                  <td className="hm">{u.stopped && <span className="badge danger">{t.stopBadge}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <AnnouncementsSection />
      </>
    )
  }
  return (
    <>
      <AnnouncementsSection />
      <h2>{t.nav.units}</h2>
      <div className="unit-list">
        {rankUnits(units, profile.id).map((u, i) => (
          <UnitCard
            key={u.id}
            u={u}
            big={i === 0}
            mine={
              (profile.role === 'engineer' || profile.role === 'supervisor' || profile.role === 'tech_engineer') &&
              isMine(u)
            }
          />
        ))}
      </div>
    </>
  )
}
