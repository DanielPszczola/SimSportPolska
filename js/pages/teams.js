import { useMemo, useRef } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import {
  html, seasonBase, seasonUnit, LINEUPS, seasonTeamHref, seasonTeamListHref, useAsync, loadSeasonBundle, Flag, TeamLogo, TeamCar, DriverLink, PosBadge, Loader, ErrorBox, Empty, SeasonWip, sessionLabel, roleInTeam, ROLE_LABEL, Fold, plural,
} from '../ui.js';
import { computeRace, computeStandings, carClass, seasonStyle, teamPointsResolver, isSprint, isSingleEvent } from '../scoring.js';
import { bundleLineup, startingSeats, teamSeats, reserveSeats } from '../lineup.js';

/** Punkty, starty i najlepszy wynik każdego kierowcy w barwach danego zespołu w sezonie. */
function teamDriverStats(b) {
  const map = new Map();
  // sprinty dodają punkty; starty, wygrane i podia liczą się z wyścigów głównych
  for (const race of b.sessions.filter((r) => r.status === 'completed')) {
    for (const row of computeRace(race, b.season, b.results, b.penalties)) {
      if (!row.team_id) continue;
      if (!map.has(row.team_id)) map.set(row.team_id, new Map());
      const m = map.get(row.team_id);
      const d = m.get(row.driver_id) || { driver_id: row.driver_id, points: 0, starts: 0, best: null, wins: 0, podiums: 0 };
      d.points += row.points;
      m.set(row.driver_id, d);
      if (isSprint(race)) continue;
      d.starts++;
      if (row.finalPos) {
        d.best = d.best ? Math.min(d.best, row.finalPos) : row.finalPos;
        if (row.finalPos === 1) d.wins++;
        if (row.finalPos <= 3) d.podiums++;
      }
    }
  }
  return map;
}

/**
 * Kierowcy zespołu w sezonie: obecny skład, rezerwowi przypisani do zespołu oraz wszyscy,
 * którzy zdobywali dla niego punkty (byli kierowcy po zmianie w składzie, zastępstwa).
 * Punkty zespołu nigdy nie znikają: liczą się z wyników, nie z aktualnego składu.
 */
function teamDrivers(b, teamId, stats) {
  const empty = { points: 0, starts: 0, best: null, wins: 0, podiums: 0 };
  const ids = new Set([
    ...teamSeats(bundleLineup(b), teamId).map((s) => s.driver_id),
    ...(stats.get(teamId)?.keys() || []),
  ]);
  const order = { current: 0, former: 1, moved: 2, sub: 3 };
  return [...ids].map((id) => {
    const role = roleInTeam(b, id, teamId);
    return { driver_id: id, role, driver: b.driverById.get(id), stats: stats.get(teamId)?.get(id) || empty };
  }).sort((x, y) => order[x.role] - order[y.role] || y.stats.points - x.stats.points);
}

/**
 * Pojedyncze wydarzenie: kierowcy każdego zespołu / auta — ze składu startowego wyścigu (a bez niego z przypisań)
 * oraz wszyscy, którzy w nim jechali. Każdy kierowca jest w jednym zespole: zatwierdzony wynik jest ważniejszy niż skład.
 * Map(team_id -> Set(driver_id)).
 */
export function eventCrews(b) {
  const teamOf = new Map([...startingSeats(b, b.races[0]).values()].map((s) => [s.driver_id, s.team_id]));
  for (const race of b.sessions.filter((r) => r.status === 'completed')) {
    for (const r of b.results) if (r.race_id === race.id && r.team_id) teamOf.set(r.driver_id, r.team_id);
  }
  const crews = new Map(b.teams.map((t) => [t.id, new Set()]));
  for (const [driverId, teamId] of teamOf) crews.get(teamId)?.add(driverId);
  return crews;
}

/** Czy w sezonie ktoś jeszcze pojedzie — w dawnym, rozegranym do końca nikt już nie jest „aktualny” ani w rezerwie. */
const seasonOpen = (b) => b.season.is_current || !b.sessions.length || b.sessions.some((r) => r.status !== 'completed');

