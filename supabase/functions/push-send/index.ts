// Edge Function: sends Web Push messages. Called only by the database (pg_net) with the shared secret header.
// Deploy: supabase functions deploy push-send --no-verify-jwt
// Secrets: VAPID_PRIVATE_KEY, VAPID_PUBLIC_KEY, VAPID_SUBJECT, PUSH_SECRET (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  if (req.headers.get('x-push-secret') !== Deno.env.get('PUSH_SECRET')) return json({ error: 'unauthorized' }, 401)
  try {
    webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@vert.invalid', Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!)
    const b = await req.json()
    const payload = JSON.stringify({ title: String(b.title ?? 'VERT').slice(0, 100), body: String(b.body ?? '').slice(0, 140), url: String(b.url ?? '') })
    // Test mode: send to one explicit subscription (used to check the sender works; nothing is stored).
    if (b.test) {
      const r = await webpush.sendNotification(b.test, payload, { TTL: 60 })
      return json({ ok: true, status: r.statusCode })
    }
    const users: string[] = Array.isArray(b.users) ? b.users.filter((x: unknown) => typeof x === 'string').slice(0, 200) : []
    if (!users.length) return json({ sent: 0 })
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: subs } = await admin.from('push_subscriptions').select('id,endpoint,p256dh,auth').in('user_id', users)
    let sent = 0; const dead: string[] = []
    await Promise.all((subs ?? []).map(async (s) => {
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: 'high' }); sent++ }
      catch (e) { const code = (e as { statusCode?: number }).statusCode; if (code === 404 || code === 410) dead.push(s.id) }
    }))
    if (dead.length) await admin.from('push_subscriptions').delete().in('id', dead)
    return json({ sent, removed: dead.length })
  } catch (e) { return json({ error: String((e as Error).message ?? e) }, 500) }
})
