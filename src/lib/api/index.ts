// All database / storage / RPC calls. Pages call `api.xxx()` and never use supabase directly.
// Each area lives in its own file; they are merged into one `api` object so every caller stays the same.
import { announcementsApi } from './announcements'
import { catalogsApi } from './catalogs'
import { chatApi } from './chat'
import { craftsmenApi } from './craftsmen'
import { exportsApi, EXPORT_TABLES } from './exports'
import { financeApi } from './finance'
import { peopleApi } from './people'
import { reportsApi } from './reports'
import { suppliersApi } from './suppliers'
import { unitsApi } from './units'

export { EXPORT_TABLES }
export { friendlyError } from './friendlyError'

export const api = {
  ...announcementsApi,
  ...catalogsApi,
  ...chatApi,
  ...craftsmenApi,
  ...exportsApi,
  ...financeApi,
  ...peopleApi,
  ...reportsApi,
  ...suppliersApi,
  ...unitsApi,
}
