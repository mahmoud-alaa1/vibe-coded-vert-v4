import { useRef, useState } from 'react'
import { t } from '../lib/i18n'

/** One button that opens a small menu: camera or gallery. Images only. Calls onFile with the chosen picture. */
export default function PhotoButton({
  onFile,
  className = 'btn small',
  disabled = false,
  label,
  ariaLabel,
}: {
  onFile: (f: File | undefined) => void
  className?: string
  disabled?: boolean
  label: React.ReactNode
  ariaLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const cam = useRef<HTMLInputElement>(null),
    gal = useRef<HTMLInputElement>(null)
  const done = (e: React.ChangeEvent<HTMLInputElement>) => {
    setOpen(false)
    onFile(e.target.files?.[0])
    e.target.value = ''
  }
  return (
    <span className="photo-btn">
      <button
        type="button"
        className={className}
        disabled={disabled}
        aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
      </button>
      {open && (
        <span className="photo-menu" role="menu">
          <button type="button" role="menuitem" onClick={() => cam.current?.click()}>
            📷 {t.takePhoto}
          </button>
          <button type="button" role="menuitem" onClick={() => gal.current?.click()}>
            🖼️ {t.pickPhoto}
          </button>
        </span>
      )}
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={done} />
      <input ref={gal} type="file" accept="image/*" hidden onChange={done} />
    </span>
  )
}
