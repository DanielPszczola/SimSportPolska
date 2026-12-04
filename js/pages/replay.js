import { html, useState, useEffect, useMemo, useRef } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { useAsync, Loader, ErrorBox, Empty } from '../ui.js';
import { formatDuration, carClass } from '../scoring.js';

// Powtórka wyścigu z nagrania aplikacji „SSP Telemetria” (przebieg aut: docs/PIGULKA-NAGRANIE.md → trace).
// Moderator akceptuje nagranie w kroku „Wyniki → Z aplikacji”: strona robi z surowego pliku publiczną kopię
// (makeReplay: bez Steam ID, z kierowcami strony) w buckecie „powtorki”, a jej ścieżkę zapisuje w races.replay_path.
// Widz pobiera jeden skompresowany plik, a rozkład na mapkę, tabelę i szczegóły kierowców liczy przeglądarka.

export const RAW_BUCKET = 'telemetria';
export const REPLAY_BUCKET = 'powtorki';

// ---------- pliki ----------

/** Plik .json.gz (albo zwykły JSON) -> obiekt. */
export async function readJsonFile(blob) {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  if (head[0] === 0x1f && head[1] === 0x8b) {
    return JSON.parse(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text());
  }
  return JSON.parse(await blob.text());
}

/** Obiekt -> Blob .json.gz. */
export async function gzipJson(obj) {
  const gz = await new Response(new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  return new Blob([gz], { type: 'application/gzip' });
}

/**
 * Surowa paczka z aplikacji + przypisanie { carKey: driver_id } -> publiczna powtórka.
 * Bez Steam ID i danych konta z gry; nick z gry zostaje tylko przy autach bez kierowcy strony (AI, goście).
 */
export function makeReplay(pkg, driverMap = {}) {
  const s = pkg.session || {};
  const lap = (l) => ({ lap: l.lap, timeMs: l.timeMs ?? null, sectorsMs: l.sectorsMs ?? null, valid: l.valid !== false, position: l.position ?? null, pit: !!l.pit, tyre: l.tyre ?? null });
  return {
    format: 'ssp-replay',
    v: 1,
    game: pkg.source?.game ?? null,
    packageId: pkg.id,
    session: {
      type: s.type, totalLaps: s.totalLaps ?? null, durationS: s.durationS ?? null, multiclass: !!s.multiclass,
      track: s.track?.name ?? null, lengthM: s.track?.lengthM ?? null, startedAt: s.startedAt ?? null, weather: s.weather ?? null,
    },
    outline: Array.isArray(pkg.track?.outline) ? pkg.track.outline : null,
    cars: (pkg.results || []).map((r) => {
      const driverId = driverMap[r.carKey] || null;
      return {
        key: r.carKey, driverId, name: driverId ? null : r.driver?.name ?? null, ai: !!r.driver?.isAI, number: r.driver?.number ?? null,
        carClass: r.carClass ?? null, car: r.car ?? null, color: r.team?.color ?? null, grid: r.grid ?? null,
        position: r.position ?? null, status: r.status ?? null, laps: r.laps ?? null, lapsDown: r.lapsDown ?? 0,
        timeMs: r.timeWithPenaltiesMs ?? r.timeMs ?? null, bestLapMs: r.bestLapMs ?? null, fastestLap: !!r.fastestLap,
        stints: (r.tyreStints || []).map((x) => ({ tyre: x.tyre ?? null, endLap: x.endLap ?? null })),
        lapHistory: (r.lapHistory || []).map(lap),
      };
    }),
    events: (pkg.events || []).map(({ driver, otherDriver, ...e }) => e),
    trace: pkg.trace,
  };
}

/** Kierowca, kolor i zespół auta wg danych strony (wyniki wyścigu), z nickiem z gry jako zapasem. */
export function siteResolver(b, race) {
  const full = b.full ?? b;
  const res = new Map(full.results.filter((r) => r.race_id === race.id).map((r) => [r.driver_id, r]));
  return (car) => {
    const d = car.driverId ? full.driverById.get(car.driverId) : null;
    const team = car.driverId ? full.teamById.get(res.get(car.driverId)?.team_id) : null;
    return { name: d?.nick ?? car.name ?? car.key, color: team?.color || car.color || '#8a83a3', team: team?.name ?? '', driverId: d?.id ?? null };
  };
}

// ---------- model nagrania ----------

/** Lista zmian [[czas, wartość], …] -> wartość w chwili t (wyszukiwanie binarne). */
function stepAt(list, t, def = null) {
  let lo = 0; let hi = (list?.length ?? 0) - 1; let ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (list[m][0] <= t) { ans = m; lo = m + 1; } else hi = m - 1;
  }
  return ans < 0 ? def : list[ans][1];
}

