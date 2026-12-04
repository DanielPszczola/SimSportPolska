-- Aktualizacja bazy: przyjmowanie paczek z aplikacji „SSP Telemetria” (wyniki sesji z F1 25 i Le Mans Ultimate).
-- Aplikacja po kliknięciu „Wyślij na stronę” zapisuje tu całą paczkę (plik .ssp.json, format opisany w docs/FORMAT.md)
-- ze statusem 'pending'. Moderator przegląda ją na stronie, przypisuje do wyścigu i importuje wyniki
-- do tabel results / penalties — to robi już strona, nie ta tabela.
--
-- Wysyłać, czytać i zmieniać mogą tylko moderatorzy i administratorzy (public.is_staff()), tak jak inne dane ligi.
-- Ponowne wysłanie tej samej sesji (to samo package_id) nadpisuje paczkę, dopóki nie została zaimportowana.
-- Paczka zaimportowana jest zamrożona: aplikacja nie może jej już nadpisać (zwróci czytelny błąd).
-- Paczka odrzucona i wysłana ponownie wraca do statusu 'pending'.
--
-- Dodaje jedną tabelę. Nie zmienia i nie usuwa żadnych istniejących danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).
-- Skopiuj ten plik do repozytorium strony: supabase/migrations/2026-12-02_telemetria_import.sql

create table if not exists public.telemetry_imports (
  id uuid primary key default gen_random_uuid(),
  package_id uuid not null unique,                         -- pole "id" paczki (stałe dla jednej nagranej sesji)
  uploaded_by uuid default auth.uid() references auth.users (id) on delete set null,
  game text not null check (game in ('f1_25', 'lmu', 'demo')),
  session_type text not null,                              -- race | sprint | quali | sprint_qualifying | practice | warmup | other
  track_name text,
  session_started_at timestamptz,
  complete boolean not null default false,                 -- true = gra podała klasyfikację końcową
  summary jsonb not null default '{}'::jsonb,              -- krótkie podsumowanie do listy (zwycięzca, liczba aut, okrążenia…)
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 16777216),
  status text not null default 'pending' check (status in ('pending', 'imported', 'rejected')),
  race_id uuid references public.races (id) on delete set null,   -- wyścig, do którego zaimportowano wyniki
  note text not null default '',                           -- notatka moderatora (np. powód odrzucenia)
  imported_at timestamptz,
  imported_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists telemetry_imports_status_idx on public.telemetry_imports (status, created_at desc);
create index if not exists telemetry_imports_race_idx on public.telemetry_imports (race_id);

alter table public.telemetry_imports enable row level security;

drop policy if exists "staff read" on public.telemetry_imports;
drop policy if exists "staff insert" on public.telemetry_imports;
drop policy if exists "staff update" on public.telemetry_imports;
drop policy if exists "staff delete" on public.telemetry_imports;
create policy "staff read" on public.telemetry_imports for select to authenticated using (public.is_staff());
create policy "staff insert" on public.telemetry_imports for insert to authenticated with check (public.is_staff());
create policy "staff update" on public.telemetry_imports for update to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "staff delete" on public.telemetry_imports for delete to authenticated using (public.is_staff());

-- pilnuje reguł zmiany paczki: zaimportowanej nie da się nadpisać, odrzucona po ponownym wysłaniu wraca do kolejki,
-- znaczniki importu uzupełniają się same
create or replace function public.telemetry_imports_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.uploaded_by := old.uploaded_by;   -- autor pierwszej wysyłki się nie zmienia
    new.created_at := old.created_at;
    if new.payload is distinct from old.payload then
      if old.status = 'imported' then
        raise exception 'Ta sesja została już zaimportowana na stronie — nie można jej nadpisać. Aby wysłać ją ponownie, cofnij import na stronie (status „oczekuje”).';
      end if;
      if old.status = 'rejected' and new.status = 'rejected' then
        new.status := 'pending';
      end if;
    end if;
    if new.status = 'imported' and old.status is distinct from 'imported' then
      new.imported_at := now();
      new.imported_by := auth.uid();
    elsif new.status <> 'imported' then
      new.imported_at := null;
      new.imported_by := null;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists telemetry_imports_guard on public.telemetry_imports;
create trigger telemetry_imports_guard
  before update on public.telemetry_imports
  for each row execute function public.telemetry_imports_guard();

grant select, insert, update, delete on public.telemetry_imports to authenticated;

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
