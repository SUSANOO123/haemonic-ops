# 서버 SQL 시험 도구

실제 서버를 건드리지 않고 `supabase_private.sql` 을 시험한다. 시험용 Postgres(PGlite)에 그 SQL 을 그대로 올린다.

```bash
# 임시 폴더에서 (저장소에는 node_modules 를 두지 않는다)
mkdir -p /tmp/hm-pg && cd /tmp/hm-pg && npm init -y >/dev/null && npm install @electric-sql/pglite
cp ~/claude-project/haemonic-ops/서버/시험/*.mjs .
node sqltest.mjs                 # SQL 규칙 확인 (직원 읽기·쓰기, 사장님 읽기·쓰기, 직접 접근 차단, 비밀번호)
node sim2.mjs 1                  # 실제 store.js 두 벌(직원 기기 · 사장님 기기) + 실제 SQL 동시 저장 — 씨앗 숫자를 바꿔 여러 번
node sim2.mjs 1 legacy           # 서버에 SQL 을 넣기 전(예전 방식)
node sim3.mjs                    # 한 기기에서 사장님 모드 열고 닫기
node sim3.mjs transition         # 쓰는 도중 서버에 SQL 이 들어가는 순간
```
