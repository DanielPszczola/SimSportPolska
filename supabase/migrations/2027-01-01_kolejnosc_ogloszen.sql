-- Aktualizacja bazy: własna kolejność ogłoszeń na stronie głównej (zamiast przypinania).
-- Ustawienie: Zarządzanie → Ogłoszenia → „Zmień kolejność” (moderator i administrator).
-- Obecne ogłoszenia dostają numery w takiej kolejności, w jakiej widać je teraz: przypięte, potem od najnowszych.
-- Nowe ogłoszenie nie ma numeru (null), więc jest na początku, dopóki ktoś nie ustawi mu miejsca.
-- Dodaje jedną kolumnę i jedną funkcję. Niczego nie usuwa (dawne przypięcia zostają w bazie, ale strona ich już nie używa).
-- Można uruchomić wielokrotnie, ustawiona kolejność się nie zmieni (Supabase → SQL Editor → wklej → Run).

alter table public.posts add column if not exists position integer;

-- tylko za pierwszym razem, gdy żadne ogłoszenie nie ma jeszcze numeru
update public.posts p set position = x.nr
from (select id, row_number() over (order by pinned desc, created_at desc) as nr from public.posts) x
where x.id = p.id and not exists (select 1 from public.posts where position is not null);

-- zapis kolejności jednym zapytaniem: pierwszy identyfikator na liście = pierwsze miejsce
create or replace function public.posts_reorder(p_ids uuid[])
returns void
language plpgsql security invoker
set search_path = public
as $$
begin
  if not public.is_staff() then raise exception 'Brak uprawnień'; end if;
  update public.posts p set position = x.nr
  from unnest(p_ids) with ordinality as x (id, nr)
  where x.id = p.id;
end;
$$;
grant execute on function public.posts_reorder(uuid[]) to authenticated;

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
