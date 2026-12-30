-- Aktualizacja bazy: punkt za najszybsze okrążenie w sprincie (weekend sprinterski).
-- Ustawienie: Zarządzanie → sezon → Start sezonu → Ustawienia → „Punktacja sprintu”
-- (sekcję widać, gdy sezon ma co najmniej jeden sprint w kalendarzu).
-- Domyślnie 0 = jak dotąd: bez punktu za najszybsze okrążenie w sprincie.
-- Dodaje dwie kolumny. Nie zmienia i nie usuwa żadnych danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

alter table public.seasons add column if not exists sprint_fl_point int not null default 0;
alter table public.seasons add column if not exists sprint_fl_top10 boolean not null default true;

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
