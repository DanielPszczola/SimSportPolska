// Logika punktacji: klasyfikacja wyścigu po karach oraz klasyfikacje sezonu.
// Wszystko liczone jest "w locie" z surowych wyników + kar, więc nałożenie
// lub usunięcie kary od razu zmienia wyniki i klasyfikację generalną.

import { lineupAt } from './lineup.js';

export const DEFAULT_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

// sprint (weekend sprinterski jak we współczesnej F1): punkty dla pierwszej ósemki, bez bonusu za ukończenie;
// punkty za pole i najszybsze okrążenie tylko wtedy, gdy sezon je włączy
export const SPRINT_POINTS = [8, 7, 6, 5, 4, 3, 2, 1];
export const isSprint = (race) => race?.kind === 'sprint';
/** Punkty w sprincie: ustawione w sezonie (seasons.sprint_points), a bez ustawienia jak w F1 (8-7-6-5-4-3-2-1). */
export const sprintPoints = (season) => (season?.sprint_points?.length ? season.sprint_points : SPRINT_POINTS);
/** Punkt za najszybsze okrążenie w sprincie (seasons.sprint_fl_point, sprint_fl_top10); bez ustawienia go nie ma, jak w F1. */
export const sprintFl = (season) => ({ point: Number(season?.sprint_fl_point) || 0, top10: season?.sprint_fl_top10 ?? true });
/** Punkt za pole position w sprincie (seasons.sprint_pole_point); bez ustawienia go nie ma, jak w F1. */
export const sprintPole = (season) => Number(season?.sprint_pole_point) || 0;
/** Punktacja sprintu w skrócie: „8-7-6-5-4-3-2-1”, a z punktami dodatkowymi „8-7-6-5-4-3-2-1 · pole +1 · NO +1”. */
export const sprintPointsLabel = (season) => [
  sprintPoints(season).join('-'),
  sprintPole(season) ? `pole +${sprintPole(season)}` : '',
  sprintFl(season).point ? `NO +${sprintFl(season).point}` : '',
].filter(Boolean).join(' · ');
/** To samo pełnym zdaniem (dymek przy znaczku „Sprint”). */
export const sprintPointsTitle = (season) => {
  const parts = [
    `dla pierwszych ${sprintPoints(season).length} miejsc`,
    sprintPole(season) ? 'za pole position' : '',
    sprintFl(season).point ? `za najszybsze okrążenie${sprintFl(season).top10 ? ' (w TOP 10)' : ''}` : '',
  ].filter(Boolean);
  return `Punkty ${parts.join(', ').replace(/, ([^,]+)$/, ' i $1')}`;
};

export const STATUSES = [
  { id: 'FIN', label: 'Ukończył' },
  { id: 'DNF', label: 'DNF — nie ukończył' },
  { id: 'DNS', label: 'DNS — nie wystartował' },
  { id: 'DSQ', label: 'DSQ — dyskwalifikacja' },
  { id: 'NC', label: 'NC — niesklasyfikowany' },
];

// Klasy samochodów. Sezony F1 mają zawsze klasę F1; w LMU klasa jest zapisana przy każdym wyniku.
export const CAR_CLASSES = [
  { id: 'F1', label: 'Formuła 1', color: '#e10600' },
  { id: 'GT3', label: 'GT3', color: '#f97316' },
  { id: 'LMP', label: 'LMP', color: '#3b82f6' },
  { id: 'HY', label: 'Hypercar', color: '#f5c542' },
];
export const LMU_CLASSES = CAR_CLASSES.filter((c) => c.id !== 'F1');

// Własne klasy wydarzeń z zakładki „Inne” (np. F2, GT4) — nazwa klasy jest jej identyfikatorem.
// Rejestrowane przy wczytaniu wydarzenia, żeby znaczki klas miały właściwy kolor.
const customClasses = new Map();
export const CUSTOM_CLASS_COLOR = '#8b8b9e';
export function registerClasses(defs) {
  for (const d of defs || []) if (d?.id) customClasses.set(d.id, { id: d.id, label: d.label || d.id, color: d.color || CUSTOM_CLASS_COLOR });
}
export const carClass = (id) => CAR_CLASSES.find((c) => c.id === id) || customClasses.get(id) || (id ? { id, label: id, color: CUSTOM_CLASS_COLOR } : undefined);

