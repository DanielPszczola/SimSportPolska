import { useState } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { html, useAsync, Loader, attempt, NickFields } from '../ui.js';
import { useSession, setAccount, isDiscordUser, userLabel } from '../session.js';
import { roleLabel } from '../admin/users.js';
import { PrivacyNote } from './privacy.js';

// Moje konto: logowanie przez Discord i powiązanie konta z profilem kierowcy.

export function DiscordButton({ label = 'Zaloguj przez Discord' }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const ok = await attempt(() => db.auth.signInWithDiscord());
    if (!ok) setBusy(false); // przy powodzeniu przeglądarka przechodzi na Discorda
  };
  return html`<button type="button" class="btn btn-discord" onClick=${go} disabled=${busy}>
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M20.3 4.4A19.8 19.8 0 0 0 15.4 3l-.6 1.3a18.4 18.4 0 0 0-5.6 0L8.6 3a19.7 19.7 0 0 0-4.9 1.4C.6 9 -.3 13.5.1 18a19.9 19.9 0 0 0 6 3l1.3-2.1c-.7-.3-1.4-.6-2-1l.5-.4a14.2 14.2 0 0 0 12.2 0l.5.4c-.6.4-1.3.7-2 1l1.3 2.1a19.8 19.8 0 0 0 6-3c.5-5.2-.8-9.7-3.6-13.6ZM8.5 15.3c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Zm7 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Z"/></svg>
    ${busy ? 'Przekierowanie…' : label}
  </button>`;
}

export function AccountPage() {
  const s = useSession();
  let body;
  if (!s.ready) body = html`<${Loader} />`;
  else if (!s.user) body = html`<${Guest} />`;
  else if (!isDiscordUser(s.user)) body = html`<${PasswordUser} s=${s} />`;
  else body = html`<${DiscordAccount} s=${s} />`;
  return html`<div class="wrap page narrow">${body}</div>`;
}

const logout = async () => {
  await db.auth.signOut();
  window.dispatchEvent(new Event('ssp-auth'));
  location.hash = '#/';
};

function Guest() {
  // błąd zwrócony przez Discord / Supabase po nieudanym logowaniu (zapisany w db.js)
  const [error] = useState(() => {
    try {
      const e = sessionStorage.getItem('ssp_auth_error');
      sessionStorage.removeItem('ssp_auth_error');
      return e;
    } catch { return null; }
  });
  return html`<div class="card account-card">
    <h2>Zaloguj się</h2>
    ${error ? html`<div class="hint warn">Logowanie przez Discord nie powiodło się: ${error}</div>` : null}
    <p>Zaloguj się kontem Discord. Twoje konto zostanie powiązane z profilem kierowcy, a nick na stronie będzie taki jak na Discordzie — jeśli w startach używasz innego, po zalogowaniu możesz poprosić o jego zmianę.</p>
    ${db.mode === 'demo' ? html`<p class="hint warn">W trybie demo logowanie przez Discord nie działa — wymaga podłączenia Supabase.</p>` : null}
    <${DiscordButton} />
    <${PrivacyNote} />
  </div>`;
}

function PasswordUser({ s }) {
  return html`<div class="card account-card">
    <h2>${s.isStaff ? 'Konto administratora' : 'Twoje konto'}</h2>
    <p>Jesteś zalogowany jako <b>${userLabel(s.user)}</b> · <span class=${`role-badge role-${s.role}`}>${roleLabel(s.role)}</span></p>
    <div class="form-actions">
      ${s.isStaff ? html`<a class="btn btn-accent" href="#/admin">Zarządzanie →</a>` : null}
      <button class="btn" onClick=${logout}>Wyloguj</button>
    </div>
  </div>`;
}

