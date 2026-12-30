// Eventy: elementy wspólne dla listy i strony wydarzenia oraz strona pojedynczego wydarzenia (jeden wyścig).
import {
  html, useAsync, useNow, seasonBase, sprintOf, raceTimeState, longDate, plural,
  Flag, DriverLink, Countdown, StreamLinks, STREAMS, LiveBadge, SeasonWip, VideoEmbed, youtubeId,
} from '../ui.js';
import { carClass, seasonClasses, computeRaceByClass, isSingleEvent, isSprint } from '../scoring.js';
import { RaceConditions } from '../race-conditions.js';
import { DotdButton, DotdResult, loadDotd } from './dotd.js';

export const eventFormatLabel = (season, rounds) => (isSingleEvent(season)
  ? 'Pojedyncze wydarzenie'
  : `Seria${rounds ? ` · ${plural(rounds, 'runda', 'rundy', 'rund')}` : ''}`);

export function EventClasses({ season }) {
  const list = season.class_defs || [];
  if (!list.length) return null;
  return html`<span class="up-classes">${list.map((c) => html`<span class="class-badge" style=${{ '--cls': carClass(c.id)?.color }}>${c.label || c.id}</span>`)}</span>`;
}

// ---------- stan wydarzenia ----------

/**
 * Stan wydarzenia według czasu i zatwierdzonych wyników oraz sesja, o której mowa (trwająca, najbliższa albo ostatnia):
 * wip = bez kalendarza, upcoming = przed startem, live = trwa, running = między rundami, over = po czasie (czeka na wyniki),
 * finished = wszystkie wyniki zatwierdzone.
 */
export function eventStatus(sessions, now = Date.now()) {
  const states = sessions.map((r) => raceTimeState(r, now));
  const first = (...names) => sessions.find((_, i) => names.includes(states[i])) || null;
  const live = first('live');
  const next = first('upcoming', 'unscheduled');
  let state = 'finished';
  if (!sessions.length) state = 'wip';
  else if (live) state = 'live';
  else if (next) state = states.some((x) => x === 'done' || x === 'over') ? 'running' : 'upcoming';
  else if (states.includes('over')) state = 'over';
  return { state, race: live || next || sessions.at(-1) || null };
}

const STATE = {
  wip: ['Szczegóły wkrótce', ''], upcoming: ['Nadchodzące', 'st-next'], running: ['W trakcie', 'st-next'],
  over: ['Czeka na wyniki', 'st-over'], finished: ['Zakończone', 'st-done'],
};

export function EventState({ state }) {
  if (state === 'live') return html`<${LiveBadge} />`;
  return html`<span class=${`tile-state ${STATE[state][1]}`}>${STATE[state][0]}</span>`;
}

/** Podpis terminu w wydarzeniu ze sprintem. */
export const sessionName = (race) => (isSprint(race) ? 'Sprint' : 'Wyścig główny');

/** Tor w jednym wierszu: flaga, nazwa, kraj, długość i liczba okrążeń (ze sprintem w nawiasie). */
export function EventTrack({ track, race, sprint }) {
  const laps = race.laps ? `${plural(race.laps, 'okrążenie', 'okrążenia', 'okrążeń')}${sprint?.laps ? ` (sprint: ${sprint.laps})` : ''}` : null;
  return html`<div class="event-track">
    ${track ? html`<${Flag} code=${track.country_code} size=${26} /> <b>${track.name}</b>` : html`<b>Tor do ustalenia</b>`}
    <span class="muted">${[track?.country, track?.length_km ? `${track.length_km} km` : null, laps].filter(Boolean).join(' · ')}</span>
  </div>`;
}

// ---------- opis bez powtórzonego terminu ----------

const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paz', 'lis', 'gru'];
const DAYS = ['niedz|nd', 'pon', 'wt', 'sr', 'czw', 'piat|pt', 'sob'];
const plain = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/\s+/g, ' ');

/** Czy tekst to sam termin startu (np. „30 grudnia 19:00”)? Inna data albo godzina i każda dodatkowa treść = nie. */
export function onlyStartDate(text, iso) {
  if (!text || !iso) return false;
  const d = new Date(iso);
  const [day, month, year] = [d.getDate(), d.getMonth() + 1, d.getFullYear()];
  const [hour, min] = [d.getHours(), String(d.getMinutes()).padStart(2, '0')];
  let found = false;
  const cut = (s, re, isDate = true) => s.replace(new RegExp(re, 'g'), () => { found ||= isDate; return ' '; });
  let rest = plain(text);
  rest = cut(rest, `\\b${year}-0?${month}-0?${day}\\b`);
  rest = cut(rest, `\\b0?${day}[./-]0?${month}([./-](${year}|${year % 100}))?\\b`);
  rest = cut(rest, `\\b0?${day}\\.? ${MONTHS[month - 1]}[a-z]*\\.?( ${year})?\\b`);
  rest = cut(rest, `\\b0?${hour}[:.]${min}\\b`);
  if (min === '00') rest = cut(rest, `\\b(g|godz[a-z]*|o)\\.? 0?${hour}\\b(?![:.]\\d)`);
  rest = cut(rest, `\\b((${DAYS[d.getDay()]})[a-z]*|start[a-z]*|g|godz[a-z]*|termin|data|dnia|o|w|we|r|roku)\\b`, false);
  return found && !/[a-z0-9]/.test(rest);
}

