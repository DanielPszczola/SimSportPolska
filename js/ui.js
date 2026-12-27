// Wspólne komponenty i hooki.
import { html, useState, useEffect, useCallback } from '../vendor/preact-htm.js';
import { db } from './db.js';
import { bundleLineup } from './lineup.js';
import { isSprint, sessionOrder, seasonStyle, registerClasses } from './scoring.js';

export { html };

// ---------- dane ----------

export function useAsync(fn, deps = []) {
  const [state, setState] = useState({ loading: true, data: null, error: null, key: null });
  const [tick, setTick] = useState(0);
  // klucz zależności: dopóki wynik nie dotyczy bieżących deps, raportujemy "ładowanie"
  const key = JSON.stringify(deps);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => alive && setState({ loading: false, data, error: null, key }),
      (error) => alive && setState({ loading: false, data: null, error, key }),
    );
    return () => { alive = false; };
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const stale = state.key !== key;
  return { loading: state.loading || stale, data: stale ? null : state.data, error: stale ? null : state.error, reload };
}

const byId = (rows) => new Map(rows.map((r) => [r.id, r]));

// ---------- pamięć podręczna danych ----------
// Dane z bazy trzymamy w pamięci przez kilka minut, żeby przechodzenie między stronami było natychmiastowe.
// Każdy zapis (panel admina) czyści pamięć — patrz zdarzenie 'ssp-db-write' w db.js.

const CACHE_TTL = 5 * 60 * 1000;
const cache = new Map();
window.addEventListener('ssp-db-write', () => cache.clear());

export function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.promise;
  const promise = fn().catch((e) => {
    cache.delete(key); // błędu nie zapamiętujemy
    throw e;
  });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

const sortBy = (rows, key) => [...rows].sort((a, b) => (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0));

function makeBundle(raw) {
  const season = raw.seasons?.[0] ?? null;
  if (season?.series === 'inne') registerClasses(season.class_defs); // własne klasy wydarzenia (kolory znaczków)
  if (season) liveBefore.set(season.id, Number(season.live_before_minutes) || 0); // „trwa” już przed startem (ustawienie sezonu)
  const teams = sortBy(raw.teams || [], 'name');
  const tracks = sortBy(raw.tracks || [], 'name');
  const drivers = sortBy(raw.drivers || [], 'nick');
  // races = wyścigi główne (jedna pozycja na rundę), sprints = sprinty, sessions = wszystko w kolejności rozgrywania
  const sessions = [...(raw.races || [])].sort(sessionOrder);
  return {
    season,
    teams,
    entries: raw.entries || [],
    races: sessions.filter((r) => !isSprint(r)),
    sprints: sessions.filter(isSprint),
    sessions,
    tracks,
    drivers,
    results: raw.results || [],
    penalties: sortBy(raw.penalties || [], 'created_at'),
    rosterChanges: sortBy(raw.roster_changes || [], 'from_round'),
    teamById: byId(teams), driverById: byId(drivers), trackById: byId(tracks),
  };
}

/** Pobranie sezonu po staremu (~9 zapytań w 3 falach) — gdy w bazie nie ma jeszcze funkcji season_bundle. */
async function fetchBundleTables(seasonId) {
  const [seasons, teams, entries, races, tracks, drivers, rosterChanges] = await Promise.all([
    db.list('seasons', { eq: { id: seasonId } }),
    db.list('teams', { eq: { season_id: seasonId } }),
    db.list('entries', { eq: { season_id: seasonId } }),
    db.list('races', { eq: { season_id: seasonId } }),
    db.list('tracks'),
    db.list('drivers'),
    db.list('roster_changes', { eq: { season_id: seasonId } }),
  ]);
  const raceIds = races.map((r) => r.id);
  const [results, penalties] = await Promise.all([
    db.list('results', { in: { race_id: raceIds } }),
    db.list('penalties', { in: { race_id: raceIds } }),
  ]);
  return { seasons, teams, entries, races, tracks, drivers, results, penalties, roster_changes: rosterChanges };
}

/** Wszystko, czego potrzeba do wyświetlenia sezonu — jednym zapytaniem (funkcja season_bundle w bazie). */
export function loadSeasonBundle(seasonId) {
  return cached(`bundle:${seasonId}`, async () => {
    const raw = (await db.seasonBundle?.(seasonId, null)) || (await fetchBundleTables(seasonId));
    return makeBundle(raw);
  });
}