class ReplayModel {
  constructor(rep) {
    const tr = rep.trace;
    if (!tr || !(tr.n > 1) || !tr.hz || !tr.cars) throw new Error('Nagranie nie ma przebiegu aut (trace)');
    this.rep = rep;
    this.hz = tr.hz;
    this.t0 = tr.t0 ?? 0;
    this.n = tr.n;
    this.tEnd = this.t0 + (this.n - 1) / this.hz;
    this.phase = tr.phase || [];
    this.flag = tr.flag || [];
    this.cars = rep.cars;
    this.byKey = new Map(rep.cars.map((c) => [c.key, c]));
    this.track = new Map();
    for (const [key, c] of Object.entries(tr.cars)) {
      const p = new Float64Array(this.n);
      const idx = [];
      const val = [];
      let acc = 0;
      for (let i = 0; i < this.n; i++) {
        const v = c.d?.[i];
        if (v == null) { p[i] = NaN; continue; }
        acc += v;
        p[i] = acc;
        // do szukania czasu po postępie: tylko rosnące wartości
        if (!val.length || acc >= val[val.length - 1]) { idx.push(i); val.push(acc); }
      }
      this.track.set(key, { p, idx: Int32Array.from(idx), val: Float64Array.from(val), pos: c.pos || [], st: c.st || [] });
    }
    const ev = rep.events || [];
    this.events = [...ev].sort((a, c) => (a.t ?? 0) - (c.t ?? 0));
    this.lightsT = ev.find((e) => e.type === 'lights_out')?.t ?? this.phase.find(([, x]) => x === 'green')?.[0] ?? this.t0;
    this.finishT = ev.find((e) => e.type === 'chequered')?.t ?? null;
    this.classes = [...new Set(rep.cars.map((c) => c.carClass).filter(Boolean))];
    this.multi = !!rep.session?.multiclass && this.classes.length > 1;
    this.pitsOf = new Map();
    for (const e of this.events) if (e.type === 'pit' && e.carKey) (this.pitsOf.get(e.carKey) ?? this.pitsOf.set(e.carKey, []).get(e.carKey)).push(e.t);
  }

  /** Postęp auta (tysięczne okrążenia) w chwili t; null = auta nie ma na torze. */
  progress(key, t) {
    const tr = this.track.get(key);
    if (!tr) return null;
    const f = (t - this.t0) * this.hz;
    if (f < 0) return null;
    const i = Math.min(this.n - 1, Math.floor(f));
    const a = tr.p[i];
    const b = tr.p[Math.min(this.n - 1, i + 1)];
    if (Number.isNaN(a)) return null;
    if (Number.isNaN(b)) return a;
    return a + (b - a) * (f - i);
  }

