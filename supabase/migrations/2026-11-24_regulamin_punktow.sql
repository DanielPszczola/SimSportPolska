-- Aktualizacja bazy: regulamin punktów karnych sezonu — progi „od tylu punktów dzieje się to”.
-- Ustawienie: Zarządzanie → sezon → Start → Ustawienia. Widać go w Klasyfikacja → Punkty karne.
-- To tylko informacja dla kierowców — strona niczego sama nie egzekwuje.
-- Dodaje jedną kolumnę (domyślnie pusta lista). Nie zmienia i nie usuwa żadnych danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

alter table public.seasons add column if not exists license_rules jsonb not null default '[]'::jsonb
  check (jsonb_typeof(license_rules) = 'array');

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
