// 직원 기기 A · 사장님 기기 B 가 동시에 쓰는 시뮬레이션 — node sim2.mjs <seed> [legacy]
import { makeRig, leak, sleep, H, kst } from './rig.mjs';
const SEED = Number(process.argv[2] || 1), LEGACY = process.argv[3] === 'legacy', N = 30;
const rig = await makeRig({ seedNum: SEED, withSql: !LEGACY, tasks: N });
const { old, today } = rig.seed, fill = kst(-5);
const A = await rig.device('A', '1.1.1.1', null), B = await rig.device('B', '2.2.2.2', LEGACY ? null : H);
const check = () => { if (!LEGACY) { const l = leak(A.S, [today, fill]); if (l.length) A.leaks.push(...l); } };
check();
const stamp = (m) => `${today} 1${m}:00`;
await Promise.all([A, B].map(async (app, di) => {
  for (let i = di; i < N; i += 2) {
    await sleep(rig.rnd() * 200);
    Object.assign(app.S.days[today].inst['k' + i], { s: 'done', by: app.name, u: Date.now() });
    if (app === A && i === 10) app.S.sales[today] = { total: 777, by: 'A', at: stamp(2) };                      // 직원: 오늘 매출 다시 입력
    if (app === A && i === 16) app.S.sales[fill] = { total: 55, by: 'A', at: stamp(3) };                        // 직원: 빠진 날 채움
    if (app === B && !LEGACY && i === 9) { app.S.sales[old] = { ...app.S.sales[old], total: 111, at: stamp(4) }; app.S.payroll['2026-12'] = { total: 7 }; }   // 사장님: 지난 매출·급여
    if (app === B && !LEGACY && i === 15) app.S.staff = app.S.staff.map((s) => (s.id === 's2' ? { ...s, pay: { type: 'month', amount: 2500000 } } : s));
    app.St.save(app.S); check();
  }
}));
await sleep(3500); for (const app of [A, B]) { app.St.save(app.S); await app.St.flush(); check(); } await sleep(2500); check();
const fin = await rig.srvDoc();
const lost = Array.from({ length: N }, (_, i) => 'k' + i).filter((t) => fin.days[today].inst[t].s !== 'done');
const todoOn = (app) => Object.entries(app.S.days[today].inst).filter(([id, r]) => /^k/.test(id) && r.s !== 'done').length;
const res = { seed: SEED, mode: LEGACY ? 'legacy' : 'new', lostChecks: lost.length, screenA: todoOn(A), screenB: todoOn(B), todaySales: fin.sales[today].total, filled: (fin.sales[fill] || {}).total,
  markers: Object.values(fin.sales).filter((r) => r.hidden).length + (fin._stripped ? 1 : 0), todayEv: fin.days[today].inst.t45.ev };
if (!LEGACY) Object.assign(res, { oldSales: fin.sales[old].total, payroll: [fin.payroll['2026-11'].total, (fin.payroll['2026-12'] || {}).total], pay: [fin.staff[0].pay && fin.staff[0].pay.amount, fin.staff[1].pay && fin.staff[1].pay.amount], oldEv: fin.days[old].inst.t45.ev,
  leaksA: [...new Set(A.leaks)], cacheA: leak(A.cache()), ownerSeesAll: B.S.sales[old].total === 111 && !!B.S.payroll && B.S.sales[today].total === 777 });
const good = res.lostChecks === 0 && res.screenA === 0 && res.screenB === 0 && res.todaySales === 777 && res.filled === 55 && res.markers === 0 && res.todayEv === 300
  && (LEGACY || (res.oldSales === 111 && res.payroll[0] === 5000000 && res.payroll[1] === 7 && res.pay[0] === 11000 && res.pay[1] === 2500000 && res.oldEv === 100 && !res.leaksA.length && !res.cacheA.length && res.ownerSeesAll));
console.log(good ? 'OK  ' : 'BAD ', JSON.stringify(res));
process.exit(0);
