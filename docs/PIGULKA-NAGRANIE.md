# Nagranie przebiegu wyścigu — pigułka dla aplikacji

Dla agenta pracującego nad aplikacją desktopową „SSP Telemetria” (`D:\Projects\SimSportPolska_App`).
Opisuje zmianę uzgodnioną z organizatorem ligi: zamiast transmisji na żywo aplikacja wysyła na stronę
**jeden plik z całym wyścigiem**. Strona robi z niego wyniki i powtórkę wyścigu (mapka z autami, pasek czasu,
odtwarzanie, szczegóły kierowcy).

Stronę (odbiór, przypisanie kierowców, odtwarzacz, baza) robi agent strony. Ta pigułka opisuje tylko to,
co musi zrobić aplikacja, i umowę między nimi.

## W skrócie

1. **Transmisja na żywo wypada całkowicie.** Strona jej nie odbiera i nie będzie miała tabeli `telemetry_live`
   ani reguł kanału `telemetry:live`. Usuń nadawanie z aplikacji: ustawienia, przycisk, `live-tx.js`, `live-format.js`
   i opis w dokumentacji. Plik `supabase/2026-12-02_telemetria_live.sql` też jest już niepotrzebny.
2. **Rejestrator zapisuje przebieg aut** w nowym polu paczki `trace`. To 2 próbki na sekundę: postęp każdego auta
   na torze, zmiany pozycji i statusu, zmiany fazy i flag. Format jest niżej.
3. **„Wyślij na stronę” wysyła jedną sesję wyścigu w dwóch częściach:**
   - plik `.json.gz` z całą paczką (z `trace`) do Supabase Storage;
   - wiersz w `telemetry_imports` jak dotąd, z `payload` bez `trace` oraz ze ścieżką i rozmiarem pliku.
4. **Bez zmian:**
   - format paczki (`format: 'ssp-telemetry'`, `version: 1`); `trace` to dodatkowe pole, a strona i tak ignoruje nieznane pola;
   - pola `results[]`, `events[]`, `lapHistory`, `tyreStints`, `track`;
   - logowanie moderatora;
   - zasada „zaimportowanej sesji nie da się nadpisać”.

## 1. Pole `trace` w paczce

Dodaj je do paczki budowanej w `src/main/package-format.js`, z danych zbieranych w `src/main/recorder.js`.
Opisz je też w `docs/FORMAT.md`.

```
trace: {
  v: 1,                     // wersja formatu przebiegu
  hz: 2,                    // próbek na sekundę
  t0: 41.5,                 // czas sesji (s) pierwszej próbki — ta sama skala co events[].t
  n: 10800,                 // liczba próbek; próbka i ma czas t0 + i / hz
  phase: [[41.5, 'formation'], [160.0, 'green'], …],   // zmiany session.phase: [czas, faza]
  flag:  [[812.5, 'SC'], [901.0, null], …],             // zmiany session.flag (neutralizacje): [czas, flaga | null]
  cars: {
    car0: {
      d:   [-12, 31, 30, 29, null, null, 33, …],   // n wartości: postęp na torze (niżej), kodowany różnicami
      pos: [[41.5, 1], [530.0, 2], …],              // zmiany pozycji ogólnej wg gry: [czas, pozycja]
      st:  [[41.5, 'running'], [1210.5, 'pit'], [1236.0, 'running'], …]   // zmiany statusu auta: [czas, status]
    },
    …
  }
}
```

### Zasady

- **Klucze aut** to te same `carKey` co w `results[]` i `events[]` (`car0…` w F1, `veh…` w LMU).
- **Postęp na torze:** `p = lapsCompleted + lapFrac`, zapisany jako liczba całkowita w tysięcznych okrążenia
  (`Math.round(p * 1000)`).
  - `0` to linia startu/mety przy pierwszym przejeździe.
  - Na polach startowych przed linią postęp jest ujemny (`lapFrac − 1`).
  - W normalnej jeździe postęp **nie maleje**. Przy przejeździe przez linię nie może być skoku `…999 → …000`
    bez zwiększenia `lapsCompleted`. Wygładź to po stronie aplikacji, bo gra podaje te dwie wartości w różnych momentach.
  - W alei serwisowej postęp płynie dalej wg dystansu podawanego przez grę.
