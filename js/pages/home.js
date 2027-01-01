import { useState, useMemo, useEffect, useRef } from '../../vendor/preact-htm.js';
import {
  html, useAsync, loadCurrentBundle, loadSeasonBundle, seasonBase, Loader, SeasonWip, seasonReady, raceLabel, seriesBase, Flag, TeamTag, PosBadge, Countdown, longDate, plural, driverSeat,
  enduranceTimeState, raceTimeState, formatHours, streamsFromUrl, watchUrl, youtubeId, StreamLinks, LiveBadge, localCars, localCar, siteOn, showRest,
} from '../ui.js';
import { computeStandings, carClass, seasonClasses, seasonStyle, isSingleEvent, isSprint } from '../scoring.js';
import { classBundle } from './league.js';
import { loadEndurance } from './endurance.js';
import { loadLobbies, lobbyState, lobbyMeta, loadEvents, activeEvents } from './other.js';
import { loadPosts, Announcements } from './announcements.js';
import { postOnHome } from './signup.js';
import { DotdButton } from './dotd.js';
import { DISCORD_INVITE } from '../config.js';

// logo Discorda (Simple Icons, CC0)
const DISCORD_ICON = 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z';

// „Sim Sport Polska” literami z podpisu pod logo SSP. Każde słowo osobno, bo na telefonie ostatnie przechodzi do drugiego wiersza.
// Litery są narysowane prosto, na wysokość 100, a pochyla je skewX; liczba to szerokość słowa.
const WORDMARK = [
  [449, 'M0 0h142v27h-98v11h98v62h-142v-26h97v-11h-97zM170 0h45v100h-45zM241 0h208v100h-44v-73h-38v73h-44v-73h-38v73h-44z'],
  [808, 'M0 0h142v27h-98v11h98v62h-142v-26h97v-11h-97zM168 0h142v65h-98v35h-44zm44 27v12h54v-12zM335 0h142v100h-142zm44 27v47h54v-47zM503 0h143v70h-20l42 30h-48l-71-51h52v-22h-54v73h-44zM667 0h141v27h-47v73h-44v-73h-50z'],
  [963, 'M0 0h142v65h-98v35h-44zm44 27v12h54v-12zM168 0h142v100h-142zm44 27v47h54v-47zM336 0h45v74h73v26h-118zM481 0h142v27h-98v11h98v62h-142v-26h97v-11h-97zM649 0h44v35l43-35h58l-53 48l74 52h-48l-74-53v53h-44zM823 0h140v100h-43v-30h-53v30h-44zm44 27v17h52v-17z'],
];

/**
 * Auto gotowe do przejazdu: bez pustego miejsca nad i pod autem (koła stoją na krawędzi paska), lekko rozmyte w poziomie i ze smugą z tyłu.
 * Rysowane raz, przed startem, więc sama jazda to tylko przesuwanie gotowego obrazka. `k` to skala.
 */
async function paintCar(url, k) {
  const img = await createImageBitmap(await localCar(url));
  const layer = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) });
  const g = layer(100, img.height).getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 100, img.height);
  const rows = []; // wiersze zdjęcia, w których coś widać
  g.getImageData(0, 0, 100, img.height).data.forEach((v, i) => { if (i % 4 === 3 && v > 40) rows.push(Math.floor(i / 400)); });
  const top = rows[0], high = rows[rows.length - 1] + 1 - top;

  const q = devicePixelRatio * 0.75; // 3/4 rozdzielczości ekranu: obrazek jest o połowę lżejszy, a w ruchu prawie tego nie widać
  const px = k * q, tail = 90 * px, blur = 5 * px;
  const z = Math.min(270 / img.width, 76 / high) * px, w = img.width * z, h = Math.round(high * z);
  const car = layer(tail + w + blur, h), c = car.getContext('2d');
  const put = (x, alpha) => { c.globalAlpha = alpha; c.drawImage(img, 0, top, img.width, high, x, 0, w, h); };
  c.imageSmoothingQuality = 'high';
  c.globalCompositeOperation = 'lighter'; // auto: średnia z 5 lekko przesuniętych kopii
  for (let i = 0; i < 5; i++) put(tail + (blur * i) / 4, 0.2);
  c.globalCompositeOperation = 'destination-over'; // smuga: coraz słabsze kopie pod spodem
  for (let i = 1; i < 34; i++) put(tail * (1 - i / 33), 0.04 * (1 - i / 34));
  car.style.height = `${h / q}px`;
  return car;
}

