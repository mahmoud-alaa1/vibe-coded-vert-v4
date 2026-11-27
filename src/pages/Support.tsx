import { useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { api, friendlyError } from '../lib/api'
import { SUPPORT } from '../lib/config'
import { useAsync } from '../lib/hooks'
import { fmtDate, t } from '../lib/i18n'
import { Card, Empty } from '../components/ui'

/** Technical support / complaints: two ways: WhatsApp to the support number, or a message to the manager inside the app. */
export const supportLink = () => `https://wa.me/${SUPPORT.whatsapp.replace(/\D/g, '')}`

export default function Support() {
  const { profile } = useAuth()
  const [text, setText] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const mine = useAsync(
    () => api.supportMessages().then((l) => l.filter((m) => m.user_id === profile?.id)),
    [profile?.id],
  )
  async function send(e: FormEvent) {
    e.preventDefault()
    setErr(null)
    setMsg(null)
    try {
      await api.sendSupport(text)
      setText('')
      setMsg(t.supportSent)
      mine.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  return (
    <div className="narrow">
      <h2>{t.support}</h2>
      <Card title={t.supportWa}>
        <p className="muted">{t.supportWaHint}</p>
        <a className="btn primary support-wa" href={supportLink()} target="_blank" rel="noreferrer">
          💬 {t.supportWa}
        </a>
      </Card>
      <Card title={t.supportOrApp}>
        <form onSubmit={send} className="stack">
          <textarea
            className="support-text"
            required
            rows={4}
            placeholder={t.supportWriteHere}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="btn primary support-send" disabled={!text.trim()}>
            {t.supportSend}
          </button>
          {msg && <p className="ok">{msg}</p>}
          {err && <p className="error">{err}</p>}
        </form>
      </Card>
      {!!mine.data?.length && (
        <>
          <h3>{t.supportMine}</h3>
          {mine.data.map((m) => (
            <Card
              key={m.id}
              title={
                <span className={`badge ${m.status === 'done' ? 'done' : 'active'}`}>
                  {m.status === 'done' ? t.supportDone : t.supportOpen}
                </span>
              }
            >
              <p className="muted">{fmtDate(m.created_at)}</p>
              <p>{m.message}</p>
            </Card>
          ))}
        </>
      )}
      {mine.data && !mine.data.length && !mine.loading && <Empty>{t.supportNone}</Empty>}
    </div>
  )
}
