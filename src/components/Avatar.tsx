import PhotoButton from './PhotoButton'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, friendlyError } from '../lib/api'
import { compressImage, MAX_PHOTO_INPUT } from '../lib/media'
import { t } from '../lib/i18n'
import { useSignedUrl } from './ui'

/** One small shared cache: who has a photo, and which unit has a photo. Reloaded after every upload. */
type Maps = { avatars: Record<string, string>; units: Record<string, string> }
let cache: Maps | null = null
let inflight: Promise<Maps> | null = null
const subs = new Set<() => void>()
function load(): Promise<Maps> {
  if (!inflight)
    inflight = Promise.all([api.profileAvatars().catch(() => []), api.unitPhotos().catch(() => [])]).then(([a, u]) => {
      const m: Maps = { avatars: {}, units: {} }
      for (const r of a) if (r.avatar_path) m.avatars[r.id] = r.avatar_path
      for (const r of u) if (r.photo_path) m.units[r.id] = r.photo_path
      cache = m
      return m
    })
  return inflight
}
export function refreshPhotos() {
  inflight = null
  load().then(() => subs.forEach((f) => f()))
}
export function usePhotos(): Maps {
  const [, tick] = useState(0)
  useEffect(() => {
    const f = () => tick((x) => x + 1)
    subs.add(f)
    if (!cache) load().then(f)
    return () => {
      subs.delete(f)
    }
  }, [])
  return cache ?? { avatars: {}, units: {} }
}

function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || '?'
  )
}

export function Avatar({
  id,
  name,
  size = 32,
  path,
}: {
  id?: string
  name: string
  size?: number
  path?: string | null
}) {
  const { avatars } = usePhotos()
  const p = path !== undefined ? path : id ? avatars[id] : null
  const url = useSignedUrl(p)
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }} aria-hidden="true">
      {url ? <img src={url} alt="" /> : initials(name)}
    </span>
  )
}

export function UnitPhoto({ unitId, className = 'unit-photo' }: { unitId: string; className?: string }) {
  const { units } = usePhotos()
  const url = useSignedUrl(units[unitId])
  return url ? <img className={className} src={url} alt="" loading="lazy" /> : null
}

/** Pick a photo, shrink it in the browser, upload, then call save(path). Shows the current photo with a remove button. */
export function PhotoPicker({
  current,
  preview,
  max,
  label,
  onUpload,
  onRemove,
  round = true,
}: {
  current: string | null
  preview: ReactNode
  max: number
  label: string
  onUpload: (blob: Blob) => Promise<void>
  onRemove: () => Promise<void>
  round?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const pick = async (f: File | undefined) => {
    if (!f) return
    setErr(null)
    if (!f.type.startsWith('image/')) {
      setErr(t.photoNotImage)
      return
    }
    if (f.size > MAX_PHOTO_INPUT) {
      setErr(t.photoTooBig)
      return
    }
    setBusy(true)
    try {
      await onUpload(await compressImage(f, max, 0.8))
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
      if (ref.current) ref.current.value = ''
    }
  }
  return (
    <div className={'photo-picker' + (round ? '' : ' wide')}>
      {preview}
      <div className="stack">
        <div className="row">
          <PhotoButton disabled={busy} label={busy ? t.uploading : current ? t.changePhoto : label} onFile={pick} />
          {current && (
            <button
              type="button"
              className="btn small danger"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await onRemove()
                } catch (x) {
                  setErr(friendlyError(x))
                } finally {
                  setBusy(false)
                }
              }}
            >
              {t.removePhoto}
            </button>
          )}
        </div>
        <small className="muted">{t.photoHint}</small>
        {err && <div className="alert err">{err}</div>}
      </div>
    </div>
  )
}