/** Opis wydarzenia do pokazania; gdy jest w nim tylko termin, pomijamy go — datę i godzinę strona bierze z kalendarza. */
export const eventDescription = (season, race) => (onlyStartDate(season.description, race?.race_date) ? '' : season.description || '');

// ---------- strona pojedynczego wydarzenia ----------

/**
 * Jeden wyścig, więc zamiast kalendarza z kafelkami — termin i tor wypisane wprost, typ aut w rogu,
 * a pod spodem nitka toru i film z przejazdu. Zespoły i kierowcy są tylko w swojej zakładce.
 */
export function SingleEvent({ b: view }) {
  const b = view.full ?? view; // wydarzenie z klasami: informacje dotyczą całości, nie wybranej klasy
  const { season } = b;
  const now = useNow();
  const dotd = useAsync(() => loadDotd(season.id), [season.id]).data; // kierowca dnia (po zamknięciu głosowania)
  const race = b.races[0];
  const about = eventDescription(season, race);
  const aboutText = about ? html`<p class="event-about">${about}</p>` : null;
  if (!race) return html`${aboutText}<${SeasonWip} season=${season} />`;

  const { state, race: focus } = eventStatus(b.sessions, now);
  const sprint = sprintOf(b, race);
  const track = b.trackById.get(race.track_id);
  const done = b.sessions.filter((r) => r.status === 'completed').at(-1);
  const classes = seasonClasses(season);
  // zwycięzca (w każdej klasie) — po zatwierdzeniu wyniku
  const winners = (r) => (r.status !== 'completed' ? [] : computeRaceByClass(r, season, b.results, b.penalties)
    .filter((x) => x.classPos === 1).sort((x, y) => classes.indexOf(x.carClass) - classes.indexOf(y.carClass)));
  // linki do transmisji są przy wyścigu; przy sprincie mogą być tylko przy jednym z nich
  const links = [focus, race, sprint].find((r) => STREAMS.some(([key]) => r?.[key]));
  // głosowanie na kierowcę dnia zamyka moderator, więc bywa otwarte także po czasie wyścigu — przycisk widać, dopóki trwa
  const votes = b.sessions.map((r) => html`<${DotdButton} key=${r.id} b=${b} race=${r} />`);
  const media = [
    track?.layout_url ? html`<div class="cal-layout-img"><span class="cal-media-label">Nitka toru</span><img src=${track.layout_url} alt=${`Nitka toru ${track.name}`} /></div>` : null,
    youtubeId(track?.video_url) ? html`<${VideoEmbed} url=${track.video_url} title=${`Przejazd: ${track.name}`} />` : null,
  ].filter(Boolean);

  // nitka i film: obok siebie pod informacjami; gdy jest tylko jedno z nich — obok informacji
  return html`<div class=${`event-page ${track && media.length < 2 ? 'one-media' : ''}`}>
    <div class="event-bar">
      <div class="event-now">
        <${EventState} state=${state} />
        ${state === 'live' ? html`<${StreamLinks} links=${links} main />` : null}
        ${votes}
        ${done ? html`<a class="btn btn-sm btn-accent" href=${`${seasonBase(season)}/wyniki/${done.id}`}>${isSprint(done) ? 'Wyniki sprintu' : 'Wyniki'} →</a>` : null}
      </div>
      <${EventClasses} season=${season} />
    </div>
    <div class="event-top">
      <div class="event-info">
        ${b.sessions.map((r) => html`<div class="event-session" key=${r.id}>
          ${sprint ? html`<span class="field-label">${sessionName(r)}</span>` : null}
          ${winners(r).map((x) => html`<span class="event-winner" title="Zwycięzca">🏆 <${DriverLink} driver=${b.driverById.get(x.driver_id)} />
            ${classes.length > 1 ? html`<span class="class-badge" style=${{ '--cls': carClass(x.carClass)?.color }}>${carClass(x.carClass)?.label}</span>` : null}</span>`)}
          <b class="event-date">${longDate(r.race_date)}</b>
          <${DotdResult} b=${b} result=${dotd?.get(r.id)} />
        </div>`)}
        <${EventTrack} track=${track} race=${race} sprint=${sprint} />
        <${RaceConditions} race=${race} />
        ${aboutText}
        ${state !== 'live' ? html`<${StreamLinks} links=${links} />` : null}
      </div>
      ${['upcoming', 'running'].includes(state) && focus.race_date ? html`<${Countdown} to=${focus.race_date} />` : null}
    </div>
    ${track ? html`<div class="event-media">
      ${media.length ? media : html`<div class="cal-nodata">Brak nitki toru i filmu z przejazdu</div>`}
    </div>` : null}
  </div>`;
}
