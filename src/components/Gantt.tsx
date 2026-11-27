import { fmtNum, lang, t } from '../lib/i18n'
import type { TimelineItem } from '../lib/types'

const DAY = 86400000
const utc = (s: string) => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
const todayCairo = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date())
const MONTHS_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
]
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Horizontal Gantt chart: days along the bottom axis (from the first start date), one row per timeline item. */
export default function Gantt({ items }: { items: TimelineItem[] }) {
  const rows = items
    .filter((i) => i.start_date)
    .map((i) => ({ ...i, s: utc(i.start_date!), e: utc(i.end_date || i.start_date!) }))
  if (!rows.length) return null
  const first = Math.min(...rows.map((r) => r.s))
  const last = Math.max(...rows.map((r) => r.e), utc(todayCairo()))
  const n = Math.max(14, Math.round((last - first) / DAY) + 1)
  const days = Array.from({ length: n }, (_, k) => new Date(first + k * DAY))
  const today = Math.round((utc(todayCairo()) - first) / DAY)
  const months = lang === 'en' ? MONTHS_EN : MONTHS_AR
  // Phones: the chart keeps full-size days and scrolls sideways (the item names stay pinned on the left).
  const fit = false
  const step = 1
  const cols = `repeat(${n}, 34px)`
  return (
    <div className={'gantt-wrap' + (fit ? ' fit' : '')} dir="ltr" aria-label={t.ganttTitle}>
      <div className="gantt" style={{ ['--n' as string]: n }}>
        {rows.map((r) => {
          const a = Math.round((r.s - first) / DAY),
            b = Math.round((r.e - first) / DAY)
          return (
            <div className="g-row" key={r.id}>
              <div className="g-name" dir="auto" title={r.title}>
                {r.title}
              </div>
              <div className="g-track" style={{ gridTemplateColumns: cols }}>
                {days.map((d, k) => (
                  <div
                    key={k}
                    className={'g-cell' + (d.getUTCDay() === 5 ? ' off' : '')}
                    style={{ gridColumn: k + 1, gridRow: 1 }}
                  />
                ))}
                <div
                  className={`g-bar ${r.status}`}
                  style={{ gridColumn: `${a + 1} / ${b + 2}`, gridRow: 1 }}
                  title={`${r.title}: ${r.stage ? t.stages[r.stage] : r.progress + '%'}`}
                >
                  <span className="g-fill" style={{ width: `${Math.min(100, Math.max(0, r.progress))}%` }} />
                  <span className="g-pct">{r.stage ? t.stages[r.stage] : fmtNum(r.progress) + '%'}</span>
                </div>
                {today >= 0 && today < n && <div className="g-today" style={{ gridColumn: today + 1, gridRow: 1 }} />}
              </div>
            </div>
          )
        })}
        <div className="g-row g-axis">
          <div className="g-name" />
          <div className="g-track" style={{ gridTemplateColumns: cols }}>
            {days.map((d, k) => (
              <div key={k} className={'g-day' + (d.getUTCDay() === 5 ? ' off' : '')}>
                <small>
                  {(k === 0 || d.getUTCDate() === 1) && (k % step === 0 || step === 1) ? months[d.getUTCMonth()] : ''}
                </small>
                <b>{k % step === 0 ? fmtNum(d.getUTCDate()) : ''}</b>
              </div>
            ))}
          </div>
        </div>
      </div>
      <p className="muted g-legend">
        <span className="g-sw off" /> {t.ganttFriday} · <span className="g-sw today" /> {t.ganttToday}
      </p>
    </div>
  )
}
