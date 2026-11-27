// Turns database/permission errors into a readable Arabic (or English) message.
import { t } from '../i18n'

export function friendlyError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (m.includes('craftsmen_code')) return t.cr.dupCode
  if (m.includes('units_code_unique') || (m.includes('duplicate') && m.includes('code'))) return t.errCode
  if (m.includes('suppliers_code')) return t.sup.dupCode
  if (m.includes('timeline_item_names_name')) return t.sel.dupItem
  if (m.includes('craftsman_trades_name')) return t.cr.dupTrade
  if (m.includes('supplier_categories_name')) return t.sup.dupCat
  if (m.includes('work_items_unit_title_unique')) return t.errItemDup
  if (m.includes('violates foreign key') && m.includes('profiles')) return t.delUserFk
  if (m.includes('financial_stop')) return t.stopBlocked
  if (m.includes('unit_below_limit')) return t.sup.belowLimit
  if (m.toLowerCase().includes('row-level security') || m.includes('permission denied') || m.includes('forbidden'))
    return t.errPerm
  if (m.includes('already') || m.includes('duplicate')) return t.errDup
  return m
}
