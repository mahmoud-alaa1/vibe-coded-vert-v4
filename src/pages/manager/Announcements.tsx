import { useRef, useState } from 'react'
import { AnnouncementCard, Slideshow, safeUrl, useSignedUrls } from '../../components/Announcements'
import ImagePick from '../../components/ImagePick'
import { Card, ErrorBox, Field, Loading } from '../../components/ui'
import { api, friendlyError } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { compressImage, MAX_PHOTO_INPUT } from '../../lib/media'
import { fmtDate, t } from '../../lib/i18n'
import type { Announcement, AnnouncementAspect, AnnouncementAudience, AnnouncementLink } from '../../lib/types'

/** Manager tab: the master ON/OFF switch, the list of posts, and the form to write or edit one. */
const MAX_VIDEO = 15 * 1024 * 1024,
  MAX_MEDIA = 10,
  MAX_VIDEOS = 3
const SECS = [3, 5, 8, 10, 15]
const ASPECTS: AnnouncementAspect[] = ['1:1', '2:1', '3:1', '4:1']

export default function Announcements() {
  const list = useAsync(() => api.announcements(), [], { live: true, tables: ['announcements'] })
  const on = useAsync(() => api.announcementsEnabled(), [], { live: true, tables: ['announcement_settings'] })
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const enabled = !!on.data
  const flip = async () => {
    setErr(null)
    try {
      await api.setAnnouncementsEnabled(!enabled)
      on.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  if (list.loading && !list.data) return <Loading />
  return (
    <div className="stack">
      <div className="row between wrap">
        <h2>{t.an.title}</h2>
        <button
          type="button"
          className="pay-switch"
          role="switch"
          aria-checked={enabled}
          aria-label={t.an.show}
          data-testid="ann-switch"
          onClick={flip}
        >
          <span>{t.an.show}</span>
          <span className={'switch ' + (enabled ? 'on' : 'off')} aria-hidden="true">
            <b>{enabled ? 'ON' : 'OFF'}</b>
            <i />
          </span>
        </button>
      </div>
      <p className="muted small">{t.an.note}</p>
      {!enabled && <div className="alert warn">{t.an.hiddenNote}</div>}
      <ErrorBox msg={err || list.error || on.error} />
      {!editing && (
        <div>
          <button type="button" className="btn primary" onClick={() => setEditing('new')}>
            + {t.an.newPost}
          </button>
        </div>
      )}
      {editing && (
        <PostForm
          key={editing === 'new' ? 'new' : editing.id}
          post={editing === 'new' ? null : editing}
          onDone={() => {
            setEditing(null)
            list.reload()
          }}
        />
      )}
      {!list.data?.length && !editing && <p className="muted">{t.an.none}</p>}
      <div className="unit-list">
        {(list.data ?? []).map((a) => (
          <div key={a.id} className="ann-wrap">
            <AnnouncementCard a={a} />
            <span className={'badge ' + (a.audience === 'team' ? 'active' : 'done')} data-testid="ann-aud-badge">
              {a.audience === 'team' ? t.an.audTeam : t.an.audAll}
            </span>
            <div className="row wrap">
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setEditing(a)
                  window.scrollTo({ top: 0 })
                }}
              >
                {t.an.edit}
              </button>
              <button
                type="button"
                className="btn small danger"
                onClick={async () => {
                  if (!window.confirm(t.an.confirmDel)) return
                  setErr(null)
                  try {
                    await api.deleteAnnouncement(
                      a.id,
                      a.media.map((m) => m.path),
                    )
                    list.reload()
                  } catch (x) {
                    setErr(friendlyError(x))
                  }
                }}
              >
                {t.an.del}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

type Item = { path?: string; blob?: Blob; kind: 'image' | 'video'; preview?: string }

function PostForm({ post, onDone }: { post: Announcement | null; onDone: () => void }) {
  const [title, setTitle] = useState(post?.title ?? '')
  const [desc, setDesc] = useState(post?.description ?? '')
  const [links, setLinks] = useState<AnnouncementLink[]>(post?.links ?? [])
  const [items, setItems] = useState<Item[]>((post?.media ?? []).map((m) => ({ path: m.path, kind: m.kind })))
  const [secs, setSecs] = useState(post?.slide_secs ?? 5)
  const [aspect, setAspect] = useState<AnnouncementAspect>(post?.aspect ?? '1:1')
  const [audience, setAudience] = useState<AnnouncementAudience>(post?.audience ?? 'all')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const vid = useRef<HTMLInputElement>(null)
  const signed = useSignedUrls(items.filter((i) => i.path).map((i) => i.path as string))
  const urlOf = (i: Item) => i.preview ?? (i.path ? signed[i.path] : undefined)
  const ready = items.filter((i) => urlOf(i)).map((i) => ({ url: urlOf(i) as string, kind: i.kind }))
  const videos = items.filter((i) => i.kind === 'video').length
  const addImages = async (files: File[]) => {
    const room = MAX_MEDIA - items.length
    if (files.length > room) {
      setErr(t.an.tooMany)
      files = files.slice(0, Math.max(0, room))
    } else setErr(null)
    const added: Item[] = []
    for (const file of files) {
      if (file.size > MAX_PHOTO_INPUT) {
        setErr(t.photoTooBig)
        continue
      }
      try {
        const b = await compressImage(file)
        added.push({ blob: b, kind: 'image', preview: URL.createObjectURL(b) })
      } catch {
        setErr(t.error)
      }
    }
    if (added.length) setItems((x) => [...x, ...added])
  }
  const addVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('video/')) {
      setErr(t.an.notVideo)
      return
    }
    if (file.size > MAX_VIDEO) {
      setErr(t.an.videoBig)
      return
    }
    if (items.length >= MAX_MEDIA) {
      setErr(t.an.tooMany)
      return
    }
    if (videos >= MAX_VIDEOS) {
      setErr(t.an.tooManyVideos)
      return
    }
    setErr(null)
    setItems((x) => [...x, { blob: file, kind: 'video', preview: URL.createObjectURL(file) }])
  }
  const setLink = (i: number, k: keyof AnnouncementLink, v: string) =>
    setLinks(links.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const submit = async () => {
    if (!title.trim()) {
      setErr(t.an.needTitle)
      return
    }
    const clean = links.map((l) => ({ label: l.label.trim(), url: l.url.trim() })).filter((l) => l.url || l.label)
    if (clean.some((l) => !safeUrl(l.url))) {
      setErr(t.an.badUrl)
      return
    }
    setBusy(true)
    setErr(null)
    try {
      await api.saveAnnouncement(
        post?.id ?? null,
        { title, description: desc, links: clean, secs, aspect, audience },
        items.map((i) => ({ path: i.path, blob: i.blob, kind: i.kind })),
        (post?.media ?? []).map((m) => m.path),
      )
      onDone()
    } catch (x) {
      setErr(friendlyError(x))
      setBusy(false)
    }
  }
  return (
    <Card title={post ? t.an.editPost : t.an.newPost}>
      <div className="stack" data-testid="ann-form">
        <Field label={t.an.image}>
          <div className="stack">
            <span className="muted small">{t.an.videoHint}</span>
            {ready.length > 0 && <Slideshow slides={ready} secs={secs} aspect={aspect} />}
            {items.length === 0 && <span className="muted small">{t.an.imgNone}</span>}
            {items.length > 0 && (
              <div className="ann-thumbs" data-testid="ann-thumbs">
                {items.map((i, k) => (
                  <div key={k} className="ann-thumb">
                    {i.kind === 'video' ? (
                      <video src={urlOf(i)} muted playsInline preload="metadata" />
                    ) : (
                      <img src={urlOf(i)} alt="" />
                    )}
                    <button
                      type="button"
                      aria-label={t.an.rmImg}
                      onClick={() => setItems(items.filter((_, j) => j !== k))}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="row wrap">
              <ImagePick multiple onFiles={addImages} />
              <button type="button" className="btn" onClick={() => vid.current?.click()} data-testid="ann-video-btn">
                🎬 {t.an.pickVideo}
              </button>
              <input ref={vid} type="file" accept="video/*" hidden onChange={addVideo} data-testid="ann-video-input" />
            </div>
          </div>
        </Field>
        <div className="ann-opts">
          <label>
            {t.an.shape}
            <select
              value={aspect}
              onChange={(e) => setAspect(e.target.value as AnnouncementAspect)}
              data-testid="ann-aspect"
            >
              {ASPECTS.map((a) => (
                <option key={a} value={a}>
                  {a === '1:1' ? `${t.an.square} 1:1` : `${t.an.banner} ${a}`}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.an.every}
            <select value={secs} onChange={(e) => setSecs(Number(e.target.value))} data-testid="ann-secs">
              {SECS.map((n) => (
                <option key={n} value={n}>
                  {n} {t.an.sec}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Field label={t.an.audience}>
          <select
            value={audience}
            onChange={(e) => setAudience(e.target.value as AnnouncementAudience)}
            data-testid="ann-audience"
          >
            <option value="all">{t.an.audAll}</option>
            <option value="team">{t.an.audTeam}</option>
          </select>
        </Field>
        <Field label={t.an.titleL}>
          <input value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} data-testid="ann-title" />
        </Field>
        <Field label={t.an.desc}>
          <textarea
            rows={5}
            value={desc}
            maxLength={4000}
            onChange={(e) => setDesc(e.target.value)}
            data-testid="ann-desc"
          />
        </Field>
        <Field label={t.an.links}>
          <div className="stack">
            {links.map((l, i) => (
              <div key={i} className="row wrap ann-linkrow">
                <input
                  placeholder={t.an.linkLabel}
                  value={l.label}
                  maxLength={80}
                  onChange={(e) => setLink(i, 'label', e.target.value)}
                />
                <input
                  placeholder={t.an.linkUrl}
                  dir="ltr"
                  value={l.url}
                  maxLength={500}
                  onChange={(e) => setLink(i, 'url', e.target.value)}
                />
                <button
                  type="button"
                  className="btn small danger"
                  aria-label={t.an.del}
                  onClick={() => setLinks(links.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              </div>
            ))}
            {links.length < 10 && (
              <div>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setLinks([...links, { label: '', url: '' }])}
                >
                  + {t.an.addLink}
                </button>
              </div>
            )}
          </div>
        </Field>
        {post && (
          <p className="muted small">
            {t.an.updated}: {fmtDate(post.updated_at)}
          </p>
        )}
        <ErrorBox msg={err} />
        <div className="row wrap">
          <button type="button" className="btn primary" disabled={busy} onClick={submit} data-testid="ann-save">
            {t.an.publish}
          </button>
          <button type="button" className="btn" onClick={onDone}>
            {t.an.cancel}
          </button>
        </div>
      </div>
    </Card>
  )
}
