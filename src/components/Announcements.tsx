import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../auth/AuthProvider'
import { useAsync } from '../lib/hooks'
import { fmtDate, t } from '../lib/i18n'
import type { Announcement } from '../lib/types'

export const safeUrl = (u: string) => /^https?:\/\/\S{3,}$/i.test(u.trim())
export type Slide = { url: string; kind: 'image' | 'video' }

/** A short silent clip: starts by itself, no sound, loops, and only plays while it is on screen and is the slide being shown. */
export function LoopVideo({ src, className, active = true }: { src: string; className?: string; active?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [seen, setSeen] = useState(true)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.muted = true
    v.defaultMuted = true
    if (typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((es) => es.forEach((e) => setSeen(e.isIntersecting)), { threshold: 0.25 })
    io.observe(v)
    return () => io.disconnect()
  }, [src])
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (seen && active) v.play().catch(() => {})
    else v.pause()
  }, [seen, active, src])
  return (
    <video
      ref={ref}
      className={className}
      src={src}
      muted
      loop
      playsInline
      autoPlay
      preload="metadata"
      controls={false}
      disablePictureInPicture
      data-testid="ann-video"
    />
  )
}

/** Slides that fade into each other every `secs` seconds, with dots. Only runs while on screen and the page is visible. One slide: no timer, no dots. */
export function Slideshow({ slides, secs, aspect }: { slides: Slide[]; secs: number; aspect: string }) {
  const [i, setI] = useState(0)
  const [seen, setSeen] = useState(true)
  const box = useRef<HTMLDivElement>(null)
  const n = slides.length
  useEffect(() => {
    if (i >= n) setI(0)
  }, [n, i])
  useEffect(() => {
    const el = box.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((es) => es.forEach((e) => setSeen(e.isIntersecting)), { threshold: 0.25 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (n < 2 || !seen) return
    const id = window.setInterval(
      () => {
        if (document.visibilityState !== 'hidden') setI((x) => (x + 1) % n)
      },
      Math.max(2, secs) * 1000,
    )
    return () => window.clearInterval(id)
  }, [n, secs, seen])
  if (!n) return null
  const [w, h] = aspect.split(':').map(Number)
  return (
    <div
      ref={box}
      className="ann-media uc-photo"
      style={{ aspectRatio: `${w} / ${h}` }}
      data-testid="ann-media"
      data-aspect={aspect}
      data-index={i}
    >
      {slides.map((s, k) => (
        <div key={k} className={'ann-slide' + (k === i ? ' on' : '')} aria-hidden={k !== i}>
          {s.kind === 'video' ? (
            <LoopVideo className="ann-fill" src={s.url} active={k === i} />
          ) : (
            <img className="ann-fill" src={s.url} alt="" loading={k === 0 ? 'eager' : 'lazy'} />
          )}
        </div>
      ))}
      {n > 1 && (
        <div className="ann-dots" aria-hidden="true">
          {slides.map((_, k) => (
            <i key={k} className={k === i ? 'on' : ''} />
          ))}
        </div>
      )}
    </div>
  )
}

/** Signed links for a list of storage paths (kept in order; a missing one stays empty until it loads). */
export function useSignedUrls(paths: string[]) {
  const key = paths.join('|')
  const [urls, setUrls] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    Promise.all(paths.map(async (p) => [p, await api.signedUrl(p)] as const)).then((r) => {
      if (live) setUrls(Object.fromEntries(r.filter((x) => x[1]).map((x) => [x[0], x[1] as string])))
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return urls
}

/** One post: slides on top, title under it, description, links, and the date of the last update at the bottom. */
export function AnnouncementCard({ a }: { a: Announcement }) {
  const urls = useSignedUrls(a.media.map((m) => m.path))
  const slides: Slide[] = a.media.filter((m) => urls[m.path]).map((m) => ({ url: urls[m.path], kind: m.kind }))
  return (
    <article className="card unit-card wide ann-card" data-testid="ann-card">
      {a.media.length > 0 &&
        (slides.length === a.media.length ? (
          <Slideshow slides={slides} secs={a.slide_secs} aspect={a.aspect} />
        ) : (
          <div className="ann-media uc-photo" style={{ aspectRatio: a.aspect.replace(':', ' / ') }} />
        ))}
      <h3 className="ann-title">{a.title}</h3>
      {a.description && <p className="ann-desc">{a.description}</p>}
      {a.links?.length > 0 && (
        <ul className="ann-links">
          {a.links
            .filter((l) => safeUrl(l.url))
            .map((l, i) => (
              <li key={i}>
                <a href={l.url.trim()} target="_blank" rel="noopener noreferrer nofollow">
                  🔗 {l.label || l.url}
                </a>
              </li>
            ))}
        </ul>
      )}
      <div className="ann-date muted small">{fmtDate(a.updated_at)}</div>
    </article>
  )
}

/** Home-page card for every signed-in user: shows the posts while the manager has the switch ON, otherwise nothing. */
export default function AnnouncementsSection() {
  const { profile } = useAuth()
  const list = useAsync(() => api.announcements(), [profile?.id], {
    live: true,
    tables: ['announcements', 'announcement_settings'],
  })
  const on = useAsync(() => api.announcementsEnabled(), [profile?.id], {
    live: true,
    tables: ['announcement_settings'],
  })
  if (!on.data || !list.data?.length) return null
  return (
    <section className="ann-section" data-testid="ann-section">
      <h2>{t.an.cardHead}</h2>
      <div className="unit-list">
        {list.data.map((a) => (
          <AnnouncementCard key={a.id} a={a} />
        ))}
      </div>
    </section>
  )
}
