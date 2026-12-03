-- 無料期間を「登録から30日」→「登録から3ヶ月（90日）」に延ばす
alter table public.store_billing
  alter column trial_ends_at set default (now() + interval '90 days');

-- まだカードを登録していないお店は、30日のままのものだけ60日を足して、登録から90日にそろえる
update public.store_billing
  set trial_ends_at = trial_ends_at + interval '60 days',
      updated_at = now()
  where stripe_subscription_id is null
    and trial_ends_at <= now() + interval '31 days';  -- 2回実行しても二重に延びないように