/**
 * Styl sezonu: 'f1' = zespoły kierowców i klasyfikacja konstruktorów (jedna klasa),
 * 'lmu' = samochody z podziałem na klasy. Wydarzenia „Inne” wybierają styl w ustawieniach (roster_mode).
 */
export const seasonStyle = (season) => {
  if (season?.series === 'inne') return season.roster_mode === 'cars' ? 'lmu' : 'f1';
  return season?.series === 'lmu' ? 'lmu' : 'f1';
};

/** Klasy jadące w sezonie (LMU: 1–3 klasy z ustawień; „Inne” z autami: własne klasy; zespoły: brak podziału). */
export function seasonClasses(season) {
  if (season?.series === 'lmu') return season.classes?.length ? season.classes : ['HY', 'LMP', 'GT3'];
  if (season?.series === 'inne' && season.roster_mode === 'cars') return (season.class_defs || []).map((c) => c.id);
  return [];
}

/** Pojedyncze wydarzenie (Eventy): jeden wyścig, jednorazowe składy — bez klasyfikacji, punktów i profili zespołów. */
export const isSingleEvent = (season) => season?.series === 'inne' && season.event_format === 'single';

/** Czy sezon zbiera punkty: pojedyncze wydarzenie nie ma klasyfikacji, więc punktów ani nie ustawia, ani nie pokazuje. */
export const seasonHasPoints = (season) => !isSingleEvent(season);

/** Typ aut wydarzenia „Inne” w trybie zespołów (np. F2) — jedna klasa dla całego wydarzenia. */
export const seasonCarType = (season) => (season?.series === 'inne' ? season.class_defs?.[0]?.id || null : null);

/** Klasa wyniku: zapisana przy wyniku; sezony F1 zawsze 'F1', wydarzenia „Inne” z zespołami — typ aut wydarzenia. */
export function resultClass(r, season) {
  if (season?.series === 'f1') return 'F1';
  if (season?.series === 'inne' && season.roster_mode !== 'cars') return seasonCarType(season);
  return r.car_class || null;
}

export const PENALTY_TYPES = [
  { id: 'time', label: 'Kara czasowa (+s)' },
  { id: 'points', label: 'Odjęcie punktów' },
  { id: 'dsq', label: 'Dyskwalifikacja z wyścigu' },
  { id: 'warning', label: 'Ostrzeżenie / upomnienie' },
  { id: 'license', label: 'Tylko punkty karne' },
];

/** „1 pkt karny”, „2 pkt karne”, „5 pkt karnych”. */
export function licenseLabel(n) {
  const v = Number(n) || 0;
  const word = v === 1 ? 'karny' : v % 10 >= 2 && v % 10 <= 4 && (v % 100 < 12 || v % 100 > 14) ? 'karne' : 'karnych';
  return `${v} pkt ${word}`;
}

function racePenaltyLabel(p) {
  switch (p.type) {
    case 'time': return `+${p.value}s`;
    case 'points': return `−${p.value} pkt`;
    case 'dsq': return 'DSQ';
    case 'grid': return `Cofnięcie o ${p.value} poz. na starcie`; // dawne decyzje — rodzaju nie ma już na liście
    default: return 'Ostrzeżenie';
  }
}

/** „1 ostrzeżenie”, „3 ostrzeżenia”, „5 ostrzeżeń”. */
export function warningsLabel(n) {
  const v = Number(n) || 0;
  const word = v === 1 ? 'ostrzeżenie' : v % 10 >= 2 && v % 10 <= 4 && (v % 100 < 12 || v % 100 > 14) ? 'ostrzeżenia' : 'ostrzeżeń';
  return `${v} ${word}`;
}

// kara, która rozliczyła ostrzeżenia, ale nie daje punktów karnych ani kary na wynik = DSQ z następnego wyścigu (informacja)
export const NEXT_RACE_BAN = 'Dyskwalifikacja z następnego wyścigu';
const warningsUsed = (p) => Number(p.warnings_used) || 0;
export const isNextRaceBan = (p) => p.type === 'license' && !Number(p.license_points) && warningsUsed(p) > 0;

