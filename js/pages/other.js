import { useEffect, useRef } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import {
  html, useAsync, useNow, cached, Loader, ErrorBox, Empty, Countdown, Flag, Fold, formatDate, longDate, plural, raceLabel, raceTimeState, rememberLiveBefore, seasonBase, seasonTeamListHref, seasonUnit, STREAMS, StreamLinks, LiveBadge,
} from '../ui.js';
import { registerClasses, isSingleEvent, isSprint, sessionOrder } from '../scoring.js';
import { RaceConditions } from '../race-conditions.js';
import { SectionHead } from './section.js';
import { LeagueSection } from './league.js';
import { EventClasses, EventState, EventTrack, eventDescription, eventFormatLabel, eventStatus, sessionName } from './event.js';

// Inne: wydarzenia spoza lig F1 i LMU.
//  - Wydarzenia: serie kilku wyścigów i pojedyncze wydarzenia (własne klasy aut, składy) — silnik ligi,
//  - Transmisje: zapowiedzi transmisji, np. open lobby (bez wyników; w bazie i adresach nazwa „lobby”).
// Adresy: #/inne (lista wydarzeń), #/inne/e/<wydarzenie>/<podstrona>, #/inne/lobby[/<lobby>]

const TOPNAV = [['wydarzenia', 'Serie i wydarzenia', '#/inne'], ['lobby', 'Transmisje', '#/inne/lobby']];

export function OtherTopNav({ active }) {
  return html`<nav class="wrap topnav">
    ${TOPNAV.map(([id, label, href]) => html`<a href=${href} class=${active === id ? 'active' : ''}>${label}</a>`)}
  </nav>`;
}

// ---------- wydarzenia i serie ----------

/** Wydarzenia „Inne” z kalendarzem (jedno zapytanie o wyścigi wszystkich wydarzeń). Bez aktualizacji bazy — pusta lista. */
export const loadEvents = () => cached('inne-events', async () => {
  const seasons = await db.list('seasons', { eq: { series: 'inne' }, order: ['created_at', false] }).catch(() => []);
  if (!seasons.length) return [];
  const ids = seasons.map((x) => x.id);
  const [races, teams, tracks] = await Promise.all([
    db.list('races', { in: { season_id: ids } }),
    db.list('teams', { in: { season_id: ids } }),
    db.list('tracks'),
  ]);
  const trackById = new Map(tracks.map((t) => [t.id, t]));
  return seasons.map((season) => {
    registerClasses(season.class_defs);
    rememberLiveBefore(season);
    const sessions = races.filter((r) => r.season_id === season.id).sort(sessionOrder);
    return { season, sessions, main: sessions.filter((r) => !isSprint(r)), teams: teams.filter((t) => t.season_id === season.id).length, trackById };
  });
});

/** Wydarzenia z kalendarzem i zespołami, które jeszcze trwają (strona główna: nadchodzące wydarzenia i karty serii). */
export const activeEvents = (events) => events.filter((e) => e.main.length && e.teams && e.sessions.some((r) => r.status !== 'completed'));

// tyle dni po ostatnim wyścigu wydarzenie zostaje na wierzchu (żeby każdy zdążył sprawdzić wyniki), potem trafia do listy rozwijanej
const RECENT_DAYS = 14;

