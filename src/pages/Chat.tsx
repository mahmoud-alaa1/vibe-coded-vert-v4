import PhotoButton from '../components/PhotoButton'
import { Avatar } from '../components/Avatar'
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { api, friendlyError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { lang, t } from '../lib/i18n'
import type { ChatMention, ChatMessage } from '../lib/types'
import { ConfirmButton, ErrorBox, Loading, useSignedUrl } from '../components/ui'
import { compressImage, MAX_VOICE_SECS, pickAudioType } from '../lib/media'

const loc = lang === 'en' ? 'en-GB' : 'ar-EG-u-nu-arab'
const dayOf = (s: string) =>
  new Intl.DateTimeFormat(loc, { dateStyle: 'medium', timeZone: 'Africa/Cairo' }).format(new Date(s))
const timeOf = (s: string) =>
  new Intl.DateTimeFormat(loc, { timeStyle: 'short', timeZone: 'Africa/Cairo' }).format(new Date(s))
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const COLORS = ['#b3541e', '#0b7a75', '#7d4fb0', '#a0293f', '#3b6ea5', '#8a6d00']
const colorOf = (id: string) => COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length]

/** Body text with the @mentions highlighted (unit mentions open the unit). */
function Body({ m, me }: { m: ChatMessage; me?: string }) {
  const ments = (m.mentions ?? []).filter((x) => m.body.includes('@' + x.label))
  if (!ments.length) return <>{m.body}</>
  const re = new RegExp('(' + ments.map((x) => esc('@' + x.label)).join('|') + ')', 'g')
  return (
    <>
      {m.body.split(re).map((part, i): ReactNode => {
        const x = ments.find((y) => '@' + y.label === part)
        if (!x) return part
        return x.type === 'unit' ? (
          <Link key={i} to={`/unit/${x.id}`} className="mention unit">
            {part}
          </Link>
        ) : (
          <span key={i} className={'mention' + (x.id === me ? ' me' : '')}>
            {part}
          </span>
        )
      })}
    </>
  )
}

const snippet = (m: ChatMessage) =>
  m.body.trim() ? m.body.trim().slice(0, 80) : m.attachment_kind === 'image' ? t.photoMsg : t.voiceMsg
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

function Media({ m }: { m: ChatMessage }) {
  const url = useSignedUrl(m.attachment_path)
  if (!m.attachment_path) return null
  if (m.attachment_kind === 'image')
    return url ? (
      <a href={url} target="_blank" rel="noreferrer">
        <img className="chat-img" src={url} alt="" loading="lazy" />
      </a>
    ) : (
      <div className="img-ph" />
    )
  return (
    <div className="chat-audio">
      {url ? <audio controls preload="none" src={url} /> : <span className="muted">…</span>}
      {m.attachment_secs != null && <small>{mmss(m.attachment_secs)}</small>}
    </div>
  )
}

