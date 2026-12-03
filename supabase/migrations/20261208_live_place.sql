-- お客さんの詳しい画面に出す、住所と最寄り駅
alter table public.live_statuses add column if not exists address text;
alter table public.live_statuses add column if not exists access text;
