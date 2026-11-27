import { useState, type FormEvent } from 'react'
import { api, friendlyError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { t } from '../lib/i18n'
import { Card, ErrorBox, Field } from './ui'

/** Manager-only (Settings): the ready list of craftsman trades. */
export default function CraftsmanTrades() {
  const cats = useAsync(() => api.craftsmanTrades(), [])
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const add = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    try {
      await api.addCraftsmanTrade(name)
      setName('')
      cats.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  const del = async (id: string) => {
    setErr(null)
    try {
      await api.deleteCraftsmanTrade(id)
      cats.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  return (
    <Card title={t.cr.catsTitle}>
      <p className="muted small">{t.cr.catNote}</p>
      <ul className="cat-chips">
        {cats.data?.map((c) => (
          <li key={c.id} className="cat-chip">
            <span>{c.name}</span>
            <button type="button" className="chip-x" aria-label={t.cr.catRemove} onClick={() => del(c.id)}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="stack">
        <Field label={t.cr.catName}>
          <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <ErrorBox msg={err} />
        <div className="row">
          <button className="btn primary">{t.cr.catAdd}</button>
        </div>
      </form>
    </Card>
  )
}
