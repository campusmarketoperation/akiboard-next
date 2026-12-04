-- お店ごとの専用ページ（akiboard.jp/s/店舗コード）

-- 1) お店の公開してよい情報だけを返す（メールアドレスや持ち主は返さない）
create or replace function public.public_store(p_code text)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'code', code, 'name', name, 'area', area, 'genre', genre,
    'photo_url', photo_url, 'address', address, 'access', access,
    'map_url', map_url, 'lat', lat, 'lng', lng, 'layout', layout
  )
  from public.stores
  where code = p_code
  limit 1;
$$;
revoke all on function public.public_store(text) from public;
grant execute on function public.public_store(text) to anon, authenticated;

-- 2) 専用ページが開かれた回数も数える（空きを出していない時間も含めて）
alter table public.live_events alter column live_status_id drop not null;
do $$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid = 'public.live_events'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%kind%'
  loop
    execute format('alter table public.live_events drop constraint %I', c.conname);
  end loop;
end;
$$;
alter table public.live_events add constraint live_events_kind_check check (kind in ('view', 'route', 'page')) not valid;

create or replace function public.log_page_view(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.stores where code = p_code) then
    insert into public.live_events (live_status_id, store_code, kind) values (null, p_code, 'page');
  end if;
end;
$$;
revoke all on function public.log_page_view(text) from public;
grant execute on function public.log_page_view(text) to anon, authenticated;
