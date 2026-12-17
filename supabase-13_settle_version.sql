-- =========================================================
-- 여행 경비 앱 — 13단계 마이그레이션: 송금 완료 두 번 기록 막기
--   · trips.settle_version: 정산 금액이 바뀔 수 있는 일이 생기면 1씩 올라감
--     (지출·환전·멤버·송금 기록·여행 설정 변경)
--   · record_settlement(): 앱이 계산할 때 본 버전과 지금 버전이 같을 때만 기록
--     → 둘이 동시에 눌러도 먼저 누른 한 건만 들어가고, 늦은 쪽은 'stale' 오류
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여넣고 Run (한 번만)
-- =========================================================
begin;

alter table public.trips add column settle_version bigint not null default 0;

-- 여행 설정(환율·공금 방식 등)이 바뀌면 버전 올림. 버전만 바꾸는 수정은 그대로 둠
create function public.bump_trip_version_self() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.settle_version = old.settle_version then
    new.settle_version := old.settle_version + 1;
  end if;
  return new;
end $$;
revoke execute on function public.bump_trip_version_self() from public, anon, authenticated;
create trigger trips_bump_version before update on public.trips
  for each row execute function public.bump_trip_version_self();

-- 다른 테이블이 바뀌면 그 여행의 버전 올림 (멤버는 trips를 못 고치므로 security definer)
create function public.bump_trip_version() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.trips set settle_version = settle_version + 1
  where id = coalesce(new.trip_id, old.trip_id);
  return null;
end $$;
revoke execute on function public.bump_trip_version() from public, anon, authenticated;

create trigger expenses_bump_version after insert or update on public.expenses
  for each row execute function public.bump_trip_version();
create trigger exchanges_bump_version after insert or update or delete on public.exchanges
  for each row execute function public.bump_trip_version();
create trigger members_bump_version after insert or delete on public.trip_members
  for each row execute function public.bump_trip_version();
create trigger settlements_bump_version after insert or delete on public.settlements
  for each row execute function public.bump_trip_version();

-- 버전 잠그고 확인. 멤버는 trips에 수정 권한이 없어서 FOR UPDATE를 직접 못 씀 → security definer
create function public.lock_trip_version(tid uuid, p_version bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_trip_member(tid) then return false; end if;
  perform 1 from public.trips t where t.id = tid and t.settle_version = p_version for update;
  return found;
end $$;
revoke execute on function public.lock_trip_version(uuid, bigint) from public, anon, authenticated;
grant execute on function public.lock_trip_version(uuid, bigint) to authenticated;

-- 버전 확인 + 기록을 한 번에. 기록 권한은 settlements의 기존 정책이 그대로 확인함
create function public.record_settlement(
  tid uuid, p_from uuid, p_to uuid, p_amount numeric, p_version bigint, p_kind text default 'settle'
) returns uuid
language plpgsql set search_path = '' as $$   -- security invoker: RLS 그대로
declare
  sid uuid;
begin
  -- 같은 여행의 동시 기록은 여기서 줄을 섬. 그 사이 뭔가 바뀌었으면 'stale'
  if not public.lock_trip_version(tid, p_version) then
    raise exception 'stale' using errcode = '40001';
  end if;
  insert into public.settlements (trip_id, from_user, to_user, amount_krw, kind)
  values (tid, p_from, p_to, round(p_amount), p_kind)
  returning id into sid;
  return sid;
end $$;
revoke execute on function public.record_settlement(uuid, uuid, uuid, numeric, bigint, text) from public, anon;
grant execute on function public.record_settlement(uuid, uuid, uuid, numeric, bigint, text) to authenticated;

commit;
