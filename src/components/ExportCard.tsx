import { useState } from 'react'
import { EXPORT_TABLES, friendlyError } from '../lib/api'
import { exportCsv, exportJson } from '../lib/export'
import { t } from '../lib/i18n'
import { Card } from './ui'

export default function ExportCard() {
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      setMsg(done)
    } catch (e) {
      setMsg(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title={t.exportTitle}>
      <p className="muted">{t.exportHint}</p>
      <div className="row wrap">
        <button className="btn primary" disabled={busy} onClick={() => run(exportJson, t.exportDone)}>
          {t.exportJson}
        </button>
        <select
          id="csv-table"
          defaultValue=""
          disabled={busy}
          onChange={(e) => {
            const v = e.target.value
            e.target.value = ''
            if (v) run(() => exportCsv(v), t.exportDone)
          }}
        >
          <option value="">{t.exportCsv}</option>
          {EXPORT_TABLES.map((x) => (
            <option key={x} value={x}>
              {t.exportTables[x]}
            </option>
          ))}
        </select>
      </div>
      {msg && (
        <p role="status" className="muted">
          {msg}
        </p>
      )}
    </Card>
  )
}
