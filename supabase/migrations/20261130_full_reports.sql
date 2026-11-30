-- お客さんからの「満席だった」報告
-- live_statuses に報告件数を持たせ、匿名ユーザーは関数経由でだけ +1 できる

alter table public.live_statuses
  add column if not exists full_reports integer not null default 0;

create or replace function public.report_full(p_id public.live_statuses.id%TYPE)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v integer;
begin
  update public.live_statuses
     set full_reports = full_reports + 1
   where id = p_id
     and expires_at > now()
     and status <> 'closed'
  returning full_reports into v;
  return coalesce(v, 0);
end;
$$;

revoke all on function public.report_full from public;
grant execute on function public.report_full to anon, authenticated;