  /** Chwila, w której auto osiągnęło dany postęp (do odstępów i przewijania do okrążenia). */
  timeAt(key, prog) {
    const tr = this.track.get(key);
    if (!tr || !tr.val.length || prog > tr.val[tr.val.length - 1]) return null;
    let lo = 0; let hi = tr.val.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (tr.val[m] >= prog) hi = m; else lo = m + 1;
    }
    if (lo === 0) return this.t0 + tr.idx[0] / this.hz;
    const v0 = tr.val[lo - 1]; const v1 = tr.val[lo];
    const i = tr.idx[lo - 1] + (v1 > v0 ? (prog - v0) / (v1 - v0) : 0) * (tr.idx[lo] - tr.idx[lo - 1]);
    return this.t0 + i / this.hz;
  }

  status(key, t) { return stepAt(this.track.get(key)?.st, t, 'running'); }
  pos(key, t) { return stepAt(this.track.get(key)?.pos, t, this.byKey.get(key)?.grid ?? 99); }

  /** Tabela w chwili t: auta wg pozycji, z pozycją w klasie, okrążeniem, odstępami, oponą i pit stopami. */
  standings(t) {
    const rows = this.cars.map((c) => {
      const prog = this.progress(c.key, t);
      const st = this.status(c.key, t);
      const done = prog == null ? 0 : Math.max(0, Math.floor(prog / 1000));
      const laps = c.lapHistory.filter((l) => l.lap <= done);
      const best = Math.min(...laps.filter((l) => l.valid && l.timeMs > 0).map((l) => l.timeMs));
      const lapNo = done + 1;
      const stint = c.stints.find((s) => s.endLap == null || s.endLap >= lapNo) ?? c.stints[c.stints.length - 1];
      return {
        car: c, prog, st, pos: this.pos(c.key, t), done,
        // po mecie auto jedzie jeszcze okrążenie zjazdowe — liczy się liczba okrążeń z klasyfikacji
        lap: prog == null || prog < 0 ? null : st === 'finished' ? (c.laps ?? done) || lapNo : lapNo,
        lastMs: laps.length ? laps[laps.length - 1].timeMs : null,
        bestMs: Number.isFinite(best) ? best : null,
        tyre: stint?.tyre ?? laps[laps.length - 1]?.tyre ?? null,
        pits: (this.pitsOf.get(c.key) || []).filter((x) => x <= t).length,
      };
    }).sort((a, c) => a.pos - c.pos);
    const started = t >= this.lightsT;
    const groups = new Map();
    for (const r of rows) {
      const g = this.multi ? r.car.carClass : '';
      const list = groups.get(g) ?? groups.set(g, []).get(g);
      r.classPos = list.length + 1;
      r.leader = list[0] ?? null;
      r.ahead = list[list.length - 1] ?? null;
      list.push(r);
      r.gap = started && r.leader ? this.gapText(r, r.leader, t) : '';
      r.interval = started && r.ahead ? this.gapText(r, r.ahead, t) : '';
    }
    return rows;
  }

  gapText(r, ref, t) {
    if (['dnf', 'dsq', 'nc'].includes(r.st)) return '';
    if (r.st === 'finished' && ref.st === 'finished') {
      // po mecie: odstęp z klasyfikacji końcowej gry
      if (r.car.lapsDown > (ref.car.lapsDown || 0)) return `+${r.car.lapsDown - (ref.car.lapsDown || 0)} okr.`;
      return r.car.timeMs && ref.car.timeMs ? gapS(r.car.timeMs - ref.car.timeMs) : '';
    }
    if (r.prog == null || ref.prog == null) return '';
    const behind = ref.prog - r.prog;
    if (behind >= 1000) return `+${Math.floor(behind / 1000)} okr.`;
    const tr = this.timeAt(ref.car.key, r.prog);
    return tr == null ? '' : gapS(Math.max(0, (t - tr) * 1000));
  }
}

const gapS = (ms) => (ms < 60000 ? `+${(ms / 1000).toFixed(1)}` : `+${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`);
const clock = (s) => {
  const neg = s < 0;
  const a = Math.abs(s);
  const h = Math.floor(a / 3600);
  const m = Math.floor((a % 3600) / 60);
  const sec = Math.floor(a % 60);
  return `${neg ? '−' : ''}${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(sec).padStart(2, '0')}`;
};
const lapTime = (ms) => (ms > 0 ? formatDuration(ms) : '');
const secTime = (ms) => (ms > 0 ? (ms / 1000).toFixed(3) : '');

const PHASE_LABEL = {
  pre: 'Przed startem', countdown: 'Przed startem', formation: 'Okrążenie formujące', green: 'Wyścig',
  chequered: 'Flaga w szachownicę', finished: 'Koniec sesji', red: 'Czerwona flaga', paused: 'Przerwa',
};
const FLAG_LABEL = { SC: 'Samochód bezpieczeństwa', SCF: 'Samochód bezpieczeństwa', VSC: 'Wirtualny samochód bezpieczeństwa', FCY: 'Neutralizacja (FCY)', RED: 'Czerwona flaga' };
const STATUS_LABEL = { pit: 'w boksie', garage: 'garaż', finished: '🏁', dnf: 'DNF', dsq: 'DSQ', nc: 'NC', inactive: '—' };
const EVENT_ICON = {
  lights_out: '🚦', chequered: '🏁', session_end: '■', pit: '🔧', retirement: '✖', warning: '⚠️', penalty: '⚖️',
  fastest_lap: '⏱️', driver_change: '🔁', collision: '💥', safety_car: '🚨', vsc: '🚨', red_flag: '🟥', overtake: '↗️',
};
const TYRE_LETTER = { soft: 'S', super_soft: 'S', medium: 'M', hard: 'H', inter: 'I', wet: 'W' };
const SPEEDS = [1, 2, 4, 8, 16, 32];
// na pasku czasu zaznaczamy tylko ważne zdarzenia
const MARK_TYPES = new Set(['lights_out', 'chequered', 'retirement', 'penalty', 'collision', 'safety_car', 'vsc', 'red_flag']);

// ---------- zegar odtwarzania ----------

