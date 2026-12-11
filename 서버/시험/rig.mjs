// 실제 store.js 를 가짜 브라우저(vm) 안에서 돌리고, 가짜 Supabase 클라이언트가 PGlite 의 실제 SQL 을 부르게 잇는다
import fs from 'node:fs'; import vm from 'node:vm';
import { makeDb, loadSql, seedDoc, H, kst, REPO } from './db.mjs';
export { H, kst, loadSql };
const SRC = fs.readFileSync(REPO + '/store.js', 'utf8');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function makeRig({ seedNum = 1, withSql = true, tasks = 30 } = {}) {
  let rs = seedNum; const rnd = () => { rs = (rs * 1103515245 + 12345) % 2147483648; return rs / 2147483648; };
  const lat = () => sleep(10 + rnd() * 90);
  const db = await makeDb({ legacyPolicies: true });
  const seed = seedDoc(); for (let i = 0; i < tasks; i++) seed.doc.days[seed.today].inst['k' + i] = { s: 'todo' };
  await db.query(`insert into docs(key, doc, saved_at) values ('shared:issues', $1, 1), ('state:ansan', $2, 1000)`, [JSON.stringify({ issues: [], owner: { hash: H, at: 1 }, savedAt: 1 }), JSON.stringify(seed.doc)]);
  if (withSql) await loadSql(db);
  let chain = Promise.resolve(); const locked = (f) => { const p = chain.then(f, f); chain = p.catch(() => {}); return p; };
  const subs = [];
  const poke = (key, at) => subs.filter((s) => s.key === key).forEach((s) => setTimeout(() => s.cb({ new: { saved_at: at } }), 20 + rnd() * 150));
  function fakeLib(dev) {
    return { createClient(url, key, opts) {
      const headers = async () => { let extra = {}; dev.ctx.__probe = (h) => { extra = h; }; await opts.global.fetch('https://x/rest/v1/probe', { headers: {} }); return { ...(opts.global.headers || {}), ...extra, 'cf-connecting-ip': dev.ip }; };
      const run = (f) => (async () => { await lat(); const h = await headers(); return locked(async () => { await db.query(`select set_config('request.headers', $1, false)`, [JSON.stringify(h)]); try { return await f(); } catch (e) { return { data: null, error: { message: e.message, code: /function .* does not exist/.test(e.message) ? 'PGRST202' : 'P0001' } }; } finally { await db.exec('reset role'); } }); })();
      const from = (table) => { const st = { filters: {}, op: 'select', row: null };
        const exec = () => run(async () => {
          await db.exec('set role authenticated');
          if (table === 'docs_poke') { const r = await db.query(`select saved_at from docs where key = $1`, [st.filters.key]); return { data: r.rows[0] || null, error: null }; }
          if (st.op === 'select') { const r = await db.query(`select doc, saved_at from docs where key = $1`, [st.filters.key]); return { data: r.rows[0] ? { doc: r.rows[0].doc, saved_at: Number(r.rows[0].saved_at) } : null, error: null }; }
          if (st.op === 'upsert') { await db.query(`insert into docs(key, doc, saved_at, updated_at) values ($1, $2, $3, now()) on conflict (key) do update set doc = excluded.doc, saved_at = excluded.saved_at, updated_at = now()`, [st.row.key, JSON.stringify(st.row.doc), st.row.saved_at]); poke(st.row.key, st.row.saved_at); return { data: null, error: null }; }
          if (st.op === 'update') { const r = await db.query(`update docs set doc = $1, saved_at = $2, updated_at = now() where key = $3 and saved_at = $4 returning key`, [JSON.stringify(st.row.doc), st.row.saved_at, st.filters.key, st.filters.saved_at]); if (r.rows.length) poke(st.filters.key, st.row.saved_at); return { data: r.rows, error: null }; }
          return { data: null, error: null };
        });
        const api = { select() { return api; }, eq(c, v) { st.filters[c] = v; return api; }, update(row) { st.op = 'update'; st.row = row; return api; }, upsert(row) { st.op = 'upsert'; st.row = row; return exec(); }, maybeSingle() { return exec(); }, then(a, b) { return exec().then(a, b); } };
        return api; };
      const rpc = (name, params = {}) => run(async () => {
        await db.exec('set role authenticated');
        if (name === 'device_ok') return { data: true, error: null };
        const keys = Object.keys(params); const vals = keys.map((k) => (params[k] !== null && typeof params[k] === 'object' ? JSON.stringify(params[k]) : params[k]));
        const cast = { p_doc: '::jsonb', p_base: '::bigint' };
        const r = await db.query(`select ${name}(${keys.map((k, i) => `${k} => $${i + 1}${cast[k] || ''}`).join(', ')}) as v`, vals);
        let v = r.rows[0].v; if (typeof v === 'bigint') v = Number(v); if (typeof v === 'string' && /^\d+$/.test(v)) v = Number(v);
        if (name === 'doc_put' && v != null) poke(params.p_key, v);
        return { data: v, error: null };
      });
      return { from, rpc, auth: { getSession: async () => ({ data: { session: { access_token: 'tok', user: { is_anonymous: true } } } }), onAuthStateChange() {} },
        channel() { const ch = { on(_e, f, cb) { subs.push({ key: f.filter.replace('key=eq.', ''), cb }); return ch; }, subscribe() { return ch; } }; return ch; }, removeChannel() {} };
    } };
  }
  async function device(name, ip, ownerHash) {
    const ls = new Map(), ss = new Map(), listeners = {}; const dev = { name, ip };
    const mk = (m) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) });
    ls.set('hm.devkey', 'dev'); if (ownerHash) ss.set('hm.ownerKey', ownerHash);
    const ctx = { console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, JSON, Math, Promise, Object, Array, Set, Map, Number, String, Error, URL, TextEncoder, Date, Headers,
      fetch: async (u, init) => { const h = {}; new Headers((init && init.headers) || {}).forEach((v, k) => { h[k] = v; }); if (ctx.__probe) ctx.__probe(h); return { ok: true, json: async () => ({}) }; },
      localStorage: mk(ls), sessionStorage: mk(ss),
      location: { href: 'https://x.test/', origin: 'https://x.test', pathname: '/', hash: '', protocol: 'https:' }, history: { replaceState() {} },
      document: { cookie: '', addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); }, dispatchEvent: (e) => { (listeners[e.type] || []).forEach((f) => f(e)); } },
      Event: class { constructor(t) { this.type = t; } }, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } }, navigator: {}, crypto: undefined };
    ctx.window = ctx; dev.ctx = ctx; ctx.window.supabase = fakeLib(dev); ctx.window.HM_DEMO = false;
    vm.createContext(ctx); vm.runInContext(SRC + '\n;globalThis.Store = Store;', ctx);
    const St = ctx.Store; await St.init(); await St.setMeta({ stores: [{ id: 'ansan', name: '안산점' }], current: 'ansan' }); await St.switchTo('ansan');
    const app = { name, St, ls, S: await St.load(), leaks: [] };
    St.onRemote((k, doc) => { if (k !== 'state:ansan') return true; const ui = app.S.ui; app.S = doc; app.S.ui = ui; return true; });
    app.cache = () => JSON.parse(([...ls.entries()].find(([k]) => /state:ansan/.test(k)) || [])[1] || '{}');
    return app;
  }
  const srvDoc = async () => (await db.query(`select doc from docs where key = 'state:ansan'`)).rows[0].doc;
  return { db, seed, rnd, locked, device, srvDoc };
}
/* 이 문서에 직원이 보면 안 되는 것이 들어 있나. own: 그 기기가 직접 적어 넣은 매출 날짜(저장 전까지는 화면 상태에 남는다) */
export function leak(d, own = []) {
  const out = []; if (d.payroll) out.push('payroll');
  Object.entries(d.sales || {}).forEach(([k, r]) => { if (r && r.total != null && !own.includes(k)) out.push('sales ' + k); });
  (d.staff || []).forEach((s) => { if (s && s.pay) out.push('pay ' + s.name); });
  Object.entries(d.days || {}).forEach(([k, day]) => { if (day.inst && day.inst.t45 && day.inst.t45.ev != null) out.push('ev ' + k); });
  return out;
}
