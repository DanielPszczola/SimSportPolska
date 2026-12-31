import { html, useState, useMemo } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { useAsync, attempt, formatDate, parseNick } from '../ui.js';
import { formatDuration, seasonStyle, seasonClasses } from '../scoring.js';
import { PREPROD_LOGINS } from '../config.js';
import { DriverPicker, normNick } from './driver-picker.js';
import { ReplayPlayer, makeReplay, readJsonFile, gzipJson, siteResolver, RAW_BUCKET, REPLAY_BUCKET } from '../pages/replay.js';

// Wyniki z aplikacji „SSP Telemetria” (zakładka „Z aplikacji” w kroku „Wyniki”; ręczne wpisywanie zostaje obok).
// Aplikacja wysyła wyścig: wiersz w telemetry_imports (status 'pending') i plik z nagraniem w Storage („telemetria”).
// Etap 1: moderator odrzuca paczkę albo przypisuje nicki z gry do kierowców strony; wiersze trafiają do zwykłego
// formularza wyników i zapisują się tą samą drogą co ręczne (te same sprawdzenia). Zapis oznacza paczkę jako
// zaimportowaną, zapamiętuje przypisania (aliasy i driver_map). Etap 2: podgląd nagrania i akceptacja (replay.js).
// Z paczki bierzemy tylko to, co strona już zbiera: kolejność, start, status, czas końcowy z gry, okrążenia straty,
// najlepsze okrążenie, najszybsze okrążenie i pit stopy. Kar nie importujemy — kary strony są niezależne i dodaje się je jak dotąd w kroku „Kary”.

const GAME_LABEL = { f1_25: 'F1 25', lmu: 'Le Mans Ultimate', demo: 'Demo' };
// klasy LMU z gry -> skróty strony (GTE nie zgadujemy — moderator wybiera)
const LMU_CLASS = { HYPERCAR: 'HY', LMP2: 'LMP', LMP3: 'LMP', GT3: 'GT3' };
const siteClass = (season, carClass) => LMU_CLASS[String(carClass ?? '').toUpperCase()]
  || seasonClasses(season).find((c) => normNick(c) && normNick(c) === normNick(carClass)) || '';
const SUMMARY_COLS = 'id,package_id,game,session_type,track_name,session_started_at,complete,summary,status,race_id,note,imported_at,created_at,recording_path,recording_size,driver_map';

/** Gry pasujące do sezonu (seria F1 / LMU albo styl wydarzenia); paczki „demo” tylko w lokalnym pre-prodzie. */
export const gamesFor = (season) => [seasonStyle(season) === 'lmu' ? 'lmu' : 'f1_25', ...(PREPROD_LOGINS ? ['demo'] : [])];

// F1: gracz z wyłączonym „pokazywaniem nazwy” ma nick zastępczy
const isPlaceholder = (name) => /^(player|gracz|driver)\s*\d*$/i.test(String(name ?? '').trim());

/** Kierowcy strony pasujący do nicku z gry: cały nick, sam nick z „Imię Nazwisko (Nick)” albo imię i nazwisko. */
function nickMatches(drivers, name) {
  const n = normNick(name);
  if (!n) return [];
  return drivers.filter((d) => {
    const p = parseNick(d.nick);
    return [d.nick, p.nick, `${p.first} ${p.last}`].some((x) => normNick(x) === n);
  });
}

/** Podpowiedź przypisania: zapamiętany Steam ID, zapamiętany nick, potem zgodny nick (najpierw kierowcy sezonu). */
export function guessDriver(row, { drivers, seats, aliases }) {
  const d = row.driver || {};
  const steam = d.steamId && aliases.find((a) => a.steam_id === d.steamId);
  if (steam) return steam.driver_id;
  const alias = aliases.find((a) => a.alias === normNick(d.name));
  if (alias) return alias.driver_id;
  const found = nickMatches(drivers, d.name);
  const inSeason = found.filter((x) => seats.has(x.id));
  const pick = inSeason.length ? inSeason : found;
  return pick.length === 1 ? pick[0].id : '';
}

