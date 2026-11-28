import { useState } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { html, useAsync, Loader, ErrorBox, Flag, attempt, formatDate, formatHours, enduranceTimeState, enduranceMinutes, liveWindowText } from '../ui.js';
import { LMU_CLASSES, carClass } from '../scoring.js';
import { categoriesForSeries } from '../tracks-seed.js';
import { ImageField, ClassSelect, toLocalInput, fromLocalInput, DateTimeInput, DurationInput } from './common.js';
import { LMU_CARS } from '../team-assets.js';
import { ClassBadge } from '../pages/endurance.js';

// LMU Endurance: wyścigi długodystansowe. Event = nazwa, tor, start, długość, transmisja;
// w evencie dowolna liczba zespołów Sim Sport Polska (klasa, auto, zdjęcie, kierowcy, wynik).
// Garaż: raz skonfigurowane auta (model, klasa, zdjęcie), które potem wybiera się przy zespole.

const TEAM_NAME = 'Sim Sport Polska';

const TABS = [
  ['eventy', '🏁 Eventy'],
  ['garaz', '🚗 Garaż'],
];

export function EnduranceAdmin({ tab }) {
  const current = TABS.some(([id]) => id === tab) ? tab : 'eventy';
  const data = useAsync(async () => {
    const [events, crews, tracks, drivers, garage] = await Promise.all([
      db.list('endurance_events', { order: ['start_at'] }),
      db.list('endurance_crews', { order: ['created_at'] }),
      db.list('tracks', { order: ['name'] }),
      db.list('drivers', { order: ['nick'] }),
      // tabela garażu dochodzi w nowszej wersji schema.sql — bez niej reszta panelu działa dalej
      db.list('endurance_cars', { order: ['name'] }).then((cars) => ({ cars }), () => ({ cars: [], missing: true })),
    ]);
    return { events, crews, tracks, drivers, cars: garage.cars, garageMissing: garage.missing };
  }, []);

  if (data.loading && !data.data) return html`<${Loader} />`;
  if (data.error) return html`<${ErrorBox} error=${data.error} />`;
  return html`
    <div class="db-tabs">
      ${TABS.map(([id, label]) => html`<a href=${`#/admin/endurance/${id}`} class=${`btn btn-sm ${current === id ? 'btn-accent' : ''}`}>${label}${id === 'garaz' ? ` (${data.data.cars.length})` : ''}</a>`)}
    </div>
    ${data.data.garageMissing ? html`<div class="hint warn">Garaż wymaga aktualizacji bazy: uruchom ponownie plik <b>supabase/schema.sql</b> w Supabase → SQL Editor (nic nie kasuje).</div>` : null}
    ${current === 'garaz' ? html`<${GarageAdmin} data=${data.data} reload=${data.reload} />` : html`<${EventsAdmin} data=${data} />`}
  `;
}

