import { useRef } from 'react'
import { t } from '../lib/i18n'

/** Photo input with two options: open the camera, or choose from the gallery. Images only (any format). */
export default function ImagePick({
  multiple = false,
  onFiles,
  extraAccept,
}: {
  multiple?: boolean
  onFiles: (f: File[]) => void
  extraAccept?: string
}) {
  const cam = useRef<HTMLInputElement>(null),
    gal = useRef<HTMLInputElement>(null)
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = Array.from(e.target.files ?? [])
    if (f.length) onFiles(f)
    e.target.value = ''
  }
  return (
    <span className="image-pick">
      <button type="button" className="btn" onClick={() => cam.current?.click()}>
        📷 {t.takePhoto}
      </button>
      <button type="button" className="btn" onClick={() => gal.current?.click()}>
        🖼️ {t.pickPhoto}
      </button>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={take} />
      <input
        ref={gal}
        type="file"
        accept={extraAccept ? 'image/*,' + extraAccept : 'image/*'}
        multiple={multiple}
        hidden
        onChange={take}
      />
    </span>
  )
}