export function penaltyLabel(p) {
  const points = Number(p.license_points) || 0;
  const base = isNextRaceBan(p) ? NEXT_RACE_BAN
    : p.type === 'license' ? licenseLabel(points)
      : points ? `${racePenaltyLabel(p)} · ${licenseLabel(points)}` : racePenaltyLabel(p);
  return warningsUsed(p) ? `${base} · za ${warningsLabel(warningsUsed(p))}` : base;
}

/**
 * Punkty karne kierowców w sezonie, od najwyższych: [{ driver_id, points, items: [{ race, points, reason }] }].
 * approved = tylko zatwierdzone wyścigi (strona publiczna; panel widzi też decyzje przed publikacją).
 */
export function licenseTable({ penalties, sessions }, { approved = false } = {}) {
  const raceById = new Map(sessions.map((r) => [r.id, r]));
  const rows = new Map();
  for (const p of penalties) {
    const points = Number(p.license_points) || 0;
    const race = raceById.get(p.race_id);
    if (!points || !race || (approved && race.status !== 'completed')) continue;
    if (!rows.has(p.driver_id)) rows.set(p.driver_id, { driver_id: p.driver_id, points: 0, items: [] });
    const row = rows.get(p.driver_id);
    row.points += points;
    row.items.push({ race, points, reason: p.reason });
  }
  return [...rows.values()].sort((a, b) => b.points - a.points);
}

/** Limit ostrzeżeń w sezonie (0 = sezon ich nie liczy). */
export const warningLimit = (season) => Math.max(0, Math.round(Number(season?.warning_limit) || 0));

/**
 * Punkty karne i ostrzeżenia kierowców w sezonie: [{ driver_id, points, warnings, balance, items: [{ race, label, reason }] }].
 * Ostrzeżenia liczymy tylko w sezonie z limitem: warnings = nadane minus rozliczone karą (warnings_used), nigdy poniżej 0;
 * balance = to samo bez zaokrąglenia do 0 (ujemne = rozliczono za dużo). approved = tylko zatwierdzone wyścigi.
 */
export function disciplineTable({ season, penalties, sessions }, { approved = false } = {}) {
  const raceById = new Map(sessions.map((r) => [r.id, r]));
  const counted = warningLimit(season) > 0;
  const rows = new Map();
  for (const p of penalties) {
    const race = raceById.get(p.race_id);
    if (!race || (approved && race.status !== 'completed')) continue;
    const points = Number(p.license_points) || 0;
    const warning = counted && p.type === 'warning' ? 1 : 0;
    const used = counted ? warningsUsed(p) : 0;
    if (!points && !warning && !used) continue;
    if (!rows.has(p.driver_id)) rows.set(p.driver_id, { driver_id: p.driver_id, points: 0, balance: 0, items: [] });
    const row = rows.get(p.driver_id);
    row.points += points;
    row.balance += warning - used;
    row.items.push({ race, label: warning || used ? penaltyLabel(p) : licenseLabel(points), reason: p.reason });
  }
  return [...rows.values()].map((r) => ({ ...r, warnings: Math.max(0, r.balance) }))
    .sort((a, b) => b.points - a.points || b.warnings - a.warnings);
}

/** Dyskwalifikacje z poprzedniego wyścigu obejmujące ten wyścig (następna runda po decyzji) — tylko informacja dla moderatora. */
export function nextRaceBans({ penalties, sessions }, race) {
  const at = sessions.findIndex((r) => r.id === race.id);
  return penalties.filter((p) => {
    const i = sessions.findIndex((r) => r.id === p.race_id);
    return isNextRaceBan(p) && i >= 0 && at > i && sessions[i + 1]?.round === race.round;
  });
}

/** Regulamin punktów karnych sezonu (tylko informacja dla kierowców): progi rosnąco [{ points, text }]. */
export function licenseRules(season) {
  return (Array.isArray(season?.license_rules) ? season.license_rules : [])
    .map((r) => ({ points: Math.round(Number(r?.points) || 0), text: String(r?.text ?? '').trim() }))
    .filter((r) => r.points > 0 && r.text)
    .sort((a, b) => a.points - b.points);
}

// ---------- czasy ----------