/**
 * Auta z bieżących sezonów F1 i LMU przejeżdżające po dolnej krawędzi paska z nazwą ligi: w losowej kolejności i losowych odstępach,
 * tylko te, których zdjęcia są już w przeglądarce (localCars). Gdy nie ma żadnego albo system prosi o ograniczenie animacji, pasek
 * zostaje bez aut. Jadące auto to kilkadziesiąt klatek na sekundę, dlatego po 10 autach jest koniec do następnego wejścia (strona
 * zostawiona na drugim monitorze niczego nie obciąża).
 */
function HeroCars({ teams }) {
  const box = useRef(null);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    let timer = 0, gone = false, n = 0, cars = [];
    const next = async () => {
      let wait = 2000; // nic nie ruszyło: paska nie widać (karta w tle, strona przewinięta) albo nie ma zdjęć (mogą się wczytać w innej karcie)
      if (!document.hidden && box.current.getBoundingClientRect().bottom > 0) {
        if (!cars.length) cars = (await localCars(teams)).map((url) => [Math.random(), url]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
        const k = innerWidth < 760 ? 0.56 : 1; // na telefonie auto jest mniejsze i jedzie wolniej
        const car = cars.length ? await paintCar(cars[n++ % cars.length], k).catch(() => null) : null;
        if (gone) return;
        if (car) {
          wait = 5000 + Math.random() * 25000; // następne wyjeżdża po 5–30 s, więc czasem jedno jedzie za drugim
          box.current.append(car);
          const ms = ((innerWidth + car.clientWidth) / (300 * k)) * 1000; // 300 pikseli na sekundę
          // fill: na końcu auto zostaje za prawą krawędzią, dopóki nie zniknie (inaczej mogłoby mignąć z lewej)
          car.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(100vw)' }], { duration: ms, fill: 'forwards' }).onfinish = () => car.remove();
        }
      }
      if (n < 10) timer = setTimeout(next, wait);
    };
    timer = setTimeout(next, 1500);
    return () => { gone = true; clearTimeout(timer); };
  }, []);
  return html`<div class="hero-cars" ref=${box} aria-hidden="true"></div>`;
}

