-- 「ただいま満席」表示と、お店の席数
-- 1) お店の席数（お店の大きさに合わせて 余裕あり／空きあり／残りわずか を決める）
alter table public.stores add column if not exists seats integer;

-- 2) live_statuses.status に 'full'（ただいま満席）を使えるようにする
--    status の値を制限する CHECK 制約があれば、full を含めた形に作り直す
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.live_statuses'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.live_statuses drop constraint %I', c.conname);
  end loop;
end;
$$;
alter table public.live_statuses
  add constraint live_statuses_status_check
  check (status in ('open', 'some', 'few', 'full', 'closed')) not valid;  -- 既存の行はチェックしない

-- 3) 解約予定日（まだ実行していなければ一緒に）
alter table public.store_billing add column if not exists cancel_at timestamptz;
