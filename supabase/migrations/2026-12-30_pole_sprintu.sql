-- Aktualizacja bazy: punkt za pole position w sprincie (weekend sprinterski).
-- Ustawienie: Zarządzanie → sezon → Start sezonu → Ustawienia → „Punktacja sprintu”
-- (sekcję widać, gdy sezon ma co najmniej jeden sprint w kalendarzu).
-- Domyślnie 0 = jak dotąd: bez punktu za pole position w sprincie.
-- Dodaje jedną kolumnę. Nie zmienia i nie usuwa żadnych danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

alter table public.seasons add column if not exists sprint_pole_point int not null default 0;

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
