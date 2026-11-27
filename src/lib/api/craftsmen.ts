// Craftsmen and their unit assignments.
import { supabase } from '../supabase'
import type { Craftsman, CraftsmanUnit } from '../types'
import { ok } from './util'

export const craftsmenApi = {
  async craftsmen(): Promise<Craftsman[]> {
    return ok(await supabase.from('craftsmen').select('*').order('code'))
  },
  /** Assignments the caller may see (the manager sees all; an engineer only those on his own units). */
  async craftsmanUnits(): Promise<CraftsmanUnit[]> {
    return ok(await supabase.from('craftsman_units').select('craftsman_id,unit_id'))
  },
  /** Real number of units per craftsman. */
  async craftsmanCounts(): Promise<Record<string, number>> {
    const r = ok(await supabase.rpc('craftsmen_unit_counts')) as { craftsman_id: string; units: number }[]
    return Object.fromEntries(r.map((x) => [x.craftsman_id, Number(x.units)]))
  },
  async saveCraftsman(c: {
    id?: string | null
    code: string
    name: string
    phone: string
    trade: string
    active: boolean
  }) {
    ok(
      await supabase.rpc('manager_save_craftsman', {
        p_id: c.id ?? null,
        p_code: c.code,
        p_name: c.name,
        p_phone: c.phone,
        p_trade: c.trade,
        p_active: c.active,
      }),
    )
  },
  async setCraftsmanUnits(id: string, units: string[]) {
    ok(await supabase.rpc('manager_set_craftsman_units', { p_id: id, p_units: units }))
  },
  async deleteCraftsman(id: string) {
    ok(await supabase.rpc('manager_delete_craftsman', { p_id: id }))
  },
  async assignCraftsman(craftsman: string, unit: string, on: boolean) {
    ok(await supabase.rpc('assign_craftsman_to_unit', { p_craftsman: craftsman, p_unit: unit, p_on: on }))
  },
}