function EventsList({ events }) {
  const now = useNow();
  const list = events.map((e) => ({ ...e, ...eventStatus(e.sessions, now) }));
  const at = (e) => (e.race?.race_date ? new Date(e.race.race_date).getTime() : null);
  const isPast = (e) => e.state === 'finished' || e.state === 'over';
  // na wierzchu: trwające, potem od najbliższego terminu, na końcu bez terminu
  const order = (e) => (e.state === 'live' ? -Infinity : at(e) ?? Infinity);
  const active = list.filter((e) => !isPast(e)).sort((x, y) => (order(x) === order(y) ? 0 : order(x) - order(y)));
  const ended = (e) => at(e) ?? new Date(e.season.created_at).getTime();
  const past = list.filter(isPast).sort((x, y) => ended(y) - ended(x));
  const isRecent = (e) => now - ended(e) < RECENT_DAYS * 86400000;
  const recent = past.filter(isRecent);
  const old = past.filter((e) => !isRecent(e));

  return html`
    ${active.length ? html`<div class="event-list">${active.map((e) => html`<${EventFeature} key=${e.season.id} e=${e} now=${now} />`)}</div>`
      : html`<${Empty}>Brak zaplanowanych wydarzeń. Zajrzyj do zakładki <a href="#/inne/lobby">Transmisje</a>.<//>`}
    ${recent.length ? html`<h3>Ostatnio zakończone</h3>
      <div class="event-grid">${recent.map((e) => html`<${EventCard} key=${e.season.id} e=${e} />`)}</div>` : null}
    ${old.length ? html`<${Fold} cls="event-old" label="Zakończone wydarzenia" count=${old.length}>
      <div class="event-rows">${old.map((e) => html`<${EventRow} key=${e.season.id} e=${e} />`)}</div>
    <//>` : null}
  `;
}

/** Nadchodzące albo trwające wydarzenie: duża karta z terminem, torem, odliczaniem i (w serii) rozpiską rund. */
function EventFeature({ e, now }) {
  const { season, sessions, main, teams, trackById, state, race } = e;
  const single = isSingleEvent(season);
  const base = seasonBase(season);
  const u = seasonUnit(season);
  const track = race ? trackById.get(race.track_id) : null;
  const about = eventDescription(season, main[0]);
  // pojedyncze wydarzenie ze sprintem: oba terminy; seria: trwająca albo najbliższa runda (reszta w rozpisce)
  const dates = !race ? [] : single ? sessions : [race];
  // jeden termin podpisu nie potrzebuje
  const dateLabel = (r) => (single ? (sessions.length > 1 ? sessionName(r) : null) : `${state === 'live' ? 'Trwa' : 'Najbliższy wyścig'}: ${raceLabel(season, r)}`);

  return html`<article class=${`event-feature event-${state} ${track?.layout_url ? '' : 'no-map'}`}>
    <div class="event-main">
      <div class="event-card-top">
        <span class="event-format">${eventFormatLabel(season, main.length)}</span>
        <${EventState} state=${state === 'upcoming' && !teams ? 'wip' : state} />
        <${EventClasses} season=${season} />
      </div>
      <h3><a href=${base}>${season.name}</a></h3>
      ${about ? html`<p class="event-desc">${about}</p>` : null}
      ${race ? html`<div class="event-keys">
        ${dates.map((r) => html`<div class="event-day">${dateLabel(r) ? html`<span class="field-label">${dateLabel(r)}</span>` : null}<b>${longDate(r.race_date)}</b></div>`)}
        <${EventTrack} track=${track} race=${single ? main[0] : race} sprint=${single ? sessions.find(isSprint) : null} />
      </div>
      <${RaceConditions} race=${race} />` : null}
      ${race?.race_date && state !== 'live' ? html`<${Countdown} to=${race.race_date} />` : null}
      ${!single && main.length > 1 ? html`<${EventRounds} e=${e} now=${now} />` : null}
      <div class="event-actions">
        ${state === 'live' ? html`<${StreamLinks} links=${race} main />` : null}
        <a class=${`btn ${state === 'live' ? '' : 'btn-accent'}`} href=${base}>Szczegóły →</a>
        ${teams ? html`<a class="btn" href=${seasonTeamListHref(season)}>${single ? `${u.many} i kierowcy` : u.many}</a>` : null}
        ${state !== 'live' ? html`<${StreamLinks} links=${race} />` : null}
      </div>
    </div>
    ${track?.layout_url ? html`<div class="event-map"><img src=${track.layout_url} alt=${`Nitka toru ${track.name}`} loading="lazy" /></div>` : null}
  </article>`;
}

/** Rozpiska rund serii: rozegrane prowadzą do wyników, pozostałe do kalendarza. */
function EventRounds({ e, now }) {
  const { season, main, trackById, race } = e;
  const base = seasonBase(season);
  return html`<ol class="event-rounds">
    ${main.map((r) => {
      const t = trackById.get(r.track_id);
      const st = raceTimeState(r, now);
      const current = r.round === race?.round;
      return html`<li key=${r.id}><a class=${`er-${st} ${current ? 'er-now' : ''}`} href=${`${base}/${st === 'done' ? 'wyniki' : 'kalendarz'}/${r.id}`}>
        <span class="er-track"><b>R${r.round}</b> <${Flag} code=${t?.country_code} size=${18} /> <span>${t?.name ?? 'Tor do ustalenia'}</span></span>
        <span class="er-when">${st === 'done' ? 'Wyniki →' : st === 'live' ? 'Trwa teraz' : st === 'over' ? 'Czeka na wyniki' : current ? 'Najbliższa runda' : r.race_date ? formatDate(r.race_date) : 'Termin do ustalenia'}</span>
      </a></li>`;
    })}
  </ol>`;
}

const eventPlace = (e) => (isSingleEvent(e.season) ? e.trackById.get(e.race.track_id)?.name : plural(e.main.length, 'runda', 'rundy', 'rund'));
/** Zakończone wydarzenie prowadzi od razu do wyników (gdy są już zatwierdzone). */
const pastHref = (e) => `${seasonBase(e.season)}${e.state === 'finished' ? '/wyniki' : ''}`;

/** Świeżo zakończone wydarzenie — jeszcze na wierzchu. */
function EventCard({ e }) {
  const { season, main, state, race, trackById } = e;
  return html`<a class=${`event-card event-${state}`} href=${pastHref(e)}>
    <div class="event-card-top">
      <span class="event-format">${eventFormatLabel(season, main.length)}</span>
      <${EventState} state=${state} />
    </div>
    <h3>${season.name}</h3>
    <${EventClasses} season=${season} />
    <span class="muted"><${Flag} code=${trackById.get(race.track_id)?.country_code} size=${18} /> ${[trackById.get(race.track_id)?.name, race.race_date ? formatDate(race.race_date, false) : null].filter(Boolean).join(' · ')}</span>
    <span class="more">${state === 'finished' ? 'Wyniki' : 'Szczegóły'} →</span>
  </a>`;
}

/** Dawno zakończone wydarzenie: jeden wiersz w liście rozwijanej. */
const EventRow = ({ e }) => html`<a class="event-row" href=${pastHref(e)}>
  <span class="muted">${e.race.race_date ? formatDate(e.race.race_date, false) : '—'}</span>
  <b>${e.season.name}</b>
  <span class="muted">${eventPlace(e) ?? ''}</span>
  <span class="more">${e.state === 'finished' ? 'Wyniki →' : 'Czeka na wyniki'}</span>
</a>`;

function EventPage({ id, parts }) {
  const events = useAsync(loadEvents, []);
  if (events.loading) return html`<div class="wrap page"><${Loader} /></div>`;
  if (events.error) return html`<div class="wrap page"><${ErrorBox} error=${events.error} /></div>`;
  const e = events.data.find((x) => x.season.id === id);
  if (!e) return html`<div class="wrap page"><${Empty}>Nie znaleziono wydarzenia. <a href="#/inne">Wszystkie wydarzenia →</a><//></div>`;
  return html`<${LeagueSection} series="inne" fixedSeason=${e.season} parts=${parts} top=${html`<${OtherTopNav} active="wydarzenia" />`} />`;
}

