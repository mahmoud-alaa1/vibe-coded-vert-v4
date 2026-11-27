import { spawn } from 'child_process'
import { SignJWT } from 'jose'
import fs from 'fs'
export const SECRET = 'local-test-secret-local-test-secret-123'
export const REST = 'http://localhost:54330'
export function startRest() {
  fs.writeFileSync('pgrst.conf', `db-uri = "postgres://authenticator:pw@localhost:54329/vert"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "${SECRET}"
server-port = 54330
db-pre-request = ""
`.replace('db-pre-request = ""\n',''))
  const p = spawn('./postgrest', ['pgrst.conf'], { stdio: 'inherit' })
  return p
}
export async function token(sub, extra = {}) {
  return new SignJWT({ role: 'authenticated', sub, ...extra }).setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('2h').sign(new TextEncoder().encode(SECRET))
}
