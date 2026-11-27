import { useState, type FormEvent } from 'react'
import { api, friendlyError } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { t } from '../lib/i18n'
import { Card, ErrorBox, Field } from './ui'

/** Manager-only (Settings > بيانات الاختيار): the ready list of timeline items ("البنود"). The timeline picks from it. */
export default function ItemNames() {
  const list = useAsync(() => api.itemNames(), [])
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const add = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    try {
      await api.addItemName(name)
      setName('')
      list.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  const del = async (id: string) => {
    setErr(null)
    try {
      await api.deleteItemName(id)
      list.reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  return (
    <Card title={t.sel.itemsTitle}>
      <p className="muted small">{t.sel.itemsNote}</p>
      <ul className="cat-chips">
        {list.data?.map((c) => (
          <li key={c.id} className="cat-chip">
            <span>{c.name}</span>
            <button type="button" className="chip-x" aria-label={t.cr.catRemove} onClick={() => del(c.id)}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="stack">
        <Field label={t.sel.itemName}>
          <input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <ErrorBox msg={err} />
        <div className="row">
          <button className="btn primary">{t.sel.itemAdd}</button>
        </div>
      </form>
    </Card>
  )
}
