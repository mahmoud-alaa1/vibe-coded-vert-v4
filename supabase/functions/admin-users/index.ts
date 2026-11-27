// Edge Function: lets a MANAGER create users / reset passwords. Uses the service key server-side only.
// Deploy: supabase functions deploy admin-users   (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY are injected automatically)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    })
    const { data: u } = await caller.auth.getUser()
    if (!u?.user) return json({ error: 'غير مصرح' }, 401)
    const { data: me } = await admin.from('profiles').select('role, active').eq('id', u.user.id).maybeSingle()
    if (!me || me.role !== 'manager' || !me.active) return json({ error: 'للمدير فقط' }, 403)

    const body = await req.json()
    if (body.action === 'create') {
      const { email, password, full_name, phone, role } = body
      if (!['manager', 'engineer', 'tech_engineer', 'supervisor', 'accountant', 'client'].includes(role)) return json({ error: 'دور غير صحيح' }, 400)
      if (!email || !password || String(password).length < 8) return json({ error: 'البريد وكلمة مرور (8 أحرف) مطلوبان' }, 400)
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
      if (error) return json({ error: error.message.includes('already') ? 'البريد مسجل بالفعل' : error.message }, 400)
      const { error: pe } = await admin.from('profiles').insert({ id: data.user.id, email, full_name: full_name ?? '', phone: phone || null, role })
      if (pe) { await admin.auth.admin.deleteUser(data.user.id); return json({ error: pe.message }, 400) }
      return json({ id: data.user.id })
    }
    if (body.action === 'reset_password') {
      if (!body.id || !body.password || String(body.password).length < 8) return json({ error: 'كلمة مرور 8 أحرف على الأقل' }, 400)
      const { error } = await admin.auth.admin.updateUserById(body.id, { password: body.password })
      if (error) return json({ error: error.message }, 400)
      return json({ ok: true })
    }
    if (body.action === 'update_email') {
      const email = String(body.email ?? '').trim().toLowerCase()
      if (!body.id || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'بريد غير صحيح' }, 400)
      const { error } = await admin.auth.admin.updateUserById(body.id, { email, email_confirm: true })
      if (error) return json({ error: error.message.includes('already') ? 'البريد مسجل بالفعل' : error.message }, 400)
      const { error: pe } = await admin.from('profiles').update({ email }).eq('id', body.id)
      if (pe) return json({ error: pe.message }, 400)
      return json({ ok: true })
    }
    return json({ error: 'إجراء غير معروف' }, 400)
  } catch (e) {
    return json({ error: String(e) }, 500)
  }
})