/** Wiersze paczki -> wiersze formularza wyników (bez pominiętych; kolejność = pozycja na mecie). */
export function rowsFromPackage(pkg, mapping, { seats, teamClass, season, blankRow }) {
  const classes = seasonClasses(season);
  return pkg.results.map((r, i) => ({ r, m: mapping[i] })).filter(({ m }) => !m.skip && m.driver_id).map(({ r, m }) => {
    const team_id = seats.get(m.driver_id)?.team_id || '';
    const fromGame = siteClass(season, r.carClass);
    const status = ['FIN', 'DNF', 'DNS', 'DSQ', 'NC'].includes(r.status) ? r.status : 'FIN';
    return {
      ...blankRow(),
      driver_id: m.driver_id,
      team_id,
      car_class: teamClass(team_id) || fromGame || (classes.length === 1 ? classes[0] : ''),
      grid: r.grid ?? '',
      status,
      time: status === 'FIN' && r.timeWithPenaltiesMs > 0 ? formatDuration(r.timeWithPenaltiesMs) : '',
      laps_down: status === 'FIN' ? r.lapsDown || 0 : 0,
      best_lap: r.bestLapMs > 0 ? formatDuration(r.bestLapMs) : '',
      fastest_lap: !!r.fastestLap,
      pit_stops: r.pitStops ?? '',
    };
  });
}

const timeOf = (iso) => (iso ? new Date(iso).getTime() : NaN);
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Etapy importu z aplikacji: 1. wynik i przypisanie kierowców, 2. akceptacja nagrania przebiegu. */
function Stages({ stage, hasRecording }) {
  const st = (n) => (stage > n ? 'done' : stage === n ? 'active' : '');
  return html`<ol class="app-stages">
    <li class=${st(1)}><b>1</b> Wynik i przypisanie kierowców</li>
    <li class=${hasRecording === false ? 'skip' : st(2)}><b>2</b> Akceptacja nagrania${hasRecording === false ? ' (brak nagrania)' : ''}</li>
  </ol>`;
}

/**
 * Zakładka „Z aplikacji” w kroku „Wyniki”: wyścigi wysłane z aplikacji „SSP Telemetria”.
 * Etap 1: wybór paczki, przypisanie nicków z gry do kierowców strony, sprawdzenie wyników w zwykłym formularzu
 * (renderForm) i zapis. Etap 2: podgląd nagrania i jego akceptacja — wtedy przy wyniku pojawia się zakładka „Przebieg”.
 */
