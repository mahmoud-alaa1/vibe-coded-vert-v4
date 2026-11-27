import { useEffect } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { t } from '../lib/i18n'
import { Empty, ErrorBox, Field, Loading } from '../components/ui'
import ReportsTab from './unit/ReportsTab'

// Engineer's reports page: pick one of his units, then see its reports and add a new one.
export default function EngineerReports() {
  const { unitId } = useParams()
  const nav = useNavigate()
  const { profile } = useAuth()
  const all = useAsync(() => api.unitOverview(), [])
  const units = {
    ...all,
    data:
      profile?.role === 'supervisor'
        ? all.data
        : (all.data?.filter((u) => u.engineers?.some((e) => e.id === profile?.id)) ?? null),
  } // a supervisor only sees his own units to begin with
  const first = units.data?.[0]?.id
  useEffect(() => {
    if (!unitId && first) nav(`/reports/${first}`, { replace: true })
  }, [unitId, first, nav])
  if (units.loading) return <Loading />
  if (!units.data?.length) return <Empty>{t.noUnits}</Empty>
  const unit = units.data.find((u) => u.id === unitId)
  return (
    <>
      <h2>{t.tabs.reports}</h2>
      <Field label={t.selectUnit}>
        <select value={unitId ?? ''} onChange={(e) => nav(`/reports/${e.target.value}`)}>
          {units.data.map((u) => (
            <option key={u.id} value={u.id}>
              [{u.code}] {u.name}
            </option>
          ))}
        </select>
      </Field>
      <ErrorBox msg={units.error} />
      {unit && <ReportsTab key={unit.id} unitId={unit.id} stopped={unit.stopped} onChange={units.reload} />}
    </>
  )
}
