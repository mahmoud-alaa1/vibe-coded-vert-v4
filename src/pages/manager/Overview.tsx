import UnitCard, { rankUnits } from '../../components/UnitCard'
import { api } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { fmtNum, t } from '../../lib/i18n'
import { useState } from 'react'
import { matchUnit } from '../../lib/search'
import ExportCard from '../../components/ExportCard'
import { ErrorBox, Loading } from '../../components/ui'

export default function ManagerOverview() {
  const [q, setQ] = useState('')
  const { data, error, loading } = useAsync(async () => {
    const [units, people] = await Promise.all([
      api.unitOverview(),
      api.people(['client', 'engineer', 'tech_engineer', 'supervisor', 'accountant', 'manager']),
    ])
    return { units, people }
  }, [])
  if (loading) return <Loading />
  if (error || !data) return <ErrorBox msg={error} />
  const { units, people } = data
  const stat = (label: string, v: number, danger = false) => (
    <div className={`stat-card ${danger && v > 0 ? 'stat-danger' : ''}`}>
      <small>{label}</small>
      <strong>{fmtNum(v)}</strong>
    </div>
  )
  return (
    <>
      <h2>{t.managerOverview}</h2>
      <div className="stat-row">
        {stat(t.unitsCount, units.length)}
        {stat(t.clientsCount, people.filter((p) => p.role === 'client').length)}
        {stat(t.staffCount, people.filter((p) => p.role !== 'client' && p.role !== 'manager').length)}
        {stat(t.stoppedCount, units.filter((u) => u.stopped).length, true)}
      </div>
      <input className="search" type="search" placeholder={t.search} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="unit-list">
        {rankUnits(units.filter((u) => matchUnit(u, q))).map((u, i) => (
          <UnitCard key={u.id} u={u} big={i === 0} />
        ))}
      </div>
      <ExportCard />
    </>
  )
}