// "1:32:15.123" | "32:15.123" | "95.123" | "95,123" -> ms
export function parseTime(str) {
  if (str == null) return null;
  const s = String(str).trim().replace(',', '.');
  if (!s) return null;
  const parts = s.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  let total = 0;
  for (const p of parts) total = total * 60 + p;
  return Math.round(total * 1000);
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function formatDuration(ms) {
  if (ms == null) return '';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const f = pad(ms % 1000, 3);
  return h ? `${h}:${pad(m)}:${pad(s)}.${f}` : `${m}:${pad(s)}.${f}`;
}

export function formatGap(ms) {
  if (ms == null) return '';
  return ms < 60000 ? `+${Math.floor(ms / 1000)}.${pad(ms % 1000, 3)}` : `+${formatDuration(ms)}`;
}

// ---------- wyścig ----------

const UNCLASSIFIED_ORDER = { DNF: 0, NC: 0, DNS: 1, DSQ: 2 };

/**
 * Zwraca wiersze wyniku wyścigu po uwzględnieniu kar, w kolejności końcowej.
 * Każdy wiersz: dane wyniku + { finalPos, status, points, timePen, pointsPen,
 * adjTime, gapText, hasFastestLap, hasPole, posChange, penalties }.
 */
export function computeRace(race, season, results, penalties) {
  const pens = penalties.filter((p) => p.race_id === race.id);
  const rows = results
    .filter((r) => r.race_id === race.id)
    .map((r) => {
      const ps = pens.filter((p) => p.driver_id === r.driver_id);
      const timePen = ps.filter((p) => p.type === 'time').reduce((s, p) => s + (Number(p.value) || 0), 0);
      const pointsPen = ps.filter((p) => p.type === 'points').reduce((s, p) => s + (Number(p.value) || 0), 0);
      const status = ps.some((p) => p.type === 'dsq') ? 'DSQ' : r.status || 'FIN';
      const adjTime = r.time_ms != null ? Number(r.time_ms) + timePen * 1000 : null;
      return { ...r, status, timePen, pointsPen, adjTime, penalties: ps };
    });

  const classified = rows
    .filter((r) => r.status === 'FIN')
    .sort((a, b) =>
      (a.laps_down || 0) - (b.laps_down || 0) ||
      (a.adjTime != null && b.adjTime != null ? a.adjTime - b.adjTime : a.position - b.position));
  const others = rows
    .filter((r) => r.status !== 'FIN')
    .sort((a, b) => UNCLASSIFIED_ORDER[a.status] - UNCLASSIFIED_ORDER[b.status] || a.position - b.position);

  // najszybsze okrążenie: zaznaczone ręcznie albo najlepszy czas okrążenia
  const eligible = rows.filter((r) => r.status !== 'DSQ');
  let flHolder = eligible.find((r) => r.fastest_lap);
  if (!flHolder) {
    flHolder = eligible.filter((r) => r.best_lap_ms).sort((a, b) => a.best_lap_ms - b.best_lap_ms)[0];
  }

  const sprint = isSprint(race);
  const P = sprint ? sprintPoints(season) : season?.points?.length ? season.points : DEFAULT_POINTS;
  const fl = sprint ? sprintFl(season) : { point: Number(season?.fl_point) || 0, top10: season?.fl_top10 };
  const polePoint = sprint ? sprintPole(season) : Number(season?.pole_point) || 0;
  const leaderTime = classified[0]?.adjTime ?? null;
  // czasy względne: znamy tylko straty do zwycięzcy (zwycięzca ma 0), nie całkowity czas wyścigu
  const relativeTimes = rows.some((r) => r.time_ms != null && Number(r.time_ms) === 0);
  const counts = race.counts !== false;

  return [...classified, ...others].map((r, i) => {
    const finished = r.status === 'FIN';
    const finalPos = finished ? i + 1 : null;
    // w sprincie pole i najszybsze okrążenie oznaczamy tylko wtedy, gdy sezon daje za nie punkt
    const hasFastestLap = (!sprint || fl.point > 0) && flHolder?.id === r.id;
    const hasPole = (!sprint || polePoint > 0) && Number(r.grid) === 1;
    let points = 0;
    if (counts) {
      if (finished) {
        points += P[finalPos - 1] || 0;
        if (!sprint) points += Number(season?.finish_bonus) || 0;
        if (hasFastestLap && (!fl.top10 || finalPos <= 10)) points += fl.point;
      }
      if (hasPole && r.status !== 'DSQ') points += polePoint;
      points -= r.pointsPen;
    }
    let gapText = '';
    if (finished) {
      if (r.laps_down > 0) gapText = `+${r.laps_down} okr.`;
      else if (finalPos === 1) gapText = relativeTimes ? 'Zwycięzca' : formatDuration(r.adjTime);
      else if (r.adjTime != null && leaderTime != null) gapText = formatGap(r.adjTime - leaderTime);
    }
    return {
      ...r,
      finalPos,
      points,
      gapText,
      hasFastestLap,
      hasPole,
      posChange: finalPos && r.grid ? Number(r.grid) - finalPos : null,
    };
  });
}

// ---------- sezon ----------

function countback(a, b) {
  const n = Math.max(a.posCounts.length, b.posCounts.length);
  for (let i = 1; i < n; i++) {
    const d = (b.posCounts[i] || 0) - (a.posCounts[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Zasady liczenia punktów konstruktorów (ustawienie sezonu team_points); domyślnie 'final' — wg regulaminu ligi. */
export const TEAM_POINTS_MODES = [
  { id: 'final', label: 'Punkty odchodzą z kierowcą', desc: 'Zespół ma sumę punktów kierowców ze swojego obecnego składu (po wszystkich rotacjach). Kierowca, który odchodzi, zabiera swoje punkty, a nowy wnosi wszystkie swoje. Rezerwowi nie liczą się dla zespołu.' },
  { id: 'lineup', label: 'Punkty zostają w zespole', desc: 'Wynik zalicza się zespołowi, w którego składzie kierowca był w danej rundzie. Po rotacji zespół zachowuje punkty zdobyte przez poprzedniego kierowcę. Rezerwowi i zastępstwa nie zdobywają punktów dla zespołu.' },
  { id: 'result', label: 'Za zespół z wyniku', desc: 'Wynik zalicza się zespołowi, którym kierowca jechał w wyścigu (wpisanemu przy wyniku) — także rezerwowym.' },
];

/**
 * Do którego zespołu trafiają punkty wyniku w klasyfikacji konstruktorów — patrz TEAM_POINTS_MODES.
 * Bez danych o składzie (entries) zawsze liczy „za zespół z wyniku”.
 */
export function teamPointsResolver({ season, entries, rosterChanges }) {
  const mode = season?.team_points || 'final';
  if (mode === 'result' || !entries) return (race, row) => row.team_id || null;
  if (mode === 'final') {
    const seats = lineupAt(entries, rosterChanges, Infinity);
    return (race, row) => seats.get(row.driver_id)?.team_id || null;
  }
  const byRound = new Map();
  return (race, row) => {
    if (!byRound.has(race.round)) byRound.set(race.round, lineupAt(entries, rosterChanges, race.round));
    return byRound.get(race.round).get(row.driver_id)?.team_id || null;
  };
}

/**
 * Rundy do wykresu sezonu: cały kalendarz wg rundy; sessionIds = rozegrane sesje rundy (sprint i wyścig główny),
 * played = do której rundy (włącznie) są wyniki — dalej oś jest pusta.
 */
export function progressRounds({ races, sprints = [] }, st) {
  const done = new Set(st.races.map((r) => r.id));
  const rounds = [...races].sort((a, b) => a.round - b.round).map((race) => ({
    round: race.round,
    race,
    sessionIds: [...sprints.filter((s) => s.round === race.round), race].filter((s) => done.has(s.id)).map((s) => s.id),
  }));
  return { rounds, played: rounds.reduce((n, r, i) => (r.sessionIds.length ? i + 1 : n), 0) };
}

/** Punkty narastająco: [{ gain, total }] dla każdej rundy do played; pointsIn(id sesji) = punkty w tej sesji. */
export function cumulativePoints(rounds, played, pointsIn) {
  let total = 0;
  return rounds.slice(0, played).map((r) => {
    const gain = r.sessionIds.reduce((sum, id) => sum + (pointsIn(id) || 0), 0);
    total += gain;
    return { gain, total };
  });
}

/** Kolejność sesji w sezonie: wg rundy, a w rundzie sprint przed wyścigiem głównym. */
export const sessionOrder = (a, b) => a.round - b.round || Number(isSprint(b)) - Number(isSprint(a));

/**
 * Klasyfikacja kierowców i konstruktorów + macierz wyników runda po rundzie.
 * Sprinty (sprints) dodają punkty; wygrane, podia, pole, NO, starty i remisy liczą się z wyścigów głównych.
 */
export function computeStandings({ season, races, sprints = [], results, penalties, entries, rosterChanges }) {
  const teamOf = teamPointsResolver({ season, entries, rosterChanges });
  const done = [...races, ...sprints].filter((r) => r.status === 'completed').sort(sessionOrder);
  const drivers = new Map();
  const teams = new Map();
  const getD = (id) => {
    if (!drivers.has(id)) drivers.set(id, { driver_id: id, points: 0, wins: 0, podiums: 0, poles: 0, fls: 0, starts: 0, best: null, posCounts: [], perRound: {}, team_id: null, teamIds: [] });
    return drivers.get(id);
  };
  const getT = (id) => {
    if (!teams.has(id)) teams.set(id, { team_id: id, points: 0, wins: 0, podiums: 0, posCounts: [], perRound: {} });
    return teams.get(id);
  };

  for (const race of done) {
    for (const row of computeRace(race, season, results, penalties)) {
      const d = getD(row.driver_id);
      const sprint = isSprint(race);
      d.points += row.points;
      d.team_id = row.team_id || d.team_id;
      if (row.team_id && !d.teamIds.includes(row.team_id)) d.teamIds.push(row.team_id); // wszystkie zespoły, dla których jechał
      d.perRound[race.id] = { pos: row.finalPos, status: row.status, points: row.points, fl: row.hasFastestLap, pole: row.hasPole };
      const teamId = teamOf(race, row);
      if (sprint) {
        if (teamId) {
          const t = getT(teamId);
          t.points += row.points;
          t.perRound[race.id] = (t.perRound[race.id] || 0) + row.points;
        }
        continue;
      }
      if (row.status !== 'DNS') d.starts++;
      if (row.hasPole) d.poles++;
      if (row.hasFastestLap) d.fls++;
      if (row.finalPos) {
        d.posCounts[row.finalPos] = (d.posCounts[row.finalPos] || 0) + 1;
        if (row.finalPos === 1) d.wins++;
        if (row.finalPos <= 3) d.podiums++;
        d.best = d.best ? Math.min(d.best, row.finalPos) : row.finalPos;
      }

      if (teamId) {
        const t = getT(teamId);
        t.points += row.points;
        t.perRound[race.id] = (t.perRound[race.id] || 0) + row.points;
        if (row.finalPos) {
          t.posCounts[row.finalPos] = (t.posCounts[row.finalPos] || 0) + 1;
          if (row.finalPos === 1) t.wins++;
          if (row.finalPos <= 3) t.podiums++;
        }
      }
    }
  }

  const sort = (arr) => arr.sort((a, b) => b.points - a.points || countback(a, b));
  return {
    races: done, // wszystkie rozegrane sesje (wyścigi i sprinty) — kolumny „runda po rundzie”
    rounds: done.filter((r) => !isSprint(r)).length,
    drivers: sort([...drivers.values()]),
    teams: sort([...teams.values()]),
  };
}

/**
 * Wynik wyścigu liczony osobno dla każdej klasy (wyścigi wieloklasowe LMU).
 * Każdy wiersz dostaje carClass i classPos (pozycja w klasie). W F1 jest jedna klasa,
 * więc wynik jest identyczny jak z computeRace.
 */
export function computeRaceByClass(race, season, results, penalties) {
  const groups = new Map();
  for (const r of results) {
    if (r.race_id !== race.id) continue;
    const cls = resultClass(r, season) || '?';
    if (!groups.has(cls)) groups.set(cls, []);
    groups.get(cls).push(r);
  }
  const out = [];
  for (const [cls, rows] of groups) {
    for (const row of computeRace(race, season, rows, penalties)) out.push({ ...row, carClass: cls, classPos: row.finalPos });
  }
  return out;
}
