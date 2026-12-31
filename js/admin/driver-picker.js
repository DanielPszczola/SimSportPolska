import { html, useState, useEffect, useLayoutEffect, useRef } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { attempt, parseNick, composeNick, NickFields } from '../ui.js';

// Pole wyboru kierowcy z wyszukiwarką i zakładaniem nowego kierowcy w bazie, bez wychodzenia z ekranu.

/** Nick do porównań: małe litery, bez polskich znaków, spacji i znaków specjalnych. */
export const normNick = (s) => String(s ?? '').replace(/[łŁ]/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '');

// podobieństwo dwóch nicków (0–1): ile mają wspólnych par sąsiednich liter
const pairs = (s) => [...s].slice(1).map((c, i) => s[i] + c);
function likeness(a, b) {
  const x = pairs(a), y = pairs(b);
  return x.length && y.length ? (2 * x.filter((p) => y.includes(p)).length) / (x.length + y.length) : 0;
}

/** Kierowcy, których nick zawiera każde z wpisanych słów; gdy nie ma nikogo takiego (np. literówka) — najbardziej podobni. */
export function searchDrivers(groups, query) {
  const words = query.split(/\s+/).map(normNick).filter(Boolean);
  if (!words.length) return groups;
  const found = groups.map(([label, list]) => [label, list.filter((d) => words.every((w) => normNick(d.nick).includes(w)))]).filter(([, list]) => list.length);
  if (found.length) return found;
  const near = groups.flatMap(([, list]) => list).map((d) => {
    const p = parseNick(d.nick);
    return [Math.max(...[d.nick, p.nick, p.first, p.last].map((x) => likeness(normNick(x), words.join('')))), d];
  }).filter(([n]) => n >= 0.4).sort((x, y) => y[0] - x[0]).slice(0, 6).map(([, d]) => d);
  return near.length ? [['Podobne', near]] : [];
}

let seq = 0;

/**
 * groups — [[nazwa grupy, kierowcy], …]; newNick — nick wpisany od razu w formularzu nowego kierowcy;
 * onChange(driver_id) — wybór z listy; onCreate(kierowca) — kierowca właśnie dodany do bazy.
 */
