import type { UnitOverview } from './types'

/** Case-insensitive match on unit code, name, address or client name. */
export function matchUnit(u: UnitOverview, q: string): boolean {
  const s = q.trim().toLowerCase()
  if (!s) return true
  return [u.code, u.name, u.address, u.client_name].some((v) => (v ?? '').toLowerCase().includes(s))
}