export function HomePage() {
  const data = useAsync(async () => {
    // wszystko równolegle: bieżący sezon F1, bieżący sezon LMU (po jednym zapytaniu), Endurance, transmisje i ogłoszenia
    const [f1, lmu, endurance, lobbies, posts, events] = await Promise.all([loadCurrentBundle('f1'), loadCurrentBundle('lmu'), loadEndurance(), loadLobbies(), loadPosts(), loadEvents()]);
    // trwające wydarzenia „Inne”: kalendarz w nadchodzących, serie dodatkowo z klasyfikacją w bieżących sezonach
    const other = await Promise.all(activeEvents(events).map((e) => loadSeasonBundle(e.season.id)));
    return { f1, lmu, endurance, lobbies, posts, other };
  }, []);
  const d = data.data;
  const news = d ? d.posts.filter((p) => postOnHome(p)) : []; // ogłoszenia z formularzem — do końca zapisów

  return html`
    <section class="hero hero-compact">
      <div class="hero-bg"></div>
      ${d && siteOn(d.f1 || d.lmu, 'hero_cars') ? html`<${HeroCars} teams=${[d.f1, d.lmu].flatMap((b) => b?.teams || [])} />` : null}
      <div class="wrap hero-inner">
        <div class="hero-main">
          <h1 class="hero-title" aria-label="Sim Sport Polska">
            ${WORDMARK.map(([w, d]) => html`<svg viewBox=${`-87 0 ${w + 87} 100`} style=${`width:${(w + 87) / 100}em`} aria-hidden="true"><path transform="skewX(-41)" d=${d} /></svg>`)}
          </h1>
          <p class="hero-tag">F1 · Le Mans Ultimate</p>
        </div>
        <div class="hero-join">
          <span>Dołącz do nas na</span>
          <a class="btn-discord" href=${DISCORD_INVITE} target="_blank" rel="noopener">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d=${DISCORD_ICON} /></svg> Discord
          </a>
        </div>
      </div>
    </section>

    <div class="wrap page">
      ${!d ? html`<${Loader} />` : null}
      ${d ? html`<div class=${`home-grid ${news.length ? 'has-news' : ''}`}>
        <section class="home-col home-up">
          <${Events} d=${d} />
        </section>
        ${news.length ? html`<section class="home-col home-news"><${Announcements} posts=${news} /></section>` : null}
        <section class="home-col home-seasons">
          <div class="page-head"><h2>Bieżące sezony</h2></div>
          <${SeasonCard} series="f1" b=${d.f1} />
          <${SeasonCard} series="lmu" b=${d.lmu} />
          ${d.other.filter((b) => !isSingleEvent(b.season) && b.sessions.some((r) => r.status === 'completed')).map((b) => html`<${SeasonCard} key=${b.season.id} series="inne" b=${b} />`)}
        </section>
      </div>` : null}
    </div>
  `;
}

// ---------- nadchodzące wydarzenia (wszystkie serie) ----------

/** Skróty na plakietkach. Kolory są w style.css (.type-…). */
const EVENT_TYPE = { f1: 'F1', lmu: 'LMU', end: 'END', inne: 'EVENT', lobby: 'LIVE' };
const TypeChip = ({ type }) => html`<span class=${`type-chip type-${type}`}>${EVENT_TYPE[type]}</span>`;

/** Od najbliższego, a bez terminu na końcu. */
const byDate = (a, b) => (a.date ? new Date(a.date) : Infinity) - (b.date ? new Date(b.date) : Infinity);
/** Dzień wydarzenia jako klucz (bez terminu: ''). */
const dayOf = (it) => (it.date ? new Date(it.date).toDateString() : '');

/** Sesje ligi / wydarzenia „Inne” w danym stanie czasowym ('upcoming' + bez terminu, albo 'live'). */
function leagueItems(b, type, live) {
  if (!b) return [];
  const now = Date.now();
  const other = b.season.series === 'inne';
  // sprinty to osobne pozycje (weekend sprinterski: sprint, potem wyścig główny)
  return b.sessions
    .filter((r) => {
      const st = raceTimeState(r, now);
      return live ? st === 'live' : st === 'upcoming' || st === 'unscheduled';
    })
    .map((r) => {
      const t = b.trackById.get(r.track_id);
      const round = isSingleEvent(b.season) && !isSprint(r) ? null : raceLabel(b.season, r); // w pojedynczym wydarzeniu bez numeru rundy
      return {
        // kafelek kalendarza jest jeden na rundę (sprint pokazany w kafelku wyścigu głównego)
        key: r.id, type, date: r.race_date, href: `${seasonBase(b.season)}/kalendarz/${(b.races.find((x) => x.round === r.round) || r).id}`,
        // liga: tor w tytule, a runda pod nim; wydarzenie „Inne”: nazwa wydarzenia, a pod nią runda i tor
        title: other ? b.season.name : t?.name ?? round,
        sub: [(other || t) && round, (other || !t) && (t?.name ?? 'Tor do ustalenia')].filter(Boolean).join(' · '),
        flag: t?.country_code, map: t?.layout_url,
        links: r, race: r, b, // wyścig: głosowanie na kierowcę dnia
      };
    });
}