/** Sprint w rundzie wyścigu (weekend sprinterski) albo null. */
export const sprintOf = (b, race) => (race && b.sprints?.find((s) => s.round === race.round)) || null;

/** Nazwa sesji: „Runda 3” albo „Runda 3 · Sprint”. */
export const sessionLabel = (race, short = false) => (short
  ? `R${race.round}${isSprint(race) ? ' S' : ''}`
  : `Runda ${race.round}${isSprint(race) ? ' · Sprint' : ''}`);

/** Bieżący sezon danej serii (np. na stronie głównej) — jednym zapytaniem. */
export function loadCurrentBundle(series) {
  return cached(`current:${series}`, async () => {
    const raw = await db.seasonBundle?.(null, series);
    if (raw) return raw.seasons?.length ? makeBundle(raw) : null;
    const season = pickSeason(await listSeasons(series), series);
    return season ? loadSeasonBundle(season.id) : null;
  });
}

export function listSeasons(series) {
  return cached(`seasons:${series}`, () => db.list('seasons', { eq: { series }, order: ['created_at', false] }));
}

const SEASON_KEY = (series) => `ssp_season_${series}`;

export function pickSeason(seasons, series) {
  let saved = null;
  try { saved = localStorage.getItem(SEASON_KEY(series)); } catch { /* brak storage */ }
  return seasons.find((s) => s.id === saved) || seasons.find((s) => s.is_current) || seasons[0] || null;
}

export function rememberSeason(series, id) {
  try { localStorage.setItem(SEASON_KEY(series), id); } catch { /* brak storage */ }
}

/** Adres sekcji ligi danej serii: F1 -> #/f1, liga LMU -> #/lmu/liga. */
export const seriesBase = (series) => (series === 'lmu' ? '#/lmu/liga' : '#/f1');

/**
 * Jednostka sezonu: w F1 kierowcy jadą w zespołach, w lidze LMU — samochodami (marka/model).
 * W bazie to ta sama tabela (teams); różni się tylko nazewnictwo i adresy.
 */
const UNITS = {
  f1: { one: 'Zespół', many: 'Zespoły', gen: 'zespołów', path: 'zespol', listPath: 'zespoly', lineup: 'Składy startowe', profile: 'Profil zespołu' },
  lmu: { one: 'Samochód', many: 'Samochody', gen: 'samochodów', path: 'samochod', listPath: 'samochody', lineup: 'Przypisanie aut', profile: 'Szczegóły auta' },
};
export const unit = (series) => UNITS[series] || UNITS.f1;
export const teamHref = (series, id) => `${seriesBase(series)}/${unit(series).path}/${id}`;
export const teamListHref = (series) => `${seriesBase(series)}/${unit(series).listPath}`;

// Adresy i nazewnictwo wg sezonu — wydarzenia „Inne” mają własny adres (#/inne/e/<id>) i styl F1 albo LMU.
export const seasonBase = (season) => (season?.series === 'inne' ? `#/inne/e/${season.id}` : seriesBase(season?.series));
export const seasonUnit = (season) => unit(seasonStyle(season));
export const seasonTeamHref = (season, id) => `${seasonBase(season)}/${seasonUnit(season).path}/${id}`;
export const seasonTeamListHref = (season) => `${seasonBase(season)}/${seasonUnit(season).listPath}`;

// ---------- formatowanie ----------