function DiscordAccount({ s }) {
  const a = s.account || {};
  const name = userLabel(s.user, a);
  const avatar = a.avatar_url || s.user.user_metadata?.avatar_url;
  return html`<div class="card account-card">
    <div class="account-head">
      ${avatar ? html`<img class="account-avatar" src=${avatar} alt="" />` : html`<span class="account-avatar empty">${name.slice(0, 1)}</span>`}
      <div>
        <h2>${name}</h2>
        ${a.username ? html`<div class="muted small">Discord: @${a.username}</div>` : null}
        ${s.isStaff ? html`<span class=${`role-badge role-${s.role}`}>${roleLabel(s.role)}</span>` : null}
      </div>
    </div>

    ${a.status === 'error' ? html`<div class="hint warn">Nie udało się połączyć konta z bazą ligi: ${a.error}.
      ${/discord_login|schema cache|function/i.test(a.error || '') ? html` Admin musi uruchomić w Supabase plik <b>supabase/migrations/2026-10-30_discord.sql</b>.` : null}</div>` : null}

    ${a.driver_id ? html`<div class="account-status ok">
      <span class="field-label">Twój profil kierowcy</span>
      <a class="account-driver" href=${`#/kierowca/${a.driver_id}`}>${a.driver_nick} →</a>
      <div class="muted small">${a.nick_locked
        ? 'Nick ustawiła administracja ligi — nie zmienia się razem z Discordem. Awatar jest pobierany z Discorda przy każdym logowaniu.'
        : 'Nick i awatar są pobierane z Discorda przy każdym logowaniu.'}</div>
      <${NickRequest} a=${a} />
    </div>` : null}

    ${a.claim_driver_id ? html`<div class="account-status pending">
      <span class="field-label">Czeka na potwierdzenie admina</span>
      <div>Prośba o powiązanie z profilem <b>${a.claim_nick}</b>.${a.driver_id ? ' Po zatwierdzeniu Twój obecny profil zostanie z nim połączony — wyniki z obu profili zostaną zachowane.' : ''}</div>
      <button class="btn btn-sm" onClick=${() => request(null)}>Anuluj prośbę</button>
    </div>` : null}

    ${a.status === 'unlinked' ? html`<div class="account-status">
      <span class="field-label">Brak profilu kierowcy</span>
      <div>Twoje konto nie jest jeszcze powiązane z profilem kierowcy. Jeśli startowałeś w lidze, wskaż swój profil poniżej — albo poczekaj, aż admin go powiąże.</div>
    </div>` : null}

    ${a.status && a.status !== 'error' && !a.claim_driver_id && (a.status === 'unlinked' || a.auto_driver) ? html`<${ClaimForm} own=${a.driver_id} first=${a.status === 'unlinked'} />` : null}

    <div class="form-actions">
      ${s.isStaff ? html`<a class="btn btn-accent" href="#/admin">Zarządzanie →</a>` : null}
      <span class="spacer"></span>
      <button class="btn" onClick=${logout}>Wyloguj</button>
    </div>

    <${UnlinkDiscord} nick=${a.driver_nick} />
  </div>`;
}

/** „Zmień nick” — prośba do administracji o nick używany w startach; po zatwierdzeniu zmienia się w wynikach i profilu. */
const NICK_MAX = 40; // tyle przyjmuje prośba o nick w bazie (dłuższy tekst zostałby ucięty)

function NickRequest({ a }) {
  const [open, setOpen] = useState(false);
  const [nick, setNick] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (value) => {
    setBusy(true);
    const acc = await attempt(() => db.rpc('nick_request', { p_nick: value }), value ? 'Prośba wysłana — administracja ją sprawdzi' : 'Prośba anulowana');
    setBusy(false);
    if (acc && acc !== true) { setAccount(acc); setOpen(false); setNick(''); }
  };
  if (a.nick_request) {
    return html`<div class="account-nick pending">
      <div>Prośba o zmianę nicku na <b>${a.nick_request}</b> czeka na zatwierdzenie przez administrację.</div>
      <button class="btn btn-sm" disabled=${busy} onClick=${() => send(null)}>Anuluj prośbę</button>
    </div>`;
  }
  return html`<div class="account-nick">
    ${a.nick_rejected ? html`<div class="muted small">Administracja nie zatwierdziła nicku <b>${a.nick_rejected}</b>. Możesz wysłać inną prośbę.</div>` : null}
    ${!open ? html`<button class="link small" onClick=${() => { setNick(a.driver_nick || ''); setOpen(true); }}>Zmień nick →</button>` : html`
      <form class="nick-form" onSubmit=${(e) => { e.preventDefault(); if (nick.trim()) send(nick.trim()); }}>
        <${NickFields} value=${a.driver_nick || ''} max=${NICK_MAX} onChange=${setNick} />
        <div class="form-actions">
          <button class="btn btn-sm btn-accent" disabled=${busy || nick.trim().length < 2 || nick.length > NICK_MAX || nick === a.driver_nick}>${busy ? 'Wysyłanie…' : 'Wyślij prośbę'}</button>
          <button type="button" class="btn btn-sm" onClick=${() => setOpen(false)}>Anuluj</button>
        </div>
      </form>
      <div class="muted small">Podaj imię i nazwisko i/lub nick, którego używasz w startach — z imieniem lub nazwiskiem nick będzie w nawiasie.
        Zmianę zatwierdza administracja ligi — potem nazwa zmieni się w wynikach, klasyfikacjach i na Twoim profilu i nie będzie już
        nadpisywana nickiem z Discorda.</div>`}
  </div>`;
}

