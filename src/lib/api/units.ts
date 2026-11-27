// Units, timeline, unit pause/photo.
import { supabase, BUCKET } from '../supabase'
import type { WorkItemRow, TimelineItem, UnitOverview } from '../types'
import { ok } from './util'

export const unitsApi = {
  async unitOverview(id?: string): Promise<UnitOverview[]> {
    return ok(await supabase.rpc('unit_overview', { p_unit: id ?? null })) ?? []
  },
  async saveUnit(u: {
    id?: string
    code: string
    name: string
    address: string | null
    client_id: string | null
    safety_limit: number
    status: string
  }) {
    if (u.id) {
      const { id, ...rest } = u
      ok(await supabase.from('units').update(rest).eq('id', id))
      return id
    }
    const row = ok(await supabase.from('units').insert(u).select('id').single()) as { id: string }
    return row.id
  },
  async setEngineers(unit: string, engineers: string[]) {
    ok(await supabase.rpc('manager_set_engineers', { p_unit: unit, p_engineers: engineers }))
  },
  async linkUnitToClient(unit: string, client: string | null) {
    ok(await supabase.from('units').update({ client_id: client }).eq('id', unit))
  },
  async timeline(unit: string): Promise<TimelineItem[]> {
    return ok(await supabase.from('timeline_items').select('*').eq('unit_id', unit).order('sort').order('start_date'))
  },
  async saveTimelineItem(i: Partial<TimelineItem> & { unit_id: string; title: string }) {
    if (i.id) {
      const { id, ...rest } = i
      ok(await supabase.from('timeline_items').update(rest).eq('id', id))
    } else ok(await supabase.from('timeline_items').insert(i))
  },
  async deleteTimelineItem(id: string) {
    ok(await supabase.from('timeline_items').delete().eq('id', id))
  },
  async workItems(unit: string): Promise<WorkItemRow[]> {
    return ok(await supabase.from('work_items').select('*').eq('unit_id', unit).order('created_at'))
  },
  async unitPaused(unit: string): Promise<boolean> {
    const r = ok(await supabase.from('units').select('paused').eq('id', unit)) as { paused: boolean }[]
    return !!r[0]?.paused
  },
  async setUnitPaused(unit: string, paused: boolean) {
    ok(await supabase.rpc('set_unit_paused', { p_unit: unit, p_paused: paused }))
  },
  async unitPhotos(): Promise<{ id: string; photo_path: string | null }[]> {
    return ok(await supabase.from('units').select('id,photo_path'))
  },
  async setUnitPhoto(unitId: string, blob: Blob | null, old: string | null): Promise<void> {
    let path: string | null = null
    if (blob) {
      path = `unitphotos/${unitId}/${crypto.randomUUID()}.jpg`
      const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' })
      if (up.error) throw new Error(up.error.message)
    }
    ok(await supabase.rpc('set_unit_photo', { p_unit: unitId, p_path: path }))
    if (old) await supabase.storage.from(BUCKET).remove([old])
  },
}
