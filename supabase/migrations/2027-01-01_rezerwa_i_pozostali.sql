-- Aktualizacja bazy: dwie pule kierowców bez miejsca w składzie — „Rezerwa” i „Pozostali” (F1, LMU i Eventy).
--   Rezerwa   — widać ją na stronie (Zespoły / Samochody); z niej bierze się zastępstwa przed wyścigiem.
--   Pozostali — powiązani z sezonem, ale widoczni tylko w panelu, np. osoby z zapisów, które nie weszły do rezerwy,
--               albo takie, które odpadły ze składu.
-- Wszyscy, którzy są teraz w rezerwie albo bez auta, zostają w rezerwie. Od tej aktualizacji widać ich na stronie,
-- a kogo nie trzeba pokazywać, tego przenosi się do „Pozostałych” w panelu (kafelek „Składy” albo Start → Składy startowe).
-- Dodaje jedną kolumnę i jedną funkcję oraz odświeża trzy funkcje zgłoszeń (przyjęcie także do „Pozostałych”).
-- Niczego nie usuwa z danych. Można uruchomić wielokrotnie (Supabase → SQL Editor → wklej → Run).
-- Wymaga wcześniejszych aktualizacji zgłoszeń: 2026-11-01, 2026-11-04 i 2026-11-10.

-- bez miejsca w składzie: false = rezerwa, true = pozostali (kto ma miejsce, tego ta kolumna nie dotyczy)
alter table public.entries add column if not exists is_other boolean not null default false;

-- gdzie kierowca ma teraz miejsce: skład startowy sezonu i zmiany z kafelków „Składy” (tak samo liczy lineupAt
-- w js/lineup.js); null = bez miejsca
create or replace function public.season_seat(p_season uuid, p_driver uuid)
returns uuid
language sql stable
set search_path = public
as $$
  select x.team_id from (
    select -1 as from_round, e.created_at, case when not e.is_reserve then e.team_id end as team_id
    from public.entries e where e.season_id = p_season and e.driver_id = p_driver
    union all
    select c.from_round, c.created_at, case when c.driver_in_id = p_driver then c.team_id end
    from public.roster_changes c where c.season_id = p_season and p_driver in (c.driver_in_id, c.driver_out_id)
  ) x
  order by x.from_round desc, x.created_at desc limit 1;
$$;
revoke all on function public.season_seat(uuid, uuid) from public, anon, authenticated;

-- moje zgłoszenia: identyfikator, żeby przy poprawianiu pokazać dodane zdjęcie, a po przyjęciu obecne miejsce w sezonie
create or replace function public.my_signups()
returns json
language plpgsql security definer
set search_path = public
as $$
begin
  perform public.signups_cleanup();
  return (select coalesce(json_agg(json_build_object('id', s.id, 'post_id', s.post_id, 'status', s.status, 'answers', s.answers, 'updated_at', s.updated_at,
                                                      'team_name', t.name, 'other', t.id is null and coalesce(e.is_other, false))), '[]'::json)
          from public.signups s
          left join public.posts p on p.id = s.post_id
          left join public.entries e on s.status = 'accepted' and e.season_id = p.form_season_id and e.driver_id = s.driver_id
          left join public.teams t on s.status = 'accepted' and t.id = public.season_seat(p.form_season_id, s.driver_id)
          where s.user_id = auth.uid());
end;
$$;
grant execute on function public.my_signups() to authenticated;

-- panel: zgłoszenia z aktualnym kierowcą konta i informacją, gdzie jest w składzie sezonu: team_id = skład startowy,
-- seat_id = miejsce po zmianach z kafelków „Składy”, other = bez miejsca, w pozostałych
create or replace function public.signup_list(p_post uuid)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_season uuid;
begin
  if not public.is_staff() then raise exception 'Brak uprawnień'; end if;
  perform public.signups_cleanup();
  select form_season_id into v_season from public.posts where id = p_post;
  return coalesce((
    select json_agg(json_build_object(
      'id', s.id, 'user_id', s.user_id, 'display_name', s.display_name, 'avatar_url', s.avatar_url,
      'answers', s.answers, 'status', s.status, 'decided_by', s.decided_by, 'decided_at', s.decided_at,
      'created_at', s.created_at, 'updated_at', s.updated_at,
      'driver_id', coalesce(s.driver_id, a.driver_id), 'driver_nick', d.nick, 'claim_nick', c.nick,
      'in_season', e.id is not null or n.seat_id is not null, 'team_id', e.team_id, 'seat_id', n.seat_id,
      'other', n.seat_id is null and coalesce(e.is_other, false)
    ) order by s.created_at)
    from public.signups s
    left join public.discord_accounts a on a.user_id = s.user_id
    left join public.drivers d on d.id = coalesce(s.driver_id, a.driver_id)
    left join public.drivers c on c.id = a.claim_driver_id
    left join public.entries e on e.season_id = v_season and e.driver_id = coalesce(s.driver_id, a.driver_id)
    left join lateral (select public.season_seat(v_season, coalesce(s.driver_id, a.driver_id)) as seat_id) n on true
    where s.post_id = p_post
  ), '[]'::json);
end;
$$;
grant execute on function public.signup_list(uuid) to authenticated;

-- poprzednia wersja funkcji (bez puli „Pozostali”) — zastąpiona wersją z p_other
drop function if exists public.signup_decide(uuid, text, uuid);

