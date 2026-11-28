-- Aktualizacja bazy: kiedy wydarzenie „trwa” na stronie (sekcja „Trwa teraz”, transmisja w tle).
-- Sezony lig i wydarzenia z zakładki Eventy: live_before_minutes — ile minut przed startem jazdy wyścigi sezonu już
-- „trwają” (lobby i transmisja ruszają wcześniej). Ustawienie w Zarządzanie → sezon → Start → Ustawienia.
-- Eventy Endurance: live_before_minutes (jak wyżej) i extra_minutes — dodatkowy czas po wyścigu (treningi, kwalifikacje,
-- ceremonia), np. Le Mans 8 h + 30 min. Ustawienie przy evencie w Zarządzanie → LMU Endurance.
-- Domyślnie 0 — wszystko działa jak dotąd. Niczego nie usuwa z danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

alter table public.seasons add column if not exists live_before_minutes int not null default 0
  check (live_before_minutes between 0 and 1440);
alter table public.endurance_events add column if not exists live_before_minutes int not null default 0
  check (live_before_minutes between 0 and 1440);
alter table public.endurance_events add column if not exists extra_minutes int not null default 0
  check (extra_minutes between 0 and 1440);

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