class Clock {
  constructor(t0, t1, start) {
    this.t0 = t0; this.t1 = t1; this.t = start; this.playing = false; this.speed = 1;
    this.subs = new Set(); this.raf = 0; this.prev = 0;
  }
  emit() { for (const f of this.subs) f(); }
  seek(t) { this.t = Math.max(this.t0, Math.min(this.t1, t)); this.emit(); }
  setSpeed(s) { this.speed = s; this.emit(); }
  play() {
    if (this.playing) return;
    if (this.t >= this.t1) this.t = this.t0;
    this.playing = true;
    this.prev = performance.now();
    const step = (now) => {
      if (!this.playing) return;
      this.t = Math.min(this.t1, this.t + ((now - this.prev) / 1000) * this.speed);
      this.prev = now;
      if (this.t >= this.t1) this.playing = false;
      this.emit();
      if (this.playing) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
    this.emit();
  }
  pause() { this.playing = false; cancelAnimationFrame(this.raf); this.emit(); }
  toggle() { if (this.playing) this.pause(); else this.play(); }
}

/** Odświeżenie komponentu przy zmianie zegara; throttleMs ogranicza odświeżanie w trakcie odtwarzania. */
function useClock(clk, throttleMs = 0) {
  const [, setTick] = useState(0);
  useEffect(() => {
    let last = 0;
    let timer = 0;
    const f = () => {
      const now = performance.now();
      if (!throttleMs || !clk.playing || now - last >= throttleMs) {
        last = now;
        clearTimeout(timer); timer = 0;
        setTick((x) => x + 1);
      } else if (!timer) {
        timer = setTimeout(() => { timer = 0; last = performance.now(); setTick((x) => x + 1); }, throttleMs - (now - last));
      }
    };
    clk.subs.add(f);
    return () => { clk.subs.delete(f); clearTimeout(timer); };
  }, [clk, throttleMs]);
  return clk.t;
}

// ---------- widok ----------

/** Publiczna zakładka „Przebieg” przy wyniku wyścigu. */
export function RaceReplay({ b, race }) {
  const data = useAsync(async () => {
    if (!db.files) throw new Error('Powtórka działa tylko ze stroną podłączoną do bazy Supabase');
    const res = await fetch(db.files.publicUrl(REPLAY_BUCKET, race.replay_path));
    if (!res.ok) throw new Error(`Nie udało się pobrać nagrania (${res.status})`);
    return readJsonFile(await res.blob());
  }, [race.replay_path]);
  const resolve = useMemo(() => siteResolver(b, race), [b, race.id]);
  if (data.loading) return html`<${Loader} />`;
  if (data.error) return html`<${ErrorBox} error=${data.error} />`;
  return html`<${ReplayPlayer} rep=${data.data} resolve=${resolve} initialClass=${b.carClass} />`;
}

/** Odtwarzacz: przyciski, pasek czasu, tabela, mapka, zdarzenia i szczegóły kierowcy. */
export function ReplayPlayer({ rep, resolve, initialClass = null }) {
  const model = useMemo(() => {
    try { return new ReplayModel(rep); } catch (e) { return e; }
  }, [rep]);
  const clk = useMemo(() => (model instanceof Error ? null : new Clock(model.t0, model.tEnd, Math.max(model.t0, model.lightsT - 3))), [model]);
  useEffect(() => () => clk?.pause(), [clk]);
  const [sel, setSel] = useState(null);
  const [cls, setCls] = useState(initialClass);
  const who = useMemo(() => (model instanceof Error ? null : new Map(model.cars.map((c) => [c.key, resolve(c)]))), [model, resolve]);
  if (model instanceof Error) return html`<${Empty}>${model.message}<//>`;
  const classFilter = model.multi && model.classes.includes(cls) ? cls : null;
  return html`<div class="rp">
    <${Controls} model=${model} clk=${clk} />
    ${model.multi ? html`<div class="rp-classes">
      <button class=${`class-pill ${!classFilter ? 'active' : ''}`} onClick=${() => setCls(null)}>Wszystkie</button>
      ${model.classes.map((c) => html`<button class=${`class-pill ${classFilter === c ? 'active' : ''}`} style=${{ '--cls': carClass(siteClassId(c))?.color }} onClick=${() => setCls(c)}>${c}</button>`)}
    </div>` : null}
    <div class="rp-grid">
      <${Tower} model=${model} clk=${clk} who=${who} sel=${sel} onSel=${setSel} classFilter=${classFilter} />
      <div class="rp-side">
        <${MapView} model=${model} clk=${clk} who=${who} sel=${sel} onSel=${setSel} classFilter=${classFilter} />
        <${Events} model=${model} clk=${clk} who=${who} onSel=${setSel} />
      </div>
    </div>
    ${sel && model.byKey.has(sel) ? html`<${CarDetail} model=${model} clk=${clk} car=${model.byKey.get(sel)} who=${who} onClose=${() => setSel(null)} />` : null}
  </div>`;
}

// klasy LMU z gry -> skróty klas strony (kolory)
const siteClassId = (c) => ({ HYPERCAR: 'HY', LMP2: 'LMP', LMP3: 'LMP', GT3: 'GT3' })[String(c).toUpperCase()] ?? c;

function Controls({ model, clk }) {
  const t = useClock(clk, 100);
  const s = model.rep.session || {};
  const leader = model.standings(t)[0];
  const rawPh = stepAt(model.phase, t, null);
  // LMU nie ma osobnej fazy „szachownica” — bierzemy ją ze zdarzenia
  const ph = rawPh === 'green' && model.finishT != null && t >= model.finishT ? 'chequered' : rawPh;
  const fl = stepAt(model.flag, t, null);
  const raceT = t - model.lightsT;
  const lapsTotal = s.totalLaps;
  return html`<div class="rp-bar">
    <div class="rp-buttons">
      <button class="btn btn-sm" title="Na start" onClick=${() => clk.seek(model.lightsT - 3)}>⏮</button>
      <button class="btn btn-accent rp-play" title=${clk.playing ? 'Pauza' : 'Odtwórz'} onClick=${() => clk.toggle()}>${clk.playing ? '❚❚' : '▶'}</button>
      <button class="btn btn-sm" title="−10 s" onClick=${() => clk.seek(t - 10)}>−10 s</button>
      <button class="btn btn-sm" title="+10 s" onClick=${() => clk.seek(t + 10)}>+10 s</button>
      <span class="rp-speeds" role="group" aria-label="Prędkość">
        ${SPEEDS.map((x) => html`<button class=${`rp-speed ${clk.speed === x ? 'active' : ''}`} onClick=${() => clk.setSpeed(x)}>×${x}</button>`)}
      </span>
    </div>
    <div class="rp-info">
      ${lapsTotal && leader?.lap ? html`<span><span class="lbl">Okrążenie</span><b>${Math.min(leader.lap, lapsTotal)}<span class="muted"> / ${lapsTotal}</span></b></span>`
        : leader?.lap ? html`<span><span class="lbl">Okrążenie lidera</span><b>${leader.lap}</b></span>` : null}
      <span><span class="lbl">Czas wyścigu</span><b class="mono">${clock(raceT)}</b></span>
      ${!lapsTotal && s.durationS ? html`<span><span class="lbl">Pozostało</span><b class="mono">${clock(Math.max(0, s.durationS - Math.max(0, raceT)))}</b></span>` : null}
      <span class=${`rp-flag ${fl || ph || ''}`}>${fl ? FLAG_LABEL[fl] ?? fl : PHASE_LABEL[ph] ?? ph ?? ''}</span>
    </div>
    <${Timeline} model=${model} clk=${clk} t=${t} />
  </div>`;
}

function Timeline({ model, clk, t }) {
  const span = model.tEnd - model.t0 || 1;
  const at = (x) => `${((x - model.t0) / span) * 100}%`;
  const bands = [];
  for (let i = 0; i < model.flag.length; i++) {
    const [from, f] = model.flag[i];
    if (!f) continue;
    const to = model.flag[i + 1]?.[0] ?? model.tEnd;
    bands.push(html`<span class=${`rp-band ${f}`} style=${{ left: at(from), width: `${((to - from) / span) * 100}%` }} title=${FLAG_LABEL[f] ?? f}></span>`);
  }
  const marks = model.events.filter((e) => MARK_TYPES.has(e.type) && e.t != null);
  return html`<div class="rp-timeline">
    <div class="rp-track">
      ${bands}
      ${marks.map((e) => html`<button class=${`rp-mark ${e.type}`} style=${{ left: at(e.t) }} title=${`${clock(e.t - model.lightsT)} · ${e.text ?? e.type}`} onClick=${() => clk.seek(e.t - 3)}></button>`)}
    </div>
    <input type="range" class="rp-range" min=${model.t0} max=${model.tEnd} step="0.1" value=${t} aria-label="Czas nagrania"
      onInput=${(e) => clk.seek(Number(e.target.value))} />
  </div>`;
}

function Tower({ model, clk, who, sel, onSel, classFilter }) {
  const t = useClock(clk, 150);
  const all = model.standings(t);
  // wiele klas: pozycja, strata i interwał są liczone w klasie, więc „Wszystkie” = klasy jedna pod drugą
  const rank = (r) => { const i = model.multi ? model.classes.indexOf(r.car.carClass) : 0; return i < 0 ? 99 : i; };
  const rows = all.filter((r) => !classFilter || r.car.carClass === classFilter)
    .sort((a, c) => rank(a) - rank(c) || a.classPos - c.classPos);
  const bestOf = new Map();
  for (const r of all) {
    const g = model.multi ? r.car.carClass : '';
    if (r.bestMs && (!bestOf.has(g) || r.bestMs < bestOf.get(g))) bestOf.set(g, r.bestMs);
  }
  const multi = model.multi;
  return html`<div class="table-wrap rp-tower">
    <table class="table compact">
      <thead><tr>
        <th class="c">Poz</th>${multi && !classFilter ? html`<th class="hide-sm">Klasa</th>` : null}<th>Kierowca</th>
        <th class="c hide-sm">Okr.</th><th class="r">Strata</th><th class="r hide-sm">Interwał</th>
        <th class="r hide-sm">Ostatnie</th><th class="r">Najlepsze</th><th class="c hide-sm">Opona</th><th class="c hide-sm">Pit</th><th></th>
      </tr></thead>
      <tbody>${rows.map((r, i) => {
        const w = who.get(r.car.key);
        const newClass = multi && !classFilter && i > 0 && rows[i - 1].car.carClass !== r.car.carClass;
        const out = ['dnf', 'dsq', 'nc', 'inactive'].includes(r.st);
        const purple = r.bestMs && r.bestMs === bestOf.get(multi ? r.car.carClass : '');
        return html`<tr key=${r.car.key} class=${`rp-row ${sel === r.car.key ? 'sel' : ''} ${out ? 'out' : ''} ${newClass ? 'rp-newclass' : ''}`} style=${{ '--team': w.color }}
            onClick=${() => onSel(sel === r.car.key ? null : r.car.key)}>
          <td class="c rp-pos">${multi ? r.classPos : r.pos}</td>
          ${multi && !classFilter ? html`<td class="hide-sm"><span class="rp-class" style=${{ '--cls': carClass(siteClassId(r.car.carClass))?.color }}>${r.car.carClass ?? '—'}</span></td>` : null}
          <td class="rp-name"><b>${w.name}</b>${r.car.ai ? html` <span class="muted small">AI</span>` : null}<span class="muted small hide-sm rp-team">${w.team}</span></td>
          <td class="c hide-sm">${r.lap ?? ''}</td>
          <td class="r mono">${r.gap}</td>
          <td class="r mono muted hide-sm">${r.interval}</td>
          <td class="r mono hide-sm">${lapTime(r.lastMs)}</td>
          <td class=${`r mono ${purple ? 'rp-best' : ''}`}>${lapTime(r.bestMs)}</td>
          <td class="c hide-sm">${r.tyre ? html`<span class=${`rp-tyre ${r.tyre}`}>${TYRE_LETTER[r.tyre] ?? '?'}</span>` : ''}</td>
          <td class="c hide-sm">${r.pits || ''}</td>
          <td class="small muted nowrap">${STATUS_LABEL[r.st] ?? ''}</td>
        </tr>`;
      })}</tbody>
    </table>
  </div>`;
}

// mapka: obrys z nagrania (500 punktów: punkt i = lapFrac i/500), auta wg postępu na okrążeniu
function along(pts, frac) {
  const n = pts.length;
  const f = (((frac % 1) + 1) % 1) * n;
  const i = Math.floor(f) % n;
  const j = (i + 1) % n;
  const k = f - Math.floor(f);
  return [pts[i][0] + (pts[j][0] - pts[i][0]) * k, pts[i][1] + (pts[j][1] - pts[i][1]) * k];
}

const TF_KEY = 'ssp_replay_map';
function loadTf(track) {
  try { return JSON.parse(localStorage.getItem(TF_KEY) || '{}')[track] || { rotate: 0, mirror: false }; } catch { return { rotate: 0, mirror: false }; }
}
function saveTf(track, tf) {
  try { localStorage.setItem(TF_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(TF_KEY) || '{}'), [track]: tf })); } catch { /* tryb prywatny */ }
}

