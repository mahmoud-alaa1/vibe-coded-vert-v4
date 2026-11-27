import { useState, type FormEvent } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import MediaFeedback from '../../components/MediaFeedback'
import { api, friendlyError } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { t } from '../../lib/i18n'
import type { Role } from '../../lib/types'
import { Card, ConfirmButton, Empty, ErrorBox, Field, Loading, SignedLink } from '../../components/ui'

export default function PlansTab({
  unitId,
  role,
  readOnly = false,
}: {
  unitId: string
  role: Role
  readOnly?: boolean
}) {
  const { data, error, loading, reload } = useAsync(async () => {
    const items = await api.plans(unitId)
    const fb = await api.mediaFeedback(
      'plan',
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
    setErr(null)
    if (!file) return
    if (file.size > 50 * 1024 * 1024) {
      setErr(t.fileTooBig)
      return
    }
    setBusy(true)
    try {
      const path = await api.upload(unitId, 'plans', file)
      await api.addPlan(unitId, title, path)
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
            <Field label={t.planTitle}>
              <input required value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label={t.file}>
              <input type="file" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </Field>
            <button className="btn primary" disabled={busy}>
              {busy ? t.uploading : t.add}
            </button>
          </form>
        </Card>
      )}
      {!data?.items.length && <Empty>{t.none}</Empty>}
      <div className="grid">
        {data?.items.map((p) => (
          <Card key={p.id} title={p.title}>
            <div className="row between">
              <SignedLink path={p.file_path}>{t.open}</SignedLink>
              {(role === 'manager' || p.created_by === profile?.id) && (
                <ConfirmButton
                  onConfirm={async () => {
                    try {
                      await api.deletePlan(p.id)
                      reload()
                    } catch (x) {
                      setErr(friendlyError(x))
                    }
                  }}
                >
                  {t.delete}
                </ConfirmButton>
              )}
            </div>
            <MediaFeedback
              kind="plan"
              id={p.id}
              unitId={unitId}
              role={role}
              reactions={data.reactions.filter((x) => x.plan_id === p.id)}
              comments={data.comments.filter((c) => c.plan_id === p.id)}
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
