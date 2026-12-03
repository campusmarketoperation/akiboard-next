-- セキュリティの見直し（2026-12-04）

-- 1) 「行ったら満席だった」報告のいたずら対策
--    これまでは誰でも2回押すだけで、どのお店でも非表示にできた。
--    同じ接続元（IPアドレス）からは、同じ公開につき30分に1回しか数えないようにする。
create table if not exists public.live_reports (
  live_status_id uuid not null,
  ip text not null,
  bucket bigint not null,
  created_at timestamptz not null default now(),
  primary key (live_status_id, ip, bucket)
);
alter table public.live_reports enable row level security; -- 誰も直接は読めない・書けない（関数からだけ）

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
  v_ip := coalesce(
    split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1),
    ''
  );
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

-- 2) 公開の時間をお店側で長く書き換えられないようにする（最大3時間先まで）
create or replace function public.clamp_live_expiry()
returns trigger
language plpgsql
as $$
begin
  if new.expires_at > now() + interval '3 hours' and not public.is_admin() then
    new.expires_at := now() + interval '1 hour';
  end if;
  return new;
end;
$$;
drop trigger if exists live_clamp_expiry on public.live_statuses;
create trigger live_clamp_expiry
  before insert or update on public.live_statuses
  for each row execute function public.clamp_live_expiry();

-- 3) お店の写真：大きすぎるファイル・画像以外は受け付けない
update storage.buckets
   set file_size_limit = 5242880, -- 5MB
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
 where id = 'store-photos';

-- 4) お店が自分で店舗コードや持ち主を書き換えられないようにする（運営は変更できる）
create or replace function public.protect_store_identity()
returns trigger
language plpgsql
as $$
begin
  if not public.is_admin() then
    new.code := old.code;
    -- 持ち主がまだいないお店（以前の登録）を、メール確認済みの本人が引き継ぐときだけは変更を許す
    if old.owner_id is not null then
      new.owner_id := old.owner_id;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists stores_protect_identity on public.stores;
create trigger stores_protect_identity
  before update on public.stores
  for each row execute function public.protect_store_identity();
