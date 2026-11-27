// Home-page announcements.
import { supabase, BUCKET } from '../supabase'
import type {
  Announcement,
  AnnouncementLink,
  AnnouncementMedia,
  AnnouncementAspect,
  AnnouncementAudience,
} from '../types'
import { ok } from './util'

export const announcementsApi = {
  async announcementsEnabled(): Promise<boolean> {
    const r = ok(await supabase.from('announcement_settings').select('enabled').eq('id', true).maybeSingle()) as {
      enabled: boolean
    } | null
    return r ? r.enabled : false
  },
  async setAnnouncementsEnabled(on: boolean) {
    ok(await supabase.from('announcement_settings').update({ enabled: on }).eq('id', true))
  },
  async announcements(): Promise<Announcement[]> {
    return ok(await supabase.from('announcements').select('*').order('updated_at', { ascending: false }))
  },
  /** Create or update a post. `items` is the final ordered media list: kept ones have a path, new ones a blob (uploaded to announcements/<post id>/). Files that were dropped are removed afterwards. */
  async saveAnnouncement(
    id: string | null,
    v: {
      title: string
      description: string
      links: AnnouncementLink[]
      secs: number
      aspect: AnnouncementAspect
      audience: AnnouncementAudience
    },
    items: { path?: string; blob?: Blob; kind: 'image' | 'video' }[],
    oldPaths: string[],
  ) {
    const pid = id ?? crypto.randomUUID()
    const uploaded: string[] = []
    const media: AnnouncementMedia[] = []
    try {
      for (const it of items) {
        if (it.path) {
          media.push({ path: it.path, kind: it.kind })
          continue
        }
        const b = it.blob!
        const ext =
          it.kind === 'image' ? 'jpg' : b.type.includes('webm') ? 'webm' : b.type.includes('quicktime') ? 'mov' : 'mp4'
        const path = `announcements/${pid}/${crypto.randomUUID()}.${ext}`
        const up = await supabase.storage
          .from(BUCKET)
          .upload(path, b, { contentType: b.type || (it.kind === 'image' ? 'image/jpeg' : 'video/mp4') })
        if (up.error) throw new Error(up.error.message)
        uploaded.push(path)
        media.push({ path, kind: it.kind })
      }
      const row = {
        title: v.title.trim(),
        description: v.description.trim() || null,
        links: v.links,
        media,
        slide_secs: v.secs,
        aspect: v.aspect,
        audience: v.audience,
      }
      if (id) ok(await supabase.from('announcements').update(row).eq('id', id))
      else ok(await supabase.from('announcements').insert({ id: pid, ...row }))
    } catch (e) {
      if (uploaded.length) await supabase.storage.from(BUCKET).remove(uploaded)
      throw e
    }
    const dropped = oldPaths.filter((p) => !media.some((m) => m.path === p))
    if (dropped.length) await supabase.storage.from(BUCKET).remove(dropped)
  },
  async deleteAnnouncement(id: string, paths: string[]) {
    ok(await supabase.from('announcements').delete().eq('id', id))
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
  },
}
