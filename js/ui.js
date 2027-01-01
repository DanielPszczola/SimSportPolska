// Wspólne komponenty i hooki.
import { html, useState, useEffect, useLayoutEffect, useCallback, useRef } from '../vendor/preact-htm.js';
import { db } from './db.js';
import { bundleLineup } from './lineup.js';
import { isSprint, sessionOrder, seasonStyle, registerClasses, isSingleEvent } from './scoring.js';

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
  if (season) rememberLiveBefore(season);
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
    settings: raw.settings || {}, // przełączniki całej strony — patrz siteOn
    // rezerwa jest na stronie dopiero, gdy baza zna pulę „Pozostali” — wcześniej nie byłoby jak kogoś z niej ukryć
    showReserve: db.mode === 'demo' || (raw.entries || []).some((e) => 'is_other' in e),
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

/** Nazwa wyścigu dla odwiedzających: w pojedynczym wydarzeniu jest tylko jeden, więc bez numeru rundy. */
export const raceLabel = (season, race) => (isSingleEvent(season) ? (isSprint(race) ? 'Sprint' : 'Wyścig') : sessionLabel(race));

/** Bieżący sezon danej serii (np. na stronie głównej) — jednym zapytaniem. */
export function loadCurrentBundle(series) {
  return cached(`current:${series}`, async () => {
    const raw = await db.seasonBundle?.(null, series);
    if (raw) return raw.seasons?.length ? makeBundle(raw) : null;
    const season = pickSeason(await listSeasons(series), series);
    return season ? loadSeasonBundle(season.id) : null;
  });
}

/** Przełącznik z Zarządzanie → Ustawienia strony (nieustawiony = włączony). Przychodzi razem z sezonem, więc bez osobnego zapytania. */
export const siteOn = (bundle, id) => bundle?.settings[id] !== false;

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
/** Nazwa zakładki z zespołami / autami, ich kierowcami i rezerwą — wspólna dla lig i wydarzeń (w lidze LMU nie ma zespołów). */
export const LINEUPS = 'Składy';
export const teamHref = (series, id) => `${seriesBase(series)}/${unit(series).path}/${id}`;
export const teamListHref = (series) => `${seriesBase(series)}/${unit(series).listPath}`;

// Adresy i nazewnictwo wg sezonu — wydarzenia „Inne” mają własny adres (#/inne/e/<id>) i styl F1 albo LMU.
export const seasonBase = (season) => (season?.series === 'inne' ? `#/inne/e/${season.id}` : seriesBase(season?.series));
export const seasonUnit = (season) => unit(seasonStyle(season));
/** Profil zespołu / auta; pojedyncze wydarzenie ma jednorazowe składy i profili nie ma — wtedy null (nazwa bez linku). */
export const seasonTeamHref = (season, id) => (isSingleEvent(season) ? null : `${seasonBase(season)}/${seasonUnit(season).path}/${id}`);
export const seasonTeamListHref = (season) => `${seasonBase(season)}/${seasonUnit(season).listPath}`;

// ---------- formatowanie ----------

