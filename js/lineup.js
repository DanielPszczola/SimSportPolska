// Skład zespołów w danej rundzie sezonu.
//
// entries        = skład na START sezonu (kto w jakim zespole, kto bez miejsca),
// roster_changes = zmiany w składach (kafelek „Składy” w panelu), obowiązujące od rundy from_round.
//
// Skład na rundę N = skład startowy + wszystkie zmiany z from_round <= N.
// Wyniki nie zależą od składu: każdy wynik pamięta zespół, dla którego został zdobyty.
//
// Kierowca bez miejsca w zespole / aucie jest w jednej z dwóch pul:
//   rezerwa   — widać ją na stronie; z niej bierze się zastępstwa przed wyścigiem,
//   pozostali — powiązani z sezonem, ale widoczni tylko w panelu (entries.is_other).
// Pula jest cechą kierowcy w sezonie i nie zależy od rundy: nie zmienia składów rozegranych wyścigów ani punktów.

/** Map(driver_id -> { driver_id, team_id | null, other? }) — bez zespołu: rezerwa, a z other — pozostali. */
export function lineupAt(entries, changes, round) {
  const seats = new Map();
  const others = new Set(entries.filter((e) => e.is_other).map((e) => e.driver_id));
  const sit = (driver_id, team_id) => seats.set(driver_id, team_id ? { driver_id, team_id } : { driver_id, team_id: null, ...(others.has(driver_id) ? { other: true } : {}) });
  for (const e of entries) sit(e.driver_id, e.is_reserve ? null : e.team_id);
  const applied = (changes || [])
    .filter((c) => c.from_round <= round)
    .sort((a, b) => a.from_round - b.from_round || String(a.created_at).localeCompare(String(b.created_at)));
  for (const c of applied) {
    if (c.driver_out_id) sit(c.driver_out_id, null);
    if (c.driver_in_id) sit(c.driver_in_id, c.team_id);
  }
  return seats;
}

export const bundleLineup = (b, round = Infinity) => lineupAt(b.entries, b.rosterChanges, round);

/**
 * Kto startuje w tym wyścigu: skład startowy ustawiony w panelu (Przed wyścigiem → Skład startowy — np. bez osób,
 * które nie przyszły, z zastępstwami), a bez niego skład rundy z kafelka „Składy”.
 * Map(driver_id -> { driver_id, team_id | null }) — przy składzie startowym team_id null = start bez zespołu.
 */
export function startingSeats(b, race) {
  if (Array.isArray(race?.start_lineup)) {
    return new Map(race.start_lineup.filter((x) => x?.driver_id).map((x) => [x.driver_id, { driver_id: x.driver_id, team_id: x.team_id || null }]));
  }
  return lineupAt(b.entries, b.rosterChanges, race?.round ?? Infinity);
}

export const teamSeats = (seats, teamId) => [...seats.values()].filter((s) => s.team_id === teamId);

export const reserveSeats = (seats) => [...seats.values()].filter((s) => !s.team_id && !s.other);

/** Kierowcy do wyboru w wynikach wyścigu, w grupach: startujący (seats), rezerwa, pozostali, spoza sezonu. */
export function driverGroups(b, race, seats, drivers = b.drivers) {
  const roster = lineupAt(b.entries, b.rosterChanges, race.round);
  const group = ({ id }) => {
    if (seats.get(id)?.team_id) return 0;
    if (roster.get(id)?.other) return 2;
    return seats.has(id) || roster.get(id)?.team_id === null ? 1 : 3;
  };
  return [`Skład na rundę ${race.round}`, 'Rezerwa', 'Pozostali', 'Spoza składu sezonu']
    .map((label, i) => [label, drivers.filter((d) => group(d) === i)]).filter(([, list]) => list.length);
}
