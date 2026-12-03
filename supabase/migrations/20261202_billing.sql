-- 掲載料の請求（Stripe）
-- 無料期間（登録から3ヶ月。20261204_trial_90days.sql で延長）が終わったら、カード登録（サブスク有効）がないと空きを公開できない。
-- お店が自分で書き換えられないよう、請求の情報は stores とは別のテーブルに置く。

create table if not exists public.store_billing (
  store_code text primary key,
  trial_ends_at timestamptz not null default (now() + interval '30 days'),
  stripe_customer_id text,
  stripe_subscription_id text,
  subscription_status text,
  updated_at timestamptz not null default now()
);

alter table public.store_billing enable row level security;

drop policy if exists "billing_select_own_or_admin" on public.store_billing;
create policy "billing_select_own_or_admin" on public.store_billing
  for select to authenticated
  using (public.owns_store(store_code) or public.is_admin());

-- 運営は管理画面から無料期間を延ばせる
drop policy if exists "billing_update_admin" on public.store_billing;
create policy "billing_update_admin" on public.store_billing
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- お店が登録されたら、無料期間つきで請求の行を作る
create or replace function public.create_store_billing()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 店舗コードの列名が環境によって違っても動くようにする
  insert into public.store_billing (store_code)
  values (coalesce(to_jsonb(new)->>'code', to_jsonb(new)->>'store_code'))
  on conflict (store_code) do nothing;
  return new;
end;
$$;

drop trigger if exists stores_create_billing on public.stores;
create trigger stores_create_billing
  after insert on public.stores
  for each row execute function public.create_store_billing();

-- すでに登録済みのお店は、今日から30日間を無料期間にする
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stores' and column_name = 'code') then
    execute 'insert into public.store_billing (store_code) select code from public.stores where code is not null on conflict (store_code) do nothing';
  elsif exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stores' and column_name = 'store_code') then
    execute 'insert into public.store_billing (store_code) select store_code from public.stores where store_code is not null on conflict (store_code) do nothing';
  end if;
end;
$$;

-- 公開してよいか：無料期間中、またはサブスクが有効
create or replace function public.can_publish(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.store_billing
    where store_code = p_code
      and (trial_ends_at > now() or subscription_status in ('active', 'trialing', 'past_due'))
  );
$$;

revoke all on function public.can_publish(text) from public, anon;
grant execute on function public.can_publish(text) to authenticated;

drop policy if exists "live_insert_own" on public.live_statuses;
create policy "live_insert_own" on public.live_statuses
  for insert to authenticated
  with check (public.owns_store(store_code) and public.can_publish(store_code));

drop policy if exists "live_update_own" on public.live_statuses;
create policy "live_update_own" on public.live_statuses
  for update to authenticated
  using ((public.owns_store(store_code) and public.can_publish(store_code)) or public.is_admin())
  with check ((public.owns_store(store_code) and public.can_publish(store_code)) or public.is_admin());
