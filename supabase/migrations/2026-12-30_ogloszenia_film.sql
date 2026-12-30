-- Aktualizacja bazy: film z YouTube w ogłoszeniu (zamiast zdjęcia).
-- Ustawienie: Zarządzanie → Ogłoszenia → ogłoszenie → „Film z YouTube”.
-- Puste (null) = jak dotąd: ogłoszenie ze zdjęciem albo bez.
-- Dodaje jedną kolumnę. Nie zmienia i nie usuwa żadnych danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

alter table public.posts add column if not exists video_url text;

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
