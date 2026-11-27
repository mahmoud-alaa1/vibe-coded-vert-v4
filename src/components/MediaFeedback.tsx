import { useState } from 'react'
import { api, friendlyError } from '../lib/api'
import { fmtDate, t } from '../lib/i18n'
import type { MediaComment, MediaKind, MediaReaction } from '../lib/types'
import { ErrorBox } from './ui'
import CommentBox, { CommentMedia } from './CommentBox'

/** Like / dislike and comments under a plan or a 3D render. Same behaviour as on reports. */
export default function MediaFeedback({
  kind,
  id,
  unitId,
  reactions,
  comments,
  uid,
  isManager,
  role,
  reload,
  readOnly = false,
}: {
  kind: MediaKind
  unitId: string
  role?: string
  id: string
  reactions: MediaReaction[]
  comments: MediaComment[]
  uid: string
  isManager: boolean
  reload: () => void
  readOnly?: boolean
}) {
  const [err, setErr] = useState<string | null>(null)
  const mine = reactions.find((x) => x.user_id === uid)?.value ?? null
  const likes = reactions.filter((x) => x.value === 'like').length
  const dislikes = reactions.filter((x) => x.value === 'dislike').length
  const react = async (v: 'like' | 'dislike') => {
    try {
      await api.mediaReact(kind, id, uid, mine === v ? null : v)
      reload()
    } catch (x) {
      setErr(friendlyError(x))
    }
  }
  return (
    <>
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
            {((c.user_id === uid && role !== 'client') || isManager) && (
              <button
                className="link"
                onClick={async () => {
                  try {
                    await api.deleteMediaComment(c.id)
                    reload()
                  } catch (x) {
                    setErr(friendlyError(x))
                  }
                }}
              >
                {t.delete}
              </button>
            )}
          </div>
        ))}
        {!readOnly && (
          <CommentBox
            unitId={unitId}
            send={async (body, f) => {
              await api.addMediaComment(kind, id, body, f)
              reload()
            }}
          />
        )}
      </div>
    </>
  )
}
