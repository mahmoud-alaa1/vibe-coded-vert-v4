import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { onLive } from '../lib/live'
import { api } from '../lib/api'
import { fmtDate, t } from '../lib/i18n'
import type { Notif } from '../lib/types'

const ICON: Record<string, string> = {
  report_added: '📝',
  report_comment: '💬',
  plan_added: '📐',
  render_added: '🖼',
  deposit_added: '💰',
  deposit_request: '🏦',
  deposit_rejected: '⛔',
  low_balance: '⚠',
  near_limit: '⚠',
  item_overdue: '⏰',
  support_message: '🛟',
  purchase_request: '🧾',
  purchase_approved: '✅',
  purchase_rejected: '⛔',
  report_reaction: '👍',
  plan_reaction: '👍',
  render_reaction: '👍',
  plan_comment: '💬',
  render_comment: '💬',
}

const NOTIF_TABLES = [
  'reports',
  'report_comments',
  'report_reactions',
  'media_reactions',
  'media_comments',
  'plans',
  'renders',
  'ledger',
  'timeline_items',
  'deposit_requests',
  'purchase_requests',
  'support_messages',
  'units',
  'notif_reads',
]

/** Bell with an unread badge. The list is computed by the database (my_notifications); only the "last opened" time is stored. */
export default function Notifications() {
  const { profile } = useAuth()
  const nav = useNavigate()
  const [items, setItems] = useState<Notif[]>([])
  const [seen, setSeen] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false) // keeps the drawer mounted while it slides out
  const [snap, setSnap] = useState<string | null>(null) // seen time at the moment the list was opened (to highlight what was new)
  const ref = useRef<HTMLDivElement>(null)
  const load = useCallback(async () => {
    if (!profile) return
    try {
      const [l, s] = await Promise.all([api.notifications(), api.notifSeen(profile.id)])
      setItems(l)
      setSeen(s)
    } catch {
      /* the bell is optional: never block the page */
    }
  }, [profile])
  useEffect(() => {
    load()
    const off = onLive(load, NOTIF_TABLES)
    return off
  }, [load])
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
        setClosing(false)
      }
    }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])
  const isNew = (n: Notif, since: string | null) => !since || n.at > since
  const unread = items.filter((n) => isNew(n, seen)).length
  const toggle = async () => {
    if (!open && profile) {
      setSnap(seen)
      setOpen(true)
      if (unread > 0) {
        try {
          await api.notifMarkSeen(profile.id)
          setSeen(new Date().toISOString())
        } catch {
          /* ignore */
        }
      }
    } else close()
  }
  const close = () => {
    setClosing(true)
    window.setTimeout(() => {
      setOpen(false)
      setClosing(false)
    }, 240)
  }
  /** Each notification opens the page it is about: the matching tab of its unit, the support inbox, or the unit itself. */
  const target = (n: Notif) => {
    if (n.kind === 'support_message') return '/support'
    if (n.kind.startsWith('purchase_')) return '/purchases'
    if (!n.unit_id) return '/'
    const tab: Record<string, string> = {
      report_added: 'reports',
      report_comment: 'reports',
      report_reaction: 'reports',
      plan_reaction: 'plans',
      plan_comment: 'plans',
      render_reaction: 'renders',
      render_comment: 'renders',
      plan_added: 'plans',
      render_added: 'renders',
      item_overdue: 'timeline',
      deposit_added: 'account',
      deposit_request: 'account',
      deposit_rejected: 'account',
      low_balance: 'account',
      near_limit: 'account',
    }
    return `/unit/${n.unit_id}${tab[n.kind] ? '/' + tab[n.kind] : ''}`
  }
  const go = (n: Notif) => {
    setOpen(false)
    setClosing(false)
    nav(target(n))
  }
  const tone = (k: string) =>
    k === 'low_balance' || k === 'item_overdue' || k === 'deposit_rejected' || k === 'purchase_rejected'
      ? 'warn'
      : k.startsWith('deposit') || k === 'near_limit'
        ? 'money'
        : 'info'
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="gear-like bell" aria-label={t.notifBell} aria-expanded={open} onClick={toggle}>
        <span aria-hidden="true">🔔</span>
        {unread > 0 && (
          <span className="unread-badge bell-badge" aria-label={`${unread}`}>
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && <div className={'notif-backdrop' + (closing ? ' out' : '')} onClick={close} />}
      {open && (
        <div className={'menu notif-menu' + (closing ? ' out' : '')} role="dialog" aria-label={t.notifTitle}>
          <div className="notif-head">
            <button type="button" className="notif-back" onClick={close} aria-label={t.notifClose}>
              ←
            </button>
            <strong>{t.notifTitle}</strong>
          </div>
          {!items.length && (
            <p className="muted small" style={{ padding: '.5rem .7rem' }}>
              {t.notifEmpty}
            </p>
          )}
          <ul className="notif-list">
            {items.map((n, i) => (
              <li key={n.kind + (n.unit_id ?? '') + n.at + i}>
                <button
                  className={'notif-item ' + n.kind + ' tone-' + tone(n.kind) + (isNew(n, snap) ? ' new' : '')}
                  onClick={() => go(n)}
                >
                  <span className="n-ico" aria-hidden="true">
                    {ICON[n.kind] ?? '🔔'}
                  </span>
                  <span className="n-body">
                    {n.unit_name && <strong className="n-unit">{n.unit_name}</strong>}
                    <span className="n-text">{(t.notif[n.kind] ?? (() => ''))(n)}</span>
                    <small>{fmtDate(n.at)}</small>
                  </span>
                  <span className="n-side">
                    {isNew(n, snap) && <span className="n-new">{t.notifNew}</span>}
                    <span className="n-go" aria-hidden="true">
                      ›
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
