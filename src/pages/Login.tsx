import { useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { t } from '../lib/i18n'
import { getLang, setLang } from '../lib/prefs'
import { ErrorBox, Field } from '../components/ui'
import { SOCIAL, SUPPORT, OFFICE_MAP_URL } from '../lib/config'

export default function Login() {
  const { session, loading } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!loading && session) return <Navigate to="/" replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) setErr(t.badLogin)
    setBusy(false)
  }
  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={submit}>
        <h1 className="logo-h">
          <img className="logo-light" src={`${import.meta.env.BASE_URL}logo-green.png`} alt={t.appName} />
          <img className="logo-dark" src={`${import.meta.env.BASE_URL}logo-white.png`} alt={t.appName} />
        </h1>
        <p className="muted tagline">{t.tagline}</p>
        <div className="login-links">
          {SOCIAL.facebook && (
            <a className="social" href={SOCIAL.facebook} target="_blank" rel="noreferrer" aria-label="Facebook">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
                <path d="M13.5 22v-8.2h2.8l.5-3.3h-3.3V8.4c0-.9.4-1.7 1.8-1.7h1.6V3.8c-.3 0-1.3-.2-2.4-.2-2.5 0-4.1 1.5-4.1 4.2v2.7H7.6v3.3h2.8V22z" />
              </svg>
            </a>
          )}
          {SOCIAL.instagram && (
            <a className="social" href={SOCIAL.instagram} target="_blank" rel="noreferrer" aria-label="Instagram">
              <svg
                viewBox="0 0 24 24"
                width="22"
                height="22"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.2" cy="6.8" r=".8" fill="currentColor" />
              </svg>
            </a>
          )}
          {OFFICE_MAP_URL && (
            <a className="social" href={OFFICE_MAP_URL} target="_blank" rel="noreferrer" aria-label={t.officeLocation}>
              <svg
                viewBox="0 0 24 24"
                width="22"
                height="22"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z" />
                <circle cx="12" cy="9.5" r="2.5" />
              </svg>
            </a>
          )}
        </div>
        <Field label={t.email}>
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            dir="ltr"
          />
        </Field>
        <Field label={t.password}>
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            dir="ltr"
          />
        </Field>
        <ErrorBox msg={err} />
        <button className="btn primary" disabled={busy}>
          {t.signIn}
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            setLang(getLang() === 'ar' ? 'en' : 'ar')
            window.location.reload()
          }}
        >
          🌐 {t.switchLang}
        </button>
        {SUPPORT.whatsapp && (
          <a
            className="support-link center"
            href={`https://wa.me/${SUPPORT.whatsapp.replace(/\D/g, '')}`}
            target="_blank"
            rel="noreferrer"
          >
            💬 {t.support}
          </a>
        )}
        <p className="muted small">{t.loginHelp}</p>
      </form>
    </div>
  )
}
