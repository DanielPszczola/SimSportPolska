import { useState } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { html, Flag, TeamLogo, attempt, shortDate, NickFields } from '../ui.js';
import { carClass, seasonClasses, seasonStyle, licenseTable, licenseLabel } from '../scoring.js';
import { lineupAt, teamSeats } from '../lineup.js';
import { OTHER, poolOptions, setPool, attemptPool } from './common.js';

// Kafelki „Składy” na osi sezonu — przed każdą rundą od 2.: zmiany w zespołach (LMU: zmiany aut) w dowolnym momencie
// sezonu, także między wyścigami, a nie tylko przy wpisywaniu wyników. Każda zmiana obowiązuje od wybranej rundy (roster_changes.from_round);
// skład na pierwszą rundę ustala się w kafelku „Start sezonu”. Przejście między rezerwą a pozostałymi działa od razu i nie zależy od rundy.

/** Rundy, od których można wprowadzić zmianę: od 2. rundy (wyścigi główne). */
export const changeRounds = (b) => b.races.filter((r) => r.round > 1);

/** Czy w rundzie są już wyniki (wyścig główny albo sprint). */
const roundPlayed = (b, round) => b.sessions.some((s) => s.round === round && (s.status === 'completed' || b.results.some((x) => x.race_id === s.id)));

/** Domyślna runda zmian: najbliższa runda bez wyników, a gdy wszystkie rozegrane — ostatnia. */
export function defaultChangeRound(b) {
  const rounds = changeRounds(b);
  return (rounds.find((r) => !roundPlayed(b, r.round)) || rounds[rounds.length - 1])?.round ?? null;
}

/** Punkty karne kierowców w sezonie: pomagają przy decyzjach o miejscach w zespołach (tylko informacja). */
const licenseMap = (b) => new Map(licenseTable(b).map((r) => [r.driver_id, r.points]));

function LicenseBadge({ points }) {
  return points ? html`<span class="badge badge-pen license-badge" title=${`${licenseLabel(points)} w sezonie`}>⚖ ${points}</span>` : null;
}

const LicenseNote = ({ license }) => (license.size
  ? html`<p class="muted small">⚖ — punkty karne kierowcy w sezonie, także z niezatwierdzonych wyścigów.</p>` : null);

export function RosterPanel({ b, round, nav, reload }) {
  const rounds = changeRounds(b);
  const lmu = seasonStyle(b.season) === 'lmu';
  const race = rounds.find((r) => r.round === round);
  const prev = b.races.find((r) => r.round === round - 1);
  const played = rounds.filter((r) => r.round >= round && roundPlayed(b, r.round));
  const changes = [...b.rosterChanges].sort((x, y) => x.from_round - y.from_round);
  const pick = (r) => nav('sklady', String(r));
  const undo = async (c) => (await attempt(() => db.remove('roster_changes', c.id), 'Zmiana cofnięta — skład wrócił do poprzedniego stanu')) && reload();
  const trackName = (r) => b.trackById.get(r?.track_id)?.name ?? '?';
  const d = shortDate(race?.race_date);

  return html`<section class="panel">
    <div class="panel-head">
      <div class="panel-title">
        <${Flag} code=${b.trackById.get(race?.track_id)?.country_code} size=${36} />
        <div>
          <span class="eyebrow">Między wyścigami · po R${round - 1} ${trackName(prev)}</span>
          <h2>${lmu ? 'Auta' : 'Składy'} od rundy ${round}</h2>
          <div class="muted">R${round} · ${trackName(race)}${race?.race_date ? ` · ${d.day} ${d.month}` : ''}</div>
        </div>
      </div>
    </div>
    <div class="panel-body">
      ${!race ? html`<div class="empty">Nie ma takiej rundy w kalendarzu.</div>` : html`
        <p class="muted">Zmiana zapisana tutaj obowiązuje od rundy ${round} do końca sezonu (albo do kolejnej zmiany). Wyniki wcześniejszych wyścigów zostają bez zmian:
          punkty zespołu zostają przy zespole, a punkty indywidualne przy kierowcy. Zastępstwo na jeden wyścig wpisuje się w wynikach tego wyścigu — bez zmiany składu.</p>
        ${played.length ? html`<p class="hint warn">Runda ${played[0].round}${played.length > 1 ? ' i kolejne' : ''} ma już wpisane wyniki. Zmiana od rundy ${round} zmieni skład, w którym te wyścigi zostały przejechane (także podział punktów ${lmu ? 'między auta' : 'zespołowych'}) — używaj tego tylko do poprawiania błędów.</p>` : null}
        ${lmu
          ? html`<${CarChanges} key=${round} b=${b} round=${round} reload=${reload} />`
          : html`<${TeamChanges} key=${round} b=${b} round=${round} reload=${reload} />`}

        <h3>Wszystkie zmiany w sezonie</h3>
        ${changes.length ? html`<ul class="roster-log">
          ${changes.map((c) => html`<li class=${c.from_round === round ? 'current' : ''}>
            <button type="button" class="roster-round link-btn" onClick=${() => pick(c.from_round)} title="Pokaż skład od tej rundy">od R${c.from_round}</button>
            <${ChangeText} b=${b} c=${c} lmu=${lmu} />
            ${c.note ? html`<span class="muted">${c.note}</span>` : null}
            <button class="btn btn-xs btn-danger" onClick=${() => undo(c)}>Cofnij</button>
          </li>`)}
        </ul>` : html`<p class="muted">Brak zmian — wszyscy jeżdżą w składzie ze startu sezonu.</p>`}
      `}
    </div>
  </section>`;
}

