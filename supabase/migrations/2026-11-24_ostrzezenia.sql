-- Aktualizacja bazy: licznik ostrzeżeń w sezonie.
-- Limit ustawia się w Zarządzanie → sezon → Start → Ustawienia (0 = sezon nie liczy ostrzeżeń — tak zostają wszystkie obecne).
-- Po zebraniu limitu moderator wybiera w kroku „Kary” karę, która rozlicza ostrzeżenia; same ostrzeżenia zostają w historii,
-- a cofnięcie tej kary przywraca licznik.
-- Dodaje dwie kolumny z wartością 0. Nie zmienia i nie usuwa żadnych danych ani istniejących reguł.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

alter table public.seasons add column if not exists warning_limit int not null default 0 check (warning_limit between 0 and 99);
alter table public.penalties add column if not exists warnings_used int not null default 0 check (warnings_used between 0 and 99);

-- reguła liczby rozliczonych ostrzeżeń — dodana, jeśli jej brakuje (wcześniejsza wersja schematu mogła ją usunąć)
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.penalties'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%warnings_used%') then
    alter table public.penalties add constraint penalties_warnings_used_check check (warnings_used between 0 and 99);
  end if;
end $$;

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
