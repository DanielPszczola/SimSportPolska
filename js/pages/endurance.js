import { useEffect, useRef } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { html, useAsync, cached, plural, Loader, ErrorBox, Empty, Flag, Countdown, formatDate, formatHours, AutoVideo, ZoomImage, youtubeId, enduranceTimeState, LiveBadge } from '../ui.js';
import { carClass } from '../scoring.js';
import { SectionHead, LmuTopNav } from './section.js';

// LMU Endurance: wyścigi długodystansowe, w których jadą zespoły Sim Sport Polska (w barwach ligi).
// Adresy: #/lmu/endurance/kalendarz[/<event>]  i  #/lmu/endurance/wyniki[/<event>]
// Samo #/lmu/endurance: kalendarz, a gdy nic nie jest zaplanowane — wyniki.

const CLASS_ORDER = ['HY', 'LMP', 'GT3'];

export const loadEndurance = () => cached('endurance', fetchEndurance);

async function fetchEndurance() {
  const [events, crews, tracks, drivers] = await Promise.all([
    db.list('endurance_events', { order: ['start_at'] }),
    db.list('endurance_crews', { order: ['created_at'] }),
    db.list('tracks'),
    db.list('drivers'),
  ]);
  const start = (e, none = 0) => new Date(e.start_at || none);
  return {
    upcoming: events.filter((e) => e.status !== 'finished').sort((a, c) => start(a, 8.64e15) - start(c, 8.64e15)), // bez terminu = na końcu
    finished: events.filter((e) => e.status === 'finished').sort((a, c) => start(c) - start(a)),
    // zespoły w kolejności klas: Hypercar, LMP, GT3
    crewsOf: (id) => crews.filter((c) => c.event_id === id).sort((a, c) => CLASS_ORDER.indexOf(a.car_class) - CLASS_ORDER.indexOf(c.car_class) || a.name.localeCompare(c.name)),
    tracks,
    trackById: new Map(tracks.map((t) => [t.id, t])),
    driverById: new Map(drivers.map((d) => [d.id, d])),
  };
}

const SUBNAV = [['kalendarz', 'Kalendarz'], ['wyniki', 'Wyniki']];

