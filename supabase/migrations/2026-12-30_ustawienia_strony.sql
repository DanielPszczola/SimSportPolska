-- Aktualizacja bazy: ustawienia strony (przełączniki).
-- Miejsce: Zarządzanie → Ustawienia strony (widzi je i zmienia tylko administrator, pilnuje tego baza).
-- Na razie jest jeden przełącznik: auta przejeżdżające w pasku na stronie głównej. Domyślnie wszystko jest włączone.
-- Dodaje jedną tabelę i dopisuje przełączniki do danych sezonu, które strona i tak pobiera (funkcja season_bundle).
-- Nie zmienia i nie usuwa żadnych danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

create table if not exists public.site_settings (
  id text primary key,        -- nazwa przełącznika, np. hero_cars (lista: js/admin/settings.js)
  enabled boolean not null    -- brak wiersza = włączone
);
alter table public.site_settings enable row level security;
drop policy if exists "public read" on public.site_settings;
create policy "public read" on public.site_settings for select using (true);
drop policy if exists "admin write" on public.site_settings;
create policy "admin write" on public.site_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select on public.site_settings to anon, authenticated;
grant insert, update, delete on public.site_settings to authenticated;

-- dane sezonu jednym zapytaniem: jak dotąd, a do tego 'settings'
create or replace function public.season_bundle(p_season uuid default null, p_series text default null)
returns json
language sql stable
security invoker
set search_path = public
as $$
  with s as (
    select coalesce(p_season, (
      select id from public.seasons where series = p_series
      order by is_current desc, created_at desc limit 1
    )) as id
  )
  select json_build_object(
    'settings',       coalesce((select json_object_agg(x.id, x.enabled) from public.site_settings x), '{}'::json),
    'seasons',        coalesce((select json_agg(x) from public.seasons x, s where x.id = s.id), '[]'::json),
    'teams',          coalesce((select json_agg(x order by x.name) from public.teams x, s where x.season_id = s.id), '[]'::json),
    'entries',        coalesce((select json_agg(x) from public.entries x, s where x.season_id = s.id), '[]'::json),
    'races',          coalesce((select json_agg(x order by x.round) from public.races x, s where x.season_id = s.id), '[]'::json),
    'tracks',         coalesce((select json_agg(x order by x.name) from public.tracks x), '[]'::json),
    'drivers',        coalesce((select json_agg(x order by x.nick) from public.drivers x), '[]'::json),
    'results',        coalesce((select json_agg(x) from public.results x join public.races r on r.id = x.race_id, s where r.season_id = s.id), '[]'::json),
    'penalties',      coalesce((select json_agg(x order by x.created_at) from public.penalties x join public.races r on r.id = x.race_id, s where r.season_id = s.id), '[]'::json),
    'roster_changes', coalesce((select json_agg(x order by x.from_round) from public.roster_changes x, s where x.season_id = s.id), '[]'::json)
  );
$$;
grant execute on function public.season_bundle(uuid, text) to anon, authenticated;

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