/** Wszystkie wydarzenia: trwające teraz i nadchodzące (czas trwania minął → znika z obu list, czeka na wyniki). */
function collectEvents(d) {
  const e = d.endurance;
  const now = Date.now();
  const endItem = (ev) => {
    const t = e.trackById.get(ev.track_id);
    const crews = e.crewsOf(ev.id).length;
    return {
      key: ev.id, type: 'end', date: ev.start_at, href: `#/lmu/endurance/kalendarz/${ev.id}`,
      title: ev.name, flag: t?.country_code, map: t?.layout_url,
      sub: [t?.name, ev.duration_hours ? formatHours(ev.duration_hours) : null, crews ? `${plural(crews, 'zespół', 'zespoły', 'zespołów')} SSP` : null].filter(Boolean).join(' · '),
      links: streamsFromUrl(ev.stream_url),
    };
  };
  const endState = (ev) => enduranceTimeState(ev, now);
  const lobbyItem = (l) => ({ key: l.id, type: 'lobby', date: l.start_at, href: `#/inne/lobby/${l.id}`, title: l.title, sub: lobbyMeta(l) || 'Transmisja', links: l });
  const leagues = (live) => [
    ...leagueItems(d.f1, 'f1', live),
    ...leagueItems(d.lmu, 'lmu', live),
    ...d.other.flatMap((b) => leagueItems(b, 'inne', live)),
  ];
  return {
    live: [
      ...d.lobbies.filter((l) => lobbyState(l, now) === 'live').map(lobbyItem),
      ...leagues(true),
      ...e.upcoming.filter((ev) => endState(ev) === 'live').map(endItem),
    ].sort(byDate),
    upcoming: [
      ...leagues(false),
      ...e.upcoming.filter((ev) => ['upcoming', 'unscheduled'].includes(endState(ev))).map(endItem),
      ...d.lobbies.filter((l) => lobbyState(l, now) === 'scheduled').map(lobbyItem),
    ].sort(byDate),
  };
}

function Events({ d }) {
  const { live, upcoming } = collectEvents(d);
  return html`
    ${live.length ? html`<div class="page-head"><h2>Trwa teraz</h2></div>
      <div class="live-list">${live.map((it) => html`<${LiveTile} key=${it.key} it=${it} />`)}</div>` : null}
    <div class="page-head"><h2>Nadchodzące wydarzenia</h2></div>
    <${Upcoming} items=${upcoming} />
  `;
}

/** Trwające wydarzenie: kafelek w proporcjach YouTube, transmisja (wyciszona) w tle i przycisk „Oglądaj”. */
function LiveTile({ it }) {
  const yt = youtubeId(it.links?.youtube_url);
  const watch = watchUrl(it.links);
  return html`<article class=${`live-tile live-${it.type} ${yt ? 'has-video' : ''}`}>
    ${yt ? html`<iframe class="live-bg" tabindex="-1" aria-hidden="true" title="" allow="autoplay; encrypted-media"
      src=${`https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&mute=1&controls=0&playsinline=1&loop=1&playlist=${yt}&modestbranding=1&rel=0&disablekb=1`}></iframe>` : null}
    <div class="live-shade"></div>
    <div class="live-content">
      <div class="live-top"><${LiveBadge} /><${TypeChip} type=${it.type} /></div>
      <h3><a href=${it.href}>${it.title}</a></h3>
      <div class="live-sub"><${Flag} code=${it.flag} size=${16} /> ${it.sub}</div>
      <div class="live-actions">
        <${StreamLinks} links=${it.links} main />
        <${DotdButton} b=${it.b} race=${it.race} />
        ${watch ? null : html`<a class="btn btn-sm" href=${it.href}>Szczegóły →</a>`}
      </div>
    </div>
  </article>`;
}

const NEXT = 6; // tyle wydarzeń jest na liście pod najbliższym; pozostałe otwierają się w oknie (jak ogłoszenia), więc strona nie rośnie razem z terminarzem

