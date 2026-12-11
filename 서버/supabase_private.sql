-- 해모닉 ERP — 매출·급여는 사장님 비밀번호를 서버가 확인한 요청에만 (2026-12-02 사장님 결정)
--
-- 지금까지: 등록된 기기는 매장 문서(state:안산·안양)를 통째로 받았고, 직원 화면에서는 "가리기만" 했다.
-- 이제부터: 매장 문서는 표를 직접 읽고 쓰지 못한다. 모든 기기가 아래 두 함수로만 드나든다.
--   doc_get(key)            사장님 비밀번호(x-owner-key 머리글)가 맞으면 전부, 아니면 매출·급여를 뺀 사본
--   doc_put(key, doc, base) 서버가 아직 base 판일 때만 저장. 비밀번호 없는 기기가 보낸 문서는 매출·급여를 서버 것으로 되살려 저장
-- 가려지는 것(직원 기기): 모든 날의 매출(입력자·시각만 남긴 표시로 바뀜 — 2026-12-11: 오늘 것도) · 확정 인건비/급여(payroll) · 직원 시급·월급(staff[].pay)
--                        · "포스 마감·매출 정산" 완료 기록에 붙은 매출 금액(ev)
-- 직원은 여전히: 오늘·어제 매출 입력/다시 입력, 빠진 날 채우기 (서버가 그 날짜만 받아 준다). 입력한 뒤에는 직원 기기에 다시 내려가지 않는다
--
-- 사장님 비밀번호 해시는 공용 문서(shared:issues)에서 빼서 아무도 읽을 수 없는 표(app_owner)로 옮긴다.
-- 맞는지는 owner_check() 로 서버에 묻는다. 한 인터넷 주소에서 15분에 8번 틀리면 15분 잠근다.
--
-- supabase_ai.sql 까지 넣은 뒤 한 번 실행. 여러 번 실행해도 된다. (경고 창이 뜨면 Run query)

-- ── 1) 사장님 비밀번호 ───────────────────────────────────────────────
create table if not exists public.app_owner (
  id int primary key default 1 check (id = 1),
  hash text,
  set_at timestamptz
);
alter table public.app_owner enable row level security;      -- 정책 없음: 아래 함수로만
create table if not exists public.owner_fails (
  ip text primary key,
  n int not null default 0,
  at timestamptz not null default now()
);
alter table public.owner_fails enable row level security;

-- 공용 문서에 있던 해시를 옮긴다 (처음 한 번). 공용 문서에는 "설정됨" 표시만 남긴다
insert into public.app_owner(id, hash, set_at)
  select 1, doc->'owner'->>'hash', now() from public.docs
  where key = 'shared:issues' and coalesce(doc->'owner'->>'hash', '') <> ''
  on conflict (id) do update set hash = excluded.hash, set_at = now() where coalesce(public.app_owner.hash, '') = '';
update public.docs set
    doc = jsonb_set(jsonb_set(doc, '{owner}', jsonb_build_object('set', true, 'at', (extract(epoch from now()) * 1000)::bigint)),
                    '{savedAt}', to_jsonb((extract(epoch from now()) * 1000)::bigint)),
    saved_at = (extract(epoch from now()) * 1000)::bigint, updated_at = now()
  where key = 'shared:issues' and doc->'owner' ? 'hash';

-- 비밀번호 해시가 맞는지 (틀리면 횟수를 센다)
create or replace function public.owner_try(p_hash text) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_hash text; v_ip text := coalesce(public.req_ip(), '?'); f public.owner_fails%rowtype;
begin
  if coalesce(p_hash, '') = '' then return false; end if;
  select hash into v_hash from public.app_owner where id = 1;
  if coalesce(v_hash, '') = '' then return false; end if;
  select * into f from public.owner_fails where ip = v_ip;
  if found and f.n >= 8 and f.at > now() - interval '15 minutes' then
    raise exception '비밀번호를 여러 번 틀렸습니다. 15분 뒤에 다시 해 주세요';
  end if;
  if p_hash = v_hash then
    delete from public.owner_fails where ip = v_ip;
    return true;
  end if;
  insert into public.owner_fails(ip, n, at) values (v_ip, 1, now())
    on conflict (ip) do update set n = case when public.owner_fails.at < now() - interval '15 minutes' then 1 else public.owner_fails.n + 1 end, at = now();
  return false;
