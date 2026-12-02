-- お店向けの反響（お客さんの画面で表示された回数・経路を開いた回数）

create table if not exists public.live_events (
  id bigserial primary key,
  live_status_id uuid not null,
  store_code text not null,
  kind text not null check (kind in ('view', 'route')),
  created_at timestamptz not null default now()
);

create index if not exists live_events_store_time on public.live_events (store_code, created_at);

alter table public.live_events enable row level security;

drop policy if exists "events_select_own_or_admin" on public.live_events;
create policy "events_select_own_or_admin" on public.live_events
  for select to authenticated
  using (public.owns_store(store_code) or public.is_admin());

-- お客さん（ログインなし）は、この関数を通してだけ記録できる
create or replace function public.log_event(p_id uuid, p_kind text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  if p_kind not in ('view', 'route') then
    return;
  end if;
  select store_code into v_code
    from public.live_statuses
   where id = p_id and expires_at > now() - interval '5 minutes';
  if v_code is null then
    return;
  end if;
  insert into public.live_events (live_status_id, store_code, kind) values (p_id, v_code, p_kind);
end;
$$;

revoke all on function public.log_event(uuid, text) from public;
grant execute on function public.log_event(uuid, text) to anon, authenticated;
