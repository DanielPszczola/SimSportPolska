import { useState } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { html, useAsync, Loader, ErrorBox, formatDate, plural } from '../ui.js';
import { formOpen, timeLeft, seasonLabel, answerText, signupsPurgeAt, SIGNUP_KEEP_DAYS, ProofImage, loadSeats, freeSeats, carMax, teamChoices } from '../pages/signup.js';
import { carClass, seasonStyle, isSingleEvent } from '../scoring.js';
import { attemptPool } from './common.js';

// Zgłoszenia z formularza w ogłoszeniu (moderator i wyżej): podgląd odpowiedzi, przyjęcie albo odrzucenie.
// Przyjęcie dodaje kierowcę do rezerwy sezonu z formularza, do auta wybranego w zgłoszeniu albo — gdy nikt go nie wskazał —
// do zespołu wybranego przez moderatora (bez konta kierowcy tworzy profil z nickiem z Discorda). Może też dodać go do
// pozostałych: jest wtedy powiązany z sezonem, ale nie widać go na stronie. Cofnięcie przyjęcia zdejmuje go ze składu,
// o ile nie ma jeszcze wyników.

const STATUS = { pending: ['Oczekuje', 'st-next'], accepted: ['✓ Przyjęte', 'st-done'], rejected: ['Odrzucone', 'st-over'] };
const FILTERS = [['pending', 'Oczekujące'], ['accepted', 'Przyjęte'], ['rejected', 'Odrzucone'], ['all', 'Wszystkie']];

/** Lista zespołów / aut przy zgłoszeniu: wybór od razu pyta o potwierdzenie, a lista wraca do napisu (także po „Anuluj”). */
function TeamPick({ text, title, teams, name, seats, carField, onPick }) {
  const option = (t) => {
    const seat = seats.get(t.id);
    // bez pola auta w formularzu nie ma limitu miejsc — widać tylko, ilu kierowców już jest
    if (!carField) return html`<option value=${t.id}>${name(t.id)}${seat ? ` · ${plural(seat.lineup, 'kierowca', 'kierowców', 'kierowców')}` : ''}</option>`;
    const free = freeSeats(carField, seat);
    return html`<option value=${t.id} disabled=${free <= 0}>${name(t.id)} · ${free > 0 ? `wolne ${free} z ${carMax(carField)}` : 'zajęte'}</option>`;
  };
  const classes = [...new Set(teams.map((t) => t.car_class || ''))];
  const pick = (e) => {
    const id = e.target.value;
    e.target.value = '';
    if (id) onPick(id);
  };
  return html`<select class="btn btn-sm" value="" title=${title} aria-label=${title} onChange=${pick}>
    <option value="">${text}</option>
    ${classes.length > 1
      ? classes.map((c) => html`<optgroup label=${c ? carClass(c).label : 'Bez klasy'}>${teams.filter((t) => (t.car_class || '') === c).map(option)}</optgroup>`)
      : teams.map(option)}
  </select>`;
}

/** Pola formularza w częściach karty: zdjęcia, odpowiedzi, zaznaczenia tak / nie. */
const cardParts = (fields) => [
  fields.filter((f) => f.type === 'image'),
  fields.filter((f) => f.type !== 'image' && f.type !== 'checkbox'),
  fields.filter((f) => f.type === 'checkbox'),
];
const TILE = { number: 'short', car: 'wide', longtext: 'wide long' };

/** Odpowiedzi na karcie: zdjęcia w ramkach jednej wielkości, pod nimi pytania z odpowiedziami w kafelkach, na końcu zaznaczenia. */
function Answers({ x, parts: [photos, texts, checks], teamName, seats }) {
  const value = (f) => x.answers?.[f.id];
  return html`
    ${photos.length ? html`<div class="signup-photos">
      ${photos.map((f) => html`<figure>
        <figcaption title=${f.label}>${f.label}</figcaption>
        ${value(f) ? html`<${ProofImage} signupId=${x.id} fieldId=${f.id} />` : html`<div class="proof-image"><span class="muted small">Bez zdjęcia</span></div>`}
      </figure>`)}
    </div>` : null}
    ${texts.length ? html`<dl class="signup-answers">
      ${texts.map((f) => html`<div class=${TILE[f.type] || ''}>
        <dt>${f.label}</dt>
        <dd>${answerText(f, value(f), teamName)}${f.type === 'car' && teamName(value(f))
          ? html` <span class="muted small">· ${f.mode === 'reserve' ? 'rezerwacja' : 'sugestia'} · wolne ${Math.max(0, freeSeats(f, seats.get(value(f))))} z ${carMax(f)}</span>` : null}</dd>
      </div>`)}
    </dl>` : null}
    ${checks.length ? html`<ul class="signup-checks">
      ${checks.map((f) => html`<li class=${value(f) === 'true' ? 'yes' : 'no'}>${f.label}</li>`)}
    </ul>` : null}`;
}

