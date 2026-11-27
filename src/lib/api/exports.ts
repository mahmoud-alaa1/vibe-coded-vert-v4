// Manager data export (read-only, every row of a table).
import { supabase } from '../supabase'
import { ok } from './util'

export const EXPORT_TABLES = [
  'units',
  'profiles',
  'unit_engineers',
  'work_items',
  'ledger',
  'timeline_items',
  'plans',
  'renders',
  'reports',
  'report_reactions',
  'report_comments',
  'media_reactions',
  'media_comments',
  'support_messages',
  'chat_messages',
  'chat_reads',
  'payment_settings',
  'deposit_requests',
  'purchase_requests',
  'suppliers',
  'supplier_invoices',
  'supplier_categories',
  'supplier_payments',
  'invoice_register',
  'craftsmen',
  'craftsman_units',
] as const
const EXPORT_ORDER: Record<string, string[]> = {
  unit_engineers: ['unit_id', 'engineer_id'],
  craftsman_units: ['craftsman_id', 'unit_id'],
  report_reactions: ['report_id', 'user_id'],
  chat_reads: ['user_id'],
  payment_settings: ['method'],
}

export const exportsApi = {
  /** Read-only: every row of a table (paged, 1000 at a time). Used by the manager export. */
  async exportTable(table: string): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = []
    for (let from = 0; ; from += 1000) {
      let q = supabase.from(table).select('*')
      for (const k of EXPORT_ORDER[table] ?? ['id']) q = q.order(k, { ascending: true })
      const rows = ok(await q.range(from, from + 999)) as Record<string, unknown>[]
      out.push(...rows)
      if (rows.length < 1000) break
    }
    return out
  },
}
