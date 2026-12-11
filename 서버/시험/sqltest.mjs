import { makeDb, loadSql, hdr, one, seedDoc, H, H2 } from './db.mjs';
let pass = 0, fail = 0;
const ok = (n, c, extra) => { if (c) pass++; else fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : JSON.stringify(extra)); };
const throws = async (n, f, re) => { try { await f(); fail++; console.log('FAIL', n, '(예외가 나야 함)'); } catch (e) { const c = !re || re.test(e.message); if (c) pass++; else fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : e.message); } };
const db = await makeDb();
const { doc, old, old2, yest, today } = seedDoc();
await db.query(`insert into docs(key, doc, saved_at) values ('shared:issues', $1, 1), ('state:t', $2, 1000)`, [JSON.stringify({ issues: [], owner: { hash: H, at: 1 }, savedAt: 1 }), JSON.stringify(doc)]);
await loadSql(db);
const DEV = { 'x-device-key': 'dev', 'cf-connecting-ip': '1.1.1.1' }, OWN = { ...DEV, 'x-owner-key': H };
const stored = async () => one(db, `select doc from docs where key='state:t'`);
ok('해시가 서버 표로', (await one(db, `select hash from app_owner`)) === H);
const sh = await one(db, `select doc from docs where key='shared:issues'`);
ok('공용 문서에서 해시 제거', sh.owner && sh.owner.set === true && !('hash' in sh.owner), sh.owner);
await hdr(db, {}); await throws('미등록 기기는 doc_get 거절', () => db.query(`select doc_get('state:t')`), /등록된 기기/);
// 직원 읽기
await hdr(db, DEV);
let g = await one(db, `select doc_get('state:t')`);
ok('직원: 지난 매출은 표시만', g.doc.sales[old].hidden === true && g.doc.sales[old].total === undefined && g.doc.sales[old].by === '가', g.doc.sales[old]);
ok('직원: 오늘·어제 매출도 표시만 (12/11)', g.doc.sales[yest].hidden === true && g.doc.sales[yest].total === undefined && g.doc.sales[today].hidden === true && g.doc.sales[today].total === undefined, g.doc.sales);
ok('직원: 급여 없음', !('payroll' in g.doc));
ok('직원: 시급 없음, 직원 순서·이름 유지', g.doc.staff.length === 2 && g.doc.staff[0].name === '가' && !('pay' in g.doc.staff[0]), g.doc.staff);
ok('직원: 매출 정산 금액(ev) 없음 — 지난 날·오늘 모두, 체크는 유지', g.doc.days[old].inst.t45.s === 'done' && !('ev' in g.doc.days[old].inst.t45) && !('ev' in g.doc.days[today].inst.t45) && g.doc.days[old].inst.t1.s === 'done', g.doc.days);
ok('직원: 가린 사본 표시', g.doc._stripped === true && g.saved_at === 1000);
// 사장님 읽기
await hdr(db, OWN);
let go = await one(db, `select doc_get('state:t')`);
ok('사장님: 전부 보임', go.doc.sales[old].total === 100 && go.doc.sales[today].total === 300 && go.doc.payroll['2026-11'].total === 5000000 && go.doc.staff[0].pay.amount === 11000 && go.doc.days[old].inst.t45.ev === 100 && go.doc.days[today].inst.t45.ev === 300 && !('_stripped' in go.doc), Object.keys(go.doc));
// 직원 쓰기 ① 아무것도 안 고치고 체크만
await hdr(db, DEV);
let sd = JSON.parse(JSON.stringify(g.doc));
sd.days[today].inst.t1 = { s: 'done', by: '나', u: 9 }; sd.savedAt = 1500;
ok('직원 저장(체크만)', (await one(db, `select doc_put('state:t', $1, 1000)`, [JSON.stringify(sd)])) == 1500);
let st = await stored();
ok('체크만 저장: 오늘 매출·정산 금액 그대로', st.sales[today].total === 300 && st.days[today].inst.t45.ev === 300 && st.sales[yest].total === 200 && st.days[today].inst.t1.s === 'done', { s: st.sales[today], ev: st.days[today].inst.t45 });
// 직원 쓰기 ② 다시 입력·조작 시도
g = await one(db, `select doc_get('state:t')`); sd = JSON.parse(JSON.stringify(g.doc));
sd.sales[today] = { total: 333, by: '나', at: today + ' 12:00' };     // 오늘 다시 입력 → 반영
sd.days[today].inst.t45 = { s: 'done', by: '나', ev: 333, u: 10 };    // 마감 루틴에서 새 금액 → 반영
sd.sales[old] = { total: 1, by: '해커', at: 'x' };                    // 지난 날 덮어쓰기 시도 → 무시
sd.sales[old2] = { total: 55, by: '나', at: 'fill' };                 // 빠진 지난 날 채우기 → 반영
sd.payroll = { '2026-11': { total: 1 } };                             // 급여 조작 → 무시
sd.staff[0].pay = { type: 'hour', amount: 1 };                        // 시급 조작 → 무시
sd.staff[1].name = '나2';                                             // 그 밖의 변경은 반영
sd.days[old].inst.t45.ev = 999;                                       // 지난 날 매출 금액 조작 → 무시
sd.savedAt = 2000;
ok('직원 저장 성공', (await one(db, `select doc_put('state:t', $1, 1500)`, [JSON.stringify(sd)])) == 2000);
st = await stored();
ok('직원 저장: 오늘 매출 다시 입력 반영', st.sales[today].total === 333 && st.days[today].inst.t45.ev === 333);
ok('직원 저장: 지난 매출 그대로', st.sales[old].total === 100 && st.sales[old].by === '가' && st.sales[yest].total === 200, st.sales[old]);
ok('직원 저장: 빠진 날 채움', st.sales[old2].total === 55);
ok('직원 저장: 급여 그대로', st.payroll['2026-11'].total === 5000000);
ok('직원 저장: 시급 그대로, 이름 변경 반영', st.staff[0].pay.amount === 11000 && st.staff[1].name === '나2' && !('pay' in st.staff[1]), st.staff);
ok('직원 저장: 지난 ev 그대로', st.days[old].inst.t45.ev === 100, st.days[old].inst.t45);
ok('직원 저장: 표시 안 남음', !('_stripped' in st) && st.savedAt === 2000 && Object.values(st.sales).every((x) => !('hidden' in x)));
ok('옛 판 기준 저장은 거절(null)', (await one(db, `select doc_put('state:t', $1, 1000)`, [JSON.stringify(sd)])) === null);
// 사장님 비밀번호가 있어도 가린 사본은 되살리기 경로
const strippedNow = (await one(db, `select doc_get('state:t')`)).doc; strippedNow.savedAt = 2500;
await hdr(db, OWN);
ok('사장님+가린 사본 저장', (await one(db, `select doc_put('state:t', $1, 2000)`, [JSON.stringify(strippedNow)])) == 2500);
st = await stored();
ok('가린 사본이 진짜 매출·급여를 덮지 않음', st.sales[old].total === 100 && st.sales[today].total === 333 && st.payroll['2026-11'].total === 5000000 && st.staff[0].pay.amount === 11000 && st.days[old].inst.t45.ev === 100 && st.days[today].inst.t45.ev === 333);
// 사장님 쓰기
const fd = JSON.parse(JSON.stringify((await one(db, `select doc_get('state:t')`)).doc));
fd.sales[old].total = 111; fd.payroll['2026-12'] = { total: 7 }; fd.staff[1].pay = { type: 'month', amount: 2500000 }; delete fd.sales[old2]; fd.savedAt = 3000;
ok('사장님 저장', (await one(db, `select doc_put('state:t', $1, 2500)`, [JSON.stringify(fd)])) == 3000);
st = await stored();
ok('사장님 저장: 지난 매출 수정·삭제·급여 반영', st.sales[old].total === 111 && !(old2 in st.sales) && st.payroll['2026-12'].total === 7 && st.staff[1].pay.amount === 2500000, st.sales);
await hdr(db, DEV);
ok('새 매장 문서 만들기(직원)', (await one(db, `select doc_put('state:new', $1, null)`, [JSON.stringify({ savedAt: 5, sales: { [today]: { total: 9 } }, staff: [] })])) == 5);
await throws('공용 문서는 doc_put 으로 못 씀', () => db.query(`select doc_put('shared:issues', '{}'::jsonb, 1)`), /매장 문서만/);
// 표 직접 접근 차단
await db.exec(`set role authenticated`);
ok('직접 읽기: 매장 문서 0줄', (await db.query(`select key from docs where key like 'state:%'`)).rows.length === 0);
ok('직접 읽기: 공용 문서는 됨', (await db.query(`select key from docs where key = 'shared:issues'`)).rows.length === 1);
ok('직접 쓰기: 매장 문서 0줄 변경', (await db.query(`update docs set saved_at = 1 where key = 'state:t'`)).affectedRows === 0);
await throws('직접 넣기: 매장 문서 거절', () => db.query(`insert into docs(key, doc, saved_at) values ('state:x', '{}', 1)`));
await throws('app_owner 직접 읽기 거절', () => db.query(`select hash from app_owner`), /permission denied/);
await throws('owner_try 직접 호출 거절', () => db.query(`select owner_try('x')`), /permission denied/);
ok('authenticated 로 doc_get 가능', !!(await one(db, `select doc_get('state:t')`)).doc._stripped);
await db.exec(`reset role`);
// 비밀번호 바꾸기
await hdr(db, DEV);
await throws('비밀번호 바꾸기: 현재 것이 틀리면 거절', () => db.query(`select owner_set($1, $2)`, ['x'.repeat(64), H2]), /현재 비밀번호/);
ok('비밀번호 바꾸기', (await one(db, `select owner_set($1, $2)`, [H, H2])) === true && (await one(db, `select hash from app_owner`)) === H2);
ok('옛 비밀번호로는 이제 안 됨', (await one(db, `select owner_check($1)`, [H])) === false && (await one(db, `select owner_check($1)`, [H2])) === true);
await hdr(db, OWN); ok('옛 비밀번호 머리글 → 가린 사본', (await one(db, `select doc_get('state:t')`)).doc._stripped === true);
// 기기 등록
await hdr(db, { 'cf-connecting-ip': '2.2.2.2' });
await throws('기기 등록: 틀린 비밀번호 거절', () => db.query(`select device_register($1, '폰', 'ansan')`, ['z'.repeat(64)]), /비밀번호가 다릅니다/);
const dk = await one(db, `select device_register($1, '폰', 'ansan')`, [H2]);
ok('기기 등록: 맞으면 열쇠 발급 + 매장 인터넷 기억', /^[a-f0-9]{48}$/.test(dk) && (await one(db, `select count(*)::int from store_nets where ip='2.2.2.2'`)) === 1, dk);
// 여러 번 틀리면 잠금
await hdr(db, { 'x-device-key': 'dev', 'cf-connecting-ip': '9.9.9.9' });
for (let i = 0; i < 8; i++) await one(db, `select owner_check('wrong')`);
await throws('8번 틀리면 잠금 (맞는 비밀번호도 15분 대기)', () => db.query(`select owner_check($1)`, [H2]), /15분/);
await hdr(db, { 'x-device-key': 'dev', 'cf-connecting-ip': '1.1.1.1' });
ok('다른 인터넷 주소는 영향 없음', (await one(db, `select owner_check($1)`, [H2])) === true);
console.log(`\n${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
