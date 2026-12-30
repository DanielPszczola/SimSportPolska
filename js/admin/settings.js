import { useState, useRef } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { html, useAsync, Loader, ErrorBox, attempt } from '../ui.js';

// Administrator: przełączniki całej strony. Zapis w tabeli site_settings (wiersz = przełącznik, brak wiersza = włączone).
// Strona dostaje je razem z danymi sezonu (funkcja season_bundle), więc nie wysyła po nie osobnego zapytania.
// Nowy przełącznik: pozycja na tej liście i siteOn(sezon, 'id') w miejscu, którego dotyczy. Baza zostaje bez zmian.
const SWITCHES = [
  { id: 'hero_cars', label: 'Auta w pasku na stronie głównej', desc: 'Przejeżdżają co 5–30 sekund pod nazwą ligi.' },
];

export function SettingsAdmin() {
  const data = useAsync(() => db.list('site_settings'), []);
  const [changed, setChanged] = useState({}); // przestawione od wejścia w tę zakładkę
  const queue = useRef(Promise.resolve()); // zapisy idą po kolei, więc przy szybkim klikaniu zostaje ostatni stan
  if (data.loading) return html`<${Loader} />`;
  if (data.error) {
    return /schema cache/i.test(data.error.message)
      ? html`<div class="card"><h2>Ustawienia strony</h2><div class="hint warn">Uruchom w Supabase → SQL Editor plik <b>supabase/migrations/2026-12-30_ustawienia_strony.sql</b> (nic nie kasuje).</div></div>`
      : html`<${ErrorBox} error=${data.error} />`;
  }
  const isOn = (id) => changed[id] ?? data.data.find((x) => x.id === id)?.enabled ?? true;
  const save = ({ id, label }, enabled) => {
    const show = (v) => setChanged((c) => ({ ...c, [id]: v }));
    show(enabled);
    queue.current = queue.current
      .then(() => attempt(() => db.upsert('site_settings', { id, enabled }, 'id'), `${label}: ${enabled ? 'włączone' : 'wyłączone'}`))
      .then((ok) => { if (!ok) show(!enabled); });
  };
  return html`<div class="card">
    <h2>Ustawienia strony</h2>
    ${SWITCHES.map((x) => html`<label class="site-switch" key=${x.id}>
      <input type="checkbox" checked=${isOn(x.id)} onChange=${(e) => save(x, e.target.checked)} />
      <span><b>${x.label}</b><small class="muted">${x.desc}</small></span>
    </label>`)}
  </div>`;
}