/** Rezerwa do pokazania: kto może wskoczyć do składu (wspólna dla wszystkich klas). Pulę „Pozostali” widać tylko w panelu. */
function reserveDrivers(view) {
  const b = view.full ?? view;
  if (!b.showReserve || !seasonOpen(b)) return [];
  // pojedyncze wydarzenie: kto z rezerwy ma już miejsce na starcie, jest przy swoim zespole
  const starts = isSingleEvent(b.season) ? startingSeats(b, b.races[0]) : null;
  return reserveSeats(bundleLineup(b)).filter((s) => !starts?.get(s.driver_id)?.team_id)
    .map((s) => b.driverById.get(s.driver_id)).filter(Boolean).sort((x, y) => x.nick.localeCompare(y.nick, 'pl'));
}

const ROLE_BADGE = ROLE_LABEL;
// liga LMU: kierowcy jeżdżą autami, a nie w zespołach
const ROLE_BADGE_LMU = { former: 'Wcześniej', moved: 'Zmienił auto', sub: 'Jednorazowo' };
const roleBadge = (b, role) => (seasonStyle(b.season) === 'lmu' ? ROLE_BADGE_LMU : ROLE_BADGE)[role];

// ---------- siatka zespołów sezonu ----------

const RESERVE_SHOWN = 6; // tyle osób z rezerwy widać od razu (jeden rząd na szerokim ekranie), dłuższa lista jest zwinięta

export function TeamsGrid({ b }) {
  const st = useMemo(() => computeStandings(b), [b]);
  const stats = useMemo(() => teamDriverStats(b), [b]);
  const box = useRef(null); // rezerwa pod kartami — na telefonie daleko w dół, więc prowadzi do niej link z nagłówka
  const u = seasonUnit(b.season);
  if (!b.teams.length) return html`<${SeasonWip} season=${b.season} />`;

  // pojedyncze wydarzenie: jednorazowe składy — sami kierowcy, bez statystyk i bez profilu zespołu
  const crews = isSingleEvent(b.season) ? eventCrews(b) : null;
  // w lidze LMU nie ma klasyfikacji zespołów — bez pozycji i punktów zespołu
  const ranked = seasonStyle(b.season) === 'f1' && !crews;
  const posOf = (id) => {
    const i = crews ? -1 : st.teams.findIndex((t) => t.team_id === id);
    return i < 0 ? null : i + 1;
  };
  const sorted = [...b.teams].sort((x, y) => (posOf(x.id) ?? 99) - (posOf(y.id) ?? 99) || x.name.localeCompare(y.name));
  const people = crews ? new Set([...crews.values()].flatMap((ids) => [...ids])).size : 0;
  const reserve = reserveDrivers(b);
  const names = html`<ul>${reserve.map((d) => html`<li key=${d.id}><${DriverLink} driver=${d} /></li>`)}</ul>`;
  const toReserve = () => {
    const fold = box.current.querySelector('details');
    if (fold) fold.open = true;
    box.current.scrollIntoView();
  };

  return html`
    <div class="page-head"><h2>${crews ? LINEUPS : `${LINEUPS} — ${b.season.name}`}</h2>
      <span class="muted">${plural(b.teams.length, u.one.toLowerCase(), u.many.toLowerCase(), u.gen)}${people ? ` · ${plural(people, 'kierowca', 'kierowców', 'kierowców')}` : ''}${reserve.length
        ? html` · <button type="button" class="link" onClick=${toReserve}>${reserve.length} w rezerwie</button>` : null}</span></div>
    <div class=${`tgrid ${seasonStyle(b.season) === 'lmu' ? 'tgrid-lmu' : ''}`}>
      ${sorted.map((team) => {
        const s = st.teams.find((t) => t.team_id === team.id);
        const pos = posOf(team.id);
        const href = seasonTeamHref(b.season, team.id); // null w pojedynczym wydarzeniu — karta bez linków
        const link = href ? 'a' : 'div';
        return html`<article key=${team.id} class=${`tcard ${href ? '' : 'tcard-static'}`} style=${{ '--team': team.color || '#888' }}>
          <${link} class="tcard-head" href=${href}>
            <${TeamLogo} team=${team} size=${52} />
            <div class="tcard-title">
              <h3>${team.name}</h3>
              ${team.car_class && !ranked ? html`<span class="class-badge" style=${{ '--cls': carClass(team.car_class)?.color }}>${carClass(team.car_class)?.label}</span>` : null}
            </div>
            ${pos && ranked ? html`<span class="tcard-pos">P${pos}</span>` : null}
          <//>
          <${link} class="tcard-car" href=${href} tabindex=${href ? '-1' : null} aria-hidden="true"><${TeamCar} team=${team} /><//>
          ${ranked ? html`<div class="tcard-stats">
            <div><b>${s?.points ?? 0}</b><span>pkt</span></div>
            <div><b>${s?.wins ?? 0}</b><span>wygrane</span></div>
            <div><b>${s?.podiums ?? 0}</b><span>podia</span></div>
          </div>` : null}
          ${crews ? html`<${Crew} title="Kierowcy" drivers=${[...crews.get(team.id)].map((id) => ({ driver: b.driverById.get(id) }))} />`
            : html`<${SeasonCrew} b=${b} drivers=${teamDrivers(b, team.id, stats)} />
              <div class="tcard-foot"><a class="tcard-more" href=${href}>${u.profile} →</a>${ranked ? null : html`<span class="tcard-small">${carRecord(s)}</span>`}</div>`}
        </article>`;
      })}
    </div>
    ${reserve.length ? html`<section class="reserve" ref=${box}>
      ${reserve.length > RESERVE_SHOWN ? html`<${Fold} label="Rezerwa" count=${reserve.length}>${names}<//>` : html`<h3>Rezerwa</h3>${names}`}
    </section>` : null}`;
}