export function AppResults({ b, race, seats, teamClass, blankRow, hasResults, reload, goNext, renderForm }) {
  const [open, setOpen] = useState(null);   // id paczki w ekranie przypisania
  const [form, setForm] = useState(null);   // { rows, meta } — wiersze wczytane do formularza wyników
  const [showRejected, setShowRejected] = useState(false);
  const games = gamesFor(b.season);
  const list = useAsync(() => db.list('telemetry_imports', { cols: SUMMARY_COLS, in: { game: games }, order: ['created_at', false] }), [race.id]);
  if (list.loading && !list.data) return html`<p class="muted">Wczytywanie wyścigów z aplikacji…</p>`;
  if (list.error) {
    return /telemetry_imports|recording_|driver_map/.test(list.error.message)
      ? html`<p class="hint warn">Wyniki z aplikacji „SSP Telemetria” wymagają aktualizacji bazy: <code>2026-12-02_telemetria_import.sql</code>, <code>2026-12-03_telemetria_aliasy.sql</code> i <code>2026-12-04_telemetria_nagrania.sql</code>.</p>`
      : html`<p class="hint warn">${list.error.message}</p>`;
  }
  const rows = (list.data || []).filter((x) => x.session_type === 'race');
  const mine = rows.find((x) => x.status === 'imported' && x.race_id === race.id);
  const setStatus = async (x, patch, msg) => (await attempt(() => db.update('telemetry_imports', x.id, patch), msg)) && list.reload();
  const undoImport = (x) => confirm('Cofnąć import tej paczki? Zapisane wyniki i przebieg wyścigu zostają bez zmian, a paczka wraca do listy oczekujących (aplikacja może ją wtedy wysłać ponownie).')
    && setStatus(x, { status: 'pending', race_id: null, driver_map: null }, 'Paczka wróciła do oczekujących');

  if (mine) {
    return html`<${Stages} stage=${race.replay_path ? 3 : 2} hasRecording=${!!mine.recording_path} />
      <${RecordingStage} key=${mine.id} b=${b} race=${race} entry=${mine} reload=${reload} goNext=${goNext} onUndo=${() => undoImport(mine)} />`;
  }

  if (form) {
    return html`<${Stages} stage=${1} />
      ${renderForm(form.rows, form.meta, () => { setForm(null); setOpen(form.meta.importId); }, () => { setForm(null); list.reload(); })}`;
  }

  const entry = open && rows.find((x) => x.id === open);
  if (entry) {
    return html`<${Stages} stage=${1} hasRecording=${entry.recording_path ? undefined : false} />
      <${ImportMapping} key=${open} b=${b} race=${race} seats=${seats} entry=${entry} hasResults=${hasResults} reload=${reload}
        onCancel=${() => setOpen(null)}
        onDone=${(r, meta) => { setOpen(null); setForm({ rows: rowsFromPackage(r.pkg, r.mapping, { seats, teamClass, season: b.season, blankRow }), meta }); }} />`;
  }

  const raceAt = timeOf(race.race_date);
  const pending = rows.filter((x) => x.status === 'pending')
    .sort((x, y) => Math.abs(timeOf(x.session_started_at) - raceAt) - Math.abs(timeOf(y.session_started_at) - raceAt));
  const rejected = rows.filter((x) => x.status === 'rejected');
  const reject = (x) => {
    const note = prompt(`Odrzucić paczkę z aplikacji (${x.track_name ?? 'wyścig'}, ${formatDate(x.session_started_at)})?\n\nPowód (opcjonalnie):`, '');
    if (note === null) return;
    setStatus(x, { status: 'rejected', note: note.trim() }, 'Paczka odrzucona');
  };
  const card = (x, actions) => {
    const s = x.summary || {};
    const far = Math.abs(timeOf(x.session_started_at) - raceAt) > 36 * 3600000;
    return html`<li class="tele-pkg" key=${x.id}>
      <div class="tele-pkg-main">
        <b>${GAME_LABEL[x.game] ?? x.game} · ${x.track_name ?? '—'}</b>
        <span class="muted small">${formatDate(x.session_started_at)} · ${s.cars ?? '?'} aut · ${s.laps ?? '?'} okr. · zwycięzca: ${s.winner ?? '—'}</span>
        ${x.recording_path ? html`<span class="badge badge-rec" title="Paczka ma nagranie przebiegu — po zapisie wyników obejrzysz je i zaakceptujesz">🎬 nagranie${x.recording_size ? ` ${kb(x.recording_size)}` : ''}</span>`
          : html`<span class="badge" title="Paczka bez nagrania przebiegu — tylko wyniki">bez nagrania</span>`}
        ${!x.complete ? html`<span class="badge badge-warn">niepełna klasyfikacja</span>` : null}
        ${far ? html`<span class="badge">inny dzień niż wyścig</span>` : null}
        ${x.status === 'rejected' && x.note ? html`<span class="muted small">powód: ${x.note}</span>` : null}
      </div>
      <div class="tele-pkg-actions">${actions}</div>
    </li>`;
  };

  return html`<${Stages} stage=${1} />
    <div class="subform tele-import">
      ${pending.length ? html`<p class="muted small">Wyścigi wysłane z aplikacji „SSP Telemetria”; najbliższe terminem temu wyścigowi są na górze.
        Przypisz kierowców, sprawdź wyniki i zapisz je — potem obejrzysz i zaakceptujesz nagranie przebiegu.</p>
        <ul class="tele-pkgs">${pending.map((x) => card(x, html`
          <button class="btn btn-sm btn-accent" onClick=${() => setOpen(x.id)}>Przypisz kierowców →</button>
          <button class="btn btn-sm btn-danger" onClick=${() => reject(x)}>Odrzuć</button>`))}</ul>`
        : html`<p class="muted">Brak wyścigów wysłanych z aplikacji. Organizator wysyła je przyciskiem „Wyślij na stronę” w aplikacji „SSP Telemetria”.${' '}
          <button class="link small" onClick=${() => list.reload()}>Odśwież listę</button></p>`}
      ${rejected.length ? html`<button class="link small" onClick=${() => setShowRejected(!showRejected)}>${showRejected ? 'Ukryj' : 'Pokaż'} odrzucone (${rejected.length})</button>
        ${showRejected ? html`<ul class="tele-pkgs">${rejected.map((x) => card(x, html`<button class="btn btn-sm" onClick=${() => setStatus(x, { status: 'pending', note: '' }, 'Paczka przywrócona')}>Przywróć</button>`))}</ul>` : null}` : null}
    </div>`;
}

