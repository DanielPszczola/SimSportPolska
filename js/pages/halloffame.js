import { html, useAsync, cached, listSeasons, loadSeasonBundle, rememberSeason, seriesBase, teamHref, plural, Loader, ErrorBox, Empty, Flag, TeamTag, TeamLogo, formatDate, formatHours, keepCar } from '../ui.js';
import { db } from '../db.js';
import { computeStandings, carClass, seasonClasses } from '../scoring.js';
import { classBundle } from './league.js';
import { loadEndurance, ClassBadge } from './endurance.js';

// Galeria sław: mistrzowie każdego zakończonego sezonu F1 i ligi LMU (w kolejności rozegrania)
// oraz największe sukcesy Endurance wybrane przez admina (pole „Pokaż w Galerii sław”).

async function loadHallOfFame() {
  const [f1Seasons, lmuSeasons, races, endurance] = await Promise.all([listSeasons('f1'), listSeasons('lmu'),
    cached('races:status', () => db.list('races', { cols: 'season_id,status' })), loadEndurance()]);
  // sezon jest zakończony, gdy zatwierdzono wszystkie rundy i sprinty z jego kalendarza; pozostałych sezonów w ogóle nie pobieramy
  const over = (s) => { const own = races.filter((r) => r.season_id === s.id); return own.length > 0 && own.every((r) => r.status === 'completed'); };
  // od najstarszego sezonu (kolejność rozegrania)
  const load = (seasons) => Promise.all(seasons.filter(over).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).map((s) => loadSeasonBundle(s.id)));
  const [f1, lmu] = await Promise.all([load(f1Seasons), load(lmuSeasons)]);
  return { f1, lmu, endurance };
}

export function HallOfFamePage() {
  const data = useAsync(loadHallOfFame, []);
  let body;
  if (data.loading) body = html`<${Loader} />`;
  else if (data.error) body = html`<${ErrorBox} error=${data.error} />`;
  else body = html`<${HallOfFame} d=${data.data} />`;
  return html`<div>
    <div class="section-head hof-head">
      <div class="wrap section-head-inner">
        <div class="section-title"><span class="series-chip hof-chip"><${Trophy} /></span><h1>Galeria sław</h1></div>
      </div>
    </div>
    <div class="wrap page">${body}</div>
  </div>`;
}

function HallOfFame({ d }) {
  const crews = d.endurance.finished.flatMap((ev) => d.endurance.crewsOf(ev.id).filter((c) => c.hall_of_fame).map((crew) => ({ ev, crew })));
  const leagues = [['f1', 'F1', 'Formuła 1', d.f1], ['lmu', 'LMU', 'Le Mans Ultimate', d.lmu]].filter(([, , , list]) => list.length);
  if (!leagues.length && !crews.length) return html`<${Empty}>Galeria sław zapełni się po pierwszym zakończonym sezonie.<//>`;
  return html`
    ${leagues.map(([series, chip, name, list]) => html`<section class="hof-section" key=${series}>
      <h2><span class=${`series-chip ${series}`}>${chip}</span> ${name}</h2>
      ${list.map((b) => html`<${Season} key=${b.season.id} b=${b} />`)}
    </section>`)}
    ${crews.length ? html`<section class="hof-section">
      <h2><span class="series-chip lmu">LMU</span> Endurance</h2>
      <div class="hof-crews">${crews.map(({ ev, crew }) => html`<${Crew} key=${crew.id} ev=${ev} crew=${crew} d=${d.endurance} />`)}</div>
    </section>` : null}`;
}

const Trophy = () => html`<svg class="hof-trophy" viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true">
  <path d="M6 3h12v2h4v3a5 5 0 0 1-4.6 5 6.5 6.5 0 0 1-4 3v2H17v3H7v-3h3.6v-2a6.5 6.5 0 0 1-4-3A5 5 0 0 1 2 8V5h4V3Zm0 4H4v1c0 1.3.9 2.4 2.1 2.8L6 9.5V7Zm12 0v2.5l-.1 1.3A3 3 0 0 0 20 8V7h-2Z" /></svg>`;

/** Sezon: numer, mistrz kierowców i mistrz konstruktorów (F1) albo mistrz każdej klasy (LMU). */
function Season({ b }) {
  const { season } = b;
  const [, word, no] = /^(.*?)(?:^|\s)(\d{1,4})$/.exec(season.name.trim()) ?? [null, season.name, '']; // „Sezon 2” → duża dwójka; „Sezon 2026/27” zostaje w całości
  const st = season.series === 'f1' && computeStandings(b);
  const team = st && b.teamById.get(st.teams[0]?.team_id);
  const same = st && st.drivers[0]?.team_id === team?.id; // mistrz jechał w mistrzowskim zespole — to samo auto drugi raz niepotrzebne
  return html`<article class=${`hof-season ${season.series}`}>
    <h3 class="hof-no"><a href=${`${seriesBase(season.series)}/klasyfikacja`} title="Pełna klasyfikacja" onClick=${() => rememberSeason(season.series, season.id)}>
      <span>${word}</span> ${no ? html`<b class=${no.length > 2 ? 'long' : ''}>${no}</b>` : null}</a></h3>
    ${st ? html`
      <${Champion} b=${b} st=${st} what="Mistrz kierowców" cls=${team ? 'main' : ''} />
      ${team ? html`<${Title} cls=${`team ${same ? 'same' : ''}`} what="Mistrz konstruktorów" row=${st.teams[0]} color=${team.color}
        car=${same ? null : carPhoto(team)} name=${team.name} href=${teamHref('f1', team.id)} logo=${html`<${TeamLogo} team=${team} size=${40} />`} />` : null}`
      : seasonClasses(season).map((c) => html`<${Champion} key=${c} b=${classBundle(b, c)} carCls=${c} what="Mistrz" />`)}
  </article>`;
}

