import { useCallback, useEffect, useRef, useState } from 'react'
import { onLive } from './live'

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], opts: { live?: boolean; tables?: string[] } = {}) {
  const fnRef = useRef(fn)
  fnRef.current = fn
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    setLoading(true)
    fn()
      .then((d) => {
        if (live) {
          setData(d)
          setError(null)
        }
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  // Silent refresh when something changed elsewhere (realtime event or poll): no spinner, and no re-render if the data is identical.
  useEffect(() => {
    if (opts.live === false) return
    let alive = true
    const off = onLive(() => {
      fnRef
        .current()
        .then((d) => {
          if (alive) setData((prev) => (JSON.stringify(prev) === JSON.stringify(d) ? prev : d))
        })
        .catch(() => {})
    }, opts.tables)
    return () => {
      alive = false
      off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps])
  const reload = useCallback(() => setTick((x) => x + 1), [])
  return { data, error, loading, reload }
}
