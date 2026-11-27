import { api, friendlyError } from '../../lib/api'
import { useAsync } from '../../lib/hooks'
import { fmtDate, t } from '../../lib/i18n'
import { Card, Empty, ErrorBox, Loading } from '../../components/ui'

/** Manager inbox: in-app messages sent from the support screen. */
export default function Messages() {
  const { data, error, loading, reload } = useAsync(() => api.supportMessages(), [])
  if (loading) return <Loading />
  if (error) return <ErrorBox msg={error} />
  return (
    <div className="narrow">
      <h2>{t.msgsNav}</h2>
      {!data?.length && <Empty>{t.supportNone}</Empty>}
      {data?.map((m) => (
        <Card
          key={m.id}
          title={
            <>
              {m.profiles?.full_name}{' '}
              <span className={`badge ${m.status === 'done' ? 'done' : 'active'}`}>
                {m.status === 'done' ? t.supportDone : t.supportOpen}
              </span>
            </>
          }
          actions={
            m.status !== 'done' ? (
              <button
                className="btn small"
                onClick={async () => {
                  try {
                    await api.resolveSupport(m.id)
                    reload()
                  } catch (x) {
                    alert(friendlyError(x))
                  }
                }}
              >
                {t.markDone}
              </button>
            ) : undefined
          }
        >
          <p className="muted">{fmtDate(m.created_at)}</p>
          <p>{m.message}</p>
        </Card>
      ))}
    </div>
  )
}
