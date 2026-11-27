import { createHash } from 'crypto'
// Local stand-in for Supabase (auth + storage + edge function) in front of a REAL Postgres + PostgREST.
// Used only for development/testing. In production the real Supabase services do this.
import http from 'http'
import fs from 'fs'
import path from 'path'
import { SignJWT, jwtVerify } from 'jose'
import pg from 'pg'
import { SECRET } from './rest.mjs'

const KEY = new TextEncoder().encode(SECRET)
const DIST = path.resolve(import.meta.dirname, '../dist')
const UPLOADS = path.resolve(import.meta.dirname, '.uploads')
fs.mkdirSync(UPLOADS, { recursive: true })
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' }

export function startServer(port = 54340, pgPort = 54329, restPort = 54330) {
  const pool = new pg.Pool({ connectionString: `postgres://postgres:pw@localhost:${pgPort}/vert`, max: 4 })
  const sign = (claims, exp = '1h') => new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).setExpirationTime(exp).sign(KEY)
  const readBody = req => new Promise(r => { const b = []; req.on('data', c => b.push(c)); req.on('end', () => r(Buffer.concat(b))) })
  const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...headers }); res.end(body == null ? '' : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)) }
  const who = async req => { try { const tok = (req.headers.authorization || '').replace(/^Bearer /, ''); const { payload } = await jwtVerify(tok, KEY); return payload } catch { return null } }
  const asUser = async (sub, fn) => { const c = await pool.connect(); try { await c.query('begin'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub })]); const r = await fn(c); await c.query('commit'); return r } catch (e) { await c.query('rollback'); throw e } finally { c.release() } }
  async function session(userRow) {
    const access = await sign({ sub: userRow.id, role: 'authenticated', aud: 'authenticated', email: userRow.email })
    const refresh = await sign({ sub: userRow.id, typ: 'refresh' }, '30d')
    const user = { id: userRow.id, aud: 'authenticated', role: 'authenticated', email: userRow.email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }
    return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: refresh, user }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const p = url.pathname
    if (req.method === 'OPTIONS') return send(res, 204, null, { 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' })
    try {
      if (p.startsWith('/rest/v1/')) {
        const body = await readBody(req)
        const h = { ...req.headers }; delete h.host; delete h.apikey
        const r = await fetch(`http://localhost:${restPort}/${p.slice(9)}${url.search}`, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body })
        const buf = Buffer.from(await r.arrayBuffer())
        const hh = {}; r.headers.forEach((v, k) => { if (!['content-encoding', 'transfer-encoding', 'content-length'].includes(k)) hh[k] = v })
        res.writeHead(r.status, { ...hh, 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': '*' }); return res.end(buf)
      }
      if (p === '/auth/v1/token') {
        const b = JSON.parse((await readBody(req)).toString() || '{}')
        const gt = url.searchParams.get('grant_type')
        if (gt === 'password') {
          const r = await pool.query('select id,email from auth.users where lower(email)=lower($1) and pw=$2', [b.email, b.password])
          if (!r.rowCount) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 400, msg: 'Invalid login credentials' })
          return send(res, 200, await session(r.rows[0]))
        }
        if (gt === 'refresh_token') {
          try { const { payload } = await jwtVerify(b.refresh_token, KEY); const r = await pool.query('select id,email from auth.users where id=$1', [payload.sub]); return send(res, 200, await session(r.rows[0])) } catch { return send(res, 400, { error: 'invalid_grant' }) }
        }
      }
      if (p === '/auth/v1/user') {
        const u = await who(req); if (!u) return send(res, 401, { msg: 'unauthorized' })
        if (req.method === 'PUT') { const b = JSON.parse((await readBody(req)).toString()); if (b.password) await pool.query('update auth.users set pw=$1 where id=$2', [b.password, u.sub]) }
        const r = await pool.query('select id,email from auth.users where id=$1', [u.sub])
        return send(res, 200, { id: u.sub, aud: 'authenticated', role: 'authenticated', email: r.rows[0]?.email, app_metadata: {}, user_metadata: {} })
      }
      if (p === '/auth/v1/logout') return send(res, 204, null)

      // storage
      let m
      if ((m = p.match(/^\/storage\/v1\/object\/sign\/vert-files\/(.+)$/)) && req.method === 'GET') {
        try { const { payload } = await jwtVerify(url.searchParams.get('token'), KEY); if (payload.path !== decodeURIComponent(m[1])) throw 0
          const f = path.join(UPLOADS, createHash('md5').update(payload.path).digest('hex')); const meta = JSON.parse(fs.readFileSync(f + '.meta'))
          res.writeHead(200, { 'Content-Type': meta.type, 'Access-Control-Allow-Origin': '*' }); return res.end(fs.readFileSync(f)) } catch { return send(res, 403, { error: 'forbidden' }) }
      }
      if ((m = p.match(/^\/storage\/v1\/object\/sign\/vert-files\/(.+)$/)) && req.method === 'POST') {
        const u = await who(req); if (!u) return send(res, 401, { error: 'unauthorized' })
        const name = decodeURIComponent(m[1])
        const ok = await asUser(u.sub, c => c.query("select 1 from storage.objects where bucket_id='vert-files' and name=$1", [name]).then(r => r.rowCount > 0)).catch(() => false)
        if (!ok) return send(res, 400, { error: 'Object not found', statusCode: '404' })
        return send(res, 200, { signedURL: `/object/sign/vert-files/${m[1]}?token=${await sign({ path: name })}` })
      }
      if ((m = p.match(/^\/storage\/v1\/object\/vert-files\/(.+)$/)) && ['POST', 'PUT'].includes(req.method)) {
        const u = await who(req); if (!u) return send(res, 401, { error: 'unauthorized' })
        const name = decodeURIComponent(m[1])
        const raw = await readBody(req)
        const ct = req.headers['content-type'] || 'application/octet-stream'
        let fileBuf = raw, ftype = ct
        if (ct.startsWith('multipart/')) { const fd = await new Response(raw, { headers: { 'content-type': ct } }).formData(); const f = [...fd.values()].find(v => typeof v !== 'string'); fileBuf = Buffer.from(await f.arrayBuffer()); ftype = f.type || 'application/octet-stream' }
        try { await asUser(u.sub, c => c.query("insert into storage.objects(bucket_id,name,owner) values ('vert-files',$1,$2)", [name, u.sub])) } catch { return send(res, 403, { error: 'new row violates row-level security policy', statusCode: '403', message: 'new row violates row-level security policy' }) }
        const f = path.join(UPLOADS, createHash('md5').update(name).digest('hex')); fs.writeFileSync(f, fileBuf); fs.writeFileSync(f + '.meta', JSON.stringify({ type: ftype }))
        return send(res, 200, { Key: `vert-files/${name}`, Id: 'x' })
      }

      // edge function stand-in (same rules as supabase/functions/admin-users)
      if (p === '/functions/v1/admin-users' && req.method === 'POST') {
        const u = await who(req); if (!u) return send(res, 401, { error: 'غير مصرح' })
        const me = (await pool.query('select role,active from public.profiles where id=$1', [u.sub])).rows[0]
        if (!me || me.role !== 'manager' || !me.active) return send(res, 403, { error: 'للمدير فقط' })
        const b = JSON.parse((await readBody(req)).toString())
        if (b.action === 'create') {
          if (!['manager', 'engineer', 'tech_engineer', 'supervisor', 'accountant', 'client'].includes(b.role) || !b.email || String(b.password || '').length < 8) return send(res, 400, { error: 'بيانات غير صحيحة' })
          if ((await pool.query('select 1 from auth.users where lower(email)=lower($1)', [b.email])).rowCount) return send(res, 400, { error: 'البريد مسجل بالفعل' })
          const r = await pool.query('insert into auth.users(email,pw) values ($1,$2) returning id', [b.email, b.password])
          await pool.query('insert into public.profiles(id,email,full_name,phone,role) values ($1,$2,$3,$4,$5)', [r.rows[0].id, b.email, b.full_name || '', b.phone || null, b.role])
          return send(res, 200, { id: r.rows[0].id })
        }
        if (b.action === 'reset_password') { await pool.query('update auth.users set pw=$1 where id=$2', [b.password, b.id]); return send(res, 200, { ok: true }) }
        if (b.action === 'update_email') {
          const email = String(b.email || '').trim().toLowerCase()
          if (!b.id || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { error: 'بريد غير صحيح' })
          if ((await pool.query('select 1 from auth.users where lower(email)=$1 and id<>$2', [email, b.id])).rowCount) return send(res, 400, { error: 'البريد مسجل بالفعل' })
          await pool.query('update auth.users set email=$1 where id=$2', [email, b.id]); await pool.query('update public.profiles set email=$1 where id=$2', [email, b.id])
          return send(res, 200, { ok: true })
        }
        return send(res, 400, { error: 'unknown' })
      }

      // static
      let f = path.join(DIST, p === '/' ? 'index.html' : p)
      if (!f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(DIST, 'index.html')
      res.writeHead(200, { 'Content-Type': mime[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f))
    } catch (e) { console.error(e); send(res, 500, { error: String(e) }) }
  })
  server.listen(port)
  return { server, pool, close: () => { server.close(); return pool.end() } }
}
