-- Aktualizacja bazy: nagranie przebiegu wyścigu z aplikacji „SSP Telemetria” i powtórka w wynikach.
-- Wymaga wcześniejszej aktualizacji 2026-12-02_telemetria_import.sql (tabela telemetry_imports).
--
-- Jak to działa:
-- 1. Aplikacja po „Wyślij na stronę” wgrywa skompresowany plik całej sesji (paczka + przebieg aut) do prywatnego
--    miejsca w Storage: bucket „telemetria”, plik <package_id>.json.gz. Potem zapisuje wiersz w telemetry_imports
--    (jak dotąd, ale payload bez przebiegu) z recording_path i recording_size.
-- 2. Moderator w kroku „Wyniki → Z aplikacji” przypisuje kierowców (driver_map), zapisuje wyniki, ogląda nagranie
--    i je akceptuje. Strona robi wtedy publiczną kopię bez Steam ID i nicków z gry: bucket „powtorki”,
--    plik <race_id>/<znacznik czasu>.json.gz, a jej ścieżkę zapisuje w races.replay_path.
-- 3. Zakładka „Przebieg” przy wyniku wyścigu pokazuje się tylko, gdy races.replay_path jest ustawione.
--
-- Wgrywać, czytać i usuwać nagrania mogą tylko moderatorzy i administratorzy (public.is_staff()).
-- Plik zaimportowanej sesji jest zamrożony, tak jak jej payload.
--
-- Dodaje kolumny, dwa miejsca na pliki i reguły dostępu. Nie zmienia i nie usuwa żadnych istniejących danych.
-- Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).

alter table public.telemetry_imports add column if not exists recording_path text;    -- plik w buckecie „telemetria” (null = sesja bez nagrania)
alter table public.telemetry_imports add column if not exists recording_size integer; -- rozmiar pliku .json.gz w bajtach
alter table public.telemetry_imports add column if not exists driver_map jsonb;       -- przypisanie z importu: { "<carKey>": "<driver_id>" }

alter table public.races add column if not exists replay_path text;         -- publiczna powtórka w buckecie „powtorki”
alter table public.races add column if not exists replay_at timestamptz;    -- kiedy moderator zaakceptował nagranie

-- miejsca na pliki: surowe nagrania (prywatne) i powtórki do oglądania (publiczne, bez danych z gry o graczach)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('telemetria', 'telemetria', false, 52428800, array['application/gzip']),
       ('powtorki', 'powtorki', true, 52428800, array['application/gzip'])
on conflict (id) do nothing;

-- plik sesji, która ma już zaimportowane wyniki, jest zamrożony (aplikacja dostanie błąd uprawnień)
create or replace function public.telemetry_recording_writable(p_name text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select not exists (select 1 from public.telemetry_imports where recording_path = p_name and status = 'imported');
$$;
grant execute on function public.telemetry_recording_writable(text) to authenticated;

drop policy if exists "telemetria staff read" on storage.objects;
drop policy if exists "telemetria staff insert" on storage.objects;
drop policy if exists "telemetria staff update" on storage.objects;
drop policy if exists "telemetria staff delete" on storage.objects;
create policy "telemetria staff read" on storage.objects for select to authenticated
  using (bucket_id = 'telemetria' and public.is_staff());
create policy "telemetria staff insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'telemetria' and public.is_staff() and public.telemetry_recording_writable(name));
create policy "telemetria staff update" on storage.objects for update to authenticated
  using (bucket_id = 'telemetria' and public.is_staff() and public.telemetry_recording_writable(name))
  with check (bucket_id = 'telemetria' and public.is_staff() and public.telemetry_recording_writable(name));
create policy "telemetria staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'telemetria' and public.is_staff() and public.telemetry_recording_writable(name));

drop policy if exists "powtorki public read" on storage.objects;
drop policy if exists "powtorki staff write" on storage.objects;
create policy "powtorki public read" on storage.objects for select
  using (bucket_id = 'powtorki');
create policy "powtorki staff write" on storage.objects for all to authenticated
  using (bucket_id = 'powtorki' and public.is_staff())
  with check (bucket_id = 'powtorki' and public.is_staff());

-- reguły zmiany paczki (jak w 2026-12-02_telemetria_import.sql) + nagranie: po imporcie nie da się go podmienić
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
    if new.payload is distinct from old.payload
      or new.recording_path is distinct from old.recording_path
      or new.recording_size is distinct from old.recording_size then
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

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