// ---------- skład: kto ma teraz fotel / auto, a kto jeździł wcześniej albo na zastępstwo ----------

/** Nagłówek obecnego składu. */
const crewTitle = (b) => (seasonOpen(b) ? 'Aktualni kierowcy' : `Skład na koniec ${b.season.series === 'inne' ? 'serii' : 'sezonu'}`);
const crewEmpty = (b) => (seasonStyle(b.season) === 'lmu' ? 'Obecnie nikt nie jeździ tym autem.' : 'Skład do ustalenia.');

/** Nazwa listy rozwijanej z pozostałymi kierowcami — według tego, kto w niej jest. */
function pastLabel(b, past) {
  if (seasonStyle(b.season) === 'lmu') return 'Jeździli wcześniej';
  const subs = past.filter((d) => d.role === 'sub').length;
  return subs === past.length ? 'Zastępstwa' : subs ? 'Zastępstwa i byli kierowcy' : 'Byli kierowcy';
}

/** Wyróżniona lista kierowców na karcie; punkty tylko tam, gdzie są liczone. */
const Crew = ({ title, drivers, scored = false, empty = 'Brak kierowców.' }) => html`<div class="tcard-crew">
  <div class="tcard-crew-head"><span>${title}</span>${scored && drivers.length ? html`<span>pkt</span>` : null}</div>
  ${drivers.length ? html`<ul>${drivers.map((d) => html`<li><${DriverLink} driver=${d.driver} />${scored ? html`<span class="pts">${d.stats.points}</span>` : null}</li>`)}</ul>`
    : html`<p class="muted small">${empty}</p>`}
</div>`;

/** Karta zespołu / auta w sezonie: obecny skład na wierzchu, a zastępstwa i byli kierowcy w liście rozwijanej. */
function SeasonCrew({ b, drivers }) {
  const past = drivers.filter((d) => d.role !== 'current');
  return html`<${Crew} title=${crewTitle(b)} scored drivers=${drivers.filter((d) => d.role === 'current')} empty=${crewEmpty(b)} />
    ${past.length ? html`<${Fold} cls="tcard-past" label=${pastLabel(b, past)} count=${past.length}>
      <ul class="tcard-drivers">${past.map((d) => html`<li>
        <span class="crew-who"><${DriverLink} driver=${d.driver} /><span class="badge">${roleBadge(b, d.role)}</span></span>
        <span class="pts">${d.stats.points}</span>
      </li>`)}</ul>
    <//>` : null}`;
}