function MapView({ model, clk, who, sel, onSel, classFilter }) {
  const t = useClock(clk);
  const trackName = model.rep.session?.track ?? '?';
  const [tf, setTf] = useState(() => loadTf(trackName));
  const change = (patch) => { const next = { ...tf, ...patch }; setTf(next); saveTf(trackName, next); };
  const geo = useMemo(() => {
    const rad = (tf.rotate * Math.PI) / 180;
    const cos = Math.round(Math.cos(rad));
    const sin = Math.round(Math.sin(rad));
    const tr = ([x, z]) => { const mx = tf.mirror ? -x : x; return [mx * cos - z * sin, mx * sin + z * cos]; };
    const src = model.rep.outline?.length > 20 ? model.rep.outline : Array.from({ length: 200 }, (_, i) => [Math.cos((i / 200) * Math.PI * 2) * 500, Math.sin((i / 200) * Math.PI * 2) * 500]);
    const pts = src.map(tr);
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const span = Math.max(maxX - minX, maxY - minY, 50);
    const pad = span * 0.07;
    return {
      pts, span, schematic: src !== model.rep.outline,
      vb: `${minX - pad} ${minY - pad} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`,
      path: `M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')}Z`,
    };
  }, [model, tf.rotate, tf.mirror]);
  const r = geo.span * 0.018;
  const sw = geo.span * 0.016;
  const cars = [];
  for (const c of model.cars) {
    const prog = model.progress(c.key, t);
    if (prog == null) continue;
    cars.push({ c, p: along(geo.pts, prog / 1000), pos: model.pos(c.key, t), st: model.status(c.key, t) });
  }
  cars.sort((a, b) => (a.c.key === sel) - (b.c.key === sel) || b.pos - a.pos); // wybrany i liderzy na wierzchu
  const [s0, s1] = [geo.pts[0], geo.pts[1]];
  const d = [s1[0] - s0[0], s1[1] - s0[1]];
  const dl = Math.hypot(d[0], d[1]) || 1;
  const nx = (-d[1] / dl) * sw * 1.6;
  const ny = (d[0] / dl) * sw * 1.6;
  return html`<div class="rp-map">
    <svg viewBox=${geo.vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Mapa toru z pozycjami aut">
      <path d=${geo.path} class="rp-track-outer" stroke-width=${sw * 1.9} />
      <path d=${geo.path} class="rp-track-inner" stroke-width=${sw * 0.55} />
      ${geo.schematic ? null : html`<line x1=${s0[0] - nx} y1=${s0[1] - ny} x2=${s0[0] + nx} y2=${s0[1] + ny} class="rp-sf" stroke-width=${sw * 0.35} />`}
      ${cars.map(({ c, p, pos, st }) => {
        const w = who.get(c.key);
        return html`<g key=${c.key} class=${`rp-car ${sel === c.key ? 'sel' : ''} ${classFilter && c.carClass !== classFilter ? 'dim' : ''} ${st === 'pit' ? 'pit' : ''}`}
          transform=${`translate(${p[0].toFixed(1)} ${p[1].toFixed(1)})`} onClick=${() => onSel(sel === c.key ? null : c.key)}>
          <title>${pos}. ${w.name}</title>
          <circle r=${r} fill=${w.color} stroke-width=${r * 0.28} />
          <text font-size=${r * 1.05} stroke-width=${r * 0.25}>${pos}</text>
        </g>`;
      })}
    </svg>
    <div class="rp-map-tools">
      <button class="btn btn-xs" title="Obróć mapę" onClick=${() => change({ rotate: (tf.rotate + 90) % 360 })}>⟳</button>
      <button class="btn btn-xs" title="Odbij mapę" onClick=${() => change({ mirror: !tf.mirror })}>⇋</button>
    </div>
    ${geo.schematic ? html`<div class="rp-map-note">Mapa schematyczna (nagranie bez obrysu toru)</div>` : null}
  </div>`;
}

