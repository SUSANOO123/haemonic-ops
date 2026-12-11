// 시험용 Postgres(PGlite) — Supabase 의 표·역할·머리글 흉내만 내고, 실제 서버 SQL(supabase_private.sql)을 그대로 올린다
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
export const REPO = process.env.HM_REPO || process.env.HOME + '/claude-project/haemonic-ops';
export const H = 'a'.repeat(64), H2 = 'b'.repeat(64);
export function kst(offset = 0) { const d = new Date(Date.now() + 9 * 3600e3 + offset * 864e5); return d.toISOString().slice(0, 10); }
export async function makeDb({ legacyPolicies = false } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role authenticated; create role anon;
    create schema extensions;
    create function extensions.gen_random_bytes(n int) returns bytea language sql as $$ select decode(substr(md5(random()::text) || md5(random()::text) || md5(random()::text), 1, n * 2), 'hex') $$;
    create table public.docs (key text primary key, doc jsonb, saved_at bigint, updated_at timestamptz default now());
    alter table public.docs enable row level security;
    grant usage on schema public to authenticated; grant select, insert, update on public.docs to authenticated;
    create table public.devices (id bigserial primary key, key_hash text, name text, store text, last_seen timestamptz, active boolean default true, created_at timestamptz default now());
    create table public.store_nets (ip text primary key, store text, name text, last_seen timestamptz, active boolean default true);
    create function public.req_ip() returns text language sql stable as $$ select nullif(current_setting('request.headers', true), '')::json->>'cf-connecting-ip' $$;
    create function public.device_ok() returns boolean language sql stable as $$ select coalesce(nullif(current_setting('request.headers', true), '')::json->>'x-device-key', '') = 'dev' $$;
  `);
  if (legacyPolicies) await db.exec(`create policy docs_read on public.docs for select to authenticated using (public.device_ok());
    create policy docs_write on public.docs for insert to authenticated with check (public.device_ok());
    create policy docs_update on public.docs for update to authenticated using (public.device_ok()) with check (public.device_ok());`);
  return db;
}
export async function loadSql(db) { await db.exec(fs.readFileSync(REPO + '/서버/supabase_private.sql', 'utf8')); }
export const hdr = (db, h) => db.query(`select set_config('request.headers', $1, false)`, [JSON.stringify(h)]);
export const one = async (db, sql, params = []) => { const r = await db.query(sql, params); const row = r.rows[0]; return row ? Object.values(row)[0] : undefined; };
export function seedDoc() {
  const old = kst(-10), old2 = kst(-5), yest = kst(-1), today = kst(0);
  return { old, old2, yest, today, doc: { savedAt: 1000,
    templates: [{ id: 't1', title: '청소' }, { id: 't45', title: '포스 마감', ev: 'money' }],
    sales: { [old]: { total: 100, store: 100, by: '가', at: old + ' 21:40' }, [yest]: { total: 200, by: '나', at: yest + ' 21:40' }, [today]: { total: 300, by: '나', at: today + ' 09:00' } },
    payroll: { '2026-11': { total: 5000000, rows: [{ name: '가', pay: 3000000 }] } },
    staff: [{ id: 's1', name: '가', active: true, pay: { type: 'hour', amount: 11000 } }, { id: 's2', name: '나', active: true }],
    days: { [old]: { inst: { t1: { s: 'done', by: '가', u: 1 }, t45: { s: 'done', by: '가', ev: 100, u: 1 } }, extras: [], notified: {} },
            [today]: { inst: { t1: { s: 'todo' }, t45: { s: 'done', by: '나', ev: 300, u: 2 } }, extras: [], notified: {} } },
    settings: { askWho: true } } };
}