- **Kodowanie różnicami:** `d[i]` to różnica względem **ostatniej wartości różnej od null**. Pierwsza wartość różna
  od null jest różnicą względem 0, czyli wartością bezwzględną. `null` oznacza brak auta w tej próbce
  (np. jeszcze nie wyjechało albo już zjechało do garażu po DNF). Tablica `d` ma zawsze dokładnie `n` elementów.
- **`pos` i `st`** to listy zmian. Pierwszy wpis ma czas pierwszej próbki auta.
  - `pos`: pozycja ogólna z gry; pozycję w klasie strona policzy sama.
  - `st`: statusy jak w aplikacji: `running` | `pit` | `garage` | `finished` | `dnf` | `dsq` | `nc` | `inactive`.
- **Czas:** próbki idą po czasie **sesji** z gry, nie po zegarze komputera.
  - Pauza w grze (offline) to brak nowych próbek.
  - Gdy czas sesji się cofnie (flashback w F1), utnij próbki od tego czasu i nagrywaj dalej od miejsca po cofnięciu.
- **Kiedy nagrywać:** cała sesja wyścigu, od pierwszej klatki do końca (po mecie aż do `finished` wszystkich aut
  albo końca sesji). Treningi i kwalifikacje mogą mieć `trace`, ale strona przyjmuje tylko `session.type === 'race'`.
- **Obrys toru** (`track.outline`) musi być w paczce. Strona rysuje auta na obrysie wg `lapFrac`:
  punkt `i` z 500 odpowiada `lapFrac = i / 500`, a punkt 0 leży na linii mety, tak jak buduje go `TrackMapBuilder`.
  Jeśli to nie jest prawdą (np. przesunięcie albo odwrotny kierunek), opisz w `docs/FORMAT.md`, jak to przeliczyć.
- **Zdarzenia:** `MAX_EVENTS = 2000` może nie wystarczyć na 6 h LMU. Podnieś limit dla wyścigów, np. do 20 000.
- **Rozmiar:** szacunkowo ~100–300 KB `.json.gz` dla 20 aut i ~90 minut, do ~1 MB dla 6 h przy 40 autach.
  Limit pliku w Storage to 50 MB.

## 2. Wysyłka na stronę

Dotyczy `Cloud.upload(pkg)` w `src/main/cloud.js`. Kolejność jest ważna: najpierw plik, potem wiersz.
Wiersz nie może wskazywać pliku, którego nie ma.

```js
const zlib = require('zlib');

const hasTrace = pkg.session?.type === 'race' && pkg.trace?.n > 0;
let recording_path = null;
let recording_size = null;
if (hasTrace) {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(pkg)), { level: 9 });
  recording_path = `${pkg.id}.json.gz`;
  recording_size = gz.length;
  const { error } = await this.sb().storage.from('telemetria')
    .upload(recording_path, gz, { contentType: 'application/gzip', upsert: true, cacheControl: '0' });
  if (error) throw new Error(/* czytelny komunikat, patrz niżej */);
}
const { trace, ...payload } = pkg;          // do tabeli bez przebiegu
const row = { /* jak dotąd */ payload, recording_path, recording_size };
// dalej upsert do telemetry_imports po package_id, tak jak teraz
```

- **Bucket** `telemetria` jest prywatny. Ścieżka pliku to dokładnie `<package_id>.json.gz` (bez katalogów),
  typ `application/gzip`. W pliku jest **cała** paczka razem z `trace`.
