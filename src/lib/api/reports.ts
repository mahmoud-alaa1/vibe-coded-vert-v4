// Reports, reactions, comments, plans, renders, file upload and signed links.
import { supabase, BUCKET } from '../supabase'
import type {
  MediaComment,
  CommentFile,
  MediaKind,
  MediaReaction,
  Comment,
  Plan,
  Reaction,
  RenderItem,
  Report,
} from '../types'
import { ok } from './util'

export const reportsApi = {
  async reports(unit: string): Promise<Report[]> {
    return ok(
      await supabase
        .from('reports')
        .select('*')
        .eq('unit_id', unit)
        .order('report_date', { ascending: false })
        .order('created_at', { ascending: false }),
    )
  },
  async addReport(r: {
    unit_id: string
    work_item: string
    description: string
    is_new_work: boolean
    photos: string[]
    report_date: string
    work_item_id?: string | null
    timeline_item_id?: string | null
    place?: string | null
  }) {
    ok(await supabase.from('reports').insert(r))
  },
  async deleteReport(id: string) {
    ok(await supabase.from('reports').delete().eq('id', id))
  },
  async reactions(reportIds: string[]): Promise<Reaction[]> {
    if (!reportIds.length) return []
    return ok(await supabase.from('report_reactions').select('*').in('report_id', reportIds))
  },
  async react(report_id: string, uid: string, value: 'like' | 'dislike' | null) {
    if (value === null)
      ok(await supabase.from('report_reactions').delete().eq('report_id', report_id).eq('user_id', uid))
    else
      ok(
        await supabase
          .from('report_reactions')
          .upsert({ report_id, user_id: uid, value }, { onConflict: 'report_id,user_id' }),
      )
  },
  async comments(reportIds: string[]): Promise<Comment[]> {
    if (!reportIds.length) return []
    return ok(await supabase.from('report_comments').select('*').in('report_id', reportIds).order('created_at'))
  },
  async addComment(report_id: string, body: string, a?: CommentFile) {
    ok(
      await supabase.from('report_comments').insert({
        report_id,
        body,
        attachment_path: a?.path ?? null,
        attachment_kind: a?.kind ?? null,
        attachment_secs: a?.secs ?? null,
      }),
    )
  },
  async deleteComment(id: string) {
    ok(await supabase.from('report_comments').delete().eq('id', id))
  },
  async plans(unit: string): Promise<Plan[]> {
    return ok(await supabase.from('plans').select('*').eq('unit_id', unit).order('created_at'))
  },
  async addPlan(unit_id: string, title: string, file_path: string | null) {
    ok(await supabase.from('plans').insert({ unit_id, title, file_path }))
  },
  async deletePlan(id: string) {
    ok(await supabase.from('plans').delete().eq('id', id))
  },
  async renders(unit: string): Promise<RenderItem[]> {
    return ok(await supabase.from('renders').select('*').eq('unit_id', unit).order('created_at'))
  },
  async addRender(unit_id: string, title: string, image_path: string | null) {
    ok(await supabase.from('renders').insert({ unit_id, title, image_path }))
  },
  async deleteRender(id: string) {
    ok(await supabase.from('renders').delete().eq('id', id))
  },
  async mediaFeedback(
    kind: MediaKind,
    ids: string[],
  ): Promise<{ reactions: MediaReaction[]; comments: MediaComment[] }> {
    if (!ids.length) return { reactions: [], comments: [] }
    const col = kind === 'plan' ? 'plan_id' : 'render_id'
    const [reactions, comments] = await Promise.all([
      supabase.from('media_reactions').select('*').in(col, ids),
      supabase.from('media_comments').select('*').in(col, ids).order('created_at'),
    ])
    return { reactions: ok(reactions) as MediaReaction[], comments: ok(comments) as MediaComment[] }
  },
  async mediaReact(kind: MediaKind, id: string, uid: string, value: 'like' | 'dislike' | null) {
    const col = kind === 'plan' ? 'plan_id' : 'render_id'
    ok(await supabase.from('media_reactions').delete().eq(col, id).eq('user_id', uid))
    if (value) ok(await supabase.from('media_reactions').insert({ [col]: id, value }))
  },
  async addMediaComment(kind: MediaKind, id: string, body: string, a?: CommentFile) {
    ok(
      await supabase.from('media_comments').insert({
        [kind === 'plan' ? 'plan_id' : 'render_id']: id,
        body,
        attachment_path: a?.path ?? null,
        attachment_kind: a?.kind ?? null,
        attachment_secs: a?.secs ?? null,
      }),
    )
  },
  /** Photo / voice note under a comment: <unit>/comments/<my id>/<file> in the private bucket. */
  async uploadCommentFile(unit: string, uid: string, blob: Blob, ext: string): Promise<string> {
    const path = `${unit}/comments/${uid}/${crypto.randomUUID()}.${ext}`
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || undefined })
    if (error) throw new Error(error.message)
    return path
  },
  async deleteMediaComment(id: string) {
    ok(await supabase.from('media_comments').delete().eq('id', id))
  },
  async upload(unit: string, kind: 'plans' | 'renders' | 'reports' | 'ledger', file: File): Promise<string> {
    // eslint-disable-next-line no-useless-escape
    const safe = file.name.replace(/[^\w.\-]+/g, '_')
    const path = `${unit}/${kind}/${crypto.randomUUID()}-${safe}`
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(path, file, { contentType: file.type || 'application/octet-stream' })
    if (error) throw new Error(error.message)
    return path
  },
  async signedUrl(path: string): Promise<string | null> {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600)
    return data?.signedUrl ?? null
  },
}