function ChangeText({ b, c, lmu }) {
  const nick = (id) => b.driverById.get(id)?.nick ?? '?';
  const team = b.teamById.get(c.team_id)?.name ?? '?';
  if (lmu) return html`<span>${c.driver_in_id ? html`<b class="in">${nick(c.driver_in_id)}</b> → ${team}` : html`<b class="out">${nick(c.driver_out_id)}</b> odchodzi z: ${team}`}</span>`;
  return html`<span><b>${team}</b>: ${c.driver_in_id ? html`<b class="in">▲ ${nick(c.driver_in_id)}</b>` : null}
    ${c.driver_in_id && c.driver_out_id ? ' za ' : ''}
    ${c.driver_out_id ? html`<b class="out">▼ ${nick(c.driver_out_id)}</b>${c.driver_in_id ? '' : ' odchodzi'}` : null}
  </span>`;
}

/** Liga LMU: zmiana auta kierowcy od wybranej rundy (bez limitu miejsc — jednym modelem jedzie dowolnie wielu kierowców). */
function CarChanges({ b, round, reload }) {
  const license = licenseMap(b);
  const before = lineupAt(b.entries, b.rosterChanges, round - 1);
  const after = lineupAt(b.entries, b.rosterChanges, round);
  const nick = (id) => b.driverById.get(id)?.nick ?? '?';
  const carName = (id) => b.teamById.get(id)?.name;
  const classes = seasonClasses(b.season);
  const drivers = [...after.values()].sort((x, y) => nick(x.driver_id).localeCompare(nick(y.driver_id)));
  const groups = [['', drivers.filter((s) => s.team_id)], ['Rezerwa', drivers.filter((s) => !s.team_id && !s.other)], ['Pozostali', drivers.filter((s) => s.other)]];

  const change = async (s, select) => {
    const carId = select.value === OTHER ? null : select.value || null;
    const pool = select.value === OTHER ? 'pozostali' : 'rezerwa';
    const ok = await attemptPool(async () => {
      if (!carId) await setPool(b, s.driver_id, select.value === OTHER);
      if (carId === s.team_id) return; // tylko rezerwa <-> pozostali, bez wpisu w zmianach składu
      // zmiana auta = wpis "wchodzi do auta"; zdjęcie z auta = wpis "schodzi z auta"
      await db.insert('roster_changes', { season_id: b.season.id, from_round: round, note: '',
        ...(carId ? { team_id: carId, driver_in_id: s.driver_id, driver_out_id: null } : { team_id: s.team_id, driver_in_id: null, driver_out_id: s.driver_id }) });
    }, `${nick(s.driver_id)}: ${carId ? carName(carId) : pool}${carId === s.team_id ? '' : ` od rundy ${round}`}`);
    if (ok) reload();
    else select.value = s.team_id || (s.other ? OTHER : '');
  };

  return html`
    <h3>Auta kierowców</h3>
    <${JoinDriver} b=${b} round=${round} lmu=${true} after=${after} reload=${reload} />
    <${LicenseNote} license=${license} />
    <div class="table-wrap"><table class="table edit-table">
      <thead><tr><th>Kierowca</th><th>Auto w rundzie ${round - 1}</th><th>Auto od rundy ${round}</th></tr></thead>
      ${groups.filter(([, list]) => list.length).map(([label, list]) => html`<tbody key=${label}>
        ${label ? html`<tr class="pool-row"><th colspan="3">${label} <span class="fold-count">${list.length}</span></th></tr>` : null}
        ${list.map((s) => html`<tr key=${s.driver_id} class=${s.team_id !== (before.get(s.driver_id)?.team_id ?? null) ? 'row-changed' : ''}>
          <td><b>${nick(s.driver_id)}</b> <${LicenseBadge} points=${license.get(s.driver_id)} /></td>
          <td class="muted">${carName(before.get(s.driver_id)?.team_id) ?? '—'}</td>
          <td><select value=${s.team_id || (s.other ? OTHER : '')} onChange=${(e) => change(s, e.target)}>
            ${poolOptions()}
            ${classes.map((cls) => html`<optgroup label=${carClass(cls)?.label}>${b.teams.filter((x) => x.car_class === cls).map((x) => html`<option value=${x.id}>${x.name}</option>`)}</optgroup>`)}
          </select></td>
        </tr>`)}
      </tbody>`)}
    </table></div>
  `;
}

