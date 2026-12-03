-- 解約予定日（お店が「解約」したあと、期間の終わりまでは使える）
alter table public.store_billing add column if not exists cancel_at timestamptz;