end $$;
revoke all on function public.owner_try(text) from public, anon, authenticated;

-- 이 요청이 사장님 비밀번호를 달고 왔는지 (x-owner-key 머리글)
create or replace function public.owner_hdr() returns boolean
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  begin k := current_setting('request.headers', true)::json->>'x-owner-key'; exception when others then k := null; end;
  if coalesce(k, '') = '' then return false; end if;
  return public.owner_try(k);
end $$;
revoke all on function public.owner_hdr() from public, anon, authenticated;

-- 앱이 부르는 것: 비밀번호 확인 · 설정 여부 · 만들기/바꾸기
create or replace function public.owner_check(p_hash text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.device_ok() then raise exception '등록된 기기에서만 됩니다'; end if;
  return public.owner_try(p_hash);
end $$;
grant execute on function public.owner_check(text) to authenticated;

create or replace function public.owner_has() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_owner where id = 1 and coalesce(hash, '') <> '');
$$;
grant execute on function public.owner_has() to authenticated;

create or replace function public.owner_set(p_old text, p_new text) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_now bigint := (extract(epoch from now()) * 1000)::bigint;
begin
  if not public.device_ok() then raise exception '등록된 기기에서만 됩니다'; end if;
  if length(coalesce(p_new, '')) < 16 then raise exception '새 비밀번호가 비었습니다'; end if;
  if public.owner_has() and not public.owner_try(p_old) then raise exception '현재 비밀번호가 다릅니다'; end if;
  insert into public.app_owner(id, hash, set_at) values (1, p_new, now())
    on conflict (id) do update set hash = excluded.hash, set_at = now();
  -- 공용 문서에는 "설정됨"만 — 다른 기기 화면이 따라 바뀌게 저장 시각도 올린다
  update public.docs set
      doc = jsonb_set(jsonb_set(coalesce(doc, '{}'::jsonb), '{owner}', jsonb_build_object('set', true, 'at', v_now)), '{savedAt}', to_jsonb(v_now)),
      saved_at = v_now, updated_at = now()
    where key = 'shared:issues';
  return true;
end $$;
grant execute on function public.owner_set(text, text) to authenticated;

-- 기기 등록도 새 표의 비밀번호로 확인한다 (예전: 공용 문서의 해시와 비교 — 해시를 뺐으므로 반드시 같이 바꿔야 한다)
create or replace function public.device_register(p_owner_hash text, p_name text, p_store text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_key text; v_ip text;
begin
  if coalesce(p_owner_hash, '') = '' then raise exception '비밀번호가 비었습니다'; end if;
  if public.owner_has() then
    if not public.owner_try(p_owner_hash) then raise exception '사장님 비밀번호가 다릅니다'; end if;
  else
    -- 비밀번호가 아직 없는 처음 한 번: 지금 넣은 것이 사장님 비밀번호가 된다
    if length(p_owner_hash) < 16 then raise exception '비밀번호가 비었습니다'; end if;
    insert into public.app_owner(id, hash, set_at) values (1, p_owner_hash, now())
      on conflict (id) do update set hash = excluded.hash, set_at = now();
  end if;
  v_key := encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.devices(key_hash, name, store, last_seen)
    values (encode(sha256(convert_to(v_key, 'utf8')), 'hex'), left(coalesce(nullif(p_name, ''), '기기'), 40), nullif(p_store, ''), now());
  v_ip := public.req_ip();
  if nullif(p_store, '') is not null and v_ip is not null then
    insert into public.store_nets(ip, store, name, last_seen) values (v_ip, p_store, left(coalesce(nullif(p_name, ''), '기기'), 40) || ' 등록', now())
      on conflict (ip) do update set last_seen = now(), store = excluded.store, active = true;
  end if;
  return v_key;
end $$;

-- ── 2) 매출·급여 가리기 / 되살리기 ───────────────────────────────────
-- "포스 마감·매출 정산" 업무의 id (완료 기록의 ev 에 그날 매출이 들어 있다)
create or replace function public.doc_money_task(d jsonb) returns text
language sql immutable as $$
  select t->>'id' from jsonb_array_elements(case when jsonb_typeof(d->'templates') = 'array' then d->'templates' else '[]'::jsonb end) t
  where t->>'ev' = 'money' limit 1;
$$;