function EventsAdmin({ data }) {
  const [open, setOpen] = useState(null);
  const { events, crews } = data.data;
  const upcoming = events.filter((e) => e.status !== 'finished');
  const finished = events.filter((e) => e.status === 'finished').reverse();

  const addEvent = async () => {
    const ev = await attempt(() => db.insert('endurance_events', {
      name: 'Nowy wyścig długodystansowy', track_id: null, start_at: null, duration_hours: 6, stream_url: null, status: 'scheduled', notes: '',
    }), 'Utworzono event — uzupełnij szczegóły i dodaj zespoły');
    if (ev) {
      setOpen(ev.id);
      data.reload();
    }
  };

  const row = (ev) => {
    const t = data.data.tracks.find((x) => x.id === ev.track_id);
    const n = crews.filter((c) => c.event_id === ev.id).length;
    const isOpen = open === ev.id;
    return html`<div class=${`end-admin ${isOpen ? 'open' : ''}`} key=${ev.id}>
      <button class="end-admin-head" onClick=${() => setOpen(isOpen ? null : ev.id)} aria-expanded=${isOpen}>
        <span class="end-admin-title"><b>${ev.name}</b>
          <span class="muted">${t ? html`<${Flag} code=${t.country_code} size=${16} /> ${t.name} · ` : ''}${ev.start_at ? formatDate(ev.start_at) : 'termin do ustalenia'}${ev.duration_hours ? ` · ${formatHours(ev.duration_hours)}` : ''}</span>
        </span>
        <span class="end-admin-side">
          <span class="badge">${n} ${n === 1 ? 'zespół' : 'zesp.'}</span>
          <span class=${`tile-state ${ev.status === 'finished' ? 'st-done' : 'st-next'}`}>${ev.status === 'finished' ? '✓ Zakończony' : 'Zaplanowany'}</span>
          <span class="chev">${isOpen ? '▲' : '▼'}</span>
        </span>
      </button>
      ${isOpen ? html`<${EventEditor} ev=${ev} data=${data.data} reload=${data.reload} onDeleted=${() => setOpen(null)} />` : null}
    </div>`;
  };

  return html`
    <div class="season-bar">
      <div class="season-bar-title"><span class="eyebrow">Le Mans Ultimate</span><b class="season-switch-static">Endurance — wyścigi długodystansowe</b></div>
      <button class="btn btn-accent btn-sm" onClick=${addEvent}>+ Nowy event</button>
    </div>
    <p class="muted">Dodaj event (tor, start, długość, transmisja) i zespoły Sim Sport Polska, które w nim jadą — każdy z własną klasą,
      autem i składem. Po wyścigu wpisz wyniki i oznacz event jako zakończony: pojawi się w zakładce <a href="#/lmu/endurance/wyniki">Le Mans Ultimate → Endurance → Wyniki</a>.</p>
    <h3>Nadchodzące (${upcoming.length})</h3>
    <div class="end-admin-list">${upcoming.map(row)}${!upcoming.length ? html`<p class="muted">Brak zaplanowanych eventów.</p>` : null}</div>
    <h3>Zakończone (${finished.length})</h3>
    <div class="end-admin-list">${finished.map(row)}${!finished.length ? html`<p class="muted">Brak zakończonych eventów.</p>` : null}</div>
  `;
}