-- decyzja: 'accepted' = kierowca trafia do sezonu z formularza: do auta wskazanego przez moderatora (p_team), do
-- rezerwy albo (p_other) do pozostałych; 'rejected' / 'pending' = odrzucenie / cofnięcie decyzji
create or replace function public.signup_decide(p_signup uuid, p_status text, p_team uuid default null, p_other boolean default false)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  s public.signups%rowtype;
  v_season uuid;
  v_fields jsonb;
  v_car jsonb;
  acc public.discord_accounts%rowtype;
  v_driver uuid;
  v_team uuid := p_team;
  v_other boolean := p_team is null and coalesce(p_other, false);
  v_entry public.entries%rowtype;
  v_created boolean := false;
  v_me text;
begin
  if not public.is_staff() then raise exception 'Brak uprawnień'; end if;
  if p_status not in ('pending', 'accepted', 'rejected') then raise exception 'Nieprawidłowy status'; end if;
  select * into s from public.signups where id = p_signup for update;
  if not found then raise exception 'Nie ma takiego zgłoszenia'; end if;
  select form_season_id, form_fields into v_season, v_fields from public.posts where id = s.post_id;
  select f into v_car from jsonb_array_elements(coalesce(v_fields, '[]'::jsonb)) f where f ->> 'type' = 'car' limit 1;
  select coalesce((select display_name from public.discord_accounts where user_id = auth.uid()),
                  split_part((select email from auth.users where id = auth.uid()), '@', 1)) into v_me;

  if p_status = 'accepted' then
    if v_season is null then raise exception 'Formularz nie ma wybranego sezonu — ustaw go w edycji ogłoszenia'; end if;
    select * into acc from public.discord_accounts where user_id = s.user_id for update;
    if not found then raise exception 'Konto Discord tej osoby już nie istnieje'; end if;
    v_driver := acc.driver_id;
    if v_driver is null then
      if acc.claim_driver_id is not null then
        raise exception 'Konto czeka na powiązanie z istniejącym kierowcą — najpierw rozpatrz prośbę w panelu Użytkownicy';
      end if;
      if exists (select 1 from public.drivers where lower(nick) = lower(acc.display_name)) then
        raise exception 'Nick „%” ma już inny kierowca — powiąż konto z kierowcą w panelu Użytkownicy', acc.display_name;
      end if;
      -- nowy profil kierowcy z nickiem z Discorda, powiązany z kontem
      insert into public.drivers (nick, avatar_url) values (acc.display_name, acc.avatar_url) returning id into v_driver;
      update public.discord_accounts set driver_id = v_driver, auto_driver = true where user_id = s.user_id;
    end if;

    -- auto wskazuje moderator (p_team — zwykle auto wybrane w zgłoszeniu); bez p_team kierowca trafia do rezerwy albo do pozostałych
    if v_team is not null then
      if not exists (select 1 from public.teams where id = v_team and season_id = v_season) then
        raise exception 'To auto nie należy do sezonu z formularza';
      end if;
      perform 1 from public.teams where id = v_team for update;
      if v_car is not null and (select count(*) from public.entries e where e.team_id = v_team and not e.is_reserve and e.driver_id <> v_driver)
         >= coalesce(nullif(v_car ->> 'max', '')::int, 2) then
        raise exception 'W tym aucie nie ma już wolnego miejsca — przyjmij do rezerwy albo zwolnij miejsce w składzie';
      end if;
    end if;

    select * into v_entry from public.entries where season_id = v_season and driver_id = v_driver;
    if found and v_team is not null and v_entry.team_id is not null and v_entry.team_id <> v_team then
      raise exception 'Ten kierowca jest już w składzie innego auta w tym sezonie: % — przenieś go w składzie sezonu albo przyjmij do rezerwy',
        (select name from public.teams where id = v_entry.team_id);
    end if;
    if not found then
      insert into public.entries (season_id, driver_id, team_id, is_reserve, is_other) values (v_season, v_driver, v_team, v_team is null, v_other);
      v_created := true;
    elsif v_team is not null and v_entry.team_id is null then
      update public.entries set team_id = v_team, is_reserve = false, is_other = false where id = v_entry.id;
    elsif v_team is null then
      update public.entries set is_other = v_other where id = v_entry.id; -- kto ma miejsce w składzie, ten je zachowuje
    end if;
    update public.signups set status = 'accepted', driver_id = v_driver, decided_by = v_me, decided_at = now(),
      created_entry = v_created or (s.status = 'accepted' and s.created_entry)
    where id = p_signup;
  else
    -- cofnięcie przyjęcia: zdejmujemy kierowcę ze składu, jeśli to przyjęcie go dodało (albo jest tylko w rezerwie lub
    -- w pozostałych), a nie ma jeszcze wyników ani zmian w składzie
    if s.status = 'accepted' and s.driver_id is not null and v_season is not null then
      delete from public.entries e
      where e.season_id = v_season and e.driver_id = s.driver_id and (s.created_entry or e.team_id is null)
        and not exists (select 1 from public.results r join public.races x on x.id = r.race_id where x.season_id = v_season and r.driver_id = s.driver_id)
        and not exists (select 1 from public.roster_changes c where c.season_id = v_season and (c.driver_in_id = s.driver_id or c.driver_out_id = s.driver_id));
    end if;
    update public.signups set status = p_status, created_entry = false,
      decided_by = case when p_status = 'pending' then null else v_me end,
      decided_at = case when p_status = 'pending' then null else now() end
    where id = p_signup;
  end if;
end;
$$;
grant execute on function public.signup_decide(uuid, text, uuid, boolean) to authenticated;

-- odśwież „schema cache” Supabase
notify pgrst, 'reload schema';
