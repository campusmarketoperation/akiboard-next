-- お店の席の内訳（2名席◯卓・4名席◯卓・6名以上◯卓・カウンター◯席）
alter table public.stores add column if not exists layout jsonb;
