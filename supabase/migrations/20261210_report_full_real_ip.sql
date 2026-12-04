-- 「行ったら満席だった」報告のいたずら対策の修正（2026-12-04 週次点検）
--
-- 20261209_security.sql では x-forwarded-for の「先頭」の値を接続元IPとして使っていた。
-- 先頭はお客さん側（ブラウザや curl）が自由に書ける部分なので、
--   curl ... -H 'X-Forwarded-For: 1.1.1.1'  →  次は 2.2.2.2 …
-- と書き換えるだけで、毎回別人として数えられ、どのお店でも2回で非表示にできてしまう。
-- 途中のプロキシは本当の接続元を「末尾」に付け足すので、末尾の値を使う。
-- （関数の名前・引数・戻り値は同じ。画面側の変更は不要）

create or replace function public.report_full(p_id public.live_statuses.id%TYPE)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v integer;
  v_ip text;
  v_new integer;
begin
  v_ip := trim(split_part(
    coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''),
    ',', -1  -- 末尾＝プロキシが付けた本当の接続元
  ));
  if v_ip = '' then v_ip := 'unknown'; end if;

  insert into public.live_reports (live_status_id, ip, bucket)
  values (p_id, v_ip, floor(extract(epoch from now()) / 1800)::bigint)
  on conflict do nothing;
  get diagnostics v_new = row_count;

  if v_new = 0 then
    select full_reports into v from public.live_statuses where id = p_id;
    return coalesce(v, 0);
  end if;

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
