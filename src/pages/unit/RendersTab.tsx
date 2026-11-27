import ImagePick from '../../components/ImagePick'
import { useState, type FormEvent } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import MediaFeedback from '../../components/MediaFeedback'
import { api, friendlyError } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { t } from '../../lib/i18n'
import type { Role } from '../../lib/types'
import { Card, ConfirmButton, Empty, ErrorBox, Field, Loading, SignedImage } from '../../components/ui'

export default function RendersTab({
  unitId,
  role,
  readOnly = false,
}: {
  unitId: string
  role: Role
  readOnly?: boolean
}) {
  const { data, error, loading, reload } = useAsync(async () => {
    const items = await api.renders(unitId)
    const fb = await api.mediaFeedback(
      'render',
      items.map((i) => i.id),
    )
    return { items, ...fb }
  }, [unitId])
  const { profile } = useAuth()
  const canAdd = !readOnly && (role === 'manager' || role === 'engineer' || role === 'tech_engineer')
  const [title, setTitle] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const add = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      const path = file ? await api.upload(unitId, 'renders', file) : null
      await api.addRender(unitId, title, path)
      setTitle('')
      setFile(null)
      ;(e.target as HTMLFormElement).reset()
      reload()
    } catch (x) {
      setErr(friendlyError(x))
    } finally {
      setBusy(false)
    }
  }
  if (loading) return <Loading />
  return (
    <>
      <ErrorBox msg={error || err} />
      {canAdd && (
        <Card title={t.add}>
          <form onSubmit={add} className="form-row">
            <Field label={t.renderTitle}>
              <input required value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label={t.file}>
              <ImagePick onFiles={(f) => setFile(f[0] ?? null)} />
              {file && <small className="muted"> {file.name}</small>}
            </Field>
            <button className="btn primary" disabled={busy}>
              {busy ? t.uploading : t.add}
            </button>
          </form>
        </Card>
      )}
      {!data?.items.length && <Empty>{t.none}</Empty>}
      <div className="grid">
        {data?.items.map((r) => (
          <Card key={r.id} title={r.title}>
            {r.image_path ? (
              <SignedImage path={r.image_path} alt={r.title} />
            ) : (
              <div className="img-ph">
                <span>{t.noFile}</span>
              </div>
            )}
            {(role === 'manager' || r.created_by === profile?.id) && (
              <ConfirmButton
                onConfirm={async () => {
                  try {
                    await api.deleteRender(r.id)
                    reload()
                  } catch (x) {
                    setErr(friendlyError(x))
                  }
                }}
              >
                {t.delete}
              </ConfirmButton>
            )}
            <MediaFeedback
              kind="render"
              id={r.id}
              unitId={unitId}
              role={role}
              reactions={data.reactions.filter((x) => x.render_id === r.id)}
              comments={data.comments.filter((c) => c.render_id === r.id)}
              uid={profile!.id}
              isManager={role === 'manager'}
              reload={reload}
              readOnly={readOnly}
            />
          </Card>
        ))}
      </div>
    </>
  )
}
