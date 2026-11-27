import ImagePick from '../../components/ImagePick'
import { useState, type FormEvent } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { api, friendlyError } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { fmtDate, t } from '../../lib/i18n'
import { Link } from 'react-router-dom'
import CommentBox, { CommentMedia } from '../../components/CommentBox'
import type { Comment, Reaction, Report } from '../../lib/types'
import { Card, ConfirmButton, Empty, ErrorBox, Field, Loading, SignedImage } from '../../components/ui'

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
const OTHER = '__other'

export default function ReportsTab({
  unitId,
  onChange,
  readOnly = false,
}: {
  unitId: string
  stopped: boolean
  onChange: () => void
  readOnly?: boolean
}) {
  const { profile } = useAuth()
  const { data, error, loading, reload } = useAsync(async () => {
    const [reports, items, legacy] = await Promise.all([
      api.reports(unitId),
      api.timeline(unitId),
      api.workItems(unitId),
    ])
    const ids = reports.map((r) => r.id)
    const [reactions, comments] = await Promise.all([api.reactions(ids), api.comments(ids)])
    return { reports, reactions, comments, items, legacy }
  }, [unitId])
  const [itemId, setItemId] = useState('')
  const [room, setRoom] = useState('')
  const [custom, setCustom] = useState('')
  const [desc, setDesc] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const canAdd =
    !readOnly && (profile?.role === 'engineer' || profile?.role === 'supervisor' || profile?.role === 'manager')

  const add = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      const photos: string[] = []
      for (const f of files) photos.push(await api.upload(unitId, 'reports', f))
      const place = room === OTHER ? custom.trim() : room
      await api.addReport({
        unit_id: unitId,
        work_item: 'other',
        description: desc,
        is_new_work: false,
        photos,
        report_date: today(),
        timeline_item_id: itemId,
        place,
      })
      setDesc('')
      setFiles([])
      setItemId('')
      setRoom('')
      setCustom('')
      ;(e.target as HTMLFormElement).reset()
      reload()
      onChange()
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
        <Card title={t.newReport}>
          <form onSubmit={add} className="stack">
            {!data?.items.length && (
              <div className="alert warn">
                {t.noTimelineItems}{' '}
                <Link to={profile?.role === 'manager' ? `/manager/timeline/${unitId}` : `/timeline/${unitId}`}>
                  {t.openTimeline}
                </Link>
              </div>
            )}
            <Field label={t.item}>
              <select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
                <option value="">{t.chooseReportItem}</option>
                {data?.items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t.place}>
              <select required value={room} onChange={(e) => setRoom(e.target.value)}>
                <option value="">{t.choosePlace}</option>
                {t.rooms.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
                <option value={OTHER}>{t.otherPlace}</option>
              </select>
            </Field>
            {room === OTHER && (
              <Field label={t.otherPlace}>
                <input required maxLength={80} value={custom} onChange={(e) => setCustom(e.target.value)} />
              </Field>
            )}
            <Field label={t.notes}>
              <textarea required rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} />
            </Field>
            <Field label={t.photos}>
              <ImagePick multiple onFiles={(f) => setFiles((p) => [...p, ...f])} />
              {files.length > 0 && (
                <small className="muted">
                  {' '}
                  {files.length} 📎{' '}
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault()
                      setFiles([])
                    }}
                  >
                    ✕
                  </a>
                </small>
              )}
            </Field>
            <p className="muted">
              {t.dateAuto}: {fmtDate(today())}
            </p>
            <button className="btn primary" disabled={busy || !data?.items.length}>
              {busy ? t.uploading : t.add}
            </button>
          </form>
        </Card>
      )}
      {!data?.reports.length && <Empty>{t.noReports}</Empty>}
      {data?.reports.map((r) => (
        <ReportCard
          key={r.id}
          r={r}
          itemTitle={
            data.items.find((i) => i.id === r.timeline_item_id)?.title ??
            data.legacy.find((i) => i.id === r.work_item_id)?.title
          }
          reactions={data.reactions.filter((x) => x.report_id === r.id)}
          comments={data.comments.filter((c) => c.report_id === r.id)}
          uid={profile!.id}
          isManager={profile!.role === 'manager'}
          reload={reload}
          readOnly={readOnly}
        />
      ))}
    </>
  )
}

function ReportCard({
  r,
  itemTitle,
  reactions,
  comments,
  uid,
  isManager,
  reload,
  readOnly,
}: {
  readOnly?: boolean
  r: Report
  itemTitle?: string
  reactions: Reaction[]
  comments: Comment[]
  uid: string
  isManager: boolean
  reload: () => void
}) {
  const me = useAuth().profile?.role
  const [err, setErr] = useState<string | null>(null)
  const mine = reactions.find((x) => x.user_id === uid)?.value ?? null
  const likes = reactions.filter((x) => x.value === 'like').length
  const dislikes = reactions.filter((x) => x.value === 'dislike').length
  const react = async (v: 'like' | 'dislike') => {
    try {
      await api.react(r.id, uid, mine === v ? null : v)
      reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  return (
    <Card
      title={
        <>
          {itemTitle ?? t.workItems[r.work_item]} {r.place && <span className="code-chip">📍 {r.place}</span>}{' '}
          {r.is_new_work && <span className="badge active">{t.newWork}</span>}
        </>
      }
      actions={
        (isManager || r.author_id === uid) && (
          <ConfirmButton
            onConfirm={async () => {
              await api.deleteReport(r.id)
              reload()
            }}
          >
            {t.delete}
          </ConfirmButton>
        )
      }
    >
      <p className="muted">
        {fmtDate(r.report_date)} · {t.by} {r.author_name}
      </p>
      <p>{r.description}</p>
      {r.photos.length > 0 && (
        <div className="photos">
          {r.photos.map((p) => (
            <SignedImage key={p} path={p} alt={r.description} />
          ))}
        </div>
      )}
      {readOnly ? (
        <p className="muted">
          👍 {likes} · 👎 {dislikes}
        </p>
      ) : (
        <div className="row reactions">
          <button
            className={`btn small ${mine === 'like' ? 'primary' : ''}`}
            onClick={() => react('like')}
            aria-pressed={mine === 'like'}
          >
            👍 {t.like} ({likes})
          </button>
          <button
            className={`btn small ${mine === 'dislike' ? 'danger-fill' : ''}`}
            onClick={() => react('dislike')}
            aria-pressed={mine === 'dislike'}
          >
            👎 {t.dislike} ({dislikes})
          </button>
        </div>
      )}
      <ErrorBox msg={err} />
      <div className="comments">
        <h4>
          {t.comments} ({comments.length})
        </h4>
        {comments.map((c) => (
          <div key={c.id} className="comment">
            <strong>{c.author_name}</strong>{' '}
            <small className="muted">
              {c.author_role ? t.roles[c.author_role as keyof typeof t.roles] : ''} · {fmtDate(c.created_at)}
            </small>
            {c.body && <p>{c.body}</p>}
            <CommentMedia c={c} />
            {((c.user_id === uid && me !== 'client') || isManager) && (
              <button
                className="link"
                onClick={async () => {
                  await api.deleteComment(c.id)
                  reload()
                }}
              >
                {t.delete}
              </button>
            )}
          </div>
        ))}
        {(!readOnly || me === 'engineer') && (
          <CommentBox
            unitId={r.unit_id}
            send={async (body, f) => {
              await api.addComment(r.id, body, f)
              reload()
            }}
          />
        )}
      </div>
    </Card>
  )
}