function Events({ model, clk, who, onSel }) {
  const t = useClock(clk, 250);
  const list = model.events.filter((e) => e.t != null && e.t <= t + 0.05).slice(-60).reverse();
  return html`<div class="card rp-card">
    <h3>Zdarzenia</h3>
    <div class="rp-feed">
      ${list.length ? list.map((e, i) => html`<button key=${`${e.t}-${i}`} class="rp-ev" onClick=${() => { clk.seek(e.t - 3); if (e.carKey) onSel(e.carKey); }}>
        <span class="when mono">${clock(e.t - model.lightsT)}</span>
        <span aria-hidden="true">${EVENT_ICON[e.type] ?? '•'}</span>
        <span>${e.carKey ? html`<b>${who.get(e.carKey)?.name ?? '?'}</b> · ` : null}${e.text ?? e.type}${e.otherKey ? ` · ${who.get(e.otherKey)?.name ?? ''}` : ''}</span>
      </button>`) : html`<p class="muted small">Zdarzenia pojawią się w trakcie odtwarzania.</p>`}
    </div>
  </div>`;
}

function CarDetail({ model, clk, car, who, onClose }) {
  const t = useClock(clk, 250);
  const w = who.get(car.key);
  const prog = model.progress(car.key, t);
  const cur = prog == null ? null : Math.max(0, Math.floor(prog / 1000)) + 1;
  const bestAll = Math.min(...model.cars.filter((c) => !model.multi || c.carClass === car.carClass).flatMap((c) => c.lapHistory.filter((l) => l.valid && l.timeMs > 0).map((l) => l.timeMs)));
  const bestSec = [0, 1, 2].map((i) => Math.min(...car.lapHistory.filter((l) => l.valid).map((l) => l.sectorsMs?.[i] || Infinity)));
  const pb = Math.min(...car.lapHistory.filter((l) => l.valid && l.timeMs > 0).map((l) => l.timeMs));
  const goLap = (lap) => { const at = model.timeAt(car.key, (lap - 1) * 1000); if (at != null) clk.seek(at); };
  const events = model.events.filter((e) => e.carKey === car.key || e.otherKey === car.key);
  return html`<div class="card rp-detail" style=${{ '--team': w.color }}>
    <div class="rp-detail-head">
      <div>
        <h3>${w.name}${car.ai ? html` <span class="muted small">AI</span>` : null}</h3>
        <div class="muted small">${[w.team, car.carClass, car.car, car.grid ? `start: P${car.grid}` : null,
          car.status === 'FIN' ? `meta: P${car.position}` : car.status].filter(Boolean).join(' · ')}</div>
      </div>
      <span class="spacer"></span>
      ${w.driverId ? html`<a class="btn btn-sm" href=${`#/kierowca/${w.driverId}`}>Profil →</a>` : null}
      <button class="btn btn-sm" onClick=${onClose}>✕</button>
    </div>
    ${car.stints.length ? html`<div class="rp-stints">${car.stints.map((s, i) => html`<span class="rp-stint">
      <span class=${`rp-tyre ${s.tyre}`}>${TYRE_LETTER[s.tyre] ?? '?'}</span> okr. ${i ? (car.stints[i - 1].endLap ?? 0) + 1 : 1}–${s.endLap ?? '…'}</span>`)}</div>` : null}
    <div class="rp-detail-grid">
      <div class="table-wrap">
        <table class="table compact rp-laps">
          <thead><tr><th class="c">Okr.</th><th class="r">Czas</th><th class="r hide-sm">S1</th><th class="r hide-sm">S2</th><th class="r hide-sm">S3</th><th class="c">Poz</th><th class="c hide-sm">Opona</th><th></th></tr></thead>
          <tbody>${car.lapHistory.map((l) => html`<tr key=${l.lap} class=${`${l.lap === cur ? 'cur' : ''} ${l.valid ? '' : 'invalid'}`} onClick=${() => goLap(l.lap)} title="Przewiń do początku okrążenia">
            <td class="c">${l.lap}</td>
            <td class=${`r mono ${l.valid && l.timeMs === bestAll ? 'rp-best' : l.valid && l.timeMs === pb ? 'rp-pb' : ''}`}>${lapTime(l.timeMs)}</td>
            ${[0, 1, 2].map((i) => html`<td class=${`r mono hide-sm ${l.valid && l.sectorsMs?.[i] && l.sectorsMs[i] === bestSec[i] ? 'rp-pb' : ''}`}>${secTime(l.sectorsMs?.[i])}</td>`)}
            <td class="c">${l.position ?? ''}</td>
            <td class="c hide-sm">${l.tyre ? html`<span class=${`rp-tyre ${l.tyre}`}>${TYRE_LETTER[l.tyre] ?? '?'}</span>` : ''}</td>
            <td class="small muted">${l.pit ? '🔧 pit' : ''}${l.valid ? '' : ' nieważne'}</td>
          </tr>`)}</tbody>
        </table>
      </div>
      <div class="rp-feed">
        ${events.length ? events.map((e, i) => html`<button key=${i} class=${`rp-ev ${e.t <= t ? '' : 'future'}`} onClick=${() => clk.seek(e.t - 3)}>
          <span class="when mono">${clock(e.t - model.lightsT)}</span>
          <span aria-hidden="true">${EVENT_ICON[e.type] ?? '•'}</span>
          <span>${e.text ?? e.type}</span>
        </button>`) : html`<p class="muted small">Brak zdarzeń tego kierowcy.</p>`}
      </div>
    </div>
  </div>`;
}
