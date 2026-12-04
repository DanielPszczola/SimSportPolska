-- Aktualizacja bazy: zapamiętane przypisania nicków z aplikacji „SSP Telemetria” do kierowców strony.
-- Wymaga wcześniejszej aktualizacji 2026-12-02_telemetria_import.sql.
--
-- Przy imporcie wyników z aplikacji moderator przypisuje nick z gry (w LMU też Steam ID) do kierowcy strony.
-- Strona zapamiętuje to przypisanie i podpowiada je przy kolejnych importach.
-- Czytać i zmieniać mogą tylko moderatorzy i administratorzy (public.is_staff()).
--
-- Dodaje jedną tabelę. Nie zmienia i nie usuwa żadnych istniejących danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

create table if not exists public.telemetry_aliases (
  game text not null check (game in ('f1_25', 'lmu', 'demo')),
  alias text not null check (char_length(alias) between 1 and 100),  -- nick z gry, znormalizowany (małe litery, bez polskich znaków)
  steam_id text,                                                      -- LMU: stały identyfikator gracza
  driver_id uuid not null references public.drivers (id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (game, alias)
);
create index if not exists telemetry_aliases_steam_idx on public.telemetry_aliases (game, steam_id);

alter table public.telemetry_aliases enable row level security;
drop policy if exists "staff all" on public.telemetry_aliases;
create policy "staff all" on public.telemetry_aliases for all to authenticated using (public.is_staff()) with check (public.is_staff());
grant select, insert, update, delete on public.telemetry_aliases to authenticated;

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