export function DriverPicker({ value, groups, label, newNick = '', onChange, onCreate }) {
  const [open, setOpen] = useState(null); // null | 'list' | 'new'
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [id] = useState(() => `pick${++seq}`);
  const root = useRef(null), pop = useRef(null), input = useRef(null);
  const all = groups.flatMap(([, list]) => list);
  const chosen = all.find((d) => d.id === value);
  const shown = open === 'list' ? searchDrivers(groups, q) : [];
  const flat = shown.flatMap(([, list]) => list);

  const show = () => { setQ(''); setActive(Math.max(0, all.findIndex((d) => d.id === value))); setOpen('list'); };
  const close = () => { setOpen(null); root.current.querySelector('.pick-btn').focus(); };
  const pick = (d) => { close(); if (d.id !== value) onChange(d.id); };

  // okno ma stałą pozycję na ekranie (tabela i panel ucinają wystającą zawartość), więc przy przewijaniu trzeba je przesuwać
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = root.current.getBoundingClientRect(), h = document.documentElement.clientHeight, below = h - r.bottom, up = below < 340 && r.top > below;
      Object.assign(pop.current.style, {
        left: `${Math.max(8, Math.min(r.left, document.documentElement.clientWidth - pop.current.offsetWidth - 8))}px`,
        top: up ? 'auto' : `${r.bottom + 4}px`, bottom: up ? `${h - r.top + 4}px` : 'auto',
        maxHeight: `${Math.min(400, Math.max(220, (up ? r.top : below) - 12))}px`,
      });
    };
    const outside = (e) => { if (!root.current.contains(e.target)) setOpen(null); };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    document.addEventListener('pointerdown', outside);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); document.removeEventListener('pointerdown', outside); };
  }, [open]);
  useEffect(() => { if (open === 'list') input.current.focus({ preventScroll: true }); }, [open]);
  useEffect(() => { if (open === 'list') pop.current.querySelector('.pick-opt.on')?.scrollIntoView({ block: 'nearest' }); }, [open, active, q]);

  const keys = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { e.preventDefault(); if (flat.length) setActive((active + step + flat.length) % flat.length); }
    if (e.key === 'Enter') { e.preventDefault(); if (flat[active]) pick(flat[active]); }
  };

  return html`<span class="pick" ref=${root} onKeyDown=${(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(); } }}>
    <button type="button" class=${`pick-btn ${chosen ? '' : 'empty'}`} aria-haspopup="listbox" aria-expanded=${!!open} aria-label=${`${label}: ${chosen ? chosen.nick : 'nie wybrano'}`}
      onClick=${() => (open ? setOpen(null) : show())}>${chosen ? chosen.nick : '— wybierz —'}</button>
    ${open ? html`<div class="pick-pop" ref=${pop}>
      ${open === 'new' ? html`<${NewDriver} nick=${newNick} all=${all} onBack=${() => setOpen('list')} onExisting=${pick} onCreate=${(d) => { close(); onCreate(d); }} />` : html`
        <input ref=${input} class="pick-search" placeholder="Szukaj kierowcy…" autocomplete="off" spellcheck=${false} value=${q} role="combobox" aria-expanded="true" aria-label="Szukaj kierowcy"
          aria-controls=${id} aria-activedescendant=${flat[active] ? `${id}-${active}` : undefined} onInput=${(e) => { setQ(e.target.value); setActive(0); }} onKeyDown=${keys} />
        <div class="pick-list" role="listbox" id=${id} aria-label="Kierowcy">
          ${shown.map(([name, list]) => html`<div class="pick-group">${name}</div>
            ${list.map((d) => { const i = flat.indexOf(d); return html`<div key=${d.id} id=${`${id}-${i}`} role="option" aria-selected=${d.id === value}
              class=${`pick-opt ${i === active ? 'on' : ''}`} onMouseMove=${() => i !== active && setActive(i)} onClick=${() => pick(d)}>${d.nick}</div>`; })}`)}
          ${flat.length ? null : html`<p class="muted small">Nie ma takiego kierowcy w bazie.</p>`}
        </div>
        <button type="button" class="pick-new" onClick=${() => setOpen('new')}>+ Nowy kierowca</button>`}
    </div>` : null}
  </span>`;
}

function NewDriver({ nick, all, onBack, onExisting, onCreate }) {
  const [start] = useState(() => composeNick(parseNick(nick)));
  const [nd, setNd] = useState({ nick: start, country_code: 'PL', number: '' });
  const [busy, setBusy] = useState(false);
  const form = useRef(null);
  useEffect(() => { form.current.querySelector('.nick-fields label:last-child input').focus({ preventScroll: true }); }, []);
  const save = async (e) => {
    e.preventDefault();
    const name = nd.nick.trim();
    if (!name) return alert('Podaj imię i nazwisko albo nick kierowcy');
    const same = all.find((d) => d.nick.toLowerCase() === name.toLowerCase());
    if (same) return confirm(`Kierowca „${same.nick}” jest już w bazie. Przypisać do tego wiersza?`) && onExisting(same);
    setBusy(true);
    const d = await attempt(() => db.insert('drivers', { nick: name, country_code: nd.country_code.trim().toUpperCase() || null, number: nd.number === '' ? null : Number(nd.number) }), `Dodano kierowcę ${name}`);
    if (d) onCreate(d); else setBusy(false);
  };
  return html`<form class="pick-form" ref=${form} onSubmit=${save}>
    <b>Nowy kierowca</b>
    <${NickFields} value=${start} onChange=${(v) => setNd((x) => ({ ...x, nick: v }))} />
    <div class="pick-form-row">
      <label>Kraj <input class="w-code" maxlength="2" placeholder="PL" title="Kod kraju (2 litery, ISO)" value=${nd.country_code} onInput=${(e) => setNd({ ...nd, country_code: e.target.value })} /></label>
      <label>Numer <input class="w-num" type="number" min="0" max="999" value=${nd.number} onInput=${(e) => setNd({ ...nd, number: e.target.value })} /></label>
    </div>
    <div class="form-actions">
      <button class="btn btn-sm btn-accent" disabled=${busy}>${busy ? 'Zapisywanie…' : 'Dodaj i przypisz'}</button>
      <button type="button" class="btn btn-sm" disabled=${busy} onClick=${onBack}>← Wróć do listy</button>
    </div>
  </form>`;
}
