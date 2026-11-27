import { useEffect, useState, type ReactNode } from 'react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'

export const Loading = () => <p className="muted">{t.loading}</p>
export const ErrorBox = ({ msg }: { msg: string | null }) =>
  msg ? (
    <div className="alert danger" role="alert">
      {msg}
    </div>
  ) : null
export const Empty = ({ children }: { children: ReactNode }) => <p className="muted empty">{children}</p>

export function Progress({ value }: { value: number }) {
  return (
    <div className="progress" aria-label={`${value}%`}>
      <div className="progress-bar" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
      <span>{value}%</span>
    </div>
  )
}

export function Card({ title, children, actions }: { title?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-head">
          <h3>{title}</h3>
          <div>{actions}</div>
        </header>
      )}
      {children}
    </section>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  )
}

/** Resolves a private storage path to a short-lived signed URL. */
export function useSignedUrl(path: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    setUrl(null)
    if (path)
      api.signedUrl(path).then((u) => {
        if (live) setUrl(u)
      })
    return () => {
      live = false
    }
  }, [path])
  return url
}

export function SignedImage({ path, alt }: { path: string; alt: string }) {
  const url = useSignedUrl(path)
  return url ? (
    <a href={url} target="_blank" rel="noreferrer">
      <img src={url} alt={alt} loading="lazy" />
    </a>
  ) : (
    <div className="img-ph" />
  )
}

export function SignedLink({ path, children }: { path: string | null; children: ReactNode }) {
  const url = useSignedUrl(path)
  if (!path) return <span className="muted">{t.noFile}</span>
  return url ? (
    <a className="btn small" href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <span className="muted">...</span>
  )
}

export function ConfirmButton({
  onConfirm,
  children,
  className = 'btn small danger',
}: {
  onConfirm: () => void
  children: ReactNode
  className?: string
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        if (window.confirm(t.confirmDelete)) onConfirm()
      }}
    >
      {children}
    </button>
  )
}
