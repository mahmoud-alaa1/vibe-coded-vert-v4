import { useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { api, friendlyError } from '../lib/api'
import { t } from '../lib/i18n'
import { getLang, getTheme, setLang, setTheme } from '../lib/prefs'
import { Card, ErrorBox, Field } from '../components/ui'
import { Avatar, PhotoPicker, refreshPhotos } from '../components/Avatar'
import { AVATAR_PX } from '../lib/media'
import PaymentSettings from '../components/PaymentSettings'
import SupplierCategories from '../components/SupplierCategories'
import InvoiceRegisterExport from '../components/InvoiceRegisterExport'
import PartyStatements from '../components/PartyStatements'
import CraftsmanTrades from '../components/CraftsmanTrades'
import ItemNames from '../components/ItemNames'

/** One collapsible settings category: a header button that opens the settings under it. */
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="card set-section" data-section={id}>
      <button type="button" className="set-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <strong>{title}</strong>
        <span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && <div className="stack set-body">{children}</div>}
    </section>
  )
}

export default function Settings() {
  const { profile, reloadProfile } = useAuth()
  const [name, setName] = useState(profile?.full_name ?? '')
  const [phone, setPhone] = useState(profile?.phone ?? '')
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [theme, setT] = useState(getTheme())
  if (!profile) return null

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    setMsg(null)
    try {
      await api.updateOwn(profile.id, name, phone || null)
      await reloadProfile()
      setMsg(t.saved)
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  const savePw = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    setMsg(null)
    if (pw.length < 8) {
      setErr(t.pwMin)
      return
    }
    try {
      await api.changeMyPassword(pw)
      setPw('')
      setMsg(t.saved)
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  const money = profile.role === 'accountant' || profile.role === 'manager'
  return (
    <div className="narrow">
      <h2>{t.accountSettings}</h2>
      <ErrorBox msg={err} />
      {msg && <div className="alert ok">{msg}</div>}
      <Section id="personal" title={t.nx.setPersonal}>
        <Card title={t.profilePhoto}>
          <PhotoPicker
            current={profile.avatar_path ?? null}
            max={AVATAR_PX}
            label={t.addProfilePhoto}
            preview={<Avatar name={profile.full_name} size={72} path={profile.avatar_path ?? null} />}
            onUpload={async (b) => {
              await api.setAvatar(profile.id, b, profile.avatar_path ?? null)
              await reloadProfile()
              refreshPhotos()
            }}
            onRemove={async () => {
              await api.setAvatar(profile.id, null, profile.avatar_path ?? null)
              await reloadProfile()
              refreshPhotos()
            }}
          />
        </Card>
        <Card title={profile.email}>
          <form onSubmit={saveProfile} className="stack">
            <Field label={t.fullName}>
              <input value={name} onChange={(e) => setName(e.target.value)} required />
            </Field>
            <Field label={t.phone}>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" />
            </Field>
            <button className="btn primary">{t.save}</button>
          </form>
        </Card>
        <Card title={t.changePassword}>
          <form onSubmit={savePw} className="stack">
            <Field label={t.newPassword}>
              <input
                type="password"
                autoComplete="new-password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                dir="ltr"
              />
            </Field>
            <button className="btn primary">{t.save}</button>
          </form>
        </Card>
      </Section>
      {money && (
        <Section id="payment" title={t.nx.setPayment}>
          <PaymentSettings />
        </Section>
      )}
      {money && (
        <Section id="export" title={t.nx.setExport}>
          <InvoiceRegisterExport />
          <PartyStatements />
        </Section>
      )}
      {profile.role === 'manager' && (
        <Section id="select-data" title={t.sel.title}>
          <CraftsmanTrades />
          <SupplierCategories />
          <ItemNames />
        </Section>
      )}
      <Section id="general" title={t.nx.setGeneral}>
        <Card title={t.appearance}>
          <div className="stack">
            <div className="choice">
              <button
                type="button"
                className={`btn ${theme === 'light' ? 'on' : ''}`}
                onClick={() => {
                  setTheme('light')
                  setT('light')
                }}
              >
                {t.lightMode}
              </button>
              <button
                type="button"
                className={`btn ${theme === 'dark' ? 'on' : ''}`}
                onClick={() => {
                  setTheme('dark')
                  setT('dark')
                }}
              >
                {t.darkMode}
              </button>
            </div>
            <div className="choice">
              <button
                type="button"
                className={`btn ${getLang() === 'ar' ? 'on' : ''}`}
                onClick={() => {
                  setLang('ar')
                  window.location.reload()
                }}
              >
                العربية
              </button>
              <button
                type="button"
                className={`btn ${getLang() === 'en' ? 'on' : ''}`}
                onClick={() => {
                  setLang('en')
                  window.location.reload()
                }}
              >
                English
              </button>
            </div>
          </div>
        </Card>
      </Section>
    </div>
  )
}