/** Pierwszy kierowca klasyfikacji (całej F1 albo jednej klasy LMU), jego auto oraz 2. i 3. miejsce. */
function Champion({ b, st = computeStandings(b), carCls, ...rest }) {
  const [top, ...next] = st.drivers;
  const badge = carCls ? html`<${ClassBadge} id=${carCls} />` : null;
  if (!top) return html`<${Title} ...${rest} what="Brak wyników" badge=${badge} color=${carClass(carCls)?.color} />`;
  const team = b.teamById.get(top.team_id);
  const nick = (row) => b.driverById.get(row.driver_id)?.nick ?? '?';
  const link = (row) => `#/kierowca/${row.driver_id}`;
  return html`<${Title} ...${rest} badge=${badge} color=${team?.color || carClass(carCls)?.color} row=${top} name=${nick(top)} href=${link(top)}
    car=${carPhoto(team) ?? html`<div class="hof-car hof-cup"><${Trophy} /></div>`}
    tag=${team ? html`<${TeamTag} team=${team} base=${seriesBase(b.season.series)} />` : null}
    next=${next.length ? next.slice(0, 2).map((row, i) => html`<li><span class=${`pos pos-${i + 2}`}>${i + 2}</span><a href=${link(row)}>${nick(row)}</a><span>${row.points}</span></li>`) : null} />`;
}

const carPhoto = (team) => (team?.car_url ? html`<img class="hof-car" src=${team.car_url} alt="" loading="lazy" onLoad=${keepCar} />` : null);

/** Jeden tytuł: kto, w czym, punkty i auto na tle w barwach zespołu. */
function Title({ cls = '', what, badge, name, href, logo, tag, row, next, color, car }) {
  return html`<div class=${`hof-title ${cls}`} style=${{ '--team': color || 'var(--gold)', '--len': name?.length }}><div class="hof-in">
    ${car}
    <div class="hof-what">${row ? html`<${Trophy} />` : null}${what} ${badge}</div>
    ${name ? html`<a class="hof-name" href=${href}>${logo}<span>${name}</span></a>` : null}
    ${tag ? html`<div class="hof-tag">${tag}</div>` : null}
    ${row ? html`<div class="hof-score"><span><b>${row.points}</b> pkt</span>${row.wins ? html`<span><b>${row.wins}</b> ${plural(row.wins, 'wygrana', 'wygrane', 'wygranych').split(' ')[1]}</span>` : null}</div>` : null}
    ${next ? html`<ol class="hof-next" start="2">${next}</ol>` : null}
  </div></div>`;
}

/** Wynik Endurance wybrany przez admina: zdjęcie auta z miejscem, event i skład. */
function Crew({ ev, crew, d }) {
  const track = d.trackById.get(ev.track_id);
  const { position_class: pos, position_overall: overall } = crew;
  const hours = ev.duration_hours && !/\d\s*h/i.test(ev.name) ? formatHours(ev.duration_hours) : null; // zwykle jest już w nazwie („6H Monza”)
  return html`<article class=${`hof-crew ${pos ? `p${pos}` : ''}`}>
    <div class="hof-photo">
      ${crew.car_image_url ? html`<img src=${crew.car_image_url} alt="" loading="lazy" onLoad=${({ currentTarget: i }) => i.classList.toggle('cutout', i.naturalWidth / i.naturalHeight > 2.6) /* wycięte auto z boku, a nie zdjęcie */} />` : null}
      <div class="hof-result">${pos ? html`<b>P${pos}</b> <span>w klasie</span>` : null} <${ClassBadge} id=${crew.car_class} />${overall && overall !== pos ? html` <span class="muted">P${overall} ogólnie</span>` : null}</div>
    </div>
    <div class="hof-crew-body">
      <h3><a href=${`#/lmu/endurance/wyniki/${ev.id}`}>${ev.name}</a></h3>
      <div class="muted">${[crew.car_model, hours].filter(Boolean).join(' · ')}</div>
      <ul>${(crew.driver_ids || []).map((id) => d.driverById.get(id)).filter(Boolean).map((x) => html`<li><a href=${`#/kierowca/${x.id}`}>${x.nick}</a></li>`)}</ul>
      <div class="hof-where muted small">${track ? html`<${Flag} code=${track.country_code} size=${18} /> ${track.name}` : null}${ev.start_at ? html`<span>${formatDate(ev.start_at, false)}</span>` : null}</div>
    </div>
  </article>`;
}
