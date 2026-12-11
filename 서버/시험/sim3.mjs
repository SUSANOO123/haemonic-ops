// 한 기기에서 사장님 모드 열고 닫기 — node sim3.mjs   /   쓰는 도중 서버에 SQL 이 들어가는 순간 — node sim3.mjs transition
import { makeRig, leak, sleep, H, loadSql } from './rig.mjs';
const TRANSITION = process.argv[2] === 'transition';
const rig = await makeRig({ withSql: !TRANSITION });
const { old, today } = rig.seed;
let pass = 0, fail = 0; const ok = (n, c, x) => { if (c) pass++; else fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : JSON.stringify(x)); };
if (TRANSITION) {
  const A = await rig.device('A', '1.1.1.1', null);
  ok('옛 서버: 전부 보임(예전 방식)', A.S.sales[old].total === 100 && A.St.rpcDocs === false, A.St.rpcDocs);
  Object.assign(A.S.days[today].inst.k0, { s: 'done', by: 'A', u: Date.now() }); A.St.save(A.S); await A.St.flush();
  ok('옛 서버: 저장됨', (await rig.srvDoc()).days[today].inst.k0.s === 'done');
  await rig.locked(() => loadSql(rig.db));   // ← 사장님이 서버에 SQL 을 넣는 순간
  Object.assign(A.S.days[today].inst.k1, { s: 'done', by: 'A', u: Date.now() }); A.St.save(A.S); await A.St.flush(); await sleep(9500);   // 첫 저장은 막히고 8초 뒤 다시 시도
  const d1 = await rig.srvDoc();
  ok('전환 뒤: 열려 있던 기기의 체크가 결국 저장됨', d1.days[today].inst.k1.s === 'done', d1.days[today].inst.k1);
  ok('전환 뒤: 서버의 매출·급여 그대로', d1.sales[old].total === 100 && d1.sales[today].total === 300 && d1.payroll['2026-11'].total === 5000000 && d1.staff[0].pay.amount === 11000 && d1.days[today].inst.t45.ev === 300 && !d1._stripped);
  ok('전환 뒤: 새 방식으로 바뀜', A.St.rpcDocs === true, A.St.rpcDocs);
  const B = await rig.device('B', '2.2.2.2', null);
  ok('전환 뒤 새로 연 기기: 가린 사본', B.S._stripped === true && B.S.sales[old].hidden === true && B.S.sales[today].hidden === true && !B.S.payroll);
} else {
  const A = await rig.device('A', '1.1.1.1', null);
  ok('직원 상태: 가린 사본 (오늘 매출도 안 보임)', A.S._stripped === true && A.S.sales[old].hidden === true && A.S.sales[today].hidden === true && !A.S.payroll && !A.S.staff[0].pay && leak(A.S).length === 0, leak(A.S));
  ok('틀린 비밀번호', (await A.St.ownerCheck('x'.repeat(64))).ok === false);
  ok('맞는 비밀번호', (await A.St.ownerCheck(H)).ok === true);
  Object.assign(A.S.days[today].inst.k0, { s: 'done', by: 'A', u: Date.now() }); A.St.save(A.S);   // 안 올린 변경이 있는 채로 열기
  await A.St.flush(); A.St.ownerUse(H); A.S = await A.St.refetch();
  ok('사장님 모드: 전부 보임', A.S.sales[old].total === 100 && A.S.sales[today].total === 300 && A.S.payroll['2026-11'].total === 5000000 && A.S.staff[0].pay.amount === 11000 && A.S.days[old].inst.t45.ev === 100 && !A.S._stripped && A.S.days[today].inst.k0.s === 'done');
  ok('사장님 모드여도 이 기기 캐시에는 매출·급여 없음', leak(A.cache()).length === 0 && A.cache()._stripped === true, leak(A.cache()));
  A.S.sales[old] = { ...A.S.sales[old], total: 123, at: today + ' 12:00' }; A.S.payroll['2026-12'] = { total: 9 }; A.St.save(A.S);
  await A.St.flush(); A.St.ownerUse(''); A.S = await A.St.refetch();   // 잠그기: 먼저 올리고 → 비밀번호 지우고 → 다시 받기
  ok('잠근 뒤: 다시 가린 사본', A.S._stripped === true && leak(A.S).length === 0, leak(A.S));
  const d = await rig.srvDoc();
  ok('사장님이 고친 것 서버에 저장됨', d.sales[old].total === 123 && d.payroll['2026-12'].total === 9 && d.days[today].inst.k0.s === 'done' && !d._stripped);
  Object.assign(A.S.days[today].inst.k1, { s: 'done', by: 'A', u: Date.now() }); A.St.save(A.S); await A.St.flush();
  const d2 = await rig.srvDoc();
  ok('잠근 뒤 저장: 매출·급여 그대로', d2.sales[old].total === 123 && d2.sales[today].total === 300 && d2.payroll['2026-12'].total === 9 && d2.staff[0].pay.amount === 11000 && d2.days[today].inst.k1.s === 'done' && d2.days[old].inst.t45.ev === 100 && d2.days[today].inst.t45.ev === 300);
  A.St.ownerUse(H); await rig.locked(() => rig.db.query(`update app_owner set hash = $1`, ['c'.repeat(64)]));
  const d3 = await A.St.refetch();
  ok('바뀐 비밀번호: 가린 사본만 받고 비밀번호를 버림', d3._stripped === true && A.St.ownerKeyed === false, A.St.ownerKeyed);
}
console.log(`${pass} 통과 / ${fail} 실패`); process.exit(0);