export function SignupsAdmin({ postId }) {
  const [filter, setFilter] = useState(null);
  const data = useAsync(async () => {
    const [post] = await db.list('posts', { eq: { id: postId } });
    if (!post) throw new Error('Nie ma takiego ogłoszenia');
    const [list, season, teams, seats, approved] = await Promise.all([
      post.form_kind === 'internal' ? db.rpc('signup_list', { p_post: postId }) : [],
      post.form_season_id ? db.list('seasons', { eq: { id: post.form_season_id } }).then((x) => x[0] || null) : null,
      post.form_season_id ? db.list('teams', { eq: { season_id: post.form_season_id } }) : [],
      loadSeats(postId),
      post.form_season_id ? db.list('races', { eq: { season_id: post.form_season_id, status: 'completed' }, cols: 'id' }) : [],
    ]);
    return { post, list: list || [], season, seats, started: approved.length > 0, ...teamChoices(teams) };
  }, [postId]);

  const back = html`<a class="btn btn-sm" href="#/admin/ogloszenia">← Ogłoszenia</a>`;
  if (data.loading && !data.data) return html`<${Loader} />`;
  if (data.error) {
    return html`${back}<div class="hint warn">Zgłoszenia wymagają aktualizacji bazy: uruchom w Supabase → SQL Editor plik <b>supabase/migrations/2026-11-01_zgloszenia.sql</b> (niczego nie usuwa).</div><${ErrorBox} error=${data.error} />`;
  }
  const { post, list, season, teams, label: names, seats, started } = data.data;
  const teamName = (id) => names.get(id);
  const cars = seasonStyle(season) === 'lmu'; // liga LMU i eventy z autami: „auto” zamiast „zespół”
  const carField = (post.form_fields || []).find((f) => f.type === 'car');
  const chosenCar = (x) => (carField ? x.answers?.[carField.id] : null);
  const validCar = (x) => !!(chosenCar(x) && teamName(chosenCar(x))); // auto mogło zniknąć z sezonu albo sezon formularza się zmienił
  // wolne miejsca w aucie przy przyjęciu: kierowcy w składzie (bez tej osoby) wobec limitu pola
  const seatFree = (id, x) => carMax(carField) - (seats.get(id)?.lineup || 0) + (x.in_season && x.team_id === id ? 1 : 0);
  // gdzie ta osoba jedzie teraz: skład startowy (team_id) i zmiany z kafelków „Składy” (starsza baza ich tu nie podaje)
  const seatId = (x) => ('seat_id' in x ? x.seat_id : x.team_id);
  // zgłoszenie bez wskazanego auta, a osoba nie ma jeszcze zespołu → wybiera go moderator. Po zatwierdzeniu pierwszego
  // wyścigu skład startowy jest zablokowany (Start → Skład startowy), więc zostają obie pule i kafelki „Składy”.
  const needsTeam = (x) => teams.length > 0 && !validCar(x) && !x.team_id && !seatId(x);
  const open = formOpen(post);
  const fields = post.form_fields || [];
  const parts = cardParts(fields);
  const count = (st) => list.filter((x) => x.status === st).length;
  const active = filter || (count('pending') ? 'pending' : 'all');
  const shown = active === 'all' ? list : list.filter((x) => x.status === active);

  const decide = async (x, status, team = null, other = false) => {
    const again = x.status === 'accepted'; // przyjęty wcześniej zmienia miejsce: zespół, rezerwa albo pozostali
    const seat = teamName(team || seatId(x)); // kto już jest w zespole, zostaje w nim także bez wskazania
    const where = seat ? `${team ? 'Trafi do' : 'Zostaje w składzie'}: ${seat}` : other ? 'Trafi do pozostałych — na stronie nie będzie widać tej osoby' : 'Trafi do rezerwy';
    if (status === 'accepted' && !confirm(`${!again ? 'Przyjąć zgłoszenie' : team ? `Przydzielić ${cars ? 'auto' : 'zespół'}` : 'Przenieść'}: ${x.display_name}? ${where} (${season ? seasonLabel(season) : '?'}).`)) return;
    if (status !== 'accepted' && again && !confirm(`Cofnąć przyjęcie ${x.display_name}? Zniknie ze składu sezonu (o ile nie ma jeszcze wyników ani zmian w składzie).`)) return;
    const msg = { accepted: `${x.display_name}: ${again ? '' : 'przyjęte — '}${seat ? `w składzie: ${seat}` : `dodano do ${other ? 'pozostałych' : 'rezerwy'}`}`, rejected: `${x.display_name}: odrzucone`, pending: 'Decyzja cofnięta' }[status];
    if (await attemptPool(() => db.rpc('signup_decide', { p_signup: x.id, p_status: status, p_team: team, ...(other ? { p_other: true } : {}) }), msg)) data.reload();
  };

  const csv = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Discord', 'Kierowca', 'Status', 'Wysłane', ...fields.map((f) => f.label)];
    const rows = list.map((x) => [x.display_name, x.driver_nick || '', STATUS[x.status][0], formatDate(x.created_at), ...fields.map((f) => answerText(f, x.answers?.[f.id], teamName).replace('—', ''))]);
    const blob = new Blob(['﻿' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `zgloszenia-${post.title.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return html`
    <div class="season-bar">
      <div class="season-bar-title"><span class="eyebrow">Zgłoszenia</span><b class="season-switch-static">${post.title}</b></div>
      <div class="head-controls">${back}${list.length ? html`<button class="btn btn-sm" onClick=${csv}>⬇ Pobierz CSV</button>` : null}</div>
    </div>
    <div class="signup-summary">
      <span class=${`tile-state ${open ? 'st-live' : 'st-done'}`}>${open ? 'Zapisy trwają' : 'Zapisy zakończone'}</span>
      ${post.form_until ? html`<span class="muted">do ${formatDate(post.form_until)}${open ? ` · ${timeLeft(post.form_until)}` : ''}</span>` : null}
      <span>Sezon: <b>${season ? seasonLabel(season) : 'nie wybrano'}</b></span>
      ${season ? html`<a href=${`#/admin/${season.series}/${season.id}/start/sklady`}>Skład sezonu →</a>` : null}
    </div>
    ${post.form_kind === 'internal' && post.form_until ? html`<p class="muted small">Zgłoszenia zostaną usunięte automatycznie ${formatDate(signupsPurgeAt(post))} — ${SIGNUP_KEEP_DAYS} dni po zakończeniu zapisów (polityka prywatności). Przyjęci kierowcy zostają w składzie sezonu.</p>` : null}
    ${post.form_kind !== 'internal' ? html`<p class="hint">To ogłoszenie ${post.form_kind === 'external' ? 'ma link do zewnętrznego formularza — zgłoszenia są w tamtym serwisie' : 'nie ma formularza'}.</p>` : html`
      ${!season ? html`<p class="hint warn">Formularz nie ma wybranego sezonu — ustaw go w edycji ogłoszenia, żeby móc przyjmować zgłoszenia.</p>` : null}
      <div class="seg signup-filters">
        ${FILTERS.map(([id, label]) => html`<button class=${`btn btn-sm ${active === id ? 'btn-accent' : ''}`} onClick=${() => setFilter(id)}>
          ${label} (${id === 'all' ? list.length : count(id)})</button>`)}
      </div>
      ${started && !isSingleEvent(season) && shown.some(needsTeam) ? html`<p class="hint">Sezon już trwa, więc ${carField ? 'zgłoszenia bez wskazanego auta ' : ''}przyjmujesz do rezerwy albo do pozostałych, a ${cars ? 'auto' : 'zespół'} przydzielasz w „Skład sezonu”.</p>` : null}
      ${!shown.length ? html`<p class="muted">${list.length ? 'Brak zgłoszeń w tym widoku.' : 'Nikt się jeszcze nie zgłosił.'}</p>` : null}
      <div class="signup-list" style=${{ '--parts': 2 + parts.filter((p) => p.length).length }}>
        ${shown.map((x) => html`<article class=${`signup-card signup-${x.status}`} key=${x.id}>
          <header class="signup-card-head">
            ${x.avatar_url ? html`<img class="signup-avatar" src=${x.avatar_url} alt="" />` : html`<span class="signup-avatar">${(x.display_name || '?')[0]}</span>`}
            <div class="signup-who">
              <b>${x.display_name}</b>
              <span class="muted small">${x.driver_nick
                ? html`Profil kierowcy: <a href=${`#/kierowca/${x.driver_id}`}>${x.driver_nick}</a>`
                : x.claim_nick ? `Czeka na powiązanie z kierowcą ${x.claim_nick} (panel Użytkownicy)` : 'Bez profilu kierowcy — powstanie przy przyjęciu'}
                ${x.in_season ? html` · <b>${seatId(x) ? `w składzie: ${teamName(seatId(x)) ?? '?'}` : x.other ? 'w pozostałych (nie widać na stronie)' : 'w rezerwie sezonu'}</b>` : null}</span>
            </div>
            <span class=${`tile-state ${STATUS[x.status][1]}`}>${STATUS[x.status][0]}</span>
          </header>
          <${Answers} x=${x} parts=${parts} teamName=${teamName} seats=${seats} />
          <footer class="signup-card-foot">
            <span class="muted small">Wysłane ${formatDate(x.created_at)}${x.updated_at && x.updated_at !== x.created_at ? ` · poprawione ${formatDate(x.updated_at)}` : ''}${x.decided_at ? ` · decyzja: ${x.decided_by || '?'}, ${formatDate(x.decided_at)}` : ''}</span>
            ${x.status !== 'accepted' && validCar(x) ? html`<button class="btn btn-sm btn-accent" disabled=${!season || seatFree(chosenCar(x), x) <= 0}
              title=${seatFree(chosenCar(x), x) <= 0 ? 'Brak wolnego miejsca w tym aucie' : ''}
              onClick=${() => decide(x, 'accepted', chosenCar(x))}>✓ Przyjmij do: ${teamName(chosenCar(x))}</button>` : null}
            ${x.status !== 'accepted' ? html`<button class=${`btn btn-sm ${validCar(x) ? '' : 'btn-accent'}`} disabled=${!season} onClick=${() => decide(x, 'accepted')}>✓ ${seatId(x) ? 'Przyjmij' : 'Do rezerwy'}</button>`
              : x.other ? html`<button class="btn btn-sm" onClick=${() => decide(x, 'accepted')}>Do rezerwy</button>` : null}
            ${season && !started && needsTeam(x) ? html`<${TeamPick} text=${`${x.status === 'accepted' ? '' : '✓ '}Do ${cars ? 'auta' : 'zespołu'}…`} title=${`${x.status === 'accepted' ? 'Przenieś z rezerwy' : 'Przyjmij'} do ${cars ? 'auta' : 'zespołu'}…`}
              teams=${teams} name=${teamName} seats=${seats} carField=${carField} onPick=${(id) => decide(x, 'accepted', id)} />` : null}
            ${season && !seatId(x) && !(x.status === 'accepted' && x.other) ? html`<button class="btn btn-sm" title="Kierowca będzie powiązany z sezonem, ale nie widać go na stronie"
              onClick=${() => decide(x, 'accepted', null, true)}>${x.status === 'accepted' ? '' : '✓ '}Do pozostałych</button>` : null}
            ${x.status !== 'rejected' ? html`<button class="btn btn-sm btn-danger" onClick=${() => decide(x, 'rejected')}>Odrzuć</button>` : null}
            ${x.status !== 'pending' ? html`<button class="btn btn-sm" onClick=${() => decide(x, 'pending')}>Cofnij decyzję</button>` : null}
          </footer>
        </article>`)}
      </div>
    `}
  `;
}