/** Etap 2: podgląd nagrania z aplikacji i akceptacja (publiczna kopia w „powtorki” + races.replay_path). */
function RecordingStage({ b, race, entry, reload, goNext, onUndo }) {
  const [preview, setPreview] = useState(!race.replay_path);
  const [busy, setBusy] = useState(false);
  const raw = useAsync(async () => {
    if (!entry.recording_path || !preview) return null;
    const pkg = await readJsonFile(await db.files.download(RAW_BUCKET, entry.recording_path));
    return makeReplay(pkg, entry.driver_map || {});
  }, [entry.id, preview]);
  const resolve = useMemo(() => siteResolver(b, race), [b, race.id]);
  const label = `${GAME_LABEL[entry.game] ?? entry.game} · ${entry.track_name ?? '—'} · ${formatDate(entry.session_started_at)}`;

  const accept = async () => {
    setBusy(true);
    const old = race.replay_path;
    const ok = await attempt(async () => {
      const path = `${race.id}/${Date.now()}.json.gz`;
      await db.files.upload(REPLAY_BUCKET, path, await gzipJson(raw.data), { contentType: 'application/gzip', cacheControl: '31536000' });
      await db.update('races', race.id, { replay_path: path, replay_at: new Date().toISOString() });
      if (old) await db.files.remove(REPLAY_BUCKET, [old]).catch(() => {});
    }, 'Nagranie zaakceptowane — przy wyniku wyścigu pojawi się zakładka „Przebieg”. Dalej: kary.');
    setBusy(false);
    if (ok) { reload(); goNext(); }
  };
  const removeReplay = async () => {
    if (!confirm('Usunąć przebieg z wyniku tego wyścigu? Zakładka „Przebieg” zniknie ze strony. Nagranie z aplikacji zostaje — można je zaakceptować ponownie.')) return;
    const old = race.replay_path;
    const ok = await attempt(async () => {
      await db.update('races', race.id, { replay_path: null, replay_at: null });
      await db.files.remove(REPLAY_BUCKET, [old]).catch(() => {});
    }, 'Przebieg usunięty');
    if (ok) reload();
  };

  const head = html`<p class="hint ok">✓ Wyniki zapisane z wyścigu z aplikacji (${label}).${' '}
    <button class="link small" onClick=${onUndo}>Cofnij import paczki</button></p>`;
  if (!entry.recording_path) {
    return html`${head}
      <p class="hint">Ta paczka nie ma nagrania przebiegu — przy wyniku nie będzie zakładki „Przebieg”. Wyniki poprawisz w zakładce „Ręcznie”.</p>
      <div class="form-actions"><span class="spacer"></span><button class="btn btn-accent" onClick=${goNext}>Dalej: kary →</button></div>`;
  }
  if (race.replay_path && !preview) {
    return html`${head}
      <div class="subform">
        <p><b>🎬 Nagranie zaakceptowane</b>${race.replay_at ? html` <span class="muted">· ${formatDate(race.replay_at)}</span>` : null}</p>
        <p class="muted small">Widzowie oglądają je w wynikach wyścigu, w zakładce „Przebieg”${race.status === 'completed' ? '' : ' (po zatwierdzeniu wyścigu)'}.</p>
        <div class="form-actions">
          <button class="btn btn-sm" onClick=${() => setPreview(true)}>Podejrzyj i zaakceptuj ponownie</button>
          <button class="btn btn-sm btn-danger" onClick=${removeReplay}>Usuń przebieg</button>
          <span class="spacer"></span>
          <button class="btn btn-accent" onClick=${goNext}>Dalej: kary →</button>
        </div>
      </div>`;
  }
  return html`${head}
    <div class="subform">
      <p><b>🎬 Nagranie przebiegu${entry.recording_size ? ` (${kb(entry.recording_size)})` : ''}</b></p>
      <p class="muted small">Przewiń nagranie i sprawdź, czy to właściwy wyścig i czy kierowcy są dobrze przypisani (nazwy i kolory biorą się z zapisanych wyników).
        Po akceptacji strona zapisze kopię bez danych kont z gry, a przy wyniku wyścigu pojawi się zakładka „Przebieg”.</p>
      ${raw.loading ? html`<p class="muted">Wczytywanie nagrania…</p>`
        : raw.error ? html`<p class="hint warn">${raw.error.message}</p>`
        : raw.data ? html`<${ReplayPlayer} rep=${raw.data} resolve=${resolve} />` : null}
      <div class="form-actions">
        ${race.replay_path ? html`<button class="btn btn-sm" onClick=${() => setPreview(false)}>Anuluj</button>`
          : html`<button class="btn btn-sm" onClick=${goNext} title="Wynik zostaje bez zakładki „Przebieg”; nagranie można zaakceptować później">Pomiń nagranie</button>`}
        <span class="spacer"></span>
        <button class="btn btn-accent" disabled=${busy || !raw.data} onClick=${accept}>${busy ? 'Zapisywanie…' : race.replay_path ? '✓ Zastąp przebieg' : '✓ Akceptuj nagranie'}</button>
      </div>
    </div>`;
}

