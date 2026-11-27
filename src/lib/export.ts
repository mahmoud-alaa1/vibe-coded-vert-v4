import { api, EXPORT_TABLES } from './api'

function download(name: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime + ';charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
const stamp = () => new Date().toISOString().slice(0, 10)

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return ''
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const cell = (v: unknown) => {
    if (v == null) return ''
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n')
}

/** One JSON file with every table (a data export, not a restorable backup). Uploaded files (plans, photos, chat images, voice notes) and auth accounts are not included, only file paths. */
export async function exportJson() {
  const data: Record<string, unknown[]> = {}
  for (const t of EXPORT_TABLES) data[t] = await api.exportTable(t)
  download(
    `vert-export-${stamp()}.json`,
    JSON.stringify({ exported_at: new Date().toISOString(), tables: data }, null, 2),
    'application/json',
  )
  return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]))
}

/** One CSV per table (opens in Excel; BOM keeps Arabic text correct). */
export async function exportCsv(table: string) {
  const rows = await api.exportTable(table)
  download(`vert-${table}-${stamp()}.csv`, '\ufeff' + toCsv(rows), 'text/csv')
  return rows.length
}
