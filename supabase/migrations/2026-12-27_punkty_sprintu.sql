-- Aktualizacja bazy: własna punktacja sprintu w sezonie (weekend sprinterski).
-- Ustawienie: Zarządzanie → sezon → Start sezonu → Ustawienia → Punktacja → „Punkty w sprincie”
-- (pole widać, gdy sezon ma co najmniej jeden sprint w kalendarzu).
-- Puste (null) = jak dotąd: 8-7-6-5-4-3-2-1 jak w F1.
-- Dodaje jedną kolumnę. Nie zmienia i nie usuwa żadnych danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

alter table public.seasons add column if not exists sprint_points int[];

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