// ---------- transmisje (tabela lobbies) ----------

// tabela dochodzi w aktualizacji bazy — bez niej strona działa dalej (brak lobby)
export const loadLobbies = () => cached('lobbies', () => db.list('lobbies', { order: ['start_at'] }).catch(() => []));

/** 'scheduled' | 'live' | 'ended' — automatycznie wg godziny startu i czasu trwania, chyba że moderator ustawił ręcznie. */
export function lobbyState(l, now = Date.now()) {
  if (l.status === 'live' || l.status === 'ended') return l.status;
  if (!l.start_at) return 'scheduled';
  const start = new Date(l.start_at).getTime();
  if (now < start) return 'scheduled';
  return now < start + (l.duration_minutes || 120) * 60000 ? 'live' : 'ended';
}

// przyciski transmisji są wspólne z ligami (ui.js)
export { STREAMS, StreamLinks, LiveBadge };

export const lobbyMeta = (l) => [l.game, l.cars].filter(Boolean).join(' · ');

export function OtherSection({ parts }) {
  const [sub, ...rest] = parts;
  if (sub === 'e' && rest[0]) return html`<${EventPage} key=${rest[0]} id=${rest[0]} parts=${rest.slice(1)} />`;
  return sub === 'lobby' ? html`<${LobbyPage} focusId=${rest[0]} />` : html`<${EventsPage} />`;
}