/** Team chat (WhatsApp style) for manager, engineers and accountants. @ opens a picker for units and people. */
export default function Chat() {
  const { profile } = useAuth()
  const units = useAsync(() => api.unitOverview(), [], { tables: ['units'] })
  const members = useAsync(() => api.chatMembers(), [], { tables: ['profiles'] })
  const msgs = useAsync(() => api.chatMessages(), [], { tables: ['chat_messages'] })
  const lastRead = useAsync(() => api.chatLastRead(profile?.id ?? ''), [profile?.id], { tables: ['chat_reads'] })
  const reads = useAsync(() => api.chatReads(), [], { tables: ['chat_reads'] })
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [seenFor, setSeenFor] = useState<string | null>(null)
  const [rec, setRec] = useState<{ secs: number } | null>(null)
  const recorder = useRef<{
    mr: MediaRecorder
    chunks: Blob[]
    timer: number
    stream: MediaStream
    mime: string
    ext: string
    cancel: boolean
  } | null>(null)
  const fileIn = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [ments, setMents] = useState<ChatMention[]>([])
  const [pick, setPick] = useState<{ q: string; start: number } | null>(null)
  const [hi, setHi] = useState(0)
  const [filter, setFilter] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const readAt = useRef<string | null | undefined>(undefined)
  if (readAt.current === undefined && !lastRead.loading) readAt.current = lastRead.data
  const reload = msgs.reload
  const reloadReads = reads.reload
  const count = msgs.data?.length ?? 0
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' })
  }, [count, filter])
  useEffect(() => {
    if (!profile || msgs.loading) return
    api
      .chatMarkRead(profile.id)
      .then(() => {
        window.dispatchEvent(new Event('vert-chat-read'))
        reloadReads()
      })
      .catch(() => {})
  }, [count, profile, msgs.loading])

  const options = useMemo(() => {
    if (!pick) return []
    const q = pick.q.toLowerCase()
    const us = (units.data ?? [])
      .filter((u) => !q || u.code.toLowerCase().includes(q) || u.name.toLowerCase().includes(q))
      .map((u) => ({ type: 'unit' as const, id: u.id, label: u.code, sub: u.name }))
    const ps = (members.data ?? [])
      .filter((p) => p.id !== profile?.id && (!q || p.full_name.toLowerCase().includes(q)))
      .map((p) => ({ type: 'user' as const, id: p.id, label: p.full_name, sub: t.roles[p.role] }))
    return [...ps, ...us].slice(0, 7)
  }, [pick, units.data, members.data, profile?.id])

  const onChange = (v: string, caret: number) => {
    setText(v)
    const before = v.slice(0, caret)
    const m = /(^|\s)@([^\s@]*)$/.exec(before)
    if (m) {
      setPick({ q: m[2], start: before.length - m[2].length - 1 })
      setHi(0)
    } else setPick(null)
  }
  const choose = (o: { type: 'unit' | 'user'; id: string; label: string }) => {
    if (!pick) return
    const caret = input.current?.selectionStart ?? text.length
    const next = text.slice(0, pick.start) + '@' + o.label + ' ' + text.slice(caret)
    setText(next)
    setPick(null)
    setMents((p) => [...p.filter((x) => x.id !== o.id), { type: o.type, id: o.id, label: o.label }])
    setTimeout(() => input.current?.focus(), 0)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (!pick || !options.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHi((h) => (h + 1) % options.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHi((h) => (h - 1 + options.length) % options.length)
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      choose(options[hi])
    } else if (e.key === 'Escape') setPick(null)
  }
  const post = async (body: string, extra: Parameters<typeof api.sendChat>[2] = {}) => {
    setBusy(true)
    setErr(null)
    try {
      await api.sendChat(
        body,
        ments.filter((m) => body.includes('@' + m.label)),
        { reply_to: replyTo?.id ?? null, ...extra },
      )
      setText('')
      setMents([])
      setPick(null)
      setReplyTo(null)
      reload()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim() || busy) return
    await post(text)
  }
  const sendImage = async (f: File | undefined) => {
    if (!f || !profile) return
    setBusy(true)
    setErr(null)
    try {
      const blob = await compressImage(f)
      const path = await api.uploadChatFile(profile.id, blob, 'jpg')
      setBusy(false)
      await post(text, { attachment: { path, kind: 'image' } })
    } catch (x) {
      setErr(friendlyError(x))
      setBusy(false)
    }
    if (fileIn.current) fileIn.current.value = ''
  }
  const startRec = async () => {
    setErr(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const { mime, ext } = pickAudioType()
      const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
      const r = {
        mr,
        chunks: [] as Blob[],
        timer: 0,
        stream,
        mime: mr.mimeType || mime || 'audio/webm',
        ext,
        cancel: false,
      }
      recorder.current = r
      mr.ondataavailable = (ev) => {
        if (ev.data.size) r.chunks.push(ev.data)
      }
      mr.onstop = async () => {
        clearInterval(r.timer)
        stream.getTracks().forEach((x) => x.stop())
        const secs = Math.max(1, Math.round((Date.now() - started) / 1000))
        setRec(null)
        if (r.cancel || !profile) return
        try {
          const blob = new Blob(r.chunks, { type: r.mime })
          const path = await api.uploadChatFile(profile.id, blob, r.ext)
          await post('', { attachment: { path, kind: 'audio', secs } })
        } catch (x) {
          setErr(friendlyError(x))
        }
      }
      const started = Date.now()
      mr.start()
      setRec({ secs: 0 })
      r.timer = window.setInterval(() => {
        const s = Math.round((Date.now() - started) / 1000)
        setRec({ secs: s })
        if (s >= MAX_VOICE_SECS) mr.stop()
      }, 500)
    } catch {
      setErr(t.micDenied)
    }
  }
  const stopRec = (cancel: boolean) => {
    const r = recorder.current
    if (!r) return
    r.cancel = cancel
    if (r.mr.state !== 'inactive') r.mr.stop()
  }
  const members_ = members.data ?? []
  const seen = (m: ChatMessage) => {
    const others = members_.filter((p) => p.id !== m.author_id)
    const got = (reads.data ?? []).filter((r) => r.user_id !== m.author_id && r.last_read_at >= m.created_at)
    return {
      others,
      seenBy: others.filter((p) => got.some((r) => r.user_id === p.id)),
      at: new Map(got.map((r) => [r.user_id, r.last_read_at])),
    }
  }
  const list = (msgs.data ?? []).filter(
    (m) => !filter || m.unit_id === filter || m.mentions?.some((x) => x.id === filter),
  )
  let dividerDone = false
  return (
    <div className="wa">
      <div className="wa-head">
        <div>
          <h2>{t.chatTitle}</h2>
          <small>{t.chatHint}</small>
        </div>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t.chatAllUnits}>
          <option value="">{t.chatAllUnits}</option>
          {units.data?.map((u) => (
            <option key={u.id} value={u.id}>
              [{u.code}] {u.name}
            </option>
          ))}
        </select>
      </div>
      <ErrorBox msg={msgs.error || units.error || members.error || err} />
      <div className="chat" role="log">
        {msgs.loading && !msgs.data ? (
          <Loading />
        ) : !list.length ? (
          <p className="muted">{t.chatEmpty}</p>
        ) : (
          list.map((m, i) => {
            const mine = m.author_id === profile?.id
            const showDay = i === 0 || dayOf(list[i - 1].created_at) !== dayOf(m.created_at)
            const first = !dividerDone && !mine && !!readAt.current && m.created_at > readAt.current
            if (first) dividerDone = true
            const grouped = !showDay && !first && i > 0 && list[i - 1].author_id === m.author_id
            const toMe = !mine && m.mentions?.some((x) => x.id === profile?.id)
            return (
              <div key={m.id} id={'msg-' + m.id} className="wa-row">
                {showDay && (
                  <div className="chat-day">
                    <span>{dayOf(m.created_at)}</span>
                  </div>
                )}
                {first && (
                  <div className="chat-day new">
                    <span>{t.newMessages}</span>
                  </div>
                )}
                <div className={'bubble' + (mine ? ' mine' : '') + (grouped ? ' grouped' : '') + (toMe ? ' tome' : '')}>
                  {!mine && !grouped && (
                    <div className="b-name" style={{ color: colorOf(m.author_id) }}>
                      <Avatar id={m.author_id} name={m.author_name ?? ''} size={22} /> {m.author_name}{' '}
                      <small>{m.author_role ? t.roles[m.author_role as keyof typeof t.roles] : ''}</small>
                    </div>
                  )}
                  {m.reply_to &&
                    (() => {
                      const o = (msgs.data ?? []).find((x) => x.id === m.reply_to)
                      return (
                        <button
                          type="button"
                          className="b-quote"
                          onClick={() =>
                            document.getElementById('msg-' + m.reply_to)?.scrollIntoView({ block: 'center' })
                          }
                        >
                          <b style={{ color: o ? colorOf(o.author_id) : undefined }}>{o?.author_name ?? ''}</b>
                          <span>{o ? snippet(o) : t.originalGone}</span>
                        </button>
                      )
                    })()}
                  <Media m={m} />
                  {m.body.trim() && (
                    <p>
                      <Body m={m} me={profile?.id} />
                    </p>
                  )}
                  <div className="b-meta">
                    {(mine || profile?.role === 'manager') && (
                      <span className="b-del">
                        <ConfirmButton
                          onConfirm={async () => {
                            try {
                              await api.deleteChat(m.id)
                              reload()
                            } catch (x) {
                              setErr(friendlyError(x))
                            }
                          }}
                        >
                          {t.delete}
                        </ConfirmButton>
                      </span>
                    )}
                    <button
                      type="button"
                      className="b-reply"
                      onClick={() => {
                        setReplyTo(m)
                        input.current?.focus()
                      }}
                      aria-label={t.replyTo}
                    >
                      ↩
                    </button>
                    <span className="b-time">{timeOf(m.created_at)}</span>
                    {mine &&
                      (() => {
                        const s = seen(m)
                        if (!s.others.length) return null
                        const all = s.seenBy.length === s.others.length
                        return (
                          <button
                            type="button"
                            className={'ticks' + (all ? ' all' : '')}
                            onClick={() => setSeenFor(seenFor === m.id ? null : m.id)}
                            aria-label={t.seenBy}
                          >
                            <span className="tk">{s.seenBy.length ? '✓✓' : '✓'}</span>
                            <span className="tn">
                              {s.seenBy.length}/{s.others.length}
                            </span>
                          </button>
                        )
                      })()}
                  </div>
                  {seenFor === m.id &&
                    (() => {
                      const s = seen(m)
                      return (
                        <div className="seen-pop" role="dialog" onClick={() => setSeenFor(null)}>
                          <strong>
                            {t.seenBy} ({s.seenBy.length}/{s.others.length})
                          </strong>
                          {s.seenBy.map((p) => (
                            <div key={p.id}>
                              ✓✓ {p.full_name} <small>{timeOf(s.at.get(p.id)!)}</small>
                            </div>
                          ))}
                          {s.others
                            .filter((p) => !s.seenBy.some((x) => x.id === p.id))
                            .map((p) => (
                              <div key={p.id} className="muted">
                                ✓ {p.full_name} · {t.notSeen}
                              </div>
                            ))}
                        </div>
                      )
                    })()}
                </div>
              </div>
            )
          })
        )}
        <div ref={end} />
      </div>
      <form onSubmit={send} className="chat-form">
        {pick && (
          <ul className="mention-list" role="listbox">
            {options.length ? (
              options.map((o, i) => (
                <li
                  key={o.type + o.id}
                  role="option"
                  aria-selected={i === hi}
                  className={i === hi ? 'on' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    choose(o)
                  }}
                >
                  <span className={'m-ico ' + o.type}>{o.type === 'unit' ? '🏠' : '👤'}</span>
                  <strong dir="auto">{o.label}</strong>
                  <small dir="auto">{o.sub}</small>
                </li>
              ))
            ) : (
              <li className="muted">{t.noMatch}</li>
            )}
          </ul>
        )}
        {replyTo && (
          <div className="reply-bar">
            <div>
              <b>
                {t.replyingTo} {replyTo.author_name}
              </b>
              <span>{snippet(replyTo)}</span>
            </div>
            <button type="button" onClick={() => setReplyTo(null)} aria-label={t.cancel2}>
              ✕
            </button>
          </div>
        )}
        {rec ? (
          <div className="rec-bar">
            <span className="rec-dot" /> {t.recording} {mmss(rec.secs)}
            <button type="button" className="btn small" onClick={() => stopRec(true)}>
              {t.cancel2}
            </button>
          </div>
        ) : (
          <>
            <PhotoButton className="tool" disabled={busy} ariaLabel={t.attachImage} label="📎" onFile={sendImage} />
          </>
        )}
        <input
          ref={input}
          className="chat-text"
          hidden={!!rec}
          value={text}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart ?? e.target.value.length)}
          onKeyDown={onKey}
          placeholder={t.chatPlaceholder}
          maxLength={2000}
          required
          autoComplete="off"
        />
        {rec ? (
          <button type="button" className="send" onClick={() => stopRec(false)} aria-label={t.send}>
            ➤
          </button>
        ) : text.trim() ? (
          <button className="send" disabled={busy} aria-label={t.send}>
            ➤
          </button>
        ) : (
          <button type="button" className="send mic" onClick={startRec} disabled={busy} aria-label={t.recordVoice}>
            🎤
          </button>
        )}
      </form>
    </div>
  )
}