/** Drobny dopisek na karcie auta: „3 wygrane · 7 podiów” (zer nie pokazujemy). */
const carRecord = (s) => [
  s?.wins ? plural(s.wins, 'wygrana', 'wygrane', 'wygranych') : '', s?.podiums ? plural(s.podiums, 'podium', 'podia', 'podiów') : '',
].filter(Boolean).join(' · ');

// ---------- profil zespołu ----------

export function TeamPage({ teamId }) {
  const data = useAsync(async () => {
    const [team] = await db.list('teams', { eq: { id: teamId } });
    if (!team) return null;
    const b = await loadSeasonBundle(team.season_id);
    return { team, b };
  }, [teamId]);

  if (data.loading) return html`<${Loader} />`;
  if (data.error) return html`<${ErrorBox} error=${data.error} />`;
  if (!data.data) return html`<${Empty}>Nie znaleziono zespołu.<//>`;
  return html`<${TeamProfile} ...${data.data} />`;
}

function TeamProfile({ team, b }) {
  const st = computeStandings(b);
  const stats = teamDriverStats(b);
  const idx = st.teams.findIndex((t) => t.team_id === team.id);
  const s = st.teams[idx];
  const drivers = teamDrivers(b, team.id, stats);
  const changes = (b.rosterChanges || []).filter((c) => c.team_id === team.id);
  const ranked = seasonStyle(b.season) === 'f1'; // LMU: bez klasyfikacji zespołów
  // na wierzchu tylko obecny skład; zastępstwa, byli kierowcy i zmiany w składzie — w liście rozwijanej
  const shown = drivers.filter((d) => d.role === 'current');
  const past = drivers.filter((d) => d.role !== 'current');

  // wyścig po wyścigu: kto jechał w barwach zespołu i ile punktów zdobył zespół
  const teamOf = teamPointsResolver(b);
  const rounds = st.races.map((race) => {
    const all = computeRace(race, b.season, b.results, b.penalties);
    const rows = all.filter((r) => r.team_id === team.id || teamOf(race, r) === team.id);
    // punkty zespołu: tylko wyniki zaliczane temu zespołowi (zasada z ustawień sezonu)
    return { race, rows, points: all.filter((r) => teamOf(race, r) === team.id).reduce((sum, r) => sum + r.points, 0) };
  });
  const main = rounds.filter((r) => !isSprint(r.race)); // jak wygrane i podia — tylko z wyścigów głównych
  const poles = main.reduce((n, r) => n + r.rows.filter((x) => x.hasPole).length, 0);
  const fls = main.reduce((n, r) => n + r.rows.filter((x) => x.hasFastestLap).length, 0);

  const cards = (list) => html`<div class="tdrivers" style=${{ '--team': team.color || '#888' }}>
    ${list.map((d) => html`<div class=${`tdriver ${d.role === 'current' ? '' : 'tdriver-other'}`}>
      ${d.driver?.number ? html`<div class="tdriver-num">${d.driver.number}</div>` : null}
      <div class="tdriver-body">
        <div class="crew-who"><${DriverLink} driver=${d.driver} />${d.role !== 'current' ? html`<span class="badge">${roleBadge(b, d.role)}</span>` : null}</div>
        <div class="muted">${plural(d.stats.starts, 'start', 'starty', 'startów')} ${ranked ? 'dla zespołu' : 'tym autem'} · najlepiej ${d.stats.best ? `P${d.stats.best}` : '—'}${d.stats.wins ? ` · ${d.stats.wins} wygr.` : ''}${d.stats.podiums ? ` · ${plural(d.stats.podiums, 'podium', 'podia', 'podiów')}` : ''}</div>
      </div>
      <div class="tdriver-pts"><b>${d.stats.points}</b><span>pkt</span></div>
    </div>`)}
  </div>`;
  const changesTitle = ranked ? 'Zmiany w składzie' : 'Zmiany przypisań';
  const changeLog = changes.length ? html`
    <h3>${changesTitle}</h3>
    <ul class="roster-log">
      ${changes.map((c) => {
        const race = b.races.find((r) => r.round === c.from_round);
        const t = race && b.trackById.get(race.track_id);
        return html`<li>
          <span class="roster-round">od R${c.from_round}${t ? html` · <${Flag} code=${t.country_code} size=${16} /> ${t.name}` : null}</span>
          <span>${c.driver_in_id ? html`<b class="in">▲ ${b.driverById.get(c.driver_in_id)?.nick}</b>` : null}${c.driver_in_id && c.driver_out_id ? ' za ' : ''}${c.driver_out_id ? html`<b class="out">▼ ${b.driverById.get(c.driver_out_id)?.nick}</b>` : null}${!c.driver_out_id ? ' dołącza' : !c.driver_in_id ? ' odchodzi' : ''}</span>
          ${c.note ? html`<span class="muted">${c.note}</span>` : null}
        </li>`;
      })}
    </ul>
    <p class="hint">Punkty zdobyte przed zmianą zostają na koncie ${ranked ? 'zespołu' : 'auta'}, a punkty indywidualne przy kierowcy.</p>` : null;

  return html`
    <a class="back" href=${seasonTeamListHref(b.season)}>← ${ranked ? 'Wszystkie zespoły' : 'Wszystkie samochody'}</a>
    <section class="thero" style=${{ '--team': team.color || '#888' }}>
      <div class="thero-info">
        <${TeamLogo} team=${team} size=${84} />
        <div>
          <div class="eyebrow">${b.season.name}</div>
          <h2>${team.name}</h2>
          ${ranked ? html`<div class="thero-badges">
            ${s ? html`<span class="thero-pos">P${idx + 1}</span><span><b>${s.points}</b> pkt</span>` : html`<span class="muted">Brak punktów</span>`}
          </div>` : team.car_class ? html`<span class="class-badge" style=${{ '--cls': carClass(team.car_class)?.color }}>${carClass(team.car_class)?.label}</span>` : null}
        </div>
      </div>
      <div class="thero-car"><${TeamCar} team=${team} /></div>
    </section>

    <div class="stat-grid">
      ${[
        ...(ranked ? [['Pozycja', s ? `P${idx + 1}` : '—'], ['Punkty', s?.points ?? 0]] : []), ['Wygrane', s?.wins ?? 0],
        ['Podia', s?.podiums ?? 0], ['Pole', poles], ['Najszybsze okr.', fls],
      ].map(([l, v]) => html`<div class="stat"><b>${v}</b><span>${l}</span></div>`)}
    </div>

    <h3>${crewTitle(b)}</h3>
    ${shown.length ? cards(shown) : html`<${Empty}>${crewEmpty(b)}<//>`}
    ${past.length || changeLog ? html`<${Fold} cls="car-history" count=${past.length || changes.length}
      label=${!past.length ? changesTitle : `${pastLabel(b, past)}${changeLog ? ` · ${changesTitle.toLowerCase()}` : ''}`}>
      ${past.length ? cards(past) : null}${changeLog}
    <//>` : null}

    <h3>Wyścig po wyścigu</h3>
    ${!rounds.length ? html`<${Empty}>Brak rozegranych wyścigów.<//>` : html`<div class="table-wrap"><table class="table">
      <thead><tr><th>Runda</th><th>Wyniki kierowców</th>${ranked ? html`<th class="r">Pkt zespołu</th>` : null}</tr></thead>
      <tbody>
        ${rounds.map(({ race, rows, points }) => {
          const t = b.trackById.get(race.track_id);
          return html`<tr>
            <td class="nowrap"><a href=${`${seasonBase(b.season)}/wyniki/${race.id}`}><span class="muted">${sessionLabel(race, true)}</span> <${Flag} code=${t?.country_code} size=${18} /> ${t?.name}</a></td>
            <td><div class="round-results">
              ${rows.length ? rows.map((r) => html`<span class="rr"><${PosBadge} pos=${r.finalPos} status=${r.status} /> ${b.driverById.get(r.driver_id)?.nick}</span>`) : html`<span class="muted">—</span>`}
            </div></td>
            ${ranked ? html`<td class="r pts">${points}</td>` : null}
          </tr>`;
        })}
      </tbody>
    </table></div>`}
  `;
}