// przypisania z otwartych paczek: zostają po wyjściu z ekranu (do zamknięcia albo odświeżenia strony).
// { id paczki: { at, map } } — at = wersja paczki; wysłana ponownie z aplikacji zaczyna od nowa, bo wiersze mogą być inne
const drafts = new Map();

/** Ekran przypisania: wiersz z paczki -> kierowca strony (albo pominięcie). */
function ImportMapping({ b, race, seats, entry, hasResults, reload, onCancel, onDone }) {
  const data = useAsync(async () => {
    const [[full], aliases] = await Promise.all([
      db.list('telemetry_imports', { cols: 'id,payload,updated_at', eq: { id: entry.id } }),
      db.list('telemetry_aliases', { eq: { game: entry.game }, order: ['updated_at', false] }).catch(() => []), // najnowsze przypisanie wygrywa
    ]);
    const pkg = full?.payload;
    if (!pkg || pkg.format !== 'ssp-telemetry' || !Array.isArray(pkg.results)) throw new Error('To nie jest paczka wyników z aplikacji (format ssp-telemetry)');
    const results = [...pkg.results].sort((x, y) => (x.position ?? 999) - (y.position ?? 999));
    const draft = drafts.get(entry.id);
    if (draft?.at === full.updated_at) return { pkg: { ...pkg, results }, at: draft.at, mapping: draft.map.map((m) => (b.driverById.has(m.driver_id) ? m : { ...m, driver_id: '' })) };
    const used = new Set();
    const mapping = results.map((r) => {
      const guess = r.driver?.isAI ? '' : guessDriver(r, { drivers: b.drivers, seats, aliases });
      const driver_id = guess && !used.has(guess) ? guess : ''; // ta sama podpowiedź dwa razy — drugi wiersz do ręcznego wyboru
      if (driver_id) used.add(driver_id);
      return { driver_id, skip: !!r.driver?.isAI, auto: !!driver_id };
    });
    return { pkg: { ...pkg, results }, at: full.updated_at, mapping };
  }, [entry.id]);
  const [mapping, setMapping] = useState(null);
  const [created, setCreated] = useState([]); // dodani tutaj — zanim odświeżą się dane sezonu
  if (data.loading && !data.data) return html`<div class="subform"><p class="muted">Wczytywanie paczki…</p></div>`;
  if (data.error) return html`<div class="subform"><p class="hint warn">${data.error.message}</p><button class="btn btn-sm" onClick=${onCancel}>← Wróć</button></div>`;
  const { pkg } = data.data;
  const map = mapping || data.data.mapping;
  const set = (i, patch) => setMapping((prev) => {
    const next = (prev || data.data.mapping).map((m, j) => (j === i ? { ...m, ...patch, auto: false } : m));
    drafts.set(entry.id, { at: data.data.at, map: next });
    return next;
  });
  const multi = !!pkg.session?.multiclass;

  const kept = map.filter((m) => !m.skip);
  const count = new Map();
  for (const m of kept) if (m.driver_id) count.set(m.driver_id, (count.get(m.driver_id) || 0) + 1);
  const dup = (m) => !m.skip && m.driver_id && count.get(m.driver_id) > 1;
  const missing = kept.filter((m) => !m.driver_id).length;
  const dups = kept.filter(dup).length;
  const ai = pkg.results.filter((r) => r.driver?.isAI).length;
  const placeholders = pkg.results.filter((r) => !r.driver?.isAI && isPlaceholder(r.driver?.name)).length;

  const groups = [
    [`Skład na rundę ${race.round}`, b.drivers.filter((d) => seats.get(d.id)?.team_id)],
    ['Rezerwa', b.drivers.filter((d) => seats.has(d.id) && !seats.get(d.id).team_id)],
    ['Spoza składu sezonu', [...created.filter((d) => !b.driverById.has(d.id)), ...b.drivers.filter((d) => !seats.has(d.id))]],
  ].filter(([, list]) => list.length);

  const finish = () => {
    if (missing) return alert(`Przypisz kierowcę albo zaznacz „Pomiń” w ${missing} ${missing === 1 ? 'wierszu' : 'wierszach'}`);
    if (dups) return alert('Ten sam kierowca jest przypisany do kilku wierszy');
    const aliases = pkg.results.map((r, i) => ({ r, m: map[i] })).filter(({ r, m }) => !m.skip && m.driver_id && r.driver?.name && !isPlaceholder(r.driver.name))
      .map(({ r, m }) => ({ game: entry.game, alias: normNick(r.driver.name), steam_id: r.driver.steamId || null, driver_id: m.driver_id }))
      .filter((a) => a.alias);
    const driverMap = Object.fromEntries(pkg.results.map((r, i) => [r.carKey, map[i]]).filter(([k, m]) => k && !m.skip && m.driver_id).map(([k, m]) => [k, m.driver_id]));
    onDone({ pkg, mapping: map }, { importId: entry.id, driverMap, label: `${GAME_LABEL[entry.game] ?? entry.game} · ${entry.track_name ?? ''} · ${formatDate(entry.session_started_at)}`, aliases });
  };

  return html`<div class="subform tele-import">
    <div class="tele-map-head">
      <b>Przypisz kierowców — ${GAME_LABEL[entry.game] ?? entry.game} · ${entry.track_name ?? '—'} · ${formatDate(entry.session_started_at)}</b>
      <button class="btn btn-sm" onClick=${onCancel}>← Wróć do listy</button>
    </div>
    ${!pkg.complete ? html`<p class="hint warn">Gra nie przysłała klasyfikacji końcowej (sesja przerwana albo nagranie urwało się) — wyniki mogą być niepełne.</p>` : null}
    ${pkg.session?.raceStartSeen === false ? html`<p class="hint warn">Nagrywanie zaczęło się po starcie wyścigu — paczka nie ma czasów całkowitych. Kolejność i okrążenia są, czasy uzupełnij ręcznie, jeśli są potrzebne.</p>` : null}
    ${placeholders ? html`<p class="hint warn">${placeholders} ${placeholders === 1 ? 'gracz ma' : 'graczy ma'} nick zastępczy z gry (wyłączone „pokazywanie nazwy”) — przypisz ich ręcznie.</p>` : null}
    ${ai ? html`<p class="hint">W stawce ${ai === 1 ? 'jest 1 kierowca AI' : `jest ${ai} kierowców AI`} — domyślnie pominięci. Pominięcie przesuwa kolejnych w górę.</p>` : null}
    ${hasResults ? html`<p class="hint warn">Ten wyścig ma już zapisane wyniki — po zapisaniu formularza zostaną zastąpione.</p>` : null}
    <div class="table-wrap"><table class="table edit-table">
      <thead><tr><th class="c">Poz</th><th>Nick z gry</th>${multi ? html`<th>Klasa</th>` : null}<th>Status</th><th class="r">Czas</th><th class="r">Najl. okr.</th><th>Kierowca strony</th><th class="c">Pomiń</th></tr></thead>
      <tbody>${pkg.results.map((r, i) => {
        const m = map[i];
        const d = r.driver || {};
        // LMU: auto z gry w innej klasie niż auto kierowcy w składzie — zwykle pomyłka w przypisaniu
        const seatClass = m.driver_id && !m.skip ? b.teamById.get(seats.get(m.driver_id)?.team_id)?.car_class : null;
        const gameClass = siteClass(b.season, r.carClass);
        const classMismatch = seatClass && gameClass && seatClass !== gameClass;
        return html`<tr key=${r.carKey ?? i} class=${`${m.skip ? 'row-skip' : ''} ${dup(m) ? 'row-dup' : ''}`}>
          <td class="c">${r.position ?? i + 1}</td>
          <td><b>${d.name ?? '?'}</b>${d.isAI ? html` <span class="badge">AI</span>` : null}${isPlaceholder(d.name) && !d.isAI ? html` <span class="badge badge-warn">nick zastępczy</span>` : null}
            ${r.drivers?.length > 1 ? html`<div class="muted small">kierowcy auta: ${r.drivers.join(', ')}</div>` : null}</td>
          ${multi ? html`<td class="small">${r.carClass ?? '—'}</td>` : null}
          <td>${r.status ?? '—'}</td>
          <td class="r mono small">${r.status === 'FIN' && r.timeWithPenaltiesMs ? formatDuration(r.timeWithPenaltiesMs) : r.lapsDown ? `+${r.lapsDown} okr.` : ''}</td>
          <td class="r mono small">${r.bestLapMs ? formatDuration(r.bestLapMs) : ''}</td>
          <td>${m.skip ? html`<span class="muted small">pominięty</span>` : html`<${DriverPicker} value=${m.driver_id} groups=${groups} label=${`Kierowca strony dla ${d.name ?? '?'}`} newNick=${isPlaceholder(d.name) ? '' : d.name}
              onChange=${(id) => set(i, { driver_id: id })} onCreate=${(x) => { setCreated((c) => [...c, x]); set(i, { driver_id: x.id }); reload(); }} />
            ${m.auto ? html` <span class="muted small" title="Podpowiedź: zapamiętane przypisanie albo zgodny nick">✓ dopasowano</span>` : null}
            ${dup(m) ? html` <span class="badge badge-pen">dwa razy</span>` : null}
            ${classMismatch ? html` <span class="badge badge-warn" title="Klasa w wynikach będzie wg składu — zmienisz ją w formularzu">w składzie: ${seatClass}</span>` : null}`}</td>
          <td class="c"><input type="checkbox" checked=${m.skip} onChange=${(e) => set(i, { skip: e.target.checked })} aria-label="Pomiń wiersz" /></td>
        </tr>`;
      })}</tbody>
    </table></div>
    <div class="form-actions">
      <button class="btn btn-accent" disabled=${missing || dups} onClick=${finish}>Wczytaj do formularza wyników</button>
      <span class="muted small">${missing ? `Brakuje przypisania: ${missing}. ` : ''}${dups ? 'Kierowca powtarza się. ' : ''}Zespół (auto) i klasa biorą się ze składu przypisanego kierowcy; dla osób spoza składu wybierzesz je w formularzu.</span>
    </div>
  </div>`;
}