function Upcoming({ items }) {
  if (!items.length) return html`<div class="empty">Brak zaplanowanych wydarzeń.</div>`;
  const [first] = items;
  const soon = first.date && new Date(first.date) > new Date();
  const list = soon ? items.slice(1) : items; // najbliższe wydarzenie jest w dużej karcie
  let shown = list.filter((it, i) => i < NEXT || (it.date && dayOf(it) === dayOf(list[NEXT - 1]))).length; // ostatni dzień w całości
  if (shown === list.length - 1) shown++; // ostatnie wydarzenie zajmuje tyle samo miejsca co przycisk
  const rest = list.slice(shown);
  return html`
    ${soon ? html`<a class=${`next-card type-${first.type}`} href=${first.href}>
      <div class="next-when"><${TypeChip} type=${first.type} /> ${longDate(first.date)}</div>
      <h3>${first.title}</h3>
      <div class="next-info"><${Flag} code=${first.flag} size=${22} />${first.sub}</div>
      <${Countdown} to=${first.date} />
      ${first.map ? html`<div class="next-map"><img src=${first.map} alt="" /></div>` : null}
    </a>` : null}
    ${shown ? html`<${Agenda} items=${list.slice(0, shown)} />` : null}
    ${rest.length ? html`<button type="button" class="btn show-more" onClick=${() => openMonths(rest)}>Pokaż jeszcze ${plural(rest.length, 'wydarzenie', 'wydarzenia', 'wydarzeń')}</button>` : null}
  `;
}

/** Wydarzenia, których nie ma na stronie: okno z listą na każdy miesiąc. */
function openMonths(items) {
  const months = groups(items, (it) => (it.date ? new Date(it.date).toLocaleString('pl-PL', { month: 'long', year: 'numeric' }) : 'Termin do ustalenia'));
  showRest('Pozostałe wydarzenia', months, (m) => html`<section key=${m.key} class="agenda-month">
    ${months.length > 1 ? html`<h3>${m.key}</h3>` : null}<${Agenda} items=${m.items} />
  </section>`);
}

/** Kolejne grupy wydarzeń o tym samym kluczu (lista jest już posortowana). */
function groups(items, keyOf) {
  const out = [];
  for (const it of items) {
    const key = keyOf(it);
    if (out.at(-1)?.key !== key) out.push({ key, items: [] });
    out.at(-1).items.push(it);
  }
  return out;
}

const WEEK = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'so'];

/** Wydarzenia dzień po dniu: data raz, a przy niej wszystko, co się wtedy dzieje. */
function Agenda({ items }) {
  return html`<ol class="agenda">
    ${groups(items, dayOf).map(({ key, items: list }) => {
      const d = key && new Date(key);
      return html`<li key=${key} class=${d ? null : 'undated'}>
        <div class="agenda-date">${d ? html`<b>${d.getDate()}</b><span>${d.toLocaleString('pl-PL', { month: 'short' }).replace('.', '')}<br />${WEEK[d.getDay()]}</span>` : html`<span>termin<br />do ust.</span>`}</div>
        <div>${list.map((it) => html`<a key=${it.key} href=${it.href}>
          <${TypeChip} type=${it.type} />
          <b>${it.title}</b>
          <span class="agenda-info"><${Flag} code=${it.flag} size=${16} />${it.sub}</span>
          ${d ? html`<time>${new Date(it.date).toLocaleString('pl-PL', { hour: '2-digit', minute: '2-digit' })}</time>` : null}
        </a>`)}</div>
      </li>`;
    })}
  </ol>`;
}

// ---------- wyniki bieżących sezonów ----------

const HEAD = { f1: ['F1', '', 'Formuła 1'], lmu: ['LMU', 'lmu', 'Liga LMU'] };