export function formatDate(iso, withTime = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('pl-PL', withTime
    ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
}

export function shortDate(iso) {
  if (!iso) return { day: '—', month: '' };
  const d = new Date(iso);
  return { day: d.getDate(), month: d.toLocaleString('pl-PL', { month: 'short' }).replace('.', '') };
}

// ---------- drobne komponenty ----------

export function Flag({ code, size = 20 }) {
  if (!code) return null;
  return html`<img class="flag" src=${`https://flagcdn.com/w40/${code.toLowerCase()}.png`} alt=${code} width=${size} height=${Math.round(size * 0.75)} loading="lazy" />`;
}

/** Nazwa zespołu taka, jaka obowiązywała w sezonie tego wyniku (logo + kolor). season = sezon zespołu (adres linku). */
// ---------- nick kierowcy: imię, nazwisko i nick w jednym polu bazy ----------
// W bazie jest jeden tekst. Format: „Imię Nazwisko (Nick)”, „Imię (Nick)”, „Imię Nazwisko” albo sam „Nick”.

const nickPart = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** „Jan Kowalski (JK)” -> { first: 'Jan', last: 'Kowalski', nick: 'JK' }; tekst bez nawiasu to sam nick. */
export function parseNick(value) {
  const v = String(value ?? '').trim();
  const m = /^(.+?)\s*\(([^()]+)\)$/.exec(v);
  if (!m) return { first: '', last: '', nick: v };
  const [first, ...rest] = m[1].trim().split(/\s+/);
  return { first, last: rest.join(' '), nick: m[2].trim() };
}

/** Imię i/lub nazwisko z nickiem -> nick w nawiasie; sam nick (albo samo imię i nazwisko) -> bez nawiasu. */
export function composeNick({ first, last, nick }) {
  const name = [first, last].map(nickPart).filter(Boolean).join(' ');
  const n = nickPart(nick);
  return name && n ? `${name} (${n})` : name || n;
}

/** Trzy pola: imię, nazwisko, nick — z podglądem, jak nazwa będzie wyglądać na stronie. onChange dostaje gotowy tekst. */
export function NickFields({ value = '', onChange, max = 0 }) {
  const [parts, setParts] = useState(() => parseNick(value));
  const set = (k) => (e) => {
    const next = { ...parts, [k]: e.target.value };
    setParts(next);
    onChange(composeNick(next));
  };
  const full = composeNick(parts);
  return html`<div class="nick-fields">
    <div class="nick-fields-row">
      <label><span>Imię</span><input value=${parts.first} placeholder="opcjonalnie" autocomplete="off" onInput=${set('first')} /></label>
      <label><span>Nazwisko</span><input value=${parts.last} placeholder="opcjonalnie" autocomplete="off" onInput=${set('last')} /></label>
      <label><span>Nick</span><input value=${parts.nick} placeholder="jak w grze" autocomplete="off" onInput=${set('nick')} /></label>
    </div>
    <small class=${max && full.length > max ? 'hint warn' : 'muted'}>Na stronie: <b>${full || '—'}</b>${max ? ` · ${full.length}/${max} znaków` : ''}</small>
  </div>`;
}

export function TeamTag({ team, link = true, base, season }) {
  if (!team) return html`<span class="muted">—</span>`;
  const inner = html`<i style=${{ background: team.color || '#888' }}></i>${team.logo_url ? html`<${TeamLogo} team=${team} size=${20} />` : null}<span>${team.name}</span>`;
  return link
    ? html`<a class="team-tag" href=${season ? seasonTeamHref(season, team.id) : teamHref(base === seriesBase('lmu') ? 'lmu' : 'f1', team.id)}>${inner}</a>`
    : html`<span class="team-tag">${inner}</span>`;
}

/** Logo na jasnym kafelku: ciemne loga (np. Cadillac, Aston Martin) są czytelne na ciemnej stronie. */
export function TeamLogo({ team, size = 48 }) {
  if (!team?.logo_url) {
    return html`<span class="team-logo team-logo-empty" style=${{ width: `${size}px`, height: `${size}px`, '--team': team?.color || '#888' }}></span>`;
  }
  const pad = Math.max(2, Math.round(size * 0.12));
  return html`<span class="team-logo" style=${{ width: `${size}px`, height: `${size}px`, padding: `${pad}px` }}><img src=${team.logo_url} alt="" loading="lazy" /></span>`;
}

/** Grafika bolidu; bez grafiki rysuje pas w barwach zespołu. */
export function TeamCar({ team, cls = '' }) {
  if (team?.car_url) return html`<img class=${`team-car ${cls}`} src=${team.car_url} alt=${`Bolid ${team.name}`} loading="lazy" />`;
  return html`<div class=${`team-car placeholder ${cls}`} style=${{ '--team': team?.color || '#888' }}><span>Brak zdjęcia auta</span></div>`;
}

export function DriverLink({ driver }) {
  if (!driver) return html`<span class="muted">?</span>`;
  return html`<a class="driver-link" href=${`#/kierowca/${driver.id}`}>
    <${Flag} code=${driver.country_code} size=${18} />
    ${driver.number != null && driver.number !== '' ? html`<span class="num">${driver.number}</span>` : null}
    <span>${driver.nick}</span>
  </a>`;
}

export function PosBadge({ pos, status }) {
  if (!pos) return html`<span class="pos pos-out">${status}</span>`;
  return html`<span class=${`pos ${pos <= 3 ? `pos-${pos}` : ''}`}>${pos}</span>`;
}

export function Loader() {
  return html`<div class="loader"><span></span>Ładowanie…</div>`;
}

export function ErrorBox({ error }) {
  return html`<div class="alert alert-error">Błąd: ${error?.message || String(error)}</div>`;
}

export function Empty({ children }) {
  return html`<div class="empty">${children}</div>`;
}

/** Sezon gotowy do pokazania: ma kalendarz i zespoły / samochody. Inaczej — „Trwają prace nad sezonem”. */
export const seasonReady = (b) => !!(b?.races?.length && b?.teams?.length);

/** Ogólny komunikat dla odwiedzających — bez wyliczania, czego jeszcze brakuje. */
export function SeasonWip({ compact = false }) {
  return html`<div class=${`season-wip ${compact ? 'compact' : ''}`}>
    <span class="season-wip-icon" aria-hidden="true">🛠️</span>
    <div><b>Trwają prace nad sezonem</b><div class="muted">Szczegóły zostaną ogłoszone wkrótce.</div></div>
  </div>`;
}

export function Tabs({ tabs, value, onChange }) {
  return html`<div class="tabs" role="tablist">
    ${tabs.map((t) => html`<button role="tab" aria-selected=${value === t.id} class=${value === t.id ? 'active' : ''} onClick=${() => onChange(t.id)}>${t.label}</button>`)}
  </div>`;
}

export function Countdown({ to }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const diff = Math.max(0, new Date(to).getTime() - now);
  const parts = [
    [Math.floor(diff / 86400000), 'dni'],
    [Math.floor((diff % 86400000) / 3600000), 'godz'],
    [Math.floor((diff % 3600000) / 60000), 'min'],
    [Math.floor((diff % 60000) / 1000), 'sek'],
  ];
  return html`<div class="countdown">
    ${parts.map(([v, l]) => html`<div><b>${String(v).padStart(2, '0')}</b><span>${l}</span></div>`)}
  </div>`;
}

// ---------- okna (np. głosowanie) ----------
// Okno wyświetla ModalHost na końcu strony (app.js) — nie chowa się pod nagłówkiem ani w kafelku z overflow.

let setModal = null;

export function ModalHost() {
  const [modal, set] = useState(null);
  useEffect(() => {
    setModal = set;
    const close = () => set(null); // przejście na inną stronę zamyka okno
    window.addEventListener('hashchange', close);
    return () => {
      setModal = null;
      window.removeEventListener('hashchange', close);
    };
  }, []);
  return modal;
}

export const showModal = (vnode) => setModal?.(vnode);
export const closeModal = () => setModal?.(null);

// ---------- powiadomienia ----------

const listeners = new Set();
export function toast(msg, kind = 'ok') {
  listeners.forEach((fn) => fn({ msg, kind, id: Math.random() }));
}

export function Toasts() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const fn = (t) => {
      setItems((xs) => [...xs, t]);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== t.id)), 3500);
    };
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  return html`<div class="toasts">${items.map((t) => html`<div class=${`toast toast-${t.kind}`}>${t.msg}</div>`)}</div>`;
}

/** Opakowanie akcji zapisu: komunikat sukcesu / błędu. */
export async function attempt(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r ?? true;
  } catch (e) {
    toast(e.message || String(e), 'error');
    return false;
  }
}

// ---------- skład: kierowca etatowy / rezerwa ----------

/**
 * Aktualny status kierowcy w sezonie (skład startowy + zmiany), nie na podstawie wyników.
 * Wyniki zawsze zostają przy zespole, dla którego zostały zdobyte.
 */
export function driverSeat(b, driverId) {
  const seat = bundleLineup(b).get(driverId); // skład po wszystkich zmianach w sezonie
  if (seat?.team_id) return { reserve: false, team: b.teamById.get(seat.team_id) };
  return { reserve: true, team: null };
}

/** Rola kierowcy względem zespołu: obecny skład, były kierowca (po zmianie w składzie) albo zastępstwo. */
export function roleInTeam(b, driverId, teamId) {
  const seat = driverSeat(b, driverId);
  if (!seat.reserve && seat.team?.id === teamId) return 'current';
  const change = b.rosterChanges?.find((c) => c.team_id === teamId && c.driver_out_id === driverId);
  if (change) return 'former';
  if (!seat.reserve) return 'moved';
  return 'sub';
}

export const ROLE_LABEL = { former: 'Były kierowca', sub: 'Zastępstwo', moved: 'Przeszedł do innego zespołu' };

/** Komórka "Zespół" w klasyfikacji: obecny zespół albo Rezerwa + zespoły, dla których jechał. */
export function SeatCell({ b, driverId, teamIds = [] }) {
  const seat = driverSeat(b, driverId);
  if (!seat.reserve) return html`<${TeamTag} team=${seat.team} season=${b.season} />`;
  const drove = teamIds.map((id) => b.teamById.get(id)).filter(Boolean);
  return html`<span class="seat-reserve">
    <span class="badge badge-reserve">Rezerwa</span>
    ${drove.length ? html`<span class="seat-drove" title="Punkty zdobywał dla tych zespołów">${drove.map((t) => html`<a href=${seasonTeamHref(b.season, t.id)} class="seat-team"><i style=${{ background: t.color || '#888' }}></i>${t.name}</a>`)}</span>` : null}
  </span>`;
}

// ---------- tory: nitka toru i film z przejazdu ----------

/** ID filmu z linku YouTube (watch?v=, youtu.be/, /shorts/, /embed/, /live/) albo null. */
export function youtubeId(url) {
  if (!url) return null;
  const m = String(url).trim().match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// ---------- transmisje i czas trwania wydarzeń ----------

/** Domyślny czas trwania wyścigu ligowego (gdy w kalendarzu nie podano), w minutach. */
export const DEFAULT_RACE_MINUTES = 120;

/** Czas trwania w minutach jako tekst: „2 h”, „1 h 30 min”, „45 min”. */
export function formatMinutes(min) {
  const t = Math.round(Number(min) || 0);
  if (!t) return '';
  const h = Math.floor(t / 60);
  const m = t % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}

/** Długość endurance (zapis w godzinach, np. 2.5) jako tekst: „2 h 30 min”. */
export const formatHours = (h) => formatMinutes((Number(h) || 0) * 60);

/**
 * Stan wydarzenia wg startu i czasu trwania: 'unscheduled' | 'upcoming' | 'live' | 'over'.
 * before = ile minut przed startem wydarzenie już „trwa” (lobby i transmisja ruszają wcześniej niż jazda).
 * 'over' = czas minął, wydarzenie nie jest już „trwające” — ale wyniki i tak zatwierdza admin.
 */
export function timeState(startIso, minutes, now = Date.now(), before = 0) {
  if (!startIso) return 'unscheduled';
  const start = new Date(startIso).getTime();
  if (now < start - (Number(before) || 0) * 60000) return 'upcoming';
  return now < start + (Number(minutes) || DEFAULT_RACE_MINUTES) * 60000 ? 'live' : 'over';
}

// ile minut przed startem wyścigi sezonu już „trwają” (Ustawienia sezonu) — zapisywane przy wczytaniu sezonu
const liveBefore = new Map();
export const liveBeforeOf = (seasonId) => liveBefore.get(seasonId) || 0;

/** Stan wyścigu ligi / wydarzenia „Inne”: 'done' po zatwierdzeniu, inaczej jak timeState (z wyprzedzeniem z ustawień sezonu). */
export const raceTimeState = (race, now) => (race.status === 'completed' ? 'done'
  : timeState(race.race_date, race.duration_minutes, now, liveBeforeOf(race.season_id)));

/** Event Endurance: „trwa” od wyprzedzenia przed startem do końca wyścigu plus dodatkowy czas (treningi, kwalifikacje, ceremonia). */
export const enduranceMinutes = (ev) => (Number(ev.duration_hours) || 2) * 60 + (Number(ev.extra_minutes) || 0);
export const enduranceTimeState = (ev, now) => timeState(ev.start_at, enduranceMinutes(ev), now, ev.live_before_minutes);

/** Okno „trwa” do pokazania w panelu: „18:30 – 21:00”. */
export function liveWindowText(startIso, minutes, before = 0) {
  if (!startIso) return '';
  const t = (ms) => new Date(ms).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
  const start = new Date(startIso).getTime();
  return `${t(start - (Number(before) || 0) * 60000)} – ${t(start + (Number(minutes) || DEFAULT_RACE_MINUTES) * 60000)}`;
}

// platformy: [pole, nazwa, klasa CSS]
export const STREAMS = [
  ['youtube_url', 'YouTube', 'yt'],
  ['twitch_url', 'Twitch', 'tw'],
  ['tiktok_url', 'TikTok', 'tt'],
  ['discord_url', 'Discord', 'dc'],
  ['other_url', 'Transmisja', 'ot'],
];

/** Pojedynczy link do transmisji (np. eventu Endurance) przypisany do platformy wg adresu. */
export function streamsFromUrl(url) {
  if (!url) return {};
  const u = String(url).toLowerCase();
  const key = /youtu\.?be/.test(u) ? 'youtube_url' : u.includes('twitch.tv') ? 'twitch_url' : u.includes('tiktok.com') ? 'tiktok_url' : 'other_url';
  return { [key]: url };
}

/** Główny link „Oglądaj”: YouTube, potem Twitch, TikTok albo inny. */
export const watchUrl = (links) => (links ? links.youtube_url || links.twitch_url || links.tiktok_url || links.other_url || null : null);

/**
 * Przyciski transmisji (YouTube / Twitch / TikTok) i dołączenia (Discord); links = obiekt z polami *_url.
 * main = pierwsza transmisja jako większy przycisk w barwach platformy (trwające wydarzenia).
 */
export function StreamLinks({ links, main = false }) {
  const list = links ? STREAMS.filter(([key]) => links[key]) : [];
  if (!list.length) return null;
  const mainKey = main ? list.find(([key]) => key !== 'discord_url')?.[0] : null;
  return html`<div class="stream-links">
    ${list.map(([key, label, cls]) => html`<a class=${`stream-btn stream-${cls} ${key === mainKey ? 'stream-main' : ''}`} href=${links[key]} target="_blank" rel="noopener">
      ${key === 'discord_url' ? '💬' : '▶'} ${label}</a>`)}
  </div>`;
}

export function LiveBadge() {
  return html`<span class="live-badge"><i></i>Trwa teraz</span>`;
}

/** Film ładowany dopiero po kliknięciu — strona nie pobiera odtwarzacza YouTube bez potrzeby. */
export function VideoEmbed({ url, title }) {
  const id = youtubeId(url);
  const [play, setPlay] = useState(false);
  if (!id) return null;
  if (play) {
    return html`<div class="video-frame"><iframe src=${`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`}
      title=${title || 'Przejazd toru'} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`;
  }
  return html`<button class="video-frame video-thumb" onClick=${() => setPlay(true)} aria-label=${`Odtwórz: ${title || 'przejazd toru'}`}>
    <img src=${`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} alt="" loading="lazy" />
    <span class="video-play">▶</span>
    <span class="video-caption">${title || 'Przejazd toru'}</span>
  </button>`;
}

// ---------- powiększanie zdjęć ----------

/**
 * Zdjęcie z powiększeniem: kliknięcie otwiera je w całości na przyciemnionym tle.
 * Zamyka się przyciskiem ✕, kliknięciem poza zdjęciem albo klawiszem Esc.
 */
export function ZoomImage({ src, alt = '', imgClass = '', loading = 'lazy' }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; // strona pod spodem się nie przewija
    window.addEventListener('keydown', onKey);
    document.querySelector('.lightbox-close')?.focus();
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open]);
  return html`<button type="button" class="zoom-thumb" title="Powiększ zdjęcie" aria-label="Powiększ zdjęcie" onClick=${() => setOpen(true)}>
      <img class=${imgClass} src=${src} alt=${alt} loading=${loading} />
    </button>
    ${open ? html`<div class="lightbox" role="dialog" aria-modal="true" aria-label="Powiększone zdjęcie" onClick=${() => setOpen(false)}>
      <button type="button" class="lightbox-close" title="Zamknij (Esc)" aria-label="Zamknij" onClick=${() => setOpen(false)}>✕</button>
      <img src=${src} alt=${alt} onClick=${(e) => e.stopPropagation()} />
    </div>` : null}`;
}