- **Ponowna wysyłka** tej samej sesji nadpisuje plik i wiersz (`upsert`), dopóki moderator nie zaimportował wyników.
- **Komunikaty błędów:**

  | Błąd | Komunikat |
  |---|---|
  | `Bucket not found` | „Na stronie brakuje miejsca na nagrania — uruchom w Supabase plik `2026-12-04_telemetria_nagrania.sql` z repozytorium strony” |
  | Odmowa RLS / 403 przy pliku | „Brak uprawnień moderatora albo ta sesja została już zaimportowana na stronie (najpierw cofnij import)” |
  | Wiersz | Bez zmian: trigger zwraca czytelny komunikat przy zaimportowanej sesji |

- **Brak `trace`** (np. stary plik z dysku): wyślij sam wiersz z `recording_path = null`, jak dotąd.
  Strona przyjmie wyniki bez powtórki.
- **Plik na dysku** (`.ssp.json`) powinien zawierać `trace`. Wtedy „Wyślij na stronę” dla zapisanej sesji wyśle też
  nagranie. Jeśli rozmiar plików na dysku jest problemem, możesz zapisywać `.ssp.json.gz`, o ile wczytywanie
  obsługuje oba formaty.
- **Wynik wysyłki** w aplikacji: pokaż rozmiar wysłanego nagrania, np. „Wysłano wyniki i nagranie (240 KB)”.

## 3. Baza i Storage (robi strona)

Umowa jest w pliku strony `D:\Projects\SimSportPolska\supabase\migrations\2026-12-04_telemetria_nagrania.sql`. Dodaje:

- buckety:
  - `telemetria`: prywatny, surowe nagrania; zapis, odczyt i usuwanie tylko `is_staff()`;
  - `powtorki`: publiczny, kopie do oglądania robione przez stronę;
- kolumny `telemetry_imports`: `recording_path`, `recording_size`, `driver_map` (tę ostatnią wypełnia strona);
- zamrożenie pliku po imporcie: zapis do `telemetria/<plik>` jest odrzucany, gdy wiersz z tym `recording_path` ma `status = 'imported'`.

**Nie twórz własnej migracji** i nie uruchamiaj SQL na produkcji. Do testów lokalnych (Supabase strony
na `http://127.0.0.1:54321`) organizator albo agent strony uruchomi ten plik w lokalnej bazie.

## 4. Przykładowe pliki dla strony

Agent strony buduje odtwarzacz bez gry, więc przygotuj w `docs/przyklady/` dwa pełne pliki z `trace`:
- `f1-25-wyscig-nagranie.ssp.json`: F1, wyścig na kilka okrążeń, pit stopy, safety car, DNF;
- `lmu-wyscig-nagranie.ssp.json`: LMU, kilka klas, zmiana kierowcy, wyścig na czas.

Mogą pochodzić ze źródła demo. Ważne, żeby miały wszystkie pola (`trace`, `track.outline`, `events`, `lapHistory`).

## 5. Do sprawdzenia po zmianie

- [ ] Pełny wyścig demo: `trace.n ≈ czas sesji × 2`, każda tablica `d` ma `n` elementów.
- [ ] Odkodowany postęp każdego auta nie maleje w czasie jazdy, także przy przejeździe przez linię.
- [ ] Na polach startowych postęp jest ujemny, a pierwsze przecięcie linii daje 0.
- [ ] Pit stop: `st` ma `pit` → `running`, a postęp płynie dalej.
- [ ] DNF: `st` = `dnf`, potem `null` w `d`.
- [ ] Wysyłka lokalnie:
  - plik `<id>.json.gz` jest w buckecie `telemetria`;
  - wiersz ma `recording_path` i `recording_size`;
  - `payload` nie ma `trace`.
- [ ] Ponowna wysyłka nadpisuje plik. Po imporcie na stronie dostajesz czytelny błąd.
- [ ] Brak migracji daje czytelny błąd o brakującym miejscu na nagrania.
- [ ] Transmisja na żywo usunięta, bez pozostałości w ustawieniach i interfejsie.
- [ ] `docs/FORMAT.md` i `docs/PIGULKA-STRONA.md` zaktualizowane: `trace`, wysyłka nagrania, brak live.
