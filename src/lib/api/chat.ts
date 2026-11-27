// Team chat, notifications, support messages.
import { supabase, BUCKET } from '../supabase'
import type { ChatMember, ChatMention, ChatMessage, Notif } from '../types'
import { ok } from './util'

export const chatApi = {
  async chatMessages(): Promise<ChatMessage[]> {
    const rows = ok(
      await supabase.from('chat_messages').select('*').order('created_at', { ascending: false }).limit(200),
    ) as ChatMessage[]
    return rows.reverse()
  },
  async sendChat(
    body: string,
    mentions: ChatMention[],
    extra: { reply_to?: string | null; attachment?: { path: string; kind: 'image' | 'audio'; secs?: number } } = {},
  ) {
    const unit = mentions.find((m) => m.type === 'unit')
    ok(
      await supabase.from('chat_messages').insert({
        body: body.trim(),
        unit_id: unit?.id ?? null,
        mentions,
        reply_to: extra.reply_to ?? null,
        attachment_path: extra.attachment?.path ?? null,
        attachment_kind: extra.attachment?.kind ?? null,
        attachment_secs: extra.attachment?.secs ?? null,
      }),
    )
  },
  /** Chat files (small compressed images, short voice notes) go to chat/<my id>/ in the same private bucket. */
  async uploadChatFile(uid: string, blob: Blob, ext: string): Promise<string> {
    const path = `chat/${uid}/${crypto.randomUUID()}.${ext}`
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || undefined })
    if (error) throw new Error(error.message)
    return path
  },
  async chatReads(): Promise<{ user_id: string; last_read_at: string }[]> {
    return ok(await supabase.from('chat_reads').select('user_id,last_read_at'))
  },
  async chatMembers(): Promise<ChatMember[]> {
    return ok(await supabase.rpc('chat_members'))
  },
  async chatLastRead(uid: string): Promise<string | null> {
    const r = ok(await supabase.from('chat_reads').select('last_read_at').eq('user_id', uid).maybeSingle()) as {
      last_read_at: string
    } | null
    return r?.last_read_at ?? null
  },
  /** Bell: computed on the server from existing tables (RLS-scoped). One small table remembers when the bell was last opened. */
  async notifications(): Promise<Notif[]> {
    return ok(await supabase.rpc('my_notifications', { p_limit: 50 }))
  },
  async notifSeen(uid: string): Promise<string | null> {
    const r = ok(await supabase.from('notif_reads').select('seen_at').eq('user_id', uid).maybeSingle()) as {
      seen_at: string
    } | null
    return r?.seen_at ?? null
  },
  async notifMarkSeen(uid: string) {
    ok(await supabase.from('notif_reads').upsert({ user_id: uid, seen_at: new Date().toISOString() }))
  },
  async chatMarkRead(uid: string) {
    ok(await supabase.from('chat_reads').upsert({ user_id: uid, last_read_at: new Date().toISOString() }))
  },
  /** Unread = messages from others newer than my last visit; mentioned = those that @mention me. */
  async chatUnread(uid: string): Promise<{ unread: number; mentioned: number }> {
    const since = (await this.chatLastRead(uid)) ?? '1970-01-01T00:00:00Z'
    const base = () =>
      supabase
        .from('chat_messages')
        .select('id', { count: 'exact', head: true })
        .gt('created_at', since)
        .neq('author_id', uid)
    const a = await base()
    const b = await base().filter('mentions', 'cs', JSON.stringify([{ id: uid }]))
    if (a.error) throw new Error(a.error.message)
    return { unread: a.count ?? 0, mentioned: b.count ?? 0 }
  },
  async deleteChat(id: string) {
    ok(await supabase.from('chat_messages').delete().eq('id', id))
  },
  async supportMessages(): Promise<
    {
      id: string
      user_id: string
      message: string
      status: 'open' | 'done'
      created_at: string
      profiles: { full_name: string } | null
    }[]
  > {
    return ok(
      await supabase
        .from('support_messages')
        .select('*, profiles(full_name)')
        .order('created_at', { ascending: false }),
    )
  },
  async sendSupport(message: string) {
    ok(await supabase.from('support_messages').insert({ message: message.trim() }))
  },
  async resolveSupport(id: string) {
    ok(await supabase.from('support_messages').update({ status: 'done' }).eq('id', id))
  },
}