function EventsPage() {
  const data = useAsync(loadEvents, []);
  let body;
  if (data.loading) body = html`<${Loader} />`;
  else if (data.error) body = html`<${ErrorBox} error=${data.error} />`;
  else body = html`<${EventsList} events=${data.data} />`;
  return html`<div class="section-inne">
    <${SectionHead} series="inne" top=${html`<${OtherTopNav} active="wydarzenia" />`} />
    <div class="wrap page">${body}</div>
  </div>`;
}

function LobbyPage({ focusId }) {
  const data = useAsync(loadLobbies, []);
  let body;
  if (data.loading) body = html`<${Loader} />`;
  else if (data.error) body = html`<${ErrorBox} error=${data.error} />`;
  else body = html`<${LobbyList} lobbies=${data.data} focusId=${focusId} />`;
  return html`<div class="section-inne">
    <${SectionHead} series="inne" top=${html`<${OtherTopNav} active="lobby" />`} />
    <div class="wrap page">${body}</div>
  </div>`;
}

function LobbyList({ lobbies, focusId }) {
  const now = Date.now();
  const of = (st) => lobbies.filter((l) => lobbyState(l, now) === st);
  const live = of('live');
  const upcoming = of('scheduled');
  const ended = of('ended').reverse().slice(0, 10);
  return html`
    <div class="page-head"><h2>Transmisje</h2></div>
    <p class="muted">Zapowiedzi transmisji, np. open lobby — bez zapisów i klasyfikacji. Oglądaj na żywo albo dołącz przez Discord.</p>
    ${live.length ? html`<div class="lobby-list">${live.map((l) => html`<${LobbyCard} key=${l.id} lobby=${l} state="live" focused=${l.id === focusId} />`)}</div>` : null}
    <h3>Nadchodzące</h3>
    ${upcoming.length
      ? html`<div class="lobby-list">${upcoming.map((l) => html`<${LobbyCard} key=${l.id} lobby=${l} state="scheduled" focused=${l.id === focusId} />`)}</div>`
      : html`<${Empty}>Brak zaplanowanych transmisji.<//>`}
    ${ended.length ? html`<h3>Ostatnie</h3>
      <div class="lobby-list">${ended.map((l) => html`<${LobbyCard} key=${l.id} lobby=${l} state="ended" focused=${l.id === focusId} />`)}</div>` : null}
  `;
}

function LobbyCard({ lobby, state, focused }) {
  const ref = useRef(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'start' });
  }, [focused]);
  return html`<article ref=${ref} id=${`lobby-${lobby.id}`} class=${`lobby-card lobby-${state} ${focused ? 'focused' : ''}`}>
    <div class="lobby-main">
      <div class="eyebrow">${state === 'live' ? html`<${LiveBadge} />` : state === 'ended' ? 'Zakończone' : 'Transmisja'}</div>
      <h3>${lobby.title}</h3>
      <div class="lobby-meta">
        <span>📅 ${lobby.start_at ? formatDate(lobby.start_at) : 'Termin do ustalenia'}</span>
        ${lobbyMeta(lobby) ? html`<span>🏎️ ${lobbyMeta(lobby)}</span>` : null}
      </div>
      ${lobby.description ? html`<p class="lobby-desc">${lobby.description}</p>` : null}
      <${StreamLinks} links=${lobby} />
    </div>
    ${state === 'scheduled' && lobby.start_at ? html`<div class="lobby-side"><${Countdown} to=${lobby.start_at} /></div>` : null}
  </article>`;
}