export function EnduranceSection({ parts }) {
  const [sub, focusId] = parts;
  const { loading, error, data: d } = useAsync(loadEndurance, []);
  // zakładka z adresu, a bez niej: kalendarz, o ile coś jest zaplanowane, w przeciwnym razie wyniki
  const tab = SUBNAV.some(([id]) => id === sub) ? sub : d && (d.upcoming.length || !d.finished.length ? 'kalendarz' : 'wyniki');
  const list = d && (tab === 'wyniki' ? d.finished : d.upcoming);

  return html`<div class="section-lmu">
    <${SectionHead} series="lmu" top=${html`<${LmuTopNav} active="endurance" />`}
      nav=${html`<nav class="wrap subnav">${SUBNAV.map(([id, label]) => html`<a href=${`#/lmu/endurance/${id}`} class=${tab === id ? 'active' : ''}>${label}</a>`)}</nav>`} />
    <div class="wrap page">
      ${loading ? html`<${Loader} />`
        : error ? html`<${ErrorBox} error=${error} />`
          : list.length ? html`<div class="end-list">${list.map((ev) => html`<${EnduranceEvent} key=${ev.id} ev=${ev} d=${d} focused=${ev.id === focusId} />`)}</div>`
            : html`<${Empty}>${tab === 'wyniki' ? 'Wyniki pojawią się po pierwszym zakończonym evencie.' : 'Brak zaplanowanych wyścigów długodystansowych.'}<//>`}
    </div>
  </div>`;
}

export function ClassBadge({ id }) {
  const c = carClass(id);
  return c ? html`<span class="class-badge" style=${{ '--cls': c.color }}>${c.label}</span>` : null;
}

/** Długość wyścigu, o ile nie ma jej już w nazwie eventu („6H Monza”). */
export const extraHours = (ev) => (ev.duration_hours && !/\d\s*h/i.test(ev.name) ? formatHours(ev.duration_hours) : null);

/** Zdjęcie auta zespołu; auto wycięte z tła (bardzo szeroki obrazek) dostaje klasę „cutout” i nie jest przycinane. */
export const CrewPhoto = ({ crew }) => (crew.car_image_url ? html`<img src=${crew.car_image_url} alt="" loading="lazy"
  onLoad=${({ currentTarget: i }) => i.classList.toggle('cutout', i.naturalWidth / i.naturalHeight > 2.6)} />` : null);

/** Wersja toru dla klasy auta — każda klasa ma osobny wpis toru (własna nitka i film z przejazdu). */
const trackFor = (d, base, cls) => (base && d.tracks.find((x) => x.name === base.name && x.category === cls)) || null;

/** Event: termin, tor, nitka i przejazdy, a obok zespoły SSP — w kalendarzu z numerem auta, w wynikach z miejscem. */
function EnduranceEvent({ ev, d, focused }) {
  const ref = useRef(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'start' });
  }, [focused]);
  const track = d.trackById.get(ev.track_id);
  const crews = d.crewsOf(ev.id);
  const finished = ev.status === 'finished';
  const state = finished ? 'over' : enduranceTimeState(ev);
  const where = [track?.name, extraHours(ev)].filter(Boolean).join(' · ');
  // jedna nitka: z toru przypisanego do eventu, a gdy jej nie ma — z pierwszej wersji toru, która ją ma; filmy: po jednym na klasę
  const layout = track?.layout_url || CLASS_ORDER.map((cls) => trackFor(d, track, cls)?.layout_url).find(Boolean);
  const films = CLASS_ORDER.filter((cls) => crews.some((c) => c.car_class === cls)).map((cls) => trackFor(d, track, cls)).filter((t) => youtubeId(t?.video_url));
  return html`<article ref=${ref} class=${`end-event ${focused ? 'focused' : ''}`} id=${`event-${ev.id}`}>
    <div class="end-info">
      <div class="end-date">${ev.start_at ? formatDate(ev.start_at, !finished) : 'Termin do ustalenia'}${state === 'live' ? html` <${LiveBadge} />` : null}</div>
      <h2>${ev.name}</h2>
      ${where ? html`<div class="end-track"><${Flag} code=${track?.country_code} /><span>${where}</span></div>` : null}
      ${ev.notes ? html`<p>${ev.notes}</p>` : null}
      ${!finished && new Date(ev.start_at) > new Date() ? html`<${Countdown} to=${ev.start_at} />` : null}
      ${ev.stream_url ? html`<a class="btn btn-accent btn-sm" href=${ev.stream_url} target="_blank" rel="noopener">▶ ${{ over: 'Powtórka', live: 'Oglądaj' }[state] || 'Oglądaj na żywo'}</a>` : null}
    </div>
    <div class="end-crews">
      ${crews.map((crew) => html`<${Crew} key=${crew.id} crew=${crew} d=${d} finished=${finished} many=${crews.length > 1} />`)}
      ${!crews.length ? html`<p class="end-none">${finished ? 'Brak zespołów.' : 'Zespoły zostaną ogłoszone wkrótce.'}</p>` : null}
    </div>
    ${layout || films.length ? html`<div class="end-media">
      ${layout ? html`<div><${ZoomImage} src=${layout} alt=${`Nitka toru ${track.name}`} /></div>` : null}
      ${films.map((t) => {
        const cls = carClass(t.category).label;
        return html`<div key=${t.id}><${AutoVideo} url=${t.video_url} auto=${false} title=${`${t.name} — ${cls}`} /><span class="video-caption">Przejazd ${cls}</span></div>`;
      })}
    </div>` : null}
  </article>`;
}

// nazwa nadawana w panelu: gdy w evencie jedzie jeden zespół, nic nie mówi
const DEFAULT_NAME = /^Sim Sport Polska( #\d+)?$/i;

/** Zespół SSP: miejsce (w kalendarzu numer auta), auto, skład i zdjęcie. */
function Crew({ crew, d, finished, many }) {
  const { result_status: status, position_class: inClass, position_overall: overall, car_number: no } = crew;
  const out = finished && status && status !== 'FIN'; // DNF, DNS, DSQ
  const pos = finished && !out ? inClass || overall : null;
  const big = out ? status : pos ? `P${pos}` : !finished && no ? `#${no}` : null;
  const facts = finished && !out ? [inClass && overall && overall !== inClass && `P${overall} ogólnie`, crew.laps && plural(crew.laps, 'okrążenie', 'okrążenia', 'okrążeń')].filter(Boolean) : [];
  const drivers = (crew.driver_ids || []).map((id) => d.driverById.get(id)).filter(Boolean);
  return html`<div class=${`end-crew ${out ? 'out' : pos ? `p${pos}` : ''}`}><div class="end-crew-in">
    <div class="end-car"><${CrewPhoto} crew=${crew} /></div>
    <div class="end-place">
      ${big ? html`<b>${big}</b>` : null}
      ${pos ? html`<span>${inClass ? 'w klasie' : 'ogólnie'}</span>` : null}
      <${ClassBadge} id=${crew.car_class} />
      ${finished && !status && !pos ? html`<span class="muted">Wynik jeszcze niewprowadzony</span>` : null}
    </div>
    ${many || !DEFAULT_NAME.test(crew.name) ? html`<div class="end-name">${crew.name}</div>` : null}
    <div>${finished && no ? html`<b class="end-no">#${no}</b> ` : null}${crew.car_model}</div>
    <ul>${drivers.length ? drivers.map((x) => html`<li><a href=${`#/kierowca/${x.id}`}>${x.nick}</a></li>`) : html`<li class="muted">Skład do ustalenia</li>`}</ul>
    ${facts.length || crew.hall_of_fame ? html`<div class="end-facts">${facts.map((f) => html`<span>${f}</span>`)}${crew.hall_of_fame ? html`<a class="badge badge-hof" href="#/galeria">🏆 Galeria sław</a>` : null}</div>` : null}
    ${finished && crew.result_note ? html`<p>${crew.result_note}</p>` : null}
  </div></div>`;
}
