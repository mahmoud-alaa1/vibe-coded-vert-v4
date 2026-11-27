import PhotoButton from './PhotoButton'
import { useRef, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { api, friendlyError } from '../lib/api'
import { t } from '../lib/i18n'
import { compressImage, MAX_VOICE_SECS, pickAudioType } from '../lib/media'
import type { CommentFile } from '../lib/types'
import { ErrorBox, useSignedUrl } from './ui'

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/** The photo or voice note of a comment (shown under its text). */
export function CommentMedia({
  c,
}: {
  c: { attachment_path?: string | null; attachment_kind?: 'image' | 'audio' | null; attachment_secs?: number | null }
}) {
  const url = useSignedUrl(c.attachment_path ?? null)
  if (!c.attachment_path) return null
  if (c.attachment_kind === 'image')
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
      {c.attachment_secs != null && <small>{mmss(c.attachment_secs)}</small>}
    </div>
  )
}

/** Comment form: text, a photo (📷) or a voice note (🎤). `send` receives the text and the optional file. */
export default function CommentBox({
  unitId,
  send,
}: {
  unitId: string
  send: (body: string, file?: CommentFile) => Promise<void>
}) {
  const { profile } = useAuth()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [rec, setRec] = useState<{ secs: number } | null>(null)
  const fileIn = useRef<HTMLInputElement>(null)
  const recorder = useRef<{ mr: MediaRecorder; cancel: boolean } | null>(null)

  const post = async (body: string, file?: CommentFile) => {
    setBusy(true)
    setErr(null)
    try {
      await send(body.trim(), file)
      setText('')
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (text.trim() && !busy) await post(text)
  }
  const sendImage = async (f: File | undefined) => {
    if (!f || !profile) return
    setBusy(true)
    setErr(null)
    try {
      if (!f.type.startsWith('image/')) throw new Error(t.photoNotImage)
      const path = await api.uploadCommentFile(unitId, profile.id, await compressImage(f), 'jpg')
      await send(text.trim(), { path, kind: 'image' })
      setText('')
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
      if (fileIn.current) fileIn.current.value = ''
    }
  }
  const startRec = async () => {
    setErr(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const { mime, ext } = pickAudioType()
      const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
      const chunks: Blob[] = []
      const type = mr.mimeType || mime || 'audio/webm'
      const r = { mr, cancel: false }
      recorder.current = r
      const started = Date.now()
      let timer = 0
      mr.ondataavailable = (ev) => {
        if (ev.data.size) chunks.push(ev.data)
      }
      mr.onstop = async () => {
        clearInterval(timer)
        stream.getTracks().forEach((x) => x.stop())
        setRec(null)
        if (r.cancel || !profile) return
        const secs = Math.max(1, Math.round((Date.now() - started) / 1000))
        setBusy(true)
        try {
          const path = await api.uploadCommentFile(unitId, profile.id, new Blob(chunks, { type }), ext)
          await send('', { path, kind: 'audio', secs })
        } catch (x) {
          setErr(friendlyError(x))
        } finally {
          setBusy(false)
        }
      }
      mr.start()
      setRec({ secs: 0 })
      timer = window.setInterval(() => {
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

  return (
    <>
      <ErrorBox msg={err} />
      <form onSubmit={submit} className="row comment-form">
        {rec ? (
          <>
            <span className="rec-dot" aria-live="polite">
              ● {t.recording} {mmss(rec.secs)}
            </span>
            <button type="button" className="btn small" onClick={() => stopRec(true)}>
              {t.cancel2}
            </button>
            <button type="button" className="btn small primary" onClick={() => stopRec(false)} aria-label={t.send}>
              ➤
            </button>
          </>
        ) : (
          <>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t.addComment} maxLength={1000} />
            <PhotoButton disabled={busy} ariaLabel={t.attachImage} label="📷" onFile={sendImage} />
            {text.trim() ? (
              <button className="btn small primary" disabled={busy}>
                {t.send}
              </button>
            ) : (
              <button type="button" className="btn small" disabled={busy} onClick={startRec} aria-label={t.recordVoice}>
                🎤
              </button>
            )}
          </>
        )}
      </form>
    </>
  )
}
