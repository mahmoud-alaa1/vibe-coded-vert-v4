import { useState, type FormEvent } from 'react'
import { api, friendlyError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { t } from '../lib/i18n'
import { Card, ErrorBox, Field } from './ui'

/** Manager-only (Settings): the ready list of supplier categories. */
export default function SupplierCategories() {
  const cats = useAsync(() => api.supplierCategories(), [])
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const add = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    try {
      await api.addSupplierCategory(name)
      setName('')
      cats.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  const del = async (id: string) => {
    setErr(null)
    try {
      await api.deleteSupplierCategory(id)
      cats.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  return (
    <Card title={t.sup.catsTitle}>
      <p className="muted small">{t.sup.catNote}</p>
      <ul className="cat-chips">
        {cats.data?.map((c) => (
          <li key={c.id} className="cat-chip">
            <span>{c.name}</span>
            <button type="button" className="chip-x" aria-label={t.sup.catRemove} onClick={() => del(c.id)}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="stack">
        <Field label={t.sup.catName}>
          <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <ErrorBox msg={err} />
        <div className="row">
          <button className="btn primary">{t.sup.catAdd}</button>
        </div>
      </form>
    </Card>
  )
}
