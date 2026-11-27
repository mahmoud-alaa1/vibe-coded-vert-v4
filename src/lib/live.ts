import { supabase } from './supabase'

/**
 * Live updates without a manual refresh.
 * 1) Supabase Realtime (postgres_changes) tells us right away when a row changes. RLS still applies, so a user only hears about rows they can read.
 * 2) A light poll (every POLL_MS while the tab is visible, and when the tab regains focus) is the fallback if Realtime is blocked or not enabled.
 * Both only bump a "tick"; screens re-read their own data silently when the tick changes.
 * Free-tier note: one websocket per open tab, no per-message cost. Polling pauses in background tabs.
 */
export const POLL_MS = 8000
const TABLES = [
  'chat_messages',
  'chat_reads',
  'reports',
  'report_comments',
  'report_reactions',
  'plans',
  'renders',
  'ledger',
  'timeline_items',
  'deposit_requests',
  'purchase_requests',
  'suppliers',
  'supplier_invoices',
  'supplier_categories',
  'supplier_payments',
  'invoice_register',
  'craftsmen',
  'craftsman_units',
  'support_messages',
  'work_items',
  'units',
  'media_reactions',
  'media_comments',
  'notif_reads',
  'announcements',
  'announcement_settings',
]

type Fn = () => void
/** A subscriber may list the tables it cares about: it then only re-reads when one of them changes (or on the poll / focus, which cover everything). */
const subs = new Map<Fn, string[] | undefined>()
let timer: number | undefined
let debounce: number | undefined
let pending = new Set<string>()
let channel: ReturnType<typeof supabase.channel> | null = null
let running = false

export function onLive(fn: Fn, tables?: string[]) {
  subs.set(fn, tables)
  return () => {
    subs.delete(fn)
  }
}
/** table = the table a realtime event came from; omitted = refresh everything (poll, focus, reconnect). First event goes out after 40 ms, bursts are merged. */
export function bumpLive(table?: string) {
  pending.add(table ?? '*')
  if (debounce) return
  debounce = window.setTimeout(() => {
    debounce = undefined
    const hit = pending
    pending = new Set()
    subs.forEach((tables, f) => {
      if (!tables || hit.has('*') || tables.some((x) => hit.has(x))) {
        try {
          f()
        } catch {
          /* ignore */
        }
      }
    })
  }, 40)
}
;(window as unknown as { __vertLive?: typeof bumpLive }).__vertLive = bumpLive
const visible = () => document.visibilityState !== 'hidden'
const onVis = () => {
  if (visible()) bumpLive()
}

export function startLive() {
  if (running) return
  running = true
  timer = window.setInterval(() => {
    if (visible()) bumpLive()
  }, POLL_MS)
  document.addEventListener('visibilitychange', onVis)
  window.addEventListener('focus', onVis)
  window.addEventListener('online', onVis)
  try {
    let ch = supabase.channel('vert-live')
    for (const table of TABLES)
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => bumpLive(table))
    channel = ch.subscribe()
  } catch {
    /* polling still works */
  }
}

export function stopLive() {
  if (!running) return
  running = false
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', onVis)
  window.removeEventListener('focus', onVis)
  window.removeEventListener('online', onVis)
  if (channel) {
    supabase.removeChannel(channel)
    channel = null
  }
}