/** Ligi z zespołami (F1, serie Eventów): zamiana kierowcy, transfer, rezerwa — od wybranej rundy. */
function TeamChanges({ b, round, reload }) {
  const license = licenseMap(b);
  const withPoints = (id) => (license.get(id) ? ` · ${licenseLabel(license.get(id))}` : '');
  const after = lineupAt(b.entries, b.rosterChanges, round);
  const myChanges = b.rosterChanges.filter((c) => c.from_round === round);
  const [edit, setEdit] = useState(null); // { team_id, out_id | null, leave } — leave = odchodzi ze składu bez następcy
  const [inId, setInId] = useState('');
  const [pool, setPoolFor] = useState(''); // dokąd idzie ten, kto oddaje miejsce: '' = rezerwa, OTHER = pozostali
  const [note, setNote] = useState('');
  const nick = (id) => b.driverById.get(id)?.nick ?? '?';
  const teamName = (id) => b.teamById.get(id)?.name ?? '?';
  const seatsPerTeam = Math.max(1, ...b.teams.map((t) => teamSeats(lineupAt(b.entries, [], 1), t.id).length));

  const openEdit = (team_id, out_id = null, leave = false) => {
    setEdit({ team_id, out_id, leave });
    setInId('');
    setPoolFor('');
    setNote('');
  };
  const record = async (inDriver, other, msg) => {
    const ok = await attemptPool(async () => {
      if (edit.out_id) await setPool(b, edit.out_id, other);
      await db.insert('roster_changes', { season_id: b.season.id, from_round: round, note: note.trim(), team_id: edit.team_id, driver_out_id: edit.out_id, driver_in_id: inDriver });
    }, msg);
    if (ok) {
      setEdit(null);
      reload();
    }
  };
  const confirmEdit = () => inId && record(inId, pool === OTHER,
    edit.out_id ? `${nick(inId)} za ${nick(edit.out_id)} w ${teamName(edit.team_id)} od R${round}` : `${nick(inId)} dołącza do ${teamName(edit.team_id)} od R${round}`);
  const leaveTeam = (other) => record(null, other, `${nick(edit.out_id)} przechodzi do ${other ? 'pozostałych' : 'rezerwy'} od R${round}`);
  const movePool = async (id, other) => (await attemptPool(() => setPool(b, id, other), `${nick(id)}: ${other ? 'pozostali' : 'rezerwa'}`)) && reload();

  const pick = (test) => b.drivers.filter((d) => test(after.get(d.id))); // alfabetycznie
  const reserves = pick((s) => s && !s.team_id && !s.other);
  const others = pick((s) => s?.other);
  const candidates = [
    ['Rezerwa', reserves],
    ['Transfer z innego zespołu', pick((s) => s?.team_id && s.team_id !== edit?.team_id)],
    ['Pozostali', others],
    ['Spoza składu sezonu', pick((s) => !s)],
  ].filter(([, list]) => list.length);
  const from = (id) => (after.get(id)?.team_id ? ` — ${teamName(after.get(id).team_id)}` : '');

  /** Rezerwa albo pozostali: lista z przyciskiem do drugiej puli. */
  const poolCard = (list, other) => html`<div class=${`lineup-team lineup-pool ${other ? '' : 'lineup-reserve'}`}>
    <div class="lineup-team-head"><span class=${`badge ${other ? '' : 'badge-reserve'}`}>${other ? 'Pozostali' : 'Rezerwa'}</span> <b>${list.length}</b>${other ? html` <span class="muted small">nie widać ich na stronie</span>` : null}</div>
    <ul>${list.map(({ id }) => html`<li key=${id}>
      <span class="lineup-driver">${myChanges.some((c) => c.driver_out_id === id) ? html`<b class="out">▼</b>` : null} ${nick(id)}</span>
      <${LicenseBadge} points=${license.get(id)} />
      <button class="btn btn-xs" onClick=${() => movePool(id, !other)} title=${other ? 'Przenieś do rezerwy' : 'Przenieś do pozostałych — na stronie nie będzie widać tej osoby w rezerwie'}>→ ${other ? 'Rezerwa' : 'Pozostali'}</button>
    </li>`)}</ul>
  </div>`;

  return html`
    <h3>Skład zespołów</h3>
    <${JoinDriver} b=${b} round=${round} lmu=${false} after=${after} seatsPerTeam=${seatsPerTeam} reload=${reload} />
    <${LicenseNote} license=${license} />
    <div class="lineup-grid">
      ${b.teams.map((t) => {
        const ts = teamSeats(after, t.id);
        return html`<div class="lineup-team" style=${{ '--team': t.color || '#888' }}>
          <div class="lineup-team-head"><${TeamLogo} team=${t} size=${28} /> <b>${t.name}</b></div>
          <ul>
            ${ts.map((s) => html`<li>
              <span class="lineup-driver">${myChanges.some((c) => c.driver_in_id === s.driver_id) ? html`<b class="in">▲</b>` : null} ${nick(s.driver_id)}</span>
              <${LicenseBadge} points=${license.get(s.driver_id)} />
              <button class="btn btn-xs icon-btn" onClick=${() => openEdit(t.id, s.driver_id)} title="Zamień kierowcę" aria-label="Zamień kierowcę">⇄</button>
              <button class="btn btn-xs icon-btn" onClick=${() => openEdit(t.id, s.driver_id, true)} title="Odchodzi ze składu: do rezerwy albo do pozostałych" aria-label="Odchodzi ze składu">⤓</button>
            </li>`)}
          </ul>
          ${ts.length < seatsPerTeam ? html`<button class="btn btn-xs btn-accent" onClick=${() => openEdit(t.id)}>+ Wolne miejsce — dodaj kierowcę</button>` : null}
          ${edit?.team_id === t.id ? html`<div class="swap-box">
            <b>${edit.leave ? `${nick(edit.out_id)} odchodzi ze składu` : edit.out_id ? `Za: ${nick(edit.out_id)}` : 'Nowy kierowca'}</b>
            ${edit.leave ? null : html`<select value=${inId} onChange=${(e) => setInId(e.target.value)}>
              <option value="">— kto wchodzi? —</option>
              ${candidates.map(([label, list]) => html`<optgroup label=${label}>${list.map(({ id }) => html`<option value=${id}>${nick(id)}${from(id)}${withPoints(id)}</option>`)}</optgroup>`)}
            </select>`}
            ${edit.out_id && !edit.leave ? html`<label><span>${nick(edit.out_id)} przechodzi do</span>
              <select value=${pool} onChange=${(e) => setPoolFor(e.target.value)}>${poolOptions()}</select></label>` : null}
            <input placeholder="Powód (opcjonalnie, widoczny publicznie)" value=${note} onInput=${(e) => setNote(e.target.value)} />
            <div class="form-actions">
              ${edit.leave ? html`<button class="btn btn-sm btn-accent" onClick=${() => leaveTeam(false)}>Do rezerwy</button>
                <button class="btn btn-sm" onClick=${() => leaveTeam(true)} title="Powiązanie z sezonem zostaje, ale na stronie nie widać tej osoby w rezerwie">Do pozostałych</button>`
                : html`<button class="btn btn-sm btn-accent" onClick=${confirmEdit} disabled=${!inId}>Zapisz zmianę</button>`}
              <button class="btn btn-sm" onClick=${() => setEdit(null)}>Anuluj</button>
            </div>
          </div>` : null}
        </div>`;
      })}
      ${poolCard(reserves, false)}
      ${others.length ? poolCard(others, true) : null}
    </div>
  `;
}


