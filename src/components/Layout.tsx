import { onLive } from '../lib/live'
import { Avatar } from './Avatar'
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { SUPPORT } from '../lib/config'
import { t } from '../lib/i18n'
import Notifications from './Notifications'
import { disablePush, enablePush, pushState, type PushState } from '../lib/push'
import { applyTheme, getLang, getTheme, setLang, setTheme } from '../lib/prefs'

function SettingsMenu() {
  const { profile, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const [theme, setT] = useState(getTheme())
  const ref = useRef<HTMLDivElement>(null)
  const loc = useLocation()
  useEffect(() => {
    setOpen(false)
  }, [loc.pathname])
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])
  const [ps, setPs] = useState<PushState | null>(null)
  const [pushMsg, setPushMsg] = useState<string | null>(null)
  useEffect(() => {
    if (open)
      pushState()
        .then(setPs)
        .catch(() => {})
  }, [open])
  const togglePush = async () => {
    setPushMsg(null)
    try {
      if (ps === 'on') setPs(await disablePush())
      else if (ps === 'off') {
        const n = await enablePush()
        setPs(n)
        if (n === 'denied') setPushMsg(t.pushDenied)
      } else if (ps === 'needs-install') setPushMsg(t.pushInstall)
      else if (ps === 'denied') setPushMsg(t.pushDenied)
      else setPushMsg(t.pushUnsupported)
    } catch {
      setPushMsg(t.pushFailed)
    }
  }
  const out = async () => {
    try {
      await disablePush()
    } catch {
      /* ignore */
    }
    signOut()
  }
  const toggleTheme = () => {
    const n = theme === 'dark' ? 'light' : 'dark'
    setTheme(n)
    setT(n)
  }
  const toggleLang = () => {
    setLang(getLang() === 'ar' ? 'en' : 'ar')
    window.location.reload()
  }
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="gear" aria-label={t.settings} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {profile?.avatar_path ? <Avatar name={profile.full_name} size={30} path={profile.avatar_path} /> : '⚙'}
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="who-line">
            {profile?.full_name} · {profile ? t.roles[profile.role] : ''}
          </div>
          <Link to="/settings">{t.accountSettings}</Link>
          <a href={`https://wa.me/${SUPPORT.whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">
            {t.support}
          </a>
          <hr />
          <button className="push-toggle" role="switch" aria-checked={ps === 'on'} onClick={togglePush}>
            <span>🔔 {t.pushLabel}</span>
            <span className={'switch ' + (ps === 'on' ? 'on' : 'off')} aria-hidden="true">
              <b>{ps === 'on' ? 'ON' : 'OFF'}</b>
              <i />
            </span>
          </button>
          {pushMsg && (
            <p className="muted small" style={{ padding: '.3rem .7rem', maxWidth: 260 }}>
              {pushMsg}
            </p>
          )}
          <button onClick={toggleTheme}>{theme === 'dark' ? '☀ ' + t.lightMode : '🌙 ' + t.darkMode}</button>
          <button onClick={toggleLang}>
            🌐 {t.language}: {t.switchLang}
          </button>
          <hr />
          <button onClick={out}>{t.signOut}</button>
        </div>
      )}
    </div>
  )
}

export default function Layout() {
  const { profile } = useAuth()
  const manager = profile?.role === 'manager'
  useEffect(() => {
    applyTheme()
  }, [])
  const [unread, setUnread] = useState({ unread: 0, mentioned: 0 })
  const staff = !!profile && ['manager', 'engineer', 'accountant', 'tech_engineer', 'supervisor'].includes(profile.role)
  useEffect(() => {
    if (!staff || !profile) return
    const load = () =>
      api
        .chatUnread(profile.id)
        .then(setUnread)
        .catch(() => {})
    load()
    const off = onLive(load, ['chat_messages', 'chat_reads'])
    window.addEventListener('vert-chat-read', load)
    return () => {
      off()
      window.removeEventListener('vert-chat-read', load)
    }
  }, [staff, profile])
  return (
    <div className="shell">
      <div className="sticky-head">
        <header className="topbar">
          <div className="top-row">
            <NavLink to="/" className="brand" aria-label={t.appName}>
              <img src={`${import.meta.env.BASE_URL}mark-white.png`} alt="VERT" />
            </NavLink>
            <div className="top-actions">
              {staff && (
                <NavLink to="/chat" className="chat-btn" aria-label={t.nav.chat}>
                  <span aria-hidden="true">💬</span>
                  <span className="chat-label">{t.nav.chat}</span>
                  {unread.unread > 0 && (
                    <span className={'unread-badge' + (unread.mentioned ? ' at' : '')} aria-label={`${unread.unread}`}>
                      {unread.mentioned ? '@' : unread.unread > 99 ? '99+' : unread.unread}
                    </span>
                  )}
                </NavLink>
              )}
              <Notifications />
              <SettingsMenu />
            </div>
          </div>
        </header>
        {profile?.role !== 'client' && profile?.role !== 'tech_engineer' && (
          <div className="navbar">
            <nav className="topnav" aria-label="main">
              <NavLink to="/" end>
                {t.home}
              </NavLink>
              {manager && (
                <>
                  <NavLink to="/manager/units">{t.nav.units}</NavLink>
                  <NavLink to="/manager/clients">{t.nav.clients}</NavLink>
                  <NavLink to="/manager/staff">{t.nav.staff}</NavLink>
                  <NavLink to="/manager/timeline">{t.nav.timeline}</NavLink>
                  <NavLink to="/craftsmen">{t.cr.nav}</NavLink>
                  <NavLink to="/manager/messages">{t.msgsNav}</NavLink>
                </>
              )}
              {profile?.role === 'accountant' && (
                <>
                  <NavLink to="/requests/invoices">{t.invReqNav}</NavLink>
                  <NavLink to="/requests/deposits">{t.depReqNav}</NavLink>
                </>
              )}
              {(profile?.role === 'accountant' || manager) && (
                <>
                  <NavLink to="/suppliers">{t.sup.nav}</NavLink>
                </>
              )}
              {manager && <NavLink to="/manager/announcements">{t.an.nav}</NavLink>}
              {profile?.role === 'supervisor' && (
                <>
                  <NavLink to="/suppliers">{t.sup.nav}</NavLink>
                  <NavLink to="/craftsmen">{t.cr.nav}</NavLink>
                </>
              )}
              {profile?.role === 'engineer' && (
                <>
                  <NavLink to="/suppliers">{t.sup.nav}</NavLink>
                  <NavLink to="/craftsmen">{t.cr.nav}</NavLink>
                  <NavLink to="/timeline">{t.nav.timeline}</NavLink>
                </>
              )}
            </nav>
          </div>
        )}
      </div>

      <main className="page">
        <Outlet />
      </main>
    </div>
  )
}