function EventEditor({ ev, data, reload, onDeleted }) {
  const crews = data.crews.filter((c) => c.event_id === ev.id);
  const lmuCats = categoriesForSeries('lmu');
  const patch = async (p) => (await attempt(() => db.update('endurance_events', ev.id, p))) && reload();
  const setStream = (v) => {
    const url = v.trim();
    if (url && !/^https?:\/\//i.test(url)) return alert('Podaj pełny adres, np. https://www.youtube.com/live/…');
    return patch({ stream_url: url || null });
  };
  const addCrew = async () => {
    const used = crews.map((c) => c.name);
    let n = crews.length + 1;
    while (used.includes(`${TEAM_NAME} #${n}`)) n++;
    if (await attempt(() => db.insert('endurance_crews', {
      event_id: ev.id, name: `${TEAM_NAME} #${n}`, car_class: null, car_number: String(n), car_model: '', car_image_url: null,
      driver_ids: [], result_status: null, position_class: null, position_overall: null, laps: null, result_note: '', hall_of_fame: false,
    }), 'Dodano zespół')) reload();
  };
  const remove = async () => {
    if (!confirm(`Usunąć event „${ev.name}” razem z ${crews.length} zespołami?`)) return;
    if (await attempt(() => db.remove('endurance_events', ev.id), 'Event usunięty')) {
      onDeleted();
      reload();
    }
  };

  const finished = ev.status === 'finished';
  const withResults = crews.filter((c) => c.result_status || c.position_class).length;
  const finish = async () => {
    if (withResults < crews.length && !confirm(`Wyniki wpisano dla ${withResults} z ${crews.length} zespołów. Zakończyć event mimo to?`)) return;
    if (await attempt(() => db.update('endurance_events', ev.id, { status: 'finished' }), 'Event zakończony — wyniki są widoczne w zakładce Endurance → Wyniki')) reload();
  };
  const reopen = async () => {
    if (await attempt(() => db.update('endurance_events', ev.id, { status: 'scheduled' }), 'Event wrócił do kalendarza')) reload();
  };

  return html`<div class="end-admin-body">
    <div class=${`end-status ${finished ? 'is-finished' : ''}`}>
      <div>
        <span class="field-label">Status eventu</span>
        <div class="end-status-value">${finished ? '✓ Zakończony — wyniki są opublikowane' : 'Zaplanowany — widoczny w kalendarzu Endurance'}</div>
        ${!finished && enduranceTimeState(ev) === 'over' ? html`<div class="hint warn">Czas eventu minął — na stronie głównej nie jest już „trwający”. Wpisz wyniki i zakończ event, żeby je opublikować.</div>` : null}
        ${!finished && withResults ? html`<div class="hint warn">Wpisano wyniki ${withResults} z ${crews.length} zespołów, ale event jest nadal zaplanowany — wyniki nie są jeszcze widoczne na stronie.</div>` : null}
      </div>
      ${finished
        ? html`<button class="btn" onClick=${reopen}>↺ Przywróć do kalendarza</button>`
        : html`<button class="btn btn-accent btn-big" onClick=${finish}>✓ Zakończ event i opublikuj wyniki</button>`}
    </div>
    <div class="form-grid">
      <label class="field span2"><span>Nazwa eventu</span><input value=${ev.name} onChange=${(e) => patch({ name: e.target.value.trim() || ev.name })} placeholder="np. 24h Le Mans" /></label>
      <label class="field span2"><span>Tor</span>
        <select value=${ev.track_id || ''} onChange=${(e) => patch({ track_id: e.target.value || null })}>
          <option value="">— wybierz tor —</option>
          ${lmuCats.map((c) => html`<optgroup label=${`Tory ${c.label}`}>
            ${data.tracks.filter((t) => t.category === c.id).map((t) => html`<option value=${t.id}>${t.name} · ${c.label}</option>`)}
          </optgroup>`)}
        </select>
      </label>
      <label class="field"><span>Start</span><${DateTimeInput} value=${toLocalInput(ev.start_at)} onChange=${(v) => patch({ start_at: fromLocalInput(v) })} /></label>
      <label class="field"><span>Długość wyścigu</span><${DurationInput} value=${ev.duration_hours ? Math.round(Number(ev.duration_hours) * 60) : null} minuteStep=${15}
        onChange=${(v) => patch({ duration_hours: v ? Math.round((v / 60) * 100) / 100 : null })} /></label>
      <label class="field"><span>„Trwa” już przed startem</span><${DurationInput} value=${ev.live_before_minutes || null} placeholder=${0}
        onChange=${(v) => patch({ live_before_minutes: v || 0 })} />
        <small class="muted">np. lobby i transmisja przed startem jazdy</small></label>
      <label class="field"><span>Dodatkowy czas po wyścigu</span><${DurationInput} value=${ev.extra_minutes || null} placeholder=${0}
        onChange=${(v) => patch({ extra_minutes: v || 0 })} />
        <small class="muted">treningi, kwalifikacje, ceremonia — np. 30 min</small></label>
      ${ev.start_at ? html`<p class="muted small span2">Na stronie event „trwa” <b>${liveWindowText(ev.start_at, enduranceMinutes(ev), ev.live_before_minutes)}</b> (${formatHours(enduranceMinutes(ev) / 60 + (Number(ev.live_before_minutes) || 0) / 60)} łącznie).</p>` : null}
      <label class="field span2"><span>Transmisja / powtórka (link, np. YouTube live)</span><input value=${ev.stream_url || ''} placeholder="https://www.youtube.com/live/…" onChange=${(e) => setStream(e.target.value)} /></label>
      <label class="field span2"><span>Opis (opcjonalnie)</span><input value=${ev.notes || ''} onChange=${(e) => patch({ notes: e.target.value })} placeholder="np. wyścig specjalny, start z pit lane" /></label>
    </div>

    <h3>Zespoły Sim Sport Polska w tym evencie (${crews.length})</h3>
    <div class="crew-edit-list">
      ${crews.map((c) => html`<${CrewEditor} key=${c.id} crew=${c} drivers=${data.drivers} cars=${data.cars} finished=${ev.status === 'finished'} reload=${reload} />`)}
    </div>
    <div class="form-actions">
      <button class="btn btn-accent" onClick=${addCrew}>+ Dodaj zespół</button>
      <span class="spacer"></span>
      <button class="btn btn-danger btn-sm" onClick=${remove}>Usuń event</button>
    </div>
  </div>`;
}

function CrewEditor({ crew, drivers, cars, finished, reload }) {
  const [pick, setPick] = useState('');
  const patch = async (p) => (await attempt(() => db.update('endurance_crews', crew.id, p))) && reload();
  const num = (v) => (v === '' ? null : Number(v));
  const ids = crew.driver_ids || [];
  const nick = (id) => drivers.find((d) => d.id === id)?.nick ?? '?';
  const addDriver = () => {
    if (!pick || ids.includes(pick)) return;
    patch({ driver_ids: [...ids, pick] });
    setPick('');
  };
  const remove = async () => {
    if (!confirm(`Usunąć zespół ${crew.name} z eventu?`)) return;
    if (await attempt(() => db.remove('endurance_crews', crew.id), 'Zespół usunięty')) reload();
  };

  // auto z garażu: model, klasa i zdjęcie kopiujemy do zespołu (zakończone eventy zachowują swój wygląd)
  const pickCar = (id) => {
    const car = cars.find((c) => c.id === id);
    if (!car) return;
    patch({ car_id: car.id, car_model: car.name, car_class: car.car_class, car_image_url: car.image_url });
  };
  const linked = cars.some((c) => c.id === crew.car_id);

  return html`<div class="crew-edit" style=${{ '--cls': carClass(crew.car_class)?.color || 'var(--accent)' }}>
    <div class="crew-edit-car">
      <span class="field-label">Auto (malowanie ligowe)</span>
      <div class="image-field image-car"><div class="image-preview">
        ${crew.car_image_url ? html`<img src=${crew.car_image_url} alt="" />` : html`<span>${crew.car_model ? 'Auto bez zdjęcia' : 'Wybierz auto z garażu'}</span>`}
      </div></div>
      ${crew.car_model ? html`<div class="garage-picked"><b>${crew.car_model}</b> <${ClassBadge} id=${crew.car_class} /></div>` : null}
    </div>
    <div class="crew-edit-main">
      <div class="form-grid">
        <label class="field span2"><span>Nazwa zespołu</span><input value=${crew.name} onChange=${(e) => patch({ name: e.target.value.trim() || crew.name })} /></label>
        <label class="field span2"><span>Samochód z garażu</span>
          <select value=${linked ? crew.car_id : ''} onChange=${(e) => pickCar(e.target.value)}>
            <option value="">${crew.car_model && !linked ? `${crew.car_model} (wpisany ręcznie) — wybierz z garażu` : '— wybierz auto —'}</option>
            ${LMU_CLASSES.map((cl) => {
              const list = cars.filter((c) => c.car_class === cl.id);
              return list.length ? html`<optgroup label=${cl.label}>${list.map((c) => html`<option value=${c.id}>${c.name}</option>`)}</optgroup>` : null;
            })}
            ${cars.some((c) => !c.car_class) ? html`<optgroup label="Bez klasy">${cars.filter((c) => !c.car_class).map((c) => html`<option value=${c.id}>${c.name}</option>`)}</optgroup>` : null}
          </select>
          <a class="muted small" href="#/admin/endurance/garaz">${cars.length ? 'Brakuje auta? Dodaj je w Garażu →' : 'Garaż jest pusty — dodaj auta w zakładce Garaż →'}</a>
        </label>
        <label class="field"><span>Numer auta</span><input value=${crew.car_number || ''} onChange=${(e) => patch({ car_number: e.target.value.trim() || null })} placeholder="np. 77" /></label>
      </div>
      <div class="field">
        <span>Kierowcy</span>
        <div class="crew-chips">
          ${ids.map((id) => html`<span class="chip chip-static">${nick(id)} <button class="chip-x" onClick=${() => patch({ driver_ids: ids.filter((x) => x !== id) })} aria-label=${`Usuń ${nick(id)}`}>×</button></span>`)}
          ${!ids.length ? html`<span class="muted small">Brak kierowców</span>` : null}
        </div>
        <div class="inline-form">
          <select value=${pick} onChange=${(e) => setPick(e.target.value)}>
            <option value="">— dodaj kierowcę z bazy —</option>
            ${drivers.filter((d) => !ids.includes(d.id)).map((d) => html`<option value=${d.id}>${d.nick}</option>`)}
          </select>
          <button class="btn btn-sm" onClick=${addDriver} disabled=${!pick}>+ Dodaj</button>
          <a class="muted small" href="#/admin/baza/kierowcy">Nowy kierowca? Baza danych →</a>
        </div>
      </div>
      <div class=${`crew-result-edit ${finished ? '' : 'dim'}`}>
        <span class="field-label">Wynik tego zespołu ${finished ? '' : '(po wyścigu wpisz wyniki, a potem kliknij „Zakończ event” u góry)'}</span>
        <div class="form-grid">
          <label class="field"><span>Wynik zespołu</span>
            <select value=${crew.result_status || ''} onChange=${(e) => patch({ result_status: e.target.value || null })}>
              <option value="">— nie wpisano —</option>
              <option value="FIN">FIN — ukończył wyścig</option>
              <option value="DNF">DNF — nie ukończył</option>
              <option value="DSQ">DSQ — dyskwalifikacja</option>
              <option value="DNS">DNS — nie wystartował</option>
            </select>
          </label>
          <label class="field"><span>Miejsce w klasie</span><input type="number" min="1" value=${crew.position_class ?? ''} onChange=${(e) => patch({ position_class: num(e.target.value) })} /></label>
          <label class="field"><span>Miejsce ogólnie</span><input type="number" min="1" value=${crew.position_overall ?? ''} onChange=${(e) => patch({ position_overall: num(e.target.value) })} /></label>
          <label class="field"><span>Okrążenia</span><input type="number" min="0" value=${crew.laps ?? ''} onChange=${(e) => patch({ laps: num(e.target.value) })} /></label>
          <label class="field hof-check" title="Wynik pojawi się w zakładce Galeria sław (po zakończeniu eventu)">
            <span>Galeria sław</span>
            <span class="check-inline"><input type="checkbox" checked=${!!crew.hall_of_fame} onChange=${(e) => patch({ hall_of_fame: e.target.checked })} /> 🏆 Pokaż w Galerii sław</span>
          </label>
          <label class="field span2"><span>Komentarz do wyniku</span><input value=${crew.result_note || ''} onChange=${(e) => patch({ result_note: e.target.value })} placeholder="np. awaria skrzyni w 18. godzinie" /></label>
        </div>
      </div>
      <div class="form-actions"><span class="spacer"></span><button class="btn btn-sm btn-danger" onClick=${remove}>Usuń zespół</button></div>
    </div>
  </div>`;
}

// ---------- garaż: auta gotowe do wyboru przy zespołach ----------

function GarageAdmin({ data, reload }) {
  const { cars, crews, events } = data;
  const [custom, setCustom] = useState({ name: '', car_class: 'GT3' });
  const presets = LMU_CARS.filter((p) => !cars.some((c) => c.name === p.name));
  const add = async (row) => {
    if (await attempt(() => db.insert('endurance_cars', { image_url: null, ...row }), `Dodano ${row.name} — wgraj zdjęcie auta`)) reload();
  };
  const addPreset = (name) => {
    const p = LMU_CARS.find((x) => x.name === name);
    if (p) add({ name: p.name, car_class: p.car_class });
  };
  const addCustom = (e) => {
    e.preventDefault();
    const name = custom.name.trim();
    if (!name) return;
    if (cars.some((c) => c.name.toLowerCase() === name.toLowerCase())) return alert(`${name} jest już w garażu.`);
    add({ name, car_class: custom.car_class || null });
    setCustom({ ...custom, name: '' });
  };

  return html`
    <p class="muted">Skonfiguruj auto raz — model, klasę i zdjęcie w malowaniu ligowym — a potem przy zespole eventu wystarczy wybrać je z listy.</p>
    <div class="garage-add">
      <label class="field"><span>Auto z Le Mans Ultimate</span>
        <select value="" onChange=${(e) => addPreset(e.target.value)} disabled=${data.garageMissing}>
          <option value="">— wybierz model, aby dodać —</option>
          ${LMU_CLASSES.map((cl) => html`<optgroup label=${cl.label}>${presets.filter((p) => p.car_class === cl.id).map((p) => html`<option value=${p.name}>${p.name}</option>`)}</optgroup>`)}
        </select>
      </label>
      <form class="field garage-custom" onSubmit=${addCustom}><span>albo inne auto</span>
        <div class="inline-form">
          <input value=${custom.name} onInput=${(e) => setCustom({ ...custom, name: e.target.value })} placeholder="nazwa modelu" disabled=${data.garageMissing} />
          <${ClassSelect} value=${custom.car_class} onChange=${(v) => setCustom({ ...custom, car_class: v })} />
          <button class="btn btn-sm btn-accent" disabled=${!custom.name.trim() || data.garageMissing}>+ Dodaj</button>
        </div>
      </form>
    </div>
    ${!cars.length ? html`<p class="muted">Garaż jest pusty.</p>` : null}
    ${[...LMU_CLASSES.map((cl) => [cl.id, cl.label]), [null, 'Bez klasy']].map(([id, label]) => {
      const list = cars.filter((c) => (c.car_class || null) === id);
      return list.length ? html`<h3>${label} (${list.length})</h3>
        <div class="garage-grid">${list.map((car) => html`<${GarageCar} key=${car.id} car=${car} crews=${crews} events=${events} reload=${reload} />`)}</div>` : null;
    })}
  `;
}

function GarageCar({ car, crews, events, reload }) {
  const used = crews.filter((c) => c.car_id === car.id);
  // zmiana auta w garażu aktualizuje zespoły w nadchodzących eventach; zakończone zostają bez zmian (historia)
  const upcoming = used.filter((c) => events.find((e) => e.id === c.event_id)?.status !== 'finished');
  const save = async (p, crewPatch) => {
    const ok = await attempt(async () => {
      await db.update('endurance_cars', car.id, p);
      for (const c of upcoming) await db.update('endurance_crews', c.id, crewPatch);
    });
    if (ok) reload();
  };
  const remove = async () => {
    if (!confirm(`Usunąć ${car.name} z garażu?${used.length ? ` Zespoły (${used.length}), które go używają, zachowają model i zdjęcie.` : ''}`)) return;
    if (await attempt(() => db.remove('endurance_cars', car.id), 'Auto usunięte z garażu')) reload();
  };
  return html`<div class="garage-card" style=${{ '--cls': carClass(car.car_class)?.color || 'var(--accent)' }}>
    <${ImageField} kind="car" value=${car.image_url} onChange=${(v) => save({ image_url: v }, { car_image_url: v })} />
    <div class="form-grid">
      <label class="field span2"><span>Model</span><input value=${car.name} onChange=${(e) => { const v = e.target.value.trim(); if (v) save({ name: v }, { car_model: v }); }} /></label>
      <label class="field"><span>Klasa</span><${ClassSelect} value=${car.car_class} onChange=${(v) => save({ car_class: v }, { car_class: v })} /></label>
    </div>
    <div class="form-actions">
      <span class="muted small">${used.length ? `Używane w ${used.length} ${used.length === 1 ? 'zespole' : 'zespołach'}` : 'Jeszcze nieużywane'}</span>
      <span class="spacer"></span>
      <button class="btn btn-sm btn-danger" onClick=${remove}>Usuń</button>
    </div>
  </div>`;
}
