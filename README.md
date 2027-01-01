# Sim Sport Polska — strona ligi

Strona ligi sim racingowej: sekcja **Formuła 1** (wyniki, klasyfikacje, kalendarz, zespoły, profile kierowców),
miejsce na **Le Mans Ultimate** oraz **panel administratora** (wyniki, edycja, kary, sezony, kalendarz, zespoły, baza torów).

## Jak to działa

| Warstwa | Technologia | Koszt |
|---|---|---|
| Strona | Statyczne pliki HTML/JS (Preact + htm, bez kompilacji) | — |
| Baza danych + logowanie admina | [Supabase](https://supabase.com) (PostgreSQL) | darmowy plan |
| Hosting | GitHub Pages / Netlify / Cloudflare Pages | darmowe |

Strona nie potrzebuje własnego serwera: przeglądarka pobiera dane prosto z Supabase.
Czytać może każdy, a zapisywać tylko zalogowani administratorzy. Pilnują tego reguły RLS w bazie (`supabase/schema.sql`).

Punkty i klasyfikacje są liczone na bieżąco z surowych wyników i kar. Nałożenie albo cofnięcie kary od razu zmienia wynik
wyścigu i klasyfikację generalną.

## Podgląd lokalny (tryb demo)

Dopóki `js/config.js` jest pusty, strona działa w **trybie demo** na przykładowych danych zapisanych w przeglądarce.

```bash
python -m http.server 8000
```

Otwórz http://localhost:8000. Do panelu admina zalogujesz się dowolnym loginem i hasłem `admin`.
Uwaga: plik `index.html` otwarty bezpośrednio z dysku (file://) nie zadziała. Potrzebny jest serwer, choćby ten powyżej.

## Podłączenie bazy (Supabase), ok. 10 minut

1. Załóż konto na https://supabase.com i utwórz projekt (region: Frankfurt / `eu-central-1`).
2. **SQL Editor → New query**: wklej całą zawartość `supabase/schema.sql` i kliknij **Run**.
   Skrypt tworzy tabele, reguły bezpieczeństwa, magazyn grafik i startową bazę torów: 25 dla F1 oraz po 14 dla klas Hypercar, LMP i GT3.
3. **Dane startowe ligi**: w nowym zapytaniu SQL Editor wklej `supabase/seed.sql` i kliknij **Run**.
   Ładuje sezony 1–2 F1: 23 wyścigi, 451 wyników, 74 kierowców, zespoły i składy.
   **Działa jednorazowo**: zapisuje znacznik w tabeli `app_meta`, więc każde kolejne uruchomienie nic nie robi.
   Nie zdubluje danych, nie przywróci usuniętych i nie nadpisze zmian z panelu.
4. **Authentication → Users → Add user**: logowanie na stronie odbywa się **loginem**, więc jako e-mail wpisz
   `<login>@ssp.example.com` (np. `daniel@ssp.example.com`, na stronie logujesz się jako `daniel`). Ustaw hasło
   i zaznacz *Auto Confirm User*. Jeśli zapomnisz o tej opcji, logowanie zgłosi „Konto nie jest potwierdzone”.
   Wtedy w SQL Editor wykonaj `update auth.users set email_confirmed_at = now() where email = '<login>@ssp.example.com';`.
   Domenę zmienisz w `js/config.js` (`LOGIN_DOMAIN`). `example.com` nie przyjmuje
   poczty, więc nikt nie dostanie żadnych wiadomości. Pełny adres e-mail wpisany w polu logowania też działa.
5. Skopiuj **User UID** tego użytkownika i w SQL Editor wykonaj:
   ```sql
   insert into public.admins (user_id) values ('WKLEJ-UID');
   ```
   Kolejnych adminów dodajesz tak samo.
6. **Authentication → Sign In / Providers**: zostaw **włączone** *Allow new users to sign up* — inaczej nowi kierowcy
   nie zalogują się przez Discord („Signups not allowed for this instance”). Każde nowe konto ma rangę Użytkownik
   (bez dostępu do panelu), więc obce konto niczego nie zmieni. Zostaw też włączone *Confirm email*.
7. **Project Settings → API**: skopiuj *Project URL* i klucz *anon / publishable* do `js/config.js`:
   ```js
   export const SUPABASE_URL = 'https://xxxx.supabase.co';
   export const SUPABASE_ANON_KEY = 'eyJ...';
   ```
   Klucz anon jest publiczny z założenia i może trafić do repozytorium. **Nigdy** nie wklejaj tu klucza `service_role`.

Po podłączeniu baza zawiera tory i wyniki dwóch pierwszych sezonów. Kolejny sezon tworzysz w panelu admina.

### Dane startowe (`wyniki_ligi.json`)

`supabase/seed.sql` i `js/seed-data.js` (dane trybu demo) generuje skrypt z pliku `wyniki_ligi.json`:

```bash
python tools/build_seed.py
```

Po poprawkach w `wyniki_ligi.json` uruchom skrypt ponownie i jeszcze raz wykonaj `seed.sql`. Uwaga: przy ponownym
uruchomieniu istniejące rekordy nie są nadpisywane (`on conflict do nothing`), więc dla poprawionych danych najpierw
usuń sezon w panelu admina. Konwersja:

- „strata” w pliku to odstęp do poprzedniego auta, więc skrypt sumuje ją do straty względem zwycięzcy;
- całkowity czas wyścigu nie jest znany, dlatego zwycięzca ma na stronie opis „Zwycięzca”;
- skład startowy: w każdym zespole dwóch kierowców z największą liczbą startów, pozostali w rezerwie;
- w pliku nie ma dat wyścigów, liczby okrążeń, krajów ani numerów kierowców, więc te pola są puste
  i można je uzupełnić w panelu.

> Darmowy projekt Supabase jest wstrzymywany po ok. tygodniu bez żadnego ruchu. Przy aktywnej lidze to nie problem,
> a wstrzymany projekt wznowisz jednym kliknięciem w panelu Supabase.

### Szybkość ładowania

- Dane sezonu pobiera jedno zapytanie (funkcja `season_bundle` w bazie), a nie kilkanaście.
  **Po aktualizacji strony uruchom ponownie `supabase/schema.sql`**: to bezpieczne i doda brakującą funkcję.
  Bez niej strona działa, tylko wolniej (pobiera dane po staremu).
- Biblioteka Supabase jest w projekcie jako jeden plik (`vendor/supabase.js`, wersja 2.116.0), a `index.html`
  ma podpowiedzi `modulepreload`, więc przeglądarka pobiera wszystkie moduły równolegle.
  Po dodaniu nowego pliku w `js/` dopisz go do tej listy.
- Odczytane dane są trzymane w pamięci przez 5 minut. Każdy zapis w panelu admina czyści tę pamięć.

### Bezpieczeństwo danych i kont

- **Strona nie może skasować bazy.** Kod strony nie tworzy ani nie usuwa tabel. Ponowne wdrożenie na Vercelu
  nie dotyka bazy, a dane znikają tylko wtedy, gdy admin sam je usunie w panelu.
- **`schema.sql` można uruchamiać wielokrotnie.** Tylko tworzy brakujące elementy i nie zawiera poleceń
  usuwających tabele ani dane.
- **Konta adminów** są w Supabase Auth (hasła zaszyfrowane), a uprawnienia w tabeli `admins`.
  **Nie trzymaj kont ani haseł w plikach projektu ani w `.env`.** Strona działa w przeglądarce, więc wszystko,
  co do niej trafia, jest publiczne. Admina dodajesz w Supabase (*Authentication → Users*, a potem `insert into admins`).
- **`js/config.js`** zawiera tylko publiczny adres projektu i klucz `anon`. Zapis blokują reguły bezpieczeństwa (RLS).
  Klucz `service_role` nigdy nie trafia do projektu.
- **Kopia zapasowa**: `kopia.bat` (opis niżej). Darmowy plan Supabase nie robi kopii sam, *Database → Backups* działa tylko w płatnych.

## Hosting

**GitHub Pages:**
1. Utwórz repozytorium na GitHubie i wypchnij do niego zawartość tego folderu.
2. *Settings → Pages → Source: Deploy from a branch → `main` / root*.
3. Po minucie strona jest dostępna pod `https://<login>.github.io/<repo>/`.

**Netlify / Cloudflare Pages:** przeciągnij folder na stronę *Deploy* albo podłącz repozytorium.
Build command zostaw pusty, a jako katalog publikacji wskaż katalog główny.

Na każdym z tych hostingów możesz potem podpiąć własną domenę.

## Lokalny pre-prod (`preprod.bat`)

Kopia strony z **własną, lokalną bazą Supabase** (w Dockerze) — do testowania zmian bez ryzyka dla produkcji.

- Wymaga **Docker Desktop** (https://www.docker.com/products/docker-desktop/ albo `winget install Docker.DockerDesktop`) i Pythona.
  Supabase CLI pobiera się samo do `tools/bin` (bez Node.js).
- `preprod.bat` → menu: **Start** (baza + strona na http://localhost:8000), **Stop**, **Reset** (czyści lokalną bazę i wgrywa dane od nowa), **Status**.
- Lokalna baza dostaje: `supabase/schema.sql` → `supabase/seed.sql` (sezony F1) → konto admina **admin / admin** (`supabase/local/admin.sql`)
  → konta testowe (`supabase/local/users.sql`). Przy każdym starcie lokalna baza dostaje aktualny `schema.sql` (niczego nie kasuje),
  więc nowe tabele i kolumny są od razu na pre-prodzie. Konfiguracja: `supabase/config.toml`. Panel bazy (Studio): http://127.0.0.1:54323.
- **Logowanie różnymi typami użytkowników:** `preprod.bat login <typ>` (albo menu → 5) otwiera stronę od razu zalogowaną jako:

  | typ | konto | co widać |
  |---|---|---|
  | `owner` | admin / admin | konto główne — pełny panel, rangi |
  | `admin` | test-admin / test | panel z zakładkami Użytkownicy i Ustawienia strony |
  | `moderator` | test-mod / test | panel bez rang i kont Discord |
  | `user` | test-discord / test | zwykły użytkownik „z Discorda” (Moje konto, profil kierowcy) |
  | `guest` | — | wylogowany gość |

  Sesja jest wspólna dla kart jednej przeglądarki — dwóch użytkowników naraz: drugi adres w oknie prywatnym.
  Konta testowe istnieją tylko w lokalnej bazie (Docker); na produkcji ich nie ma, a przelogowanie przez adres `#/preprod/…`
  działa wyłącznie z plikiem `js/config.local.js`.
- Po starcie powstaje `js/config.local.js` — strona otwierana na `localhost` łączy się wtedy z lokalną bazą.
  „Stop” usuwa ten plik, więc podgląd lokalny (`python tools/serve.py`) znów korzysta z produkcji. Plik nie trafia do repozytorium ani na Vercel.
- Produkcja nie jest w żaden sposób używana: projekt nie jest „podlinkowany” z Supabase w chmurze.
- Za pierwszym razem start trwa kilka minut (Docker pobiera obrazy, kilka GB); kolejne — kilkanaście sekund. Dane lokalne zostają między uruchomieniami.

## Kopia zapasowa (`kopia.bat`)

Zapisuje bazę i pliki strony do folderu `kopie/` na tym komputerze. Produkcja jest przy tym tylko czytana.

| tryb | co zapisuje | czego wymaga |
|---|---|---|
| **Szybka** | dane ligi (sezony, kierowcy, składy, wyniki, kary, wydarzenia, ogłoszenia) oraz zdjęcia, mapy torów i powtórki | niczego |
| **Pełna** | to samo oraz konta, rangi, powiązania z Discordem, zgłoszenia, głosy i wyniki z telemetrii | hasła do bazy i Docker Desktop |

- Każda kopia ma własny folder z datą: `dane.json` (do testów i podglądu), `dane.sql` (do przywracania danych ligi),
  a pełna także `pelna.sql` (cała baza). Pliki strony są wspólne dla wszystkich kopii (`kopie/pliki/`) i pobierają się tylko raz.
- **Hasło do bazy** to nie jest hasło do strony ani do Supabase. Nowe ustawisz w Supabase: *Connect → Reset database password*;
  strona z niego nie korzysta. Narzędzie pyta o nie przy każdej pełnej kopii i nigdzie go nie zapisuje.
- **Przywracanie danych ligi:** Supabase → *SQL Editor* → wklej `dane.sql` → *Run*. Wracają tylko brakujące wiersze
  (np. przypadkiem usunięty sezon), a tych, które są w bazie, plik nie zmienia. Wraca też to, co od tej daty usunięto celowo.
  Przy błędzie baza zostaje taka, jaka była.
- **Nowy projekt Supabase:** `schema.sql`, potem polecenie z nagłówka `dane.sql`, a na końcu `dane.sql` albo `pelna.sql`
  (ten przez `psql`, bo dla edytora w Supabase może być za duży). Do tego wgranie `kopie/pliki/` do Storage i podmiana
  starego adresu projektu na nowy w pliku SQL.
- Kopia nie obejmuje surowych nagrań z aplikacji (prywatny bucket `telemetria`) ani awatarów, bo te są na serwerach Discorda.
- Folder `kopie/` nie trafia do repozytorium ani na serwer, a podgląd lokalny go nie udostępnia.
  W `pelna.sql` są e-maile i konta użytkowników, więc nie wysyłaj tego pliku nikomu.

## Logowanie przez Discord

Kierowcy logują się kontem Discord (link **Zaloguj** w nagłówku → `#/konto`). Admini mogą dalej używać loginu i hasła.

**Jak działa:**
- pierwsze logowanie: jeśli w bazie jest kierowca z takim samym nickiem (bez konta), powstaje **prośba o powiązanie** — admin zatwierdza ją w *Zarządzanie → Baza danych → Konta Discord*; w przeciwnym razie automatycznie powstaje **nowy kierowca** z nickiem z Discorda,
- kierowca, który startował pod innym nickiem, może na stronie *Moje konto* wskazać swój stary profil (prośba do admina),
- admin może powiązać dowolnego kierowcę z kontem Discord (kolumna *Discord* w bazie kierowców albo karta *Konta Discord*); profil założony automatycznie zostaje wtedy **scalony** z wybranym kierowcą — wyniki, składy i kary przechodzą na niego,
- po powiązaniu nick i awatar kierowcy są odświeżane z Discorda przy każdym logowaniu (nazwa wyświetlana na Discordzie),
- **imię, nazwisko i nick**: przy dodawaniu i zmianie kierowcy (baza kierowców, *Moje konto*) są trzy pola. Strona składa z nich
  jedną nazwę: „Imię Nazwisko (Nick)”, „Imię (Nick)”, a sam nick — bez nawiasu. W bazie to dalej jedno pole `nick`,
  więc wcześniejsze wpisy w tej postaci rozpoznają się same (tekst bez nawiasu traktujemy jako nick),
- **prośba o nick**: w *Moje konto* kierowca klika „Zmień nick” i podaje imię, nazwisko i/lub nick (razem najwyżej 40 znaków); moderator zatwierdza
  albo odrzuca prośbę w *Zarządzanie → Baza danych → Kierowcy* (lista „Prośby o zmianę nicku” nad bazą kierowców).
  Admin i moderator mogą też od razu zmienić nick w profilu kierowcy (✎ obok nazwy).
  Zatwierdzony nick — tak samo jak nick zmieniony ręcznie — **nie jest już nadpisywany** nickiem z Discorda
  (awatar dalej się odświeża). **Baza:** uruchom `supabase/migrations/2026-11-11_prosba_o_nick.sql`.

**Konfiguracja (jednorazowo):**
1. Supabase → SQL Editor: uruchom `supabase/migrations/2026-10-30_discord.sql` (nic nie kasuje).
2. https://discord.com/developers/applications → *New Application* (np. „Sim Sport Polska”) → zakładka **OAuth2**:
   skopiuj **Client ID**, kliknij *Reset Secret* i skopiuj **Client Secret**, w *Redirects* dodaj
   `https://<id-projektu>.supabase.co/auth/v1/callback` i zapisz.
3. Supabase → *Authentication → Sign In / Providers → Discord*: włącz, wklej Client ID i Client Secret, zapisz.
   (Sekret wpisujesz **tylko tutaj** — nigdy w plikach strony ani w repozytorium.)
4. Supabase → *Authentication → URL Configuration*: **Site URL** = adres strony (np. `https://twoja-strona.vercel.app`),
   w **Redirect URLs** dodaj adres strony oraz `http://localhost:8000` (podgląd lokalny).

5. Supabase → *Authentication → Sign In / Providers*: *Allow new users to sign up* musi być **włączone** — każdy nowy
   kierowca logujący się przez Discord to nowe konto w Supabase.

Admin lub moderator z kontem Discord: niech zaloguje się raz przez Discord, a potem konto główne „admin” nada mu rangę
w *Zarządzanie → Użytkownicy*.

## Rangi użytkowników

| Ranga | Dostęp |
|---|---|
| **Konto główne** (login `admin`, e-mail `admin@ssp.example.com`) | zawsze admin; jego rangi nie da się zmienić |
| **Admin** | pełny dostęp: zarządzanie ligą + rangi użytkowników (*Zarządzanie → Użytkownicy*) + konta Discord + ustawienia strony |
| **Moderator** | zarządzanie ligą: sezony, kalendarz, zespoły, składy, wyniki i czasy, kary, kierowcy, tory, Endurance, grafiki |
| **Użytkownik** | domyślnie każde nowe konto (np. z Discorda) — bez dostępu do panelu |

Do panelu wchodzisz adresem `https://<adres-strony>/#/admin`. Na stronie nie ma do niego linku dla gości, a przycisk *Zarządzanie*
w nagłówku widzą tylko admini i moderatorzy. Zwykły użytkownik, który wpisze ten adres po zalogowaniu, trafia na swoje konto.

Rangi są sprawdzane w bazie (reguły RLS), a nie tylko na stronie — nie da się ich obejść z przeglądarki.
Admin nie może zmienić własnej rangi ani rangi konta głównego, więc nikt przypadkiem nie odetnie wszystkich od panelu.
Aktualizacja bazy: `supabase/migrations/2026-10-30_rangi.sql` (dotychczasowi admini z tabeli `admins` zostają adminami).

## Zarządzanie (`#/admin`)

Zarządzanie ma zakładki: **Formuła 1**, **LMU Liga**, **LMU Endurance**, **Eventy**, **Ogłoszenia**, **Baza danych** oraz (tylko dla admina) **Użytkownicy** i **Ustawienia strony**. W bazie są tory i kierowcy,
czyli dane wspólne dla wszystkich sezonów.

W serii wybierasz sezon (albo tworzysz nowy) i widzisz **oś sezonu z kafelkami**:

```
[ Start sezonu ] → [ R1 ] → [ R2 ] → … → [ R12 ]
```

**Start sezonu** ma kroki:
1. **Ustawienia**: nazwa, punktacja, typ sezonu (LMU: Liga / Endurance).
2. **Kalendarz**: wyścigi z torów z bazy.
3. **Zespoły**: nazwa, kolor, logo i bolid na ten sezon. *Szybki start* kopiuje zespoły (LMU: auta) z aktualnymi składami
   z innego sezonu albo eventu o tym samym układzie: eventy z zespołami biorą z ligi F1, eventy z autami z ligi LMU.
   Lista jest pogrupowana (liga / eventy) i ułożona od najnowszych. Brakujące klasy aut dopisują się do eventu same.
4. **Składy startowe**: kto w jakim zespole (LMU: aucie), kto w rezerwie, a kto w pozostałych (patrz [Rotacje kierowców](#rotacje-kierowców-skład-rezerwa-i-pozostali)).

**Kafelki „Składy”** stoją na osi sezonu między wyścigami: przed każdą rundą od drugiej (w weekendzie sprinterskim
przed sprintem). Służą do zmian w zespołach w dowolnym momencie sezonu, także między wyścigami. Kafelek „Przed R5”
zbiera zmiany obowiązujące od rundy 5: zamianę, transfer albo odejście do rezerwy lub pozostałych (LMU: zmianę auta).
Kafelek z zapisanymi zmianami jest wyróżniony i pokazuje ich liczbę.
Przy nickach widać punkty karne kierowców w sezonie (⚖), także na liście „kto wchodzi?”. Pod spodem jest pełna lista zmian w sezonie z przyciskiem *Cofnij*.
Jeśli wybrana runda ma już wyniki, panel ostrzega, że zmiana wpłynie na podział punktów w tych wyścigach.

**Kafelek wyścigu** ma kroki:
0. **Przed wyścigiem**: czas trwania, linki do transmisji i **skład startowy** — kto faktycznie jedzie w tym wyścigu.
   Domyślnie to skład rundy z kafelka „Składy”; odznaczasz osoby, które nie przyszły, i dopisujesz zastępstwa do wybranego
   zespołu / auta. Lista zaczyna się od **rezerwy**, a niżej są kierowcy ze składu (przesiadka), pozostali i osoby spoza sezonu.
   Zmienia to tylko ten wyścig, nie skład na kolejne rundy.
   Z tego składu biorą się kandydaci w głosowaniu na kierowcę dnia i lista „kogo jeszcze brakuje” w wynikach.
   *Przywróć skład z kafelka „Składy”* usuwa ręczne zmiany.
   **W trakcie wyścigu**: uruchomienie i zakończenie głosowania na kierowcę dnia (patrz niżej).
1. **Wyniki**: formularz od razu podpowiada skład startowy tego wyścigu. Kolejność ustawiasz numerem w kolumnie *Poz*.
   Można też wkleić wyniki z tekstu w formacie `Nick | Zespół | P. startowa | Pit | Najlepsze okrążenie | Czas`.
2. **Kary**: czasowe, punktowe, DSQ, ostrzeżenia. Widać podgląd „przed / po”.
   Na liście kierowców jest też grupa **„Nie jechali (są w sezonie)”** — np. ktoś zgłosił obecność i nie przyjechał.
   Takiej osobie można dać punkty karne albo ostrzeżenie (kary na wynik nie miałyby czego zmienić); przy decyzji jest „bez startu”.
   Przy każdej decyzji możesz dodać **punkty karne**, a rodzaj *Tylko punkty karne* służy do decyzji bez kary na wyścig (patrz niżej).
3. **Zatwierdzenie**: podsumowanie, a po zatwierdzeniu publikacja wyników na stronie i przejście do kolejnej rundy.

**Klasyfikacja → Na przestrzeni sezonu** to wykres liniowy punktów narastająco, runda po rundzie (w F1 i seriach z zespołami
także dla konstruktorów). Oś obejmuje cały kalendarz, więc linie kończą się na ostatniej rozegranej rundzie. Na start widać
pierwszą trójkę, a przyciskami nad wykresem dodajesz (do 8) lub usuwasz kierowców. Sprint liczy się do swojej rundy.

**Punkty karne** to osobny, czysto informacyjny rejestr, niezależny od punktów w klasyfikacji. Sumują się w ramach sezonu.
**Regulamin** (progi „od tylu punktów dzieje się to”) ustawiasz w *Ustawieniach sezonu*; kierowcy widzą go w tej samej zakładce.
To tylko informacja — strona niczego nie egzekwuje: o karze czy usunięciu z ligi decyduje administracja, a kierowcę przenosisz do rezerwy
albo pozostałych w kafelku *Składy*. Publicznie punkty widać w *Klasyfikacja → Punkty karne* (tylko zatwierdzone wyścigi).
Cofnięcie decyzji w kroku *Kary* cofa też jej punkty karne.

**Ostrzeżenia** liczą się w sezonie, w którym ustawisz **limit ostrzeżeń** (*Ustawienia sezonu*, np. 3; 0 = sezon ich nie liczy).
Ostrzeżenie i punkty karne to osobne decyzje. Licznik (np. 2/3) widać w kroku *Kary* i publicznie w *Klasyfikacja → Punkty karne*.
Po zebraniu limitu krok *Kary* przypomina o tym, a moderator sam wybiera karę: punkty karne, karę na wynik albo
**dyskwalifikację z następnego wyścigu** (informacja — w *Przed wyścigiem* następnej rundy jest przypomnienie o składzie startowym).
Ta kara rozlicza ostrzeżenia: licznik spada, a historia zostaje. Cofnięcie kary przywraca licznik.
**Baza:** jednorazowo uruchom `supabase/migrations/2026-11-04_punkty_karne.sql`, dla regulaminu `supabase/migrations/2026-11-24_regulamin_punktow.sql`, a dla licznika ostrzeżeń `supabase/migrations/2026-11-24_ostrzezenia.sql` (niczego nie usuwają).

Stany kafelków: *Zaplanowany*, *Następny*, *Do zatwierdzenia* (są wyniki, ale nie są opublikowane), *Zatwierdzony*.
Kary i składy można poprawiać także po zatwierdzeniu.

### Ustawienia strony (tylko admin)

Zakładka **Ustawienia strony** ma przełączniki działające dla wszystkich odwiedzających (na razie jeden: auta w pasku na stronie głównej).
Zmiana zapisuje się od razu. Kto ma stronę otwartą, zobaczy ją po odświeżeniu, a bez tego przy kolejnym wejściu na stronę główną (najpóźniej po 5 minutach).
Przełączniki przychodzą razem z danymi sezonu, więc strona nie wysyła po nie dodatkowych zapytań.

Nowy przełącznik to pozycja na liście w `js/admin/settings.js` i warunek `siteOn(sezon, 'nazwa')` w miejscu, którego dotyczy.
Baza zostaje bez zmian: brak wpisu oznacza „włączone”.

**Baza:** jednorazowo uruchom `supabase/migrations/2026-12-30_ustawienia_strony.sql` (dodaje tabelę `site_settings`, niczego nie usuwa).

## Zespoły w sezonie

Zespoły tworzysz osobno dla każdego sezonu (*Start sezonu → Zespoły*). Formularz zespołu ma pola:

- **nazwa** obowiązująca w tym sezonie;
- **kolor**;
- **logo**;
- **profil bolidu**;
- **klasa** (tylko w LMU).

Wyniki wskazują na zespół z danego sezonu, więc stare wyścigi zawsze pokazują nazwę i barwy z tamtego czasu.
Zmiana nazwy albo grafiki w nowym sezonie nie zmienia poprzednich sezonów.

**Grafiki wgrywasz plikiem** przyciskiem „Wgraj plik” (PNG, JPG albo WebP, najlepiej z przezroczystym tłem). Strona sama
zmniejsza obrazek (logo do 256 px, bolid do 900 px szerokości) i zapisuje go jako lekki plik WebP:

- przy podłączonym Supabase pliki trafiają do magazynu plików **Storage** (bucket `images` tworzony przez `schema.sql`),
  a przy zespole zapisuje się adres pliku;
- w trybie demo obrazek zapisuje się w przeglądarce.

Szybki start sezonu jest opcjonalny: „Szablon: 11 zespołów F1 2026” (gotowe grafiki z `assets/teams/`)
albo „skopiuj zespoły i składy z sezonu…”, a potem zmieniasz nazwy i grafiki.

## Rotacje kierowców (skład, rezerwa i pozostali)

Każdy wynik pamięta zespół, w barwach którego został zdobyty. Dzięki temu po zmianie składu:

- **punkty zespołu** liczą się według zasady wybranej w ustawieniach sezonu (np. suma punktów kierowców z obecnego składu);
- **punkty indywidualne idą za kierowcą**;
- w klasyfikacji kierowca przesunięty do rezerwy ma oznaczenie **„Rezerwa”** i listę zespołów, dla których punktował.

Skład zapisany jest **na każdą rundę**: skład startowy plus zmiany obowiązujące od kolejnych rund.
Zmianę robisz w kafelku *Składy* przed wybraną rundą i obowiązuje ona od tej rundy. Cofnięcie zmiany przywraca poprzedni skład. Wpis trafia do rejestru zmian i jest widoczny na stronie zespołu. Strona odróżnia wtedy
„byłego kierowcę” od jednorazowego „zastępstwa”. Na karcie i w profilu zespołu wyróżniony jest obecny skład, a zastępstwa,
byli kierowcy i rejestr zmian są w liście rozwijanej. Jednorazowe zastępstwo nie wymaga zmiany składu: w formularzu wyników
wybierasz rezerwowego i zespół, za który jechał.

Kierowca sezonu bez miejsca w zespole / aucie jest w jednej z dwóch pul (F1, LMU i eventy):

- **Rezerwa** — kto może pojechać na zastępstwo. Widać ją publicznie w zakładce *Składy*, pod zespołami / samochodami,
  dopóki sezon trwa (powyżej 6 osób lista jest zwinięta), a w *Przed wyścigiem → Skład startowy* jest pierwsza na liście zastępstw.
- **Pozostali** — osoby powiązane z sezonem, których nie ma na tej liście ani w składach na stronie: nie weszły do rezerwy
  albo odpadły ze składu. Jeśli mają wyniki, zostają z nimi w klasyfikacji.

Pulę wybierasz w *Start sezonu → Składy startowe* (LMU: *Przypisanie aut*), w kafelkach *Składy* i w zgłoszeniach. Nie zależy ona
od rundy: zmiana nie rusza składów rozegranych wyścigów ani punktów. *Szybki start* kopiuje z innego sezonu rezerwę, a pozostałych nie.

**Baza:** jednorazowo uruchom `supabase/migrations/2027-01-01_rezerwa_i_pozostali.sql` (dodaje kolumnę `entries.is_other` i nowe wersje
funkcji zgłoszeń; niczego nie usuwa). Dotychczasowa rezerwa i osoby „bez auta” zostają w rezerwie, więc od tej chwili widać je na stronie.

## Tory

Baza torów jest w *Baza danych → Tory*. Każdy tor należy do **jednej kategorii samochodu**: F1, Hypercar, LMP albo GT3.
Ten sam obiekt (np. Spa) występuje osobno w każdej kategorii, z własnymi materiałami:

- **nitka toru**: obrazek wgrywany plikiem (najlepiej PNG z przezroczystym tłem);
- **film z przejazdu**: link do YouTube (`watch?v=`, `youtu.be/`, `shorts/` i inne formaty). Strona sama go rozpoznaje.

Dzięki temu sezon F1 widzi w kalendarzu tylko tory F1 i nigdy nie pokaże przejazdu GT3. Sezon LMU widzi tory klas
Hypercar / LMP / GT3. Przycisk „Kopiuj do kategorii…” tworzy ten sam tor w innej kategorii, bez obrazka i filmu.
Nitka toru i film pojawiają się w kalendarzu. W zakładce *Wyniki* ich nie ma — jest tam za to kierowca dnia. Film ładuje się dopiero
po kliknięciu.

## Le Mans Ultimate

**Liga LMU** działa jak F1 (oś sezonu, kafelki wyścigów), z jedną różnicą: w ustawieniach sezonu wybierasz
**klasy jadące w sezonie** (1–3: Hypercar / LMP / GT3). W jednym wyścigu może jechać kilka klas naraz, a mimo to:

- wyniki wyścigu i klasyfikacja kierowców są **osobne dla każdej klasy** (na stronie przełącznik „Klasa”
  nad zakładkami). W lidze LMU nie ma klasyfikacji zespołów;
- formularz wyników pokazuje tylko klasy z danego sezonu. Przy jednej klasie ustawia się ona sama.

W lidze LMU **zamiast zespołów są samochody**, bo liczy się marka i model auta, a nie zespół:

- *Start sezonu → Samochody*: modele aut jeżdżące w sezonie (marka i model, klasa, kolor, logo marki, zdjęcie auta).
  Model można wybrać z listy aut Le Mans Ultimate albo wpisać ręcznie;
- *Start sezonu → Przypisanie aut*: każdemu kierowcy przypisujesz auto. **Jednym modelem może jechać dowolnie wielu kierowców**;
- *kafelek Składy*: zmiana auta kierowcy od wybranej rundy. Wcześniejsze wyniki zostają przy aucie,
  którym zostały zdobyte;
- na stronie zakładka **Składy**: na karcie auta wyróżnieni są aktualni kierowcy (z punktami zdobytymi tym autem),
  a kto jeździł nim wcześniej, widać po rozwinięciu listy *Jeździli wcześniej*. W tabelach jest kolumna „Samochód”.

W bazie samochody LMU są zapisane w tej samej tabeli co zespoły F1 (`teams`), więc wyniki i historia działają tak samo.

**Endurance** (*panel → LMU Endurance*) to moduł informacyjny o wyścigach długodystansowych:

- **event**: nazwa, tor (tory klas LMU), start, długość w godzinach, link do transmisji lub powtórki, status;
- w evencie **dowolna liczba zespołów Sim Sport Polska**, każdy z klasą, numerem, modelem auta,
  **zdjęciem auta** (wgrywane plikiem) i składem kierowców z bazy;
- po wyścigu wpisujesz wynik każdego zespołu (status, miejsce w klasie, miejsce ogólne, okrążenia, komentarz)
  i oznaczasz event jako zakończony.

Strona *Le Mans Ultimate* ma dwie główne zakładki:

- **Liga**: Klasyfikacja · Wyniki · Kalendarz · Składy;
- **Endurance**: Kalendarz (zaplanowane eventy) · Wyniki (zakończone). Gdy nic nie jest zaplanowane, od razu otwierają się wyniki.
  Przy evencie są miniatury nitki toru i filmu z przejazdu **w wersji dla klasy każdego zespołu**; po kliknięciu otwierają się na cały ekran.

**Strona główna** ma trzy bloki, na szerokim ekranie obok siebie, a na telefonie jeden pod drugim (najpierw ogłoszenia):

- **Nadchodzące wydarzenia** ze wszystkich serii: najbliższe w dużej karcie z odliczaniem i nitką toru, a pod nim sześć następnych
  dzień po dniu (`NEXT` w `js/pages/home.js`). Kliknięcie otwiera kalendarz na danym wyścigu, a event Endurance jest tam zaznaczony ramką.
  Przycisk *Pokaż jeszcze … wydarzeń* otwiera pozostałe w oknie, miesiąc po miesiącu (to samo okno co przy ogłoszeniach: `showRest` w `js/ui.js`).
  Okno korzysta z danych, które strona główna już ma, więc niczego nie pobiera;
- **Ogłoszenia** (opis niżej);
- **Bieżące sezony**: pierwsza piątka w F1 (kierowcy i konstruktorzy) i w lidze LMU (kierowcy w każdej klasie) oraz liczba rozegranych rund.
  Przed pierwszym wynikiem karta pokazuje datę startu sezonu.

Nazwa ligi w pasku jest ułożona z liter z pełnego logo (`Img/43990b7c-7813-4f4c-b42d-1c398880e75b.png`), a nie z czcionki.
Ich kształty są w `WORDMARK` w `js/pages/home.js`, więc inny napis wymaga narysowania brakujących liter.

Po dolnej krawędzi paska z nazwą ligi przejeżdżają auta z bieżących sezonów F1 i LMU: w losowej kolejności, losowo co 5–30 sekund, najwyżej 10 na jedno wejście. Jadą tylko auta, których zdjęcia dana osoba
już widziała (np. w Zespołach, Samochodach albo w profilu kierowcy), bo ich kopie są w jej przeglądarce i animacja niczego nie pobiera.
Kto nie widział jeszcze żadnego auta, ma pasek bez animacji. Zdjęcie powinno mieć przezroczyste tło, a auto stać przodem w prawo.
Admin może wyłączyć auta w *Zarządzanie → Ustawienia strony*.

### Weekendy sprinterskie (liga LMU)

Runda może mieć oprócz wyścigu głównego **sprint**, jak we współczesnej F1. Punkty za sprint ustawia się w sezonie
(domyślnie **8-7-6-5-4-3-2-1** dla pierwszej ósemki), w każdej klasie osobno, bez bonusu za ukończenie.
Można włączyć punkt za pole position i za najszybsze okrążenie w sprincie. Punkty ze sprintu wliczają się do klasyfikacji, a wygrane, podia,
pole, najszybsze okrążenia, starty i remisy liczą się z wyścigów głównych.

- **Włączenie:** *Zarządzanie → LMU Liga → Start sezonu → Kalendarz* — przy dodawaniu rundy zaznacz *Weekend sprinterski*
  albo w tabeli kalendarza zaznacz kolumnę *Sprint*. Pod rundą pojawi się wiersz sprintu (data, okrążenia, pogoda, pora dnia).
  Tor i „do klasyfikacji” są wspólne dla sprintu i wyścigu głównego.
- **Punktacja sprintu:** *Start sezonu → Ustawienia → Punktacja sprintu* (sekcję widać, gdy sezon ma sprint w kalendarzu):
  punkty za pozycje, punkt za pole position (kierowca z 1. pola startowego) i za najszybsze okrążenie (0 = bez punktu)
  z własnym haczykiem „NO punktowane tylko w TOP 10”. Te ustawienia są osobne dla sprintu i dla wyścigu głównego.
  Zmiana przelicza też już zatwierdzone sprinty sezonu.
- **Wyniki:** sprint ma na osi sezonu osobny kafelek przed wyścigiem głównym (wyniki → kary → zatwierdzenie).
  Zmiany w składach (kafelek *Składy* przed sprintem) obowiązują od całej rundy — sprintu i wyścigu głównego.
- **Strona:** wyniki rundy mają przełącznik *Sprint / Wyścig główny*, kalendarz pokazuje „Weekend sprinterski”,
  a tabela *Runda po rundzie* ma osobną kolumnę sprintu (R3 S).
- **Baza:** jednorazowo uruchom `supabase/migrations/2026-10-30_sprint.sql` (dodaje tylko kolumnę `races.kind`),
  dla własnej punktacji sprintu `supabase/migrations/2026-12-27_punkty_sprintu.sql` (kolumna `seasons.sprint_points`),
  dla punktu za najszybsze okrążenie `supabase/migrations/2026-12-30_najszybsze_okrazenie_sprintu.sql`
  (kolumny `seasons.sprint_fl_point` i `seasons.sprint_fl_top10`), a dla punktu za pole position
  `supabase/migrations/2026-12-30_pole_sprintu.sql` (kolumna `seasons.sprint_pole_point`).

## Transmisje i „Trwa teraz”

Każde wydarzenie ma czas trwania, wpisywany jako godziny + minuty (np. 1 h 30 min): wyścig ligowy (domyślnie 2 h), event Endurance, transmisja z zakładki Eventy.
Od startu przez ten czas wydarzenie jest na stronie głównej w sekcji **„Trwa teraz”** (nad nadchodzącymi): kafelek
w proporcjach YouTube, transmisja YouTube (wyciszona) w tle i przycisk **„Oglądaj”**. Po tym czasie wydarzenie znika
z „trwających” i z nadchodzących — ale wyniki dalej trzeba wpisać i zatwierdzić, żeby były oficjalne
(oś sezonu w panelu pokazuje wtedy „Czeka na wyniki”).

**Wcześniej i dłużej niż sama jazda:** start to godzina startu jazdy. Jeśli lobby i transmisja ruszają wcześniej, ustaw
w *Ustawieniach sezonu / wydarzenia* pole **„Na stronie »trwa« już przed startem”** (np. 30 min) — dotyczy wszystkich wyścigów
sezonu. Event Endurance ma przy sobie to samo pole oraz **„Dodatkowy czas po wyścigu”** (treningi, kwalifikacje, ceremonia —
np. Le Mans 8 h + 30 min); panel pokazuje wyliczone okno „trwa”, np. 18:30 – 03:30.
**Baza:** uruchom `supabase/migrations/2026-11-15_czas_wydarzenia.sql` (domyślnie 0 — bez zmian w działaniu).

- **Wyścigi lig i eventów:** kafelek wyścigu → krok **„Przed wyścigiem”** — czas trwania i linki do transmisji
  (YouTube, Twitch, TikTok). Linki są też w kafelku kalendarza, a w trakcie wyścigu — w pasku „Trwa teraz” nad stroną ligi.
- **Endurance:** link do transmisji i długość w edycji eventu. **Transmisje:** linki i czas trwania w edycji transmisji.
- **YouTube w tle** wymaga linku do konkretnej transmisji (`…/live/<ID>` albo `watch?v=<ID>`); link do kanału działa tylko jako przycisk.
- **Baza:** jednorazowo uruchom `supabase/migrations/2026-11-01_transmisje.sql` (dodaje kolumny w `races` — niczego nie usuwa).

### Kierowca dnia

W trakcie wyścigu (ligi F1 / LMU, serie i pojedyncze eventy) przy kafelku „Trwa teraz”, w pasku nad stroną
ligi i w kafelku kalendarza jest przycisk **⭐ Kierowca dnia** — okno z kierowcami ze składu startowego wyścigu
(bez ustawionego składu startowego — skład rundy, rezerwowi po rozwinięciu).
Głosować może **każdy**, jeden raz na wyścig (bez zmiany głosu): zalogowany — jako konto, gość — jako ta przeglądarka
(losowy identyfikator w localStorage). Dodatkowo z jednego adresu sieciowego można oddać najwyżej 5 głosów na wyścig
(w bazie jest tylko skrót adresu). Po oddaniu głosu okno pokazuje **bieżące wyniki** (odświeżane co 15 s) zamiast ankiety.
**Głosowanie uruchamia moderator:** Zarządzanie → wyścig → zakładka **„W trakcie wyścigu”** → „⭐ Uruchom głosowanie”
(najlepiej, gdy kierowcy już jadą). Od tej chwili wszyscy na stronie widzą przycisk przy wyścigu i złotą kartę
„Głosuj na kierowcę dnia” w rogu każdej strony (na telefonie pasek na dole; można ją zwinąć do gwiazdki) — pojawia się
w ciągu ok. 20 s, bez odświeżania. W tej samej zakładce organizatorzy widzą wyniki na żywo. Głosowanie zamyka się przyciskiem
„Zakończ głosowanie”, po zatwierdzeniu wyników albo samo po 12 godzinach; wtedy wynik (kierowca i % głosów) pojawia się
w kafelku kalendarza. Zasad pilnuje baza (funkcje `dotd_vote` / `dotd_poll` / `dotd_results` / `dotd_set_open`).
**Baza:** jednorazowo uruchom `supabase/migrations/2026-11-01_kierowca_dnia.sql` (dodaje tabelę i funkcje — niczego nie usuwa),
a dla uruchamiania głosowania przez moderatora `supabase/migrations/2026-11-11_kierowca_dnia_start.sql`.

### Wyniki z aplikacji „SSP Telemetria”

Aplikacja organizatora (osobne repozytorium `SimSportPolska_App`, F1 25 i Le Mans Ultimate) po wyścigu wysyła na stronę jedną paczkę:
wyniki oraz (opcjonalnie) nagranie przebiegu całego wyścigu. Na żywo nic nie jest przesyłane.
Strona niczego nie wysyła do gry. Działa tylko z bazą Supabase (w trybie demo jest ukryte).

Zarządzanie → wyścig → **„Wyniki”** ma dwie zakładki: **„Z aplikacji”** i **„Ręcznie”** (ręczne wpisywanie i wklejanie z tekstu jak dotąd).

**Etap 1 — wynik i przypisanie kierowców** (zakładka „Z aplikacji”):
- lista paczek z aplikacji, przy każdej informacja, czy ma nagranie; paczkę można **odrzucić** (z powodem; odrzucone da się przywrócić);
- **„Przypisz kierowców”**: każdy nick z gry dostaje kierowcę strony. Podpowiedzi biorą się z zapamiętanych przypisań
  (nick albo Steam ID w LMU) i ze zgodnego nicku. Kierowców AI strona domyślnie pomija.
  W polu kierowcy jest wyszukiwarka (znajduje też nicki z literówką) i **„+ Nowy kierowca”**, który od razu dodaje osobę do bazy.
  Przypisania zostają po wyjściu z ekranu, do odświeżenia albo zamknięcia strony;
- strona ostrzega przy niepełnej klasyfikacji, braku czasów, nicku zastępczym z gry i innej klasie auta niż w składzie;
- wiersze trafiają do zwykłego formularza wyników. Zespół i klasa biorą się ze składu, nie z gry (nazwa zespołu z gry nie jest używana);
- z paczki brane jest tylko to, co strona już zbiera: kolejność, pole startowe, status, czas, okrążenia straty,
  najlepsze okrążenie, najszybsze okrążenie i pit stopy;
- czas to czas końcowy z gry. Kar się nie importuje: kary strony są niezależne, dodaje się je jak zwykle w kroku „Kary” i tam są widoczne;
- dopiero **„Zapisz wyniki”** oznacza paczkę jako zaimportowaną i zapamiętuje przypisania nicków.
  „Cofnij import paczki” przywraca ją do oczekujących; zapisane wyniki zostają.

**Etap 2 — akceptacja nagrania** (gdy paczka ma nagranie):
- odtwarzacz pozwala przewinąć wyścig i sprawdzić, czy to właściwy wyścig i czy kierowcy są dobrze przypisani;
- **„Akceptuj nagranie”** zapisuje publiczną kopię w Storage (bucket `powtorki`, plik `.json.gz`): tylko kierowcy strony
  i dane wyścigu, bez Steam ID i innych danych kont z gry. Potem kreator przechodzi do kroku „Kary”;
- „Pomiń nagranie” idzie dalej bez przebiegu, „Usuń przebieg” chowa go z wyników.

**Zakładka „Przebieg”** przy opublikowanym wyniku wyścigu (`#/…/wyniki/<id>/przebieg`) pojawia się tylko, gdy nagranie zaakceptowano:
mapa toru z autami, play/pauza, prędkość ×1–×32, pasek czasu z flagami i zdarzeniami, tabela pozycji (w LMU z podziałem na klasy)
i szczegóły kierowcy po kliknięciu (okrążenia, sektory, stinty, zdarzenia). Widz pobiera jeden skompresowany plik
(zwykle kilkanaście–kilkadziesiąt KB, cache przeglądarki na rok), a przeliczenia robi przeglądarka — baza nie jest obciążana.
Surowe nagranie z aplikacji leży w prywatnym buckecie `telemetria` i po imporcie nie da się go już zmienić.

**Baza** (pliki niczego nie usuwają i można je uruchamiać wielokrotnie), w tej kolejności:
1. `supabase/migrations/2026-12-02_telemetria_import.sql` — kolejka paczek z wynikami;
2. `supabase/migrations/2026-12-03_telemetria_aliasy.sql` — zapamiętane przypisania nicków (`telemetry_aliases`);
3. `supabase/migrations/2026-12-04_telemetria_nagrania.sql` — nagrania: kolumny `recording_path`/`driver_map` i `races.replay_path`,
   buckety Storage `telemetria` (prywatny) i `powtorki` (publiczny odczyt) z regułami dostępu.

## Eventy: serie i wydarzenia

Zakładka **Eventy** (`#/inne`) to wydarzenia spoza lig F1 i LMU — np. seria F2 albo jednorazowy wyścig z własnymi klasami.
Wydarzenie działa jak sezon ligi (kalendarz, zespoły/auta, składy, wyniki, kary, zatwierdzanie), tylko z własnymi ustawieniami:

- **Format:** *Seria* (kilka wyścigów, klasyfikacja) albo *Pojedyncze wydarzenie* (jeden wyścig, opcjonalnie ze sprintem,
  bez klasyfikacji — strona wydarzenia, wyniki i lista startowa).
- **Składy:** *Zespoły* (jak F1: zespoły kierowców, klasyfikacja zespołów, opcjonalny typ aut np. „F2”) albo
  *Auta i klasy* (jak liga LMU: kierowcy przypisani do aut, wyniki i klasyfikacje osobno w każdej klasie).
- **Klasy aut:** własne nazwy i kolory (np. GT3, GT4, Porsche Cup). Zmiana nazwy klasy przepisuje ją w autach i wynikach;
  klasy używanej przez auta lub wyniki nie da się usunąć.
- **Zarządzanie → Eventy → Serie i wydarzenia:** *+ Nowe wydarzenie / seria*, potem te same kroki co przy sezonie ligi.
- **Pojedyncze wydarzenie** nie ma klasyfikacji, więc nie zbiera punktów: w ustawieniach nie ma pól punktacji (nic się nie zapisuje),
  a wyniki, kary i profil kierowcy pokazują pozycje i czasy bez punktów. Jego strona pokazuje termin z odliczaniem, tor (kraj, długość,
  okrążenia, **nitka i film z przejazdu** — takie, jakie ma tor w *Zarządzanie → Tory*), warunki w grze i transmisję, a po zatwierdzeniu
  wyników zwycięzcę. Typ aut jest w rogu. Zakładka *Składy* pokazuje samych kierowców — ze składu
  startowego, a po zatwierdzeniu z wyników — bez statystyk i bez profili zespołów.
- **Lista** (*Eventy → Serie i wydarzenia*): nadchodzące i trwające wydarzenia mają duże karty (termin, tor, odliczanie, w serii rozpiska
  rund). Zakończone zostają na wierzchu przez 14 dni od ostatniego wyścigu (`RECENT_DAYS` w `js/pages/other.js`), a potem trafiają
  do zwiniętej listy *Zakończone wydarzenia*.
- **Krótki opis:** datę, godzinę i tor strona bierze z kalendarza, więc nie trzeba ich tu wpisywać. Opis, w którym jest tylko termin startu,
  nie jest wyświetlany (żeby się nie powtarzał).
- **Pozostałe strony:** trwające wydarzenia są w *Nadchodzących wydarzeniach* na stronie głównej,
  a trwające serie mają od pierwszego zatwierdzonego wyniku kartę z klasyfikacją w *Bieżących sezonach*. Profil kierowcy ma zakładkę *Eventy*.
- **Baza:** jednorazowo uruchom `supabase/migrations/2026-10-31_inne_wydarzenia.sql` (dodaje kolumny wydarzenia
  w `seasons`, dopuszcza serię `inne` i własne klasy przy autach i wynikach — niczego nie usuwa).

## Eventy: transmisje

**Transmisje** (*Eventy → Transmisje*) — zapowiedzi transmisji, np. open lobby: bez zapisów, składów i wyników, z linkami
(YouTube, Twitch, TikTok) i Discorda.

- **Zarządzanie → Eventy → Transmisje:** *+ Nowa transmisja*, potem nazwa, gra, auta, start, czas trwania, opis i linki.
  *↻ Zaplanuj kolejne (+7 dni)* kopiuje transmisję z tymi samymi ustawieniami na następny tydzień.
- **Status:** domyślnie *Automatycznie* — od startu przez podany czas trwania transmisja jest „Trwa teraz”, potem „Zakończone”.
  Moderator może ustawić status ręcznie (*Trwa teraz* / *Zakończone*).
- **Strona główna:** zaplanowane transmisje są w *Nadchodzących wydarzeniach*, a trwające — na górze jako **🔴 Trwa teraz**
  z przyciskami do transmisji.

## Ogłoszenia

Blok **Ogłoszenia** na stronie głównej: posty z tytułem, zdjęciem albo filmem (opcjonalnie) i treścią. Dodają je moderatorzy
i administratorzy w *Zarządzanie → Ogłoszenia*. Na stronie są trzy pierwsze (`CARDS` w `js/pages/announcements.js`),
ze zdjęciem albo filmem na całą szerokość kolumny. Przycisk *Pokaż jeszcze …* otwiera pozostałe w oknie,
więc strona nie wydłuża się razem z liczbą ogłoszeń. Gdy wśród nich trwają zapisy albo głosowanie, przycisk to pokazuje.
Zdjęcie widać zawsze w całości, a po kliknięciu na całym ekranie. *Czytaj dalej* rozwija długą treść.
Adresy `https://…` w treści stają się linkami. Bez ogłoszeń blok się nie wyświetla.

**Kolejność:** nowe ogłoszenie trafia na początek. *Zmień kolejność* otwiera okno z całą listą: przeciągasz wiersz (na telefonie
za uchwyt z kropkami) albo wybierasz numer miejsca, a zmiana zapisuje się od razu. Ogłoszenia z zakończonymi zapisami i głosowaniami
nie są już na stronie głównej, więc w panelu leżą osobno, w zwiniętej liście pod spodem.

- **Baza:** jednorazowo uruchom `supabase/migrations/2027-01-01_kolejnosc_ogloszen.sql` (dodaje kolumnę `posts.position` i funkcję
  `posts_reorder`, a obecne ogłoszenia zachowują swoją kolejność). Bez tego kolejność jest jak dawniej: przypięte, potem od najnowszych.

**Film zamiast zdjęcia:** w formularzu ogłoszenia wybierz *Film z YouTube* i wklej link do filmu (zwykłego, Shorts albo transmisji).
Film jest odtwarzany z YouTube, więc nie zajmuje miejsca ani transferu w Supabase i na Vercelu.

- Rusza sam, gdy widać go na ekranie, a po przewinięciu strony dalej się zatrzymuje. Naraz gra tylko jeden.
- W ogłoszeniu gra **bez dźwięku** — z dźwiękiem przeglądarki blokują automatyczne odtwarzanie.
- **Kliknięcie otwiera film w dużym oknie z dźwiękiem**, od tego samego miejsca. Zamyka się jak zdjęcie: ✕, kliknięcie obok
  albo Esc. Potem gra dalej w ogłoszeniu bez dźwięku, a zatrzymany w dużym oknie czeka na kliknięcie.
- U osób, które w systemie wyłączyły animacje albo włączyły oszczędzanie danych, film czeka na kliknięcie.
- **Baza:** jednorazowo uruchom `supabase/migrations/2026-12-30_ogloszenia_film.sql` (dodaje kolumnę `posts.video_url`).
  Bez tego ogłoszenia ze zdjęciem działają jak dotąd.

**Baza (Eventy i Ogłoszenia):** jednorazowo uruchom `supabase/migrations/2026-10-30_inne_lobby_ogloszenia.sql`
(dodaje tylko tabele `lobbies` i `posts`). Bez tego strona działa normalnie, tylko bez transmisji i ogłoszeń.

### Formularz zgłoszeń w ogłoszeniu

W edycji ogłoszenia, w sekcji *Formularz zgłoszeń*, wybierasz jedną z opcji:

- **Własny formularz:** wybierasz sezon albo wydarzenie (z dowolnej serii) i datę końca zgłoszeń, a potem układasz pola:
  krótki tekst, dłuższy tekst, liczba, wybór z listy, zaznaczenie tak / nie, **zdjęcie** (np. zrzut z gry jako dowód czasu),
  **wybór auta / zespołu** (auta sezonu z formularza z liczbą wolnych miejsc). Każde pole może być wymagane.
- **Wybór auta** ma limit kierowców na auto i jeden z dwóch trybów: *sugestia* (ligi z weryfikacją — nic nie blokuje,
  przy przyjęciu wybierasz „Przyjmij do: auto”, rezerwę albo pozostałych) albo *rezerwacja* (eventy — wybór od razu zajmuje miejsce,
  pełnego auta nie da się wybrać, a przyjęcie wpisuje kierowcę do tego auta). Zajęte miejsca = kierowcy w składzie auta
  + oczekujące rezerwacje; wycofanie, odrzucenie i wygaśnięcie zgłoszenia zwalniają miejsce. Limit pilnuje baza.
  Nicku nie trzeba dodawać, bo zgłoszenie jest przypisane do konta Discord.
- **Link do zewnętrznego formularza** (np. Google Forms): przycisk w ogłoszeniu otwiera podany adres.

Ogłoszenie z formularzem jest na stronie głównej **do końca zgłoszeń**, a potem zostaje tylko w panelu.
Zgłoszenia są usuwane automatycznie **30 dni po zakończeniu zapisów** (polityka prywatności).
Zgłaszać się mogą tylko osoby **zalogowane przez Discord**. Do końca zapisów mogą poprawić albo wycofać zgłoszenie
i widzą jego status (czeka / przyjęte / nie przyjęte). Listę zgłoszeń widzą tylko moderatorzy i administratorzy.

**Zarządzanie → Ogłoszenia → 📝 Zgłoszenia** przy ogłoszeniu pokazuje odpowiedzi z filtrem i pozwala pobrać CSV.

- **Do rezerwy:** kierowca trafia do rezerwy wybranego sezonu. Konto bez profilu kierowcy dostaje nowy profil z nickiem z Discorda.
  Jeśli konto czeka na powiązanie z istniejącym kierowcą, najpierw trzeba to rozpatrzyć w *Zarządzanie → Użytkownicy*.
- **Do pozostałych:** to samo, ale do puli, której nie widać na stronie. Przyjętą osobę bez miejsca w zespole możesz później
  przenosić między obiema pulami tymi samymi przyciskami.
- **Do zespołu… / Do auta…:** przy zgłoszeniu bez wskazanego auta wybierasz z listy zespół sezonu i kierowca od razu trafia
  do jego składu. Przy nazwie widać, ilu kierowców już ma, a gdy formularz ma pole *Wybór auta* — ile jest wolnych miejsc.
  Ta sama lista jest przy osobach przyjętych wcześniej do rezerwy albo pozostałych. Działa do zatwierdzenia pierwszego wyścigu sezonu;
  potem skład startowy jest zablokowany, więc miejsce przydzielasz w kafelku *Składy* przed wybraną rundą.
- **Odrzuć / Cofnij decyzję:** cofnięcie przyjęcia zdejmuje kierowcę ze składu sezonu, o ile nie ma jeszcze wyników
  ani zmian w składzie. Kto był w składzie już przed przyjęciem, zostaje w nim.

**Zdjęcia** są prywatne: leżą w bazie (tabela `signup_files`), nie w publicznym magazynie plików. Widzi je autor zgłoszenia
i moderatorzy, a znikają razem ze zgłoszeniem. Przeglądarka zmniejsza zdjęcie do najwyżej 1 MB, a baza przyjmuje tylko
JPG, PNG i WebP. W panelu zgłoszeń każde zdjęcie jest w całości w ramce tej samej wielkości, a klik powiększa je na cały ekran.

**Baza:** jednorazowo uruchom `supabase/migrations/2026-11-01_zgloszenia.sql` (dodaje kolumny formularza w `posts`,
tabelę `signups` i funkcje zgłoszeń; niczego nie usuwa), dla zdjęć `supabase/migrations/2026-11-04_zgloszenia_zdjecia.sql`,
dla wyboru auta `supabase/migrations/2026-11-10_zgloszenia_auta.sql`,
a po nich, dla puli „Pozostali”, `supabase/migrations/2027-01-01_rezerwa_i_pozostali.sql`.

### Głosowanie (ankieta) w ogłoszeniu

W edycji ogłoszenia, w sekcji *Dodatek do ogłoszenia*, wybierz **📊 Głosowanie**: wpisz odpowiedzi (co najmniej dwie),
datę końca i opcjonalnie *Można zaznaczyć kilka odpowiedzi*. Pytanie wpisujesz w tytule albo treści ogłoszenia.

- Głosują osoby **zalogowane przez Discord**: jeden głos na konto, do końca głosowania można go zmienić.
- Wyniki (procent głosujących i liczba głosów) widać po oddaniu głosu i po zakończeniu. Moderatorzy widzą je zawsze,
  także na liście w *Zarządzanie → Ogłoszenia*.
- Ogłoszenie z głosowaniem jest na stronie głównej do końca głosowania i **jeszcze 7 dni** po nim, z wynikami.
- 30 dni po zakończeniu pojedyncze głosy są usuwane, a w ogłoszeniu zostają tylko łączne wyniki (polityka prywatności).

**Baza:** jednorazowo uruchom `supabase/migrations/2026-11-02_glosowania.sql` (po `2026-11-02_prywatnosc.sql`; niczego nie usuwa).

## Prywatność (RODO)

- **Polityka prywatności** (`#/prywatnosc`, plik `js/pages/privacy.js`): link w stopce, przy logowaniu przez Discord
  i w formularzu zgłoszenia. Przy zmianie zasad (nowe dane, nowy dostawca) zaktualizuj tekst i datę w pliku.
  Kontakt w sprawach danych to serwer Discord ligi (`DISCORD_INVITE` w `js/config.js`).
- **Czcionka** jest na własnym serwerze (`assets/fonts`), strona nie łączy się z Google Fonts.
- **E-maile kont Discord** nie są pokazywane w *Zarządzanie → Użytkownicy*.
- **Skrót adresu IP** z głosowania na kierowcę dnia jest kasowany po zakończeniu głosowania (po zatwierdzeniu wyścigu
  albo przy kolejnym głosie po upływie czasu trwania).
- **„Odepnij konto Discord”** (*Moje konto → Prywatność i usunięcie danych*): użytkownik sam usuwa konto i dane z Discorda
  oraz swoje zgłoszenia. Profil kierowcy z nickiem i wynikami zostaje, znika tylko awatar.
  Jeśli ktoś prosi o usunięcie także nicku, admin zmienia go na neutralny (np. „Kierowca #57”) w *Baza danych → Kierowcy* — wyniki zostają.
- **Zgłoszenia** z formularzy są usuwane automatycznie 30 dni po zakończeniu zapisów (przyjęci kierowcy zostają w składzie).

**Baza:** jednorazowo uruchom `supabase/migrations/2026-11-02_prywatnosc.sql` (niczego nie usuwa z danych).

## Klasy samochodów

Każdy wynik ma klasę: **F1, GT3, LMP lub HY** (Hypercar). W sezonach F1 klasa jest zawsze F1. W sezonach LMU
zespół ma przypisaną klasę, a formularz wyników podpowiada ją automatycznie. Pozycje, punkty, pole i najszybsze
okrążenie liczone są osobno w każdej klasie. Profil kierowcy (`#/kierowca/<id>`) jest wspólny dla wszystkich serii
i pokazuje statystyki łącznie albo w podziale na klasy.

## Struktura

```
index.html
css/style.css
assets/              logo, grafika, czcionka (assets/fonts)
vendor/preact-htm.js Preact + htm (lokalna kopia)
js/
  config.js          ← konfiguracja Supabase
  app.js             router i układ strony
  db.js / db-local.js  warstwa danych (Supabase / tryb demo)
  scoring.js         punktacja, kary, klasyfikacje
  ui.js              wspólne komponenty
  pages/             strony publiczne (start, F1, LMU)
  admin/             zakładki panelu admina
supabase/schema.sql  schemat bazy + reguły + tory
```

## Dalsze kroki

- Liga LMU: załogi kilku kierowców w jednym aucie (dziś jeden wynik = jeden kierowca).
- Kwalifikacje jako osobna sesja, galeria, regulamin, newsy.
