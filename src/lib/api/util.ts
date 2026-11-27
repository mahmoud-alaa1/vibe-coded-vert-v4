// Small helpers shared by the api files.

/** Unwrap a Supabase result or throw its error message. */
export function ok<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data as T
}

/** Read the message of an Edge Function error response. */
export async function errMsg(error: unknown): Promise<string> {
  try {
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      const j = await ctx.json()
      return j.error || j.message || ''
    }
  } catch {
    /* ignore */
  }
  return ''
}