/**
 * Kierowca dołącza w trakcie sezonu: z bazy kierowców albo zupełnie nowy (od razu zakładany w bazie).
 * Do zespołu / auta wchodzi zmianą od tej rundy (roster_changes), więc składy rozegranych rund zostają nietknięte.
 * Do rezerwy albo do pozostałych trafia przez entries — nie wpływa to na punkty.
 */
function JoinDriver({ b, round, lmu, after, seatsPerTeam = 0, reload }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState('');       // driver_id z bazy albo 'new'
  const [nd, setNd] = useState({ nick: '', country_code: 'PL', number: '' });
  const [dest, setDest] = useState('');       // '' = rezerwa, OTHER = pozostali, 'teamId' albo 'teamId|outId' (F1: zastępuje kierowcę)
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const nick = (id) => b.driverById.get(id)?.nick ?? '?';
  const outsiders = b.drivers.filter((d) => !after.has(d.id)).sort((x, y) => x.nick.localeCompare(y.nick, 'pl'));
  const reset = () => { setOpen(false); setPick(''); setDest(''); setNote(''); setNd({ nick: '', country_code: 'PL', number: '' }); setFormKey((k) => k + 1); };

  const destOptions = lmu
    ? seasonClasses(b.season).map((cls) => html`<optgroup label=${carClass(cls)?.label}>
        ${b.teams.filter((x) => x.car_class === cls).map((x) => html`<option value=${x.id}>${x.name}</option>`)}
      </optgroup>`)
    : b.teams.map((t) => {
      const ts = teamSeats(after, t.id);
      return html`<optgroup label=${t.name}>
        ${ts.length < seatsPerTeam ? html`<option value=${t.id}>${t.name} — wolne miejsce</option>` : null}
        ${ts.map((x) => html`<option value=${`${t.id}|${x.driver_id}`}>${t.name} — za ${nick(x.driver_id)} (schodzi do rezerwy)</option>`)}
      </optgroup>`;
    });

  const save = async () => {
    if (!pick) return alert('Wybierz kierowcę albo „Nowy kierowca”');
    const name = nd.nick.trim();
    if (pick === 'new' && !name) return alert('Podaj imię i nazwisko albo nick nowego kierowcy');
    if (pick === 'new' && b.drivers.some((d) => d.nick.toLowerCase() === name.toLowerCase())) return alert(`Kierowca „${name}” jest już w bazie — wybierz go z listy.`);
    const [teamId, outId] = dest === OTHER ? [] : dest.split('|');
    const who = pick === 'new' ? name : nick(pick);
    const where = teamId ? `${b.teamById.get(teamId)?.name}${outId ? ` za ${nick(outId)}` : ''}` : dest === OTHER ? 'pozostali' : 'rezerwa';
    setBusy(true);
    const ok = await attemptPool(async () => {
      let id = pick;
      if (pick === 'new') {
        const d = await db.insert('drivers', { nick: name, country_code: nd.country_code.trim().toUpperCase() || null, number: nd.number === '' ? null : Number(nd.number) });
        id = d.id;
      }
      if (teamId) {
        if (outId) await setPool(b, outId, false);
        await db.insert('roster_changes', { season_id: b.season.id, from_round: round, note: note.trim(), team_id: teamId, driver_in_id: id, driver_out_id: outId || null });
      } else {
        await db.insert('entries', { season_id: b.season.id, driver_id: id, team_id: null, is_reserve: true, ...(dest === OTHER ? { is_other: true } : {}) });
      }
    }, `${who} dołącza: ${where}${teamId ? ` od rundy ${round}` : ''}`);
    setBusy(false);
    if (ok) { reset(); reload(); }
  };

  if (!open) {
    return html`<div class="form-actions join-driver-open">
      <button class="btn btn-accent" onClick=${() => setOpen(true)}>+ Nowy kierowca dołącza w trakcie sezonu</button>
    </div>`;
  }
  return html`<div class="subform join-driver">
    <b>Nowy kierowca od rundy ${round}</b>
    <p class="muted small">Wybierz kogoś z bazy kierowców albo załóż nowego — trafi też do „Baza danych”. ${lmu
      ? 'Auto obowiązuje od tej rundy; wcześniejsze wyścigi zostają bez zmian.'
      : 'Miejsce w zespole obowiązuje od tej rundy; wcześniejsze wyścigi i punkty zostają bez zmian.'}</p>
    <div class="join-driver-grid">
      <label><span>Kierowca</span>
        <select value=${pick} onChange=${(e) => setPick(e.target.value)}>
          <option value="">— kto dołącza? —</option>
          <option value="new">+ Nowy kierowca (nie ma go jeszcze w bazie)</option>
          ${outsiders.length ? html`<optgroup label="Z bazy kierowców (spoza składu sezonu)">${outsiders.map((d) => html`<option value=${d.id}>${d.nick}</option>`)}</optgroup>` : null}
        </select>
      </label>
      <label><span>${lmu ? 'Auto' : 'Miejsce'}</span>
        <select value=${dest} onChange=${(e) => setDest(e.target.value)}>
          ${poolOptions()}
          ${destOptions}
        </select>
      </label>
    </div>
    ${pick === 'new' ? html`<div class="inline-form join-driver-new">
      <${NickFields} key=${formKey} value="" onChange=${(v) => setNd({ ...nd, nick: v })} />
      <input class="w-code" maxlength="2" placeholder="PL" title="Kod kraju (2 litery, ISO)" value=${nd.country_code} onInput=${(e) => setNd({ ...nd, country_code: e.target.value })} />
      <input class="w-num" type="number" min="0" max="999" placeholder="Nr" value=${nd.number} onInput=${(e) => setNd({ ...nd, number: e.target.value })} />
    </div>` : null}
    ${dest && dest !== OTHER ? html`<input class="join-driver-note" placeholder="Powód (opcjonalnie, widoczny publicznie)" value=${note} onInput=${(e) => setNote(e.target.value)} />` : null}
    <div class="form-actions">
      <button class="btn btn-accent" disabled=${busy || !pick} onClick=${save}>${busy ? 'Zapisywanie…' : 'Zapisz'}</button>
      <button class="btn" onClick=${reset}>Anuluj</button>
    </div>
  </div>`;
}