-- 직원 기기에 주는 사본: 매출은 날마다 표시만(오늘 것도), 급여·시급·매출 정산 금액은 뺀다
create or replace function public.doc_strip(d jsonb) returns jsonb
language plpgsql stable as $$
declare mid text; j jsonb;
begin
  if d is null then return null; end if;
  if jsonb_typeof(d->'sales') = 'object' then
    select coalesce(jsonb_object_agg(e.key,
        jsonb_build_object('by', coalesce(e.value->'by', '""'::jsonb), 'at', coalesce(e.value->'at', '""'::jsonb), 'hidden', true)), '{}'::jsonb)
      into j from jsonb_each(d->'sales') e;
    d := jsonb_set(d, '{sales}', j);
  end if;
  d := d - 'payroll';
  if jsonb_typeof(d->'staff') = 'array' then
    select coalesce(jsonb_agg(case when jsonb_typeof(x.v) = 'object' then x.v - 'pay' else x.v end order by x.i), '[]'::jsonb)
      into j from jsonb_array_elements(d->'staff') with ordinality as x(v, i);
    d := jsonb_set(d, '{staff}', j);
  end if;
  mid := public.doc_money_task(d);
  if mid is not null and jsonb_typeof(d->'days') = 'object' then
    select coalesce(jsonb_object_agg(e.key, case when (e.value #> array['inst', mid, 'ev']) is not null
        then e.value #- array['inst', mid, 'ev'] else e.value end), '{}'::jsonb)
      into j from jsonb_each(d->'days') e;
    d := jsonb_set(d, '{days}', j);
  end if;
  return d || jsonb_build_object('_stripped', true);
end $$;

-- 직원 기기가 보낸 문서(p) 에 서버 문서(o) 의 매출·급여를 되살린다. 직원이 넣을 수 있는 매출: 오늘·어제, 그리고 아직 없는 날
create or replace function public.doc_unstrip(p jsonb, o jsonb) returns jsonb
language plpgsql stable as $$
declare y text := to_char((now() at time zone 'Asia/Seoul')::date - 1, 'YYYY-MM-DD'); mid text; s jsonb; j jsonb; k text; v jsonb; ev jsonb;
begin
  o := coalesce(o, '{}'::jsonb);
  -- 매출
  s := case when jsonb_typeof(o->'sales') = 'object' then o->'sales' else '{}'::jsonb end;
  if jsonb_typeof(p->'sales') = 'object' then
    for k, v in select * from jsonb_each(p->'sales') loop
      if jsonb_typeof(v) <> 'object' or coalesce(v->>'hidden', '') = 'true' then continue; end if;
      if k >= y or not (s ? k) then s := jsonb_set(s, array[k], v, true); end if;
    end loop;
  end if;
  p := jsonb_set(p, '{sales}', s, true);
  -- 급여
  if o ? 'payroll' then p := jsonb_set(p, '{payroll}', o->'payroll', true); else p := p - 'payroll'; end if;
  -- 직원 시급·월급
  if jsonb_typeof(p->'staff') = 'array' then
    select coalesce(jsonb_agg(case
        when jsonb_typeof(x.v) <> 'object' then x.v
        when ov.v ? 'pay' then jsonb_set(x.v, '{pay}', ov.v->'pay', true)
        else x.v - 'pay' end order by x.i), '[]'::jsonb)
      into j
      from jsonb_array_elements(p->'staff') with ordinality as x(v, i)
      left join lateral (select e as v from jsonb_array_elements(case when jsonb_typeof(o->'staff') = 'array' then o->'staff' else '[]'::jsonb end) e
                         where e->>'id' = x.v->>'id' limit 1) ov on true;
    p := jsonb_set(p, '{staff}', j);
  end if;
  -- 매출 정산 금액: 직원 사본에는 빠져 있으므로 서버 것을 되살린다. 오늘·어제는 직원이 새로 적어 보냈으면 그것을 받는다
  mid := coalesce(public.doc_money_task(p), public.doc_money_task(o));
  if mid is not null and jsonb_typeof(p->'days') = 'object' and jsonb_typeof(o->'days') = 'object' then
    for k in select e.key from jsonb_each(p->'days') e loop
      ev := o #> array['days', k, 'inst', mid, 'ev'];
      if ev is not null and (p #> array['days', k, 'inst', mid]) is not null
         and (k < y or (p #> array['days', k, 'inst', mid, 'ev']) is null) then
        p := jsonb_set(p, array['days', k, 'inst', mid, 'ev'], ev, true);
      end if;
    end loop;
  end if;
  return p - '_stripped';
end $$;

-- ── 3) 매장 문서 읽기 / 쓰기 ─────────────────────────────────────────
create or replace function public.doc_get(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_doc jsonb; v_at bigint;
begin
  if not public.device_ok() then raise exception '등록된 기기에서만 됩니다'; end if;
  select doc, saved_at into v_doc, v_at from public.docs where key = p_key;
  if not found then return null; end if;
  if p_key like 'state:%' and not public.owner_hdr() then v_doc := public.doc_strip(v_doc); end if;
  return jsonb_build_object('doc', v_doc, 'saved_at', v_at);
end $$;
grant execute on function public.doc_get(text) to authenticated;

-- 돌려주는 값: 저장된 saved_at. 그사이 다른 기기가 저장했으면(서버가 p_base 판이 아니면) null → 앱이 다시 읽어 합친 뒤 또 부른다
create or replace function public.doc_put(p_key text, p_doc jsonb, p_base bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_old_at bigint; v_new jsonb; v_at bigint; v_marked boolean;
begin
  if not public.device_ok() then raise exception '등록된 기기에서만 됩니다'; end if;
  if p_key not like 'state:%' then raise exception '이 함수는 매장 문서만 저장합니다'; end if;
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then raise exception '문서가 비었습니다'; end if;
  v_at := coalesce(nullif(p_doc->>'savedAt', '')::bigint, (extract(epoch from now()) * 1000)::bigint);
  select doc, saved_at into v_old, v_old_at from public.docs where key = p_key for update;
  if not found then
    if p_base is not null then return null; end if;
    v_new := public.doc_unstrip(p_doc, '{}'::jsonb);
    insert into public.docs(key, doc, saved_at, updated_at) values (p_key, jsonb_set(v_new, '{savedAt}', to_jsonb(v_at)), v_at, now());
    return v_at;
  end if;
  if p_base is null or v_old_at <> p_base then return null; end if;
  -- 가린 사본에서 나온 문서(표시가 붙었거나 매출에 "숨김" 표시가 섞임)는 비밀번호가 있어도 되살리기 경로로 — 표시가 진짜 매출을 덮지 않게
  v_marked := (p_doc ? '_stripped') or exists (
    select 1 from jsonb_each(case when jsonb_typeof(p_doc->'sales') = 'object' then p_doc->'sales' else '{}'::jsonb end) e where e.value ? 'hidden');
  if v_marked or not public.owner_hdr() then v_new := public.doc_unstrip(p_doc, v_old);
  else v_new := p_doc; end if;
  update public.docs set doc = jsonb_set(v_new, '{savedAt}', to_jsonb(v_at)), saved_at = v_at, updated_at = now() where key = p_key;
  return v_at;
end $$;
grant execute on function public.doc_put(text, jsonb, bigint) to authenticated;

-- ── 4) 매장 문서는 이제 표로 직접 드나들 수 없다 (위 함수로만) ───────────
--    공용 문서(shared:issues — 게시판·공지)는 전처럼 등록된 기기가 직접 읽고 쓴다
drop policy if exists docs_read on public.docs;
drop policy if exists docs_write on public.docs;
drop policy if exists docs_update on public.docs;
create policy docs_read on public.docs for select to authenticated using (public.device_ok() and key not like 'state:%');
create policy docs_write on public.docs for insert to authenticated with check (public.device_ok() and key not like 'state:%');
create policy docs_update on public.docs for update to authenticated using (public.device_ok() and key not like 'state:%') with check (public.device_ok() and key not like 'state:%');

-- 확인
select 'owner 비밀번호' as what, case when public.owner_has() then '서버 표로 옮김' else '아직 없음 (앱에서 만들기)' end as value
union all select '공용 문서에 해시 남음', (select count(*)::text from public.docs where key = 'shared:issues' and doc->'owner' ? 'hash')
union all select 'functions', string_agg(proname, ', ' order by proname) from pg_proc where proname in ('doc_get', 'doc_put', 'doc_strip', 'doc_unstrip', 'owner_check', 'owner_set', 'owner_has')
union all select 'docs policies', string_agg(policyname || ':' || coalesce(qual, with_check), ' | ') from pg_policies where schemaname = 'public' and tablename = 'docs';
