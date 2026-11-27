// Local test database: embedded Postgres + auth/storage stubs + migrations + seed.
import EmbeddedPostgres from 'embedded-postgres'
import pg from 'pg'
import fs from 'fs'
import { execFileSync } from 'child_process'
import path from 'path'
const root = path.resolve(import.meta.dirname, '..')
export const PGPORT = 54329
export const users = [
  ['manager@vert.test', 'manager', 'المدير'],
  ['eng1@vert.test', 'engineer', 'م. كريم'],
  ['eng2@vert.test', 'engineer', 'م. هاني'],
  ['acc@vert.test', 'accountant', 'المحاسب'],
  ['clienta@vert.test', 'client', 'أحمد (عميل أ)'],
  ['clientb@vert.test', 'client', 'منى (عميل ب)'],
]
export async function start() {
  const dir = path.join(import.meta.dirname, 'pgdata')
  const fresh = !fs.existsSync(dir)
  const server = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'pw', port: PGPORT, persistent: true, initdbFlags: ['--locale=C','-E','UTF8'] })
  if (fresh) {
    // initdb directly (the library's own init fails under a POSIX locale)
    const bin = path.join(import.meta.dirname, 'node_modules/@embedded-postgres/linux-x64/native/bin/initdb')
    fs.writeFileSync('/tmp/pwf', 'pw')
    execFileSync(bin, ['-D', dir, '-U', 'postgres', '--pwfile=/tmp/pwf', '-E', 'UTF8', '--locale=C'], { stdio: 'ignore' })
  }
  await server.start()
  const admin = new pg.Client({ connectionString: `postgres://postgres:pw@localhost:${PGPORT}/postgres` })
  await admin.connect()
  const exists = (await admin.query("select 1 from pg_database where datname='vert'")).rowCount
  if (exists) await admin.query('drop database vert with (force)')
  await admin.query('create database vert')
  await admin.end()
  const c = new pg.Client({ connectionString: `postgres://postgres:pw@localhost:${PGPORT}/vert` })
  await c.connect()
  await c.query(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
      if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator login password 'pw' noinherit; end if;
    end $$;
    grant anon, authenticated to authenticator;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, pw text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub','')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
    grant usage on schema auth, storage to anon, authenticated;
    grant select, insert, delete on storage.objects to authenticated;
    grant execute on function auth.uid(), storage.foldername(text) to anon, authenticated;
  `)
  for (const f of fs.readdirSync(path.join(root, 'supabase/migrations')).sort().filter(f => !process.env.MAX_MIGRATION || f.slice(0, 3) <= process.env.MAX_MIGRATION))
    await c.query(fs.readFileSync(path.join(root, 'supabase/migrations', f), 'utf8'))
  for (const [email, role, name] of users) {
    const r = await c.query('insert into auth.users(email, pw) values ($1,$2) returning id', [email, 'Test#12345'])
    await c.query('insert into public.profiles(id,email,full_name,role) values ($1,$2,$3,$4)', [r.rows[0].id, email, name, role])
  }
  await c.query(fs.readFileSync(path.join(root, 'supabase/seed_data.sql'), 'utf8'))
  await c.end()
  return server
}