/** Karta bieżącego sezonu: czołówka klasyfikacji, przed pierwszym wyścigiem data startu, a bez kalendarza lub zespołów — „trwają prace”. */
function SeasonCard({ series, b }) {
  const [chip, chipClass, name] = HEAD[series] || ['EVENT', 'inne', b.season.name];
  const base = b ? seasonBase(b.season) : seriesBase(series);
  const done = b ? b.races.filter((r) => r.status === 'completed').length : 0;
  const started = b?.sessions.some((r) => r.status === 'completed');
  return html`<article class="card home-card">
    <header class="home-card-head">
      <span class=${`series-chip ${chipClass}`}>${chip}</span>
      <b>${name}</b>
      ${b && HEAD[series] ? html`<span class="muted">${b.season.name}</span>` : null}
      ${started ? html`<span class="home-rounds muted" style=${{ '--done': `${(done / b.races.length) * 100}%` }}>${done} z ${plural(b.races.length, 'rundy', 'rund', 'rund')}</span>` : null}
    </header>
    ${!seasonReady(b) ? html`<${SeasonWip} compact />` : !started ? html`<${SeasonStart} b=${b} />`
      : seasonStyle(b.season) === 'lmu' ? html`<${ClassTop} b=${b} />` : html`<${F1Top} b=${b} />`}
    <a class="more" href=${`${base}/${started ? 'klasyfikacja' : 'kalendarz'}`}>${started ? 'Pełna klasyfikacja' : seasonReady(b) ? 'Kalendarz sezonu' : `Sekcja ${chip}`} →</a>
  </article>`;
}

/** Przed pierwszym wyścigiem: kiedy i gdzie sezon się zaczyna. */
function SeasonStart({ b }) {
  const [race] = b.sessions;
  const t = b.trackById.get(race.track_id);
  return html`<div class="home-start"><span class="field-label">Start sezonu</span><b>${longDate(race.race_date)}</b>
    ${t ? html`<span><${Flag} code=${t.country_code} size=${18} /> ${t.name}</span>` : null}</div>`;
}

const Row = ({ pos, color, points, children }) => html`<li style=${{ '--team': color || '#888' }}><${PosBadge} pos=${pos} />${children}<b class="pts">${points}</b></li>`;
const Who = ({ b, id }) => html`<a class="mini-who" href=${`#/kierowca/${id}`}>${b.driverById.get(id)?.nick ?? '?'}</a>`;
const TOP = 5;

function F1Top({ b }) {
  const st = useMemo(() => computeStandings(b), [b]);
  return html`<div class="home-card-cols">
    <div><h3>Kierowcy</h3><ol class="mini-list">${st.drivers.slice(0, TOP).map((d, i) => html`<${Row} key=${d.driver_id} pos=${i + 1} color=${driverSeat(b, d.driver_id).team?.color} points=${d.points}><${Who} b=${b} id=${d.driver_id} /><//>`)}</ol></div>
    <div><h3>${b.season.series === 'f1' ? 'Konstruktorzy' : 'Zespoły'}</h3><ol class="mini-list">${st.teams.slice(0, TOP).map((t, i) => html`<${Row} key=${t.team_id} pos=${i + 1} points=${t.points}><${TeamTag} team=${b.teamById.get(t.team_id)} season=${b.season} /><//>`)}</ol></div>
  </div>`;
}

function ClassTop({ b }) {
  const classes = seasonClasses(b.season);
  const [cls, setCls] = useState(classes[0]);
  const st = useMemo(() => computeStandings(classBundle(b, cls)), [b, cls]);
  return html`
    ${classes.length > 1 ? html`<div class="home-classes">
      ${classes.map((c) => html`<button type="button" class=${`class-pill ${c === cls ? 'active' : ''}`} style=${{ '--cls': carClass(c)?.color }} onClick=${() => setCls(c)}>${carClass(c)?.label}</button>`)}
    </div>` : null}
    ${st.drivers.length ? html`<ol class="mini-list with-car">${st.drivers.slice(0, TOP).map((d, i) => html`<${Row} key=${d.driver_id} pos=${i + 1} points=${d.points}>
      <${Who} b=${b} id=${d.driver_id} /><${TeamTag} team=${b.teamById.get(d.team_id)} season=${b.season} /><//>`)}</ol>`
      : html`<p class="muted small">Klasyfikacja pojawi się po pierwszym wyścigu.</p>`}`;
}