/** „Odepnij konto Discord”: użytkownik sam usuwa konto i dane z Discorda; profil kierowcy z wynikami zostaje. */
function UnlinkDiscord({ nick }) {
  const [busy, setBusy] = useState(false);
  const unlink = async () => {
    if (!confirm('Odpiąć konto Discord?\n\nUsuniemy Twoje konto na stronie i dane z Discorda (identyfikator, nazwy, e-mail, awatar) oraz Twoje zgłoszenia.'
      + (nick ? `\nProfil kierowcy „${nick}” z wynikami zostanie w historii ligi.` : '')
      + '\n\nMożesz potem zalogować się ponownie — powiązanie z profilem kierowcy zatwierdzi admin.')) return;
    setBusy(true);
    const ok = await attempt(() => db.rpc('discord_unlink_me'), 'Konto Discord odpięte — dane usunięte');
    setBusy(false);
    if (!ok) return;
    try { await db.auth.signOut(); } catch { /* sesja i tak wygasła razem z kontem */ }
    window.dispatchEvent(new Event('ssp-auth'));
    location.hash = '#/';
  };
  return html`<details class="account-unlink">
    <summary>Prywatność i usunięcie danych</summary>
    <p class="muted small">Odpięcie usuwa Twoje konto na stronie i wszystkie dane pobrane z Discorda (identyfikator, nazwy, e-mail, awatar)
      oraz Twoje zgłoszenia z formularzy. ${nick ? html`Profil kierowcy <b>${nick}</b> z wynikami zostaje w historii ligi.` : null} Szczegóły: <a href="#/prywatnosc">polityka prywatności</a>.</p>
    <button class="btn btn-sm btn-danger" disabled=${busy} onClick=${unlink}>${busy ? 'Odpinanie…' : 'Odepnij konto Discord'}</button>
  </details>`;
}

async function request(driverId) {
  const acc = await attempt(() => db.rpc('discord_request_link', { p_driver: driverId }), driverId ? 'Prośba wysłana — admin musi ją zatwierdzić' : 'Prośba anulowana');
  if (acc && acc !== true) setAccount(acc);
}

/** „Startowałem już pod innym nickiem” — prośba do admina o powiązanie z istniejącym profilem. */
function ClaimForm({ own, first }) {
  const drivers = useAsync(() => db.list('drivers', { order: ['nick'] }), []);
  const [pick, setPick] = useState('');
  const [open, setOpen] = useState(first);
  if (!open) return html`<button class="link small account-claim-toggle" onClick=${() => setOpen(true)}>Startowałeś już w lidze pod innym nickiem? Połącz profile →</button>`;
  return html`<div class="account-claim">
    <span class="field-label">Mój dotychczasowy profil w lidze</span>
    ${drivers.loading ? html`<${Loader} />` : html`<div class="inline-form">
      <select value=${pick} onChange=${(e) => setPick(e.target.value)}>
        <option value="">— wybierz swój nick —</option>
        ${(drivers.data || []).filter((d) => d.id !== own).map((d) => html`<option value=${d.id}>${d.nick}</option>`)}
      </select>
      <button class="btn btn-sm btn-accent" disabled=${!pick} onClick=${() => request(pick)}>Wyślij prośbę do admina</button>
    </div>`}
    <div class="muted small">Admin sprawdzi prośbę i połączy profile — Twoje dotychczasowe wyniki zostaną przypisane do konta Discord.</div>
  </div>`;
}
