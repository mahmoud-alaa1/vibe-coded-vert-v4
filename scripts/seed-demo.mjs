// Optional: create the demo users on a Supabase project, then paste supabase/seed_data.sql into the SQL editor.
// Usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD=... node scripts/seed-demo.mjs
// The service key is a secret: run this on your own machine only, never put it in the app or in git.
import { createClient } from '@supabase/supabase-js'
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DEMO_PASSWORD } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !DEMO_PASSWORD) { console.error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DEMO_PASSWORD'); process.exit(1) }
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const users = [
  ['manager@vert.test', 'manager', 'المدير'], ['eng1@vert.test', 'engineer', 'م. كريم'], ['eng2@vert.test', 'engineer', 'م. هاني'],
  ['acc@vert.test', 'accountant', 'المحاسب'], ['clienta@vert.test', 'client', 'أحمد (عميل أ)'], ['clientb@vert.test', 'client', 'منى (عميل ب)'],
]
for (const [email, role, full_name] of users) {
  const { data, error } = await admin.auth.admin.createUser({ email, password: DEMO_PASSWORD, email_confirm: true })
  if (error) { console.error(email, error.message); continue }
  const { error: e2 } = await admin.from('profiles').insert({ id: data.user.id, email, full_name, role })
  console.log(email, e2 ? e2.message : 'created')
}