export function formatDate(iso, withTime = true) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('pl-PL', withTime
    ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Pełny termin: „środa, 30 grudnia 2026 · 19:00”. */
export function longDate(iso) {
  if (!iso) return 'Termin do ustalenia';
  const d = new Date(iso);
  const day = d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return `${day} · ${d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}`;
}

/** Liczba z odmianą: plural(3, 'wyścig', 'wyścigi', 'wyścigów') -> „3 wyścigi”. */
export const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;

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
  const href = !link ? null : season ? seasonTeamHref(season, team.id) : teamHref(base === seriesBase('lmu') ? 'lmu' : 'f1', team.id);
  return href
    ? html`<a class="team-tag" href=${href}>${inner}</a>`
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

// Schowek ze zdjęciami aut (Cache Storage tej przeglądarki). Gdy zdjęcie auta wyświetli się gdziekolwiek na stronie, jego kopia trafia
// do schowka, a pasek strony głównej puszcza tylko auta, które w nim są. Dzięki temu animacja niczego nie pobiera.
const CAR_BOX = 'ssp-auta';
const keptCars = new Set(); // odłożone w czasie tej wizyty
/** onLoad zdjęcia auta: odłóż kopię (zdjęcie właśnie się wczytało, więc bierzemy je z pamięci podręcznej przeglądarki). */
export async function keepCar(e) {
  const url = e.currentTarget.src;
  if (url.startsWith('data:') || keptCars.has(url)) return;
  keptCars.add(url);
  try {
    const box = await caches.open(CAR_BOX);
    const res = await fetch(url, { cache: 'force-cache' });
    if (res.ok) await box.put(url, res);
  } catch { /* przeglądarka nie daje schowka (np. tryb prywatny) — pasek będzie bez aut */ }
}
/**
 * Adresy zdjęć aut z podanych zespołów, które są w schowku. Kopie pozostałych aut zostają (nowy sezon często dostaje te same zdjęcia,
 * a zespoły bywają dodane do niego później); trzymamy 60 ostatnio obejrzanych.
 */
export async function localCars(teams) {
  try {
    const box = await caches.open(CAR_BOX);
    const have = (await box.keys()).map((r) => r.url); // od najdawniej odłożonych
    await Promise.all(have.splice(0, have.length - 60).map((url) => box.delete(url)));
    const wanted = new Set(teams.filter((t) => t.car_url).map((t) => new URL(t.car_url, location.href).href));
    return have.filter((url) => wanted.has(url));
  } catch { return []; }
}
/** Zdjęcie auta ze schowka (plik). */
export const localCar = async (url) => (await (await caches.open(CAR_BOX)).match(url)).blob();

/** Grafika bolidu; bez grafiki rysuje pas w barwach zespołu. */
export function TeamCar({ team, cls = '' }) {
  if (team?.car_url) return html`<img class=${`team-car ${cls}`} src=${team.car_url} alt=${`Bolid ${team.name}`} loading="lazy" onLoad=${keepCar} />`;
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
export function SeasonWip({ compact = false, season }) {
  return html`<div class=${`season-wip ${compact ? 'compact' : ''}`}>
    <span class="season-wip-icon" aria-hidden="true">🛠️</span>
    <div><b>Trwają prace nad ${season?.series === 'inne' ? 'wydarzeniem' : 'sezonem'}</b><div class="muted">Szczegóły zostaną ogłoszone wkrótce.</div></div>
  </div>`;
}

export function Tabs({ tabs, value, onChange }) {
  return html`<div class="tabs" role="tablist">
    ${tabs.map((t) => html`<button role="tab" aria-selected=${value === t.id} class=${value === t.id ? 'active' : ''} onClick=${() => onChange(t.id)}>${t.label}</button>`)}
  </div>`;
}

/** Lista rozwijana na rzeczy mniej ważne (historia, zakończone wydarzenia) — domyślnie zwinięta (open = od razu rozwinięta). */
export function Fold({ label, count, cls = '', open = false, children }) {
  return html`<details class=${`fold ${cls}`} open=${open}>
    <summary><span>${label}</span>${count != null ? html` <span class="fold-count">${count}</span>` : null}</summary>
    <div class="fold-body">${children}</div>
  </details>`;
}

/** Bieżący czas, odświeżany co podany okres — stan wydarzenia (przed startem / trwa / po) zmienia się bez przeładowania strony. */
export function useNow(ms = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function Countdown({ to }) {
  const now = useNow(1000);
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

/** Okno do showModal: zamyka je ✕, klik obok i Esc, a strona pod spodem się nie przewija. head = nagłówek obok ✕ (nie przewija się z treścią). */
export function Modal({ label, cls = '', head, children }) {
  const box = useRef(null);
  const pressed = useRef(null); // zaznaczanie tekstu skończone poza oknem to nie klik obok
  useEffect(() => {
    const opener = document.activeElement;
    const { style } = document.body;
    const before = [style.overflow, style.paddingRight];
    style.paddingRight = `${innerWidth - document.documentElement.clientWidth}px`; // miejsce po pasku przewijania, żeby strona nie drgnęła
    style.overflow = 'hidden';
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.lightbox')) closeModal(); }; // najpierw zamyka się powiększone zdjęcie
    window.addEventListener('keydown', onKey);
    box.current.focus();
    topWindow = box.current;
    playOnly(null);
    return () => {
      topWindow = null;
      playNext();
      window.removeEventListener('keydown', onKey);
      [style.overflow, style.paddingRight] = before;
      opener?.focus({ preventScroll: true });
    };
  }, []);
  return html`<div class="modal-backdrop modal-top" onPointerDown=${(e) => { pressed.current = e.target; }}
    onClick=${(e) => e.target === e.currentTarget && pressed.current === e.currentTarget && closeModal()}>
    <div class=${`modal ${cls}`} role="dialog" aria-modal="true" aria-label=${label} tabindex="-1" ref=${box}>
      <header class="modal-head">${head}<button type="button" class="modal-close" title="Zamknij (Esc)" aria-label="Zamknij" onClick=${closeModal}>✕</button></header>
      <div class="modal-body">${children}</div>
    </div>
  </div>`;
}

/** Okno z resztą listy, której początek jest na stronie (ogłoszenia, wydarzenia): te same elementy w najwyżej trzech kolumnach. */
export const showRest = (title, items, render) => showModal(html`<${Modal} label=${title} cls=${`rest-window cols-${Math.min(items.length, 3)}`} head=${html`<h2>${title}</h2>`}>
  <${Columns} items=${items} render=${render} />
<//>`);

/** Tyle kolumn, ile się mieści: każdy element jest tak wysoki jak jego treść, a kolejność idzie rzędami. */
function Columns({ items, render }) {
  const box = useRef(null);
  const [cols, setCols] = useState(0);
  useLayoutEffect(() => {
    const seen = new ResizeObserver(([e]) => setCols(Math.min(items.length, Math.max(1, Math.floor(e.contentRect.width / 400)))));
    seen.observe(box.current);
    return () => seen.disconnect();
  }, []);
  return html`<div class="rest-columns" ref=${box}>${Array.from({ length: cols }, (_, col) => html`<div key=${col}>${items.filter((it, i) => i % cols === col).map(render)}</div>`)}</div>`;
}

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
 * Bez zespołu i bez rezerwy = pula „Pozostali”: na stronie nie ma żadnego oznaczenia.
 */
export function driverSeat(b, driverId) {
  const seat = bundleLineup(b.full ?? b).get(driverId); // skład po wszystkich zmianach w sezonie (we wszystkich klasach)
  if (seat?.team_id) return { reserve: false, team: b.teamById.get(seat.team_id) };
  return { reserve: !seat?.other, team: null };
}

/** Rola kierowcy względem zespołu: obecny skład, były kierowca (po zmianie w składzie) albo zastępstwo. */
export function roleInTeam(b, driverId, teamId) {
  const seat = driverSeat(b, driverId);
  if (seat.team?.id === teamId) return 'current';
  const change = b.rosterChanges?.find((c) => c.team_id === teamId && c.driver_out_id === driverId);
  if (change) return 'former';
  if (seat.team) return 'moved';
  return 'sub';
}

export const ROLE_LABEL = { former: 'Były kierowca', sub: 'Zastępstwo', moved: 'Zmienił zespół' };

/** Komórka "Zespół" w klasyfikacji: obecny zespół albo Rezerwa + zespoły, dla których jechał. */
export function SeatCell({ b, driverId, teamIds = [] }) {
  const seat = driverSeat(b, driverId);
  if (seat.team) return html`<${TeamTag} team=${seat.team} season=${b.season} />`;
  const drove = teamIds.map((id) => b.teamById.get(id)).filter(Boolean);
  return html`<span class="seat-reserve">
    ${seat.reserve ? html`<span class="badge badge-reserve">Rezerwa</span>` : drove.length ? null : html`<span class="muted">—</span>`}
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
export const youtubeThumb = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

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
export const rememberLiveBefore = (season) => liveBefore.set(season.id, Number(season.live_before_minutes) || 0);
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
    <img src=${youtubeThumb(id)} alt="" loading="lazy" />
    <span class="video-play">▶</span>
    <span class="video-caption">${title || 'Przejazd toru'}</span>
  </button>`;
}

// ---------- film, który sam się odtwarza (ogłoszenia) ----------

const YT = 'https://www.youtube-nocookie.com';
// gra najwyżej jeden film naraz (wymagają tego też zasady YouTube): bieżący, a gdy zniknie z ekranu — następny widoczny
const autoVideos = new Map(); // ramka filmu -> film
let playingVideo = null;
let topWindow = null; // otwarte okno (Modal): grają tylko filmy w nim, a te ze strony pod spodem czekają na jego zamknięcie
function playOnly(video) {
  if (playingVideo !== video) playingVideo?.pause();
  playingVideo = video || null;
  video?.play();
}
/** Wyłączone animacje w systemie albo oszczędzanie danych — wtedy film czeka na kliknięcie. */
const noAutoplay = () => matchMedia('(prefers-reduced-motion: reduce)').matches || !!navigator.connection?.saveData;
const playNext = () => {
  if (!playingVideo && !noAutoplay()) playOnly([...autoVideos].find(([el, v]) => v.visible && (!topWindow || topWindow.contains(el)))?.[1]);
};
// jeden obserwator dla wszystkich filmów: zmiany z tej samej chwili przychodzą razem, więc zawsze rusza pierwszy z góry
const videoWatcher = new IntersectionObserver((list) => {
  for (const e of list) autoVideos.get(e.target)?.moved(e);
  playNext();
}, { threshold: [0, .5] });

/**
 * Film z YouTube, który sam rusza, gdy widać go na ekranie, a po przewinięciu strony dalej się zatrzymuje.
 * Na stronie gra bez dźwięku (z dźwiękiem przeglądarki blokują automatyczne odtwarzanie). Kliknięcie otwiera go
 * w dużym oknie z dźwiękiem, od tego samego miejsca; okno zamyka się tak jak przy zdjęciach.
 * auto = false: sama miniatura, film rusza dopiero po kliknięciu.
 */
export function AutoVideo({ url, title = 'Film', auto = true }) {
  const id = youtubeId(url);
  const box = useRef(null);
  const video = useRef(null);
  const [start, setStart] = useState(null); // null = miniatura, 'auto' = ruszył sam (bez dźwięku), 'click' = włączony kliknięciem
  const [stopped, setStopped] = useState(false);
  const [big, setBig] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const player = () => el.querySelector('iframe[data-ready]')?.contentWindow; // dopiero po wczytaniu przyjmuje polecenia
    const send = (func) => player()?.postMessage(JSON.stringify({ event: 'command', func, args: [] }), YT);
    const quiet = () => !auto || noAutoplay();
    // sprawdza od nowa, czy film widać — odpowiedź przychodzi do moved()
    const watch = () => { videoWatcher.unobserve(el); if (auto) videoWatcher.observe(el); };
    let width = innerWidth;
    let onScreen = false; // widać choć kawałek
    let first = true; // pierwszy start po wczytaniu to autoodtwarzanie, a nie czyjeś kliknięcie
    let sound = null; // true / false = czekamy, aż odtwarzacz włączy / wyłączy dźwięk; potem głośność należy do widza
    const setSound = (on) => { sound = on; send(on ? 'unMute' : 'mute'); };
    const v = {
      visible: false, // widać co najmniej połowę — tylko wtedy rusza sam
      stopped: false, // zatrzymany ręcznie — po powrocie na ekran sam nie rusza
      big: false, // otwarty w dużym oknie
      opened: 0, // kiedy otwarty (performance.now)
      stop: (yes) => { v.stopped = yes; setStopped(yes); },
      pause: () => send('pauseVideo'),
      play: () => { setStart((x) => x || 'auto'); if (!v.stopped) send('playVideo'); },
      open: () => {
        v.big = true;
        v.opened = performance.now();
        setBig(true);
        v.stop(false);
        setStart((x) => x || 'click');
        setSound(true);
        playOnly(v);
      },
      close: () => {
        v.big = false;
        setBig(false);
        setSound(false);
        if (quiet()) { v.stop(true); playOnly(null); }
        // po kliknięciu w odtwarzacz klawisze (np. spacja) trafiałyby dalej do niego zamiast do strony
        if (el.contains(document.activeElement)) document.activeElement.blur();
        watch();
      },
      moved: ({ intersectionRatio: ratio, isIntersecting }) => {
        const resized = width !== innerWidth;
        width = innerWidth;
        if (v.big) return;
        // obrót telefonu przestawia stronę pod filmem — to nie przewinięcie, więc film gra dalej
        if (resized && v.visible && ratio < .5) return;
        v.visible = ratio >= .5;
        onScreen = isIntersecting;
        if (!v.visible && playingVideo === v) playOnly(null);
      },
    };
    video.current = v;
    // stan odtwarzacza: 1 = gra, 2 = zatrzymany
    const onMessage = (e) => {
      if (!e.source || e.source !== player()) return;
      let info;
      try { info = JSON.parse(e.data).info || {}; } catch { return; }
      if (sound !== null && typeof info.muted === 'boolean') {
        if (info.muted === sound) setSound(sound); // polecenie przepadło (kliknięty, zanim się wczytał) — jeszcze raz
        else sound = null;
      }
      if (info.playerState === 1) {
        if (playingVideo !== v && (first || !onScreen)) v.pause(); // wczytał się, gdy strona była już przewinięta dalej
        else {
          v.stop(false);
          if (playingVideo !== v) playOnly(v); // ktoś włączył ten film — poprzedni się zatrzymuje
        }
        first = false;
      } else if (info.playerState === 2 && playingVideo === v) v.stop(true);
    };
    window.addEventListener('message', onMessage);
    autoVideos.set(el, v);
    watch();
    return () => {
      window.removeEventListener('message', onMessage);
      videoWatcher.unobserve(el);
      autoVideos.delete(el);
      if (playingVideo === v) { playingVideo = null; playNext(); }
    };
  }, [id]);
  useLightbox(big, () => video.current.close());

  if (!id) return null;
  const params = new URLSearchParams({ autoplay: 1, mute: start === 'auto' ? 1 : 0, loop: 1, playlist: id, playsinline: 1, rel: 0, enablejsapi: 1, origin: location.origin });
  const idle = !start || (stopped && !big); // widać miniaturę z ▶
  // Duże okno to ta sama ramka na całej stronie: odtwarzacz przeniesiony w inne miejsce wczytywałby się od nowa.
  // Klik w przycisk otwierający też tu dociera, dlatego zamyka tylko klik w samo tło, i nie od razu (drugi klik z dwukliku).
  return html`<div class=${`video-frame video-auto ${/\/shorts\//.test(url) ? 'video-tall' : ''}`} ref=${box}>
    <img src=${youtubeThumb(id)} alt="" loading="lazy" />
    <div class=${big ? 'lightbox' : idle ? 'video-idle' : null} role=${big ? 'dialog' : null} aria-modal=${big ? 'true' : null} aria-label=${big ? title : null}
      onClick=${(e) => { if (big && e.target === e.currentTarget && performance.now() - video.current.opened > 500) video.current.close(); }}>
      ${start ? html`<iframe src=${`${YT}/embed/${id}?${params}`} title=${title} allow="autoplay; encrypted-media; fullscreen" allowfullscreen tabindex=${big ? null : -1}
        onLoad=${(e) => { e.target.dataset.ready = 1; e.target.contentWindow.postMessage('{"event":"listening"}', YT); }}></iframe>` : null}
      ${big ? html`<${LightboxClose} onClick=${() => video.current.close()} />`
        : html`<button type="button" class="video-open" title="Obejrzyj w dużym oknie z dźwiękiem" aria-label=${`Obejrzyj w dużym oknie z dźwiękiem: ${title}`}
          onClick=${() => video.current.open()}>${idle ? html`<span class="video-play">▶</span>` : null}</button>`}
    </div>
  </div>`;
}

// ---------- duże okno na przyciemnionym tle (zdjęcia i filmy) ----------

/** Otwarte okno: strona pod spodem się nie przewija, Esc zamyka, a przycisk ✕ jest od razu wybrany. */
function useLightbox(open, close) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    document.querySelector('.lightbox-close')?.focus();
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open]);
}

function LightboxClose({ onClick }) {
  return html`<button type="button" class="lightbox-close" title="Zamknij (Esc)" aria-label="Zamknij" onClick=${onClick}>✕</button>`;
}

/**
 * Zdjęcie z powiększeniem: kliknięcie otwiera je w całości na przyciemnionym tle.
 * Zamyka się przyciskiem ✕, kliknięciem poza zdjęciem albo klawiszem Esc.
 */
export function ZoomImage({ src, alt = '', imgClass = '', loading = 'lazy' }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  useLightbox(open, close);
  // ramka zdjęcia bywa większa niż samo zdjęcie (object-fit: contain), a klik w jej puste miejsce to już klik obok
  const onImage = (e) => {
    const { naturalWidth: w, naturalHeight: h, clientWidth, clientHeight } = e.target;
    const half = Math.min(clientWidth / w, clientHeight / h) / 2;
    if (Math.abs(e.offsetX - clientWidth / 2) <= w * half && Math.abs(e.offsetY - clientHeight / 2) <= h * half) e.stopPropagation();
  };
  return html`<button type="button" class="zoom-thumb" title="Powiększ zdjęcie" aria-label="Powiększ zdjęcie" onClick=${() => setOpen(true)}>
      <img class=${imgClass} src=${src} alt=${alt} loading=${loading} />
    </button>
    ${open ? html`<div class="lightbox" role="dialog" aria-modal="true" aria-label="Powiększone zdjęcie" onClick=${close}>
      <${LightboxClose} onClick=${close} />
      <img src=${src} alt=${alt} onClick=${onImage} />
    </div>` : null}`;
}
