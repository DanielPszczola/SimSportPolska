import { useState, useEffect, useLayoutEffect, useRef } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { html, useAsync, Loader, ErrorBox, attempt, formatDate, plural, ZoomImage, AutoVideo, youtubeId, youtubeThumb, Fold, Modal, showModal } from '../ui.js';
import { useSession, userLabel } from '../session.js';
import { ImageField, DateTimeInput, toLocalInput, fromLocalInput, SERIES } from './common.js';
import { sortPosts, formLabel, PostBody, CARDS } from '../pages/announcements.js';
import { FIELD_TYPES, CAR_MODES, POLL_SHOW_DAYS, newFieldId, formOpen, postOnHome, timeLeft, seasonLabel, signupsPurgeAt } from '../pages/signup.js';
import { SignupsAdmin } from './signups.js';
import { PollResults } from '../pages/poll.js';
import { seasonStyle } from '../scoring.js';

// Ogłoszenia na stronie głównej (moderator i wyżej): tytuł, zdjęcie albo film, treść, kolejność i opcjonalnie dodatek:
// formularz zgłoszeń (własny albo link do zewnętrznego) do wybranego sezonu / wydarzenia albo głosowanie (ankieta).

const EMPTY = { title: '', body: '', image_url: null };

// pola proponowane przy włączeniu własnego formularza (można je zmienić albo usunąć)
const DEFAULT_FIELDS = () => [
  { id: newFieldId(), label: 'Preferowany numer startowy', type: 'number', required: false },
  { id: newFieldId(), label: 'Doświadczenie (ligi, sim racing)', type: 'longtext', required: false },
  { id: newFieldId(), label: 'Akceptuję regulamin ligi', type: 'checkbox', required: true },
];

/** Domyślny koniec zgłoszeń: za tydzień, 20:00. */
function defaultUntil() {
  const d = new Date(Date.now() + 7 * 86400000);
  d.setHours(20, 0, 0, 0);
  return d.toISOString();
}

export function PostsAdmin({ parts = [] }) {
  if (parts[1]) return html`<${SignupsAdmin} key=${parts[1]} postId=${parts[1]} />`;
  return html`<${PostsList} />`;
}

function PostsList() {
  const [editing, setEditing] = useState(null); // id posta albo 'new'
  const data = useAsync(async () => {
    const [posts, signups, seasons] = await Promise.all([
      db.list('posts', { order: ['created_at', false] }),
      db.list('signups').catch(() => []), // tabela dochodzi w aktualizacji bazy
      db.list('seasons', { order: ['created_at', false] }),
    ]);
    return { posts, signups, seasons };
  }, []);
  if (data.loading && !data.data) return html`<${Loader} />`;
  if (data.error) {
    return html`<div class="hint warn">Ogłoszenia wymagają aktualizacji bazy: uruchom w Supabase → SQL Editor plik <b>supabase/migrations/2026-10-30_inne_lobby_ogloszenia.sql</b> (niczego nie usuwa).</div><${ErrorBox} error=${data.error} />`;
  }
  const { signups, seasons } = data.data;
  const posts = sortPosts(data.data.posts);
  const live = posts.filter((p) => postOnHome(p));
  const ended = posts.filter((p) => !postOnHome(p));
  const done = () => {
    setEditing(null);
    data.reload();
  };
  const row = (p) => {
    const mine = signups.filter((x) => x.post_id === p.id);
    return editing === p.id
      ? html`<${PostEditor} key=${p.id} post=${p} seasons=${seasons} count=${mine.length} onDone=${done} onCancel=${() => setEditing(null)} />`
      : html`<${PostRow} key=${p.id} post=${p} seasons=${seasons} signups=${mine} onEdit=${() => setEditing(p.id)} reload=${data.reload} />`;
  };

  return html`
    <div class="season-bar">
      <div class="season-bar-title"><span class="eyebrow">Strona główna</span><b class="season-switch-static">Ogłoszenia</b></div>
      <div class="head-controls">
        ${live.length > 1 ? html`<button class="btn btn-sm" onClick=${() => showModal(html`<${PostsOrder} posts=${live} onSaved=${data.reload} />`)}>Zmień kolejność</button>` : null}
        ${editing !== 'new' ? html`<button class="btn btn-accent btn-sm" onClick=${() => setEditing('new')}>+ Nowe ogłoszenie</button>` : null}
      </div>
    </div>
    <p class="muted">Nowe ogłoszenie trafia na początek. Na stronie głównej widać ${CARDS} pierwsze, a pozostałe po kliknięciu „Pokaż jeszcze…”.
      Ogłoszenie z formularzem zgłoszeń znika ze strony po zakończeniu zapisów, a z głosowaniem — ${POLL_SHOW_DAYS} dni po jego zakończeniu.</p>
    ${editing === 'new' ? html`<${PostEditor} post=${EMPTY} seasons=${seasons} onDone=${done} onCancel=${() => setEditing(null)} />` : null}
    <div class="post-admin-list">
      ${live.map(row)}
      ${!live.length && editing !== 'new' ? html`<p class="muted">Brak ogłoszeń na stronie głównej.</p>` : null}
    </div>
    ${ended.length ? html`<${Fold} cls="event-old" label="Zakończone zapisy i głosowania" count=${ended.length}
      open=${!live.length || signups.some((x) => x.status === 'pending' && ended.some((p) => p.id === x.post_id))}>
      <div class="post-admin-list">${ended.map(row)}</div>
    <//>` : null}
  `;
}

/** Okno z kolejnością ogłoszeń: mysz łapie cały wiersz, palec — uchwyt z kropkami, a numer przenosi od razu na wybrane miejsce. Zmiana zapisuje się sama. */
function PostsOrder({ posts, onSaved }) {
  const [list, setList] = useState(posts);
  const [drag, setDrag] = useState(null); // przeciągany wiersz: { from, to, dy, tops }
  const [saved, setSaved] = useState(false);
  const held = useRef(null); // chwyt: wskaźnik i przewijana treść okna
  const picked = useRef(null); // pole z numerem, którym przeniesiono wiersz
  const stored = useRef(posts); // kolejność, która jest w bazie
  const job = useRef(null);
  useEffect(() => () => { job.current?.then(onSaved); }, []); // lista pod oknem odświeża się raz, po zamknięciu
  useLayoutEffect(() => { // przeniesiony wiersz zostaje aktywny i widoczny
    picked.current?.focus();
    picked.current = null;
  }, [list]);

  const move = (from, to) => {
    if (from === to) return;
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    setList(next);
    setSaved(false);
    // zapisy idą po kolei, więc w bazie zostaje ostatnia kolejność
    job.current = Promise.resolve(job.current).then(() => db.rpc('posts_reorder', { p_ids: next.map((p) => p.id) })).then(() => {
      stored.current = next;
      setSaved(true);
    }, (err) => {
      alert(/posts_reorder/.test(err.message)
        ? 'Ustawianie kolejności wymaga aktualizacji bazy: uruchom w Supabase → SQL Editor plik supabase/migrations/2027-01-01_kolejnosc_ogloszen.sql (niczego nie usuwa), a potem spróbuj jeszcze raz.'
        : `Nie udało się zapisać kolejności: ${err.message}`);
      setList(stored.current);
    });
  };

  /** Położenie trzymanego wiersza i najbliższe mu miejsce na liście. */
  const spot = () => {
    const { from, tops, startY, y, box, scroll } = held.current;
    const top = Math.min(Math.max(tops[from] + y - startY + box.scrollTop - scroll, tops[0]), tops[tops.length - 1]);
    const to = tops.reduce((best, t, i) => (Math.abs(t - top) < Math.abs(tops[best] - top) ? i : best), 0);
    return { from, to, dy: top - tops[from], tops };
  };
  const grab = (e, from) => {
    if (held.current || e.button || e.target.closest('select') || (e.pointerType !== 'mouse' && !e.target.closest('.order-grip'))) return;
    const row = e.currentTarget, box = row.closest('.modal-body');
    row.setPointerCapture(e.pointerId);
    held.current = { id: e.pointerId, from, startY: e.clientY, y: e.clientY, box, scroll: box.scrollTop, tops: [...row.parentNode.querySelectorAll('.order-row')].map((x) => x.offsetTop) };
    setDrag(spot());
  };
  const letGo = () => {
    held.current = null;
    setDrag(null);
  };
  const follow = (e) => {
    if (held.current?.id !== e.pointerId) return;
    if (e.buttons) held.current.y = e.clientY;
    else letGo(); // przycisk puszczony poza przeglądarką
  };
  const drop = (e) => {
    if (held.current?.id !== e.pointerId) return;
    held.current.y = e.clientY;
    const { from, to } = spot();
    letGo();
    move(from, to);
  };
  useEffect(() => {
    if (!drag) return undefined;
    let id, before = performance.now();
    const frame = (now) => {
      const h = held.current;
      if (!h) return;
      const { top, bottom } = h.box.getBoundingClientRect();
      // wiersz dociągnięty do krawędzi okna: lista przewija się sama
      const way = h.y < Math.min(top + 40, h.startY - 4) ? -1 : h.y > Math.max(bottom - 40, h.startY + 4) ? 1 : 0;
      if (way) h.box.scrollTop += way * (now - before) * 0.5;
      before = now;
      const next = spot();
      setDrag((d) => (d?.dy === next.dy ? d : next));
      id = requestAnimationFrame(frame);
    };
    id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, [!!drag]);

  // miejsce wiersza także w trakcie przeciągania: pozostałe rozsuwają się, zanim puści się trzymany
  const place = (i) => {
    if (!drag) return i;
    const { from, to } = drag;
    return i === from ? to : i > from && i <= to ? i - 1 : i < from && i >= to ? i + 1 : i;
  };
  const more = list.length - CARDS;
  return html`<${Modal} label="Kolejność ogłoszeń" cls="post-order" head=${html`<h2>Kolejność</h2><span class="muted small" role="status">${saved ? 'Zapisano' : ''}</span>`}>
    <div class=${`order-list ${drag ? 'moving' : ''}`}>
      ${list.flatMap((p, i) => { // płaska lista: wiersz po zmianie miejsca to dalej ten sam element
        const at = place(i), lifted = drag?.from === i, video = youtubeId(p.video_url), img = video ? youtubeThumb(video) : p.image_url;
        return html`
          ${more > 0 && (i === 0 || i === CARDS) ? html`<p class="order-cap" key=${`cap${i}`}>${i ? `Po kliknięciu „Pokaż jeszcze ${plural(more, 'ogłoszenie', 'ogłoszenia', 'ogłoszeń')}”` : 'Na stronie głównej'}</p>` : null}
          <div key=${p.id} class=${`order-row ${lifted ? 'held' : ''} ${at < CARDS ? 'top' : ''}`} style=${drag ? { transform: `translateY(${lifted ? drag.dy : drag.tops[at] - drag.tops[i]}px)` } : null}
            onPointerDown=${(e) => grab(e, i)} onPointerMove=${follow} onPointerUp=${drop} onPointerCancel=${letGo}>
            <span class="order-grip" title="Przeciągnij"></span>
            <select aria-label=${`Miejsce: ${p.title}`} value=${at + 1} onChange=${(e) => { picked.current = e.currentTarget; move(i, Number(e.target.value) - 1); }}>
              ${list.map((_, n) => html`<option value=${n + 1}>${n + 1}</option>`)}
            </select>
            ${img ? html`<img class="order-img" src=${img} alt="" draggable=${false} />` : html`<span class="order-img"></span>`}
            <span class="order-main"><b>${p.title}</b><span class="muted small">${[formatDate(p.created_at, false), formLabel(p)].filter(Boolean).join(' · ')}</span></span>
          </div>`;
      })}
    </div>
  <//>`;
}

function PostRow({ post, seasons, signups, onEdit, reload }) {
  const remove = async () => {
    const extra = signups.length ? ` Razem z nim znikną zgłoszenia (${signups.length}).` : '';
    if (!confirm(`Usunąć ogłoszenie „${post.title}”?${extra}`)) return;
    if (await attempt(() => db.remove('posts', post.id), 'Ogłoszenie usunięte')) reload();
  };
  const open = formOpen(post);
  const season = seasons.find((s) => s.id === post.form_season_id);
  const pending = signups.filter((x) => x.status === 'pending').length;
  return html`<div class="post-admin">
    ${youtubeId(post.video_url) ? html`<${AutoVideo} key=${post.video_url} auto=${false} url=${post.video_url} title=${post.title} />`
      : post.image_url ? html`<${ZoomImage} imgClass="post-admin-img" src=${post.image_url} alt=${post.title || ''} loading="eager" />` : null}
    <div class="post-admin-main">
      <div class="muted small">${formatDate(post.created_at)}${post.author ? ` · ${post.author}` : ''}</div>
      <b>${post.title}</b>
      ${post.form_kind === 'poll' ? html`<${PollRowInfo} post=${post} />` : post.form_kind ? html`<div class="post-form-info small">
        <span class=${`tile-state ${open ? 'st-live' : 'st-done'}`}>${open ? 'Zapisy trwają' : 'Zapisy zakończone'}</span>
        ${post.form_kind === 'external' ? ' Formularz zewnętrzny' : ' Własny formularz'}${season ? ` · ${seasonLabel(season)}` : ''}${post.form_until ? ` · do ${formatDate(post.form_until)}${open ? ` (${timeLeft(post.form_until)})` : ''}` : ''}
        ${!open && post.form_kind === 'internal' && new Date(signupsPurgeAt(post)) > Date.now() ? html`<span class="muted"> · zgłoszenia znikną ${formatDate(signupsPurgeAt(post), false)}</span>` : null}
      </div>` : null}
      <div class="post-clamp small"><${PostBody} text=${post.body} /></div>
    </div>
    <div class="post-admin-actions">
      ${post.form_kind === 'internal' ? html`<a class=${`btn btn-sm ${pending ? 'btn-accent' : ''}`} href=${`#/admin/ogloszenia/${post.id}`}>📝 Zgłoszenia (${signups.length})${pending ? ` · ${pending} nowe` : ''}</a>` : null}
      <button class="btn btn-sm" onClick=${onEdit}>Edytuj</button>
      <button class="btn btn-sm btn-danger" onClick=${remove}>Usuń</button>
    </div>
  </div>`;
}

function PostEditor({ post, seasons, count = 0, onDone, onCancel }) {
  const s = useSession();
  const [f, setF] = useState({
    title: post.title, body: post.body || '', image_url: post.image_url || null,
    media: post.video_url ? 'video' : 'image', video_url: post.video_url || '',
    form_kind: post.form_kind || '', form_url: post.form_url || '', form_fields: post.form_fields || [],
    form_season_id: post.form_season_id || '', form_until: toLocalInput(post.form_until || null),
    poll_multi: !!post.poll_multi,
  });
  // odpowiedzi głosowania trzymamy osobno od pól formularza (przełączanie rodzaju ich nie miesza)
  const [options, setOptions] = useState(() => (post.form_kind === 'poll' ? post.form_fields || [] : []));
  const [busy, setBusy] = useState(false);
  const isNew = !post.id;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const setKind = (kind) => {
    if (kind === 'poll' && !options.length) setOptions([{ id: newFieldId(), label: '' }, { id: newFieldId(), label: '' }]);
    setKindF(kind);
  };
  const setKindF = (kind) => setF((x) => ({
    ...x, form_kind: kind,
    form_fields: kind === 'internal' && (!x.form_fields.length || post.form_kind === 'poll') ? DEFAULT_FIELDS() : x.form_fields,
    form_until: kind && !x.form_until ? toLocalInput(defaultUntil()) : x.form_until,
  }));
  const save = async (e) => {
    e.preventDefault();
    const video = f.media === 'video' ? youtubeId(f.video_url) : null;
    const row = { title: f.title.trim(), body: f.body.trim(), image_url: video ? null : f.image_url };
    if (!row.title) return alert('Podaj tytuł ogłoszenia');
    if (f.media === 'video' && !video) return alert(f.video_url.trim() ? VIDEO_HELP : 'Wklej link do filmu na YouTube albo wybierz „Zdjęcie”');
    // kolumnę filmu wysyłamy tylko, gdy film jest (albo był) — reszta ogłoszeń działa też bez aktualizacji bazy
    if (video || post.video_url) row.video_url = video ? `https://www.youtube.com/${/\/shorts\//.test(f.video_url) ? 'shorts/' : 'watch?v='}${video}` : null;
    // kolumny formularza wysyłamy tylko, gdy formularz jest (albo był) — ogłoszenia działają też bez aktualizacji bazy
    if (f.form_kind || post.form_kind) {
      if (f.form_kind) {
        if (!f.form_until) return alert(f.form_kind === 'poll' ? 'Ustaw, do kiedy trwa głosowanie' : 'Ustaw, do kiedy przyjmujesz zgłoszenia');
        if (f.form_kind === 'poll' && options.filter((x) => x.label.trim()).length < 2) return alert('Głosowanie musi mieć co najmniej dwie odpowiedzi');
        if (f.form_kind === 'external' && !/^https?:\/\//i.test(f.form_url.trim())) return alert('Podaj pełny adres formularza, np. https://forms.gle/…');
        if (f.form_kind === 'internal' && !f.form_season_id) return alert('Wybierz sezon / wydarzenie — przyjęci kierowcy trafią do jego składu');
        if (f.form_kind === 'internal' && f.form_fields.some((x) => !x.label.trim())) return alert('Każde pole formularza musi mieć nazwę');
        if (f.form_fields.some((x) => x.type === 'select' && !(x.options || []).length)) return alert('Pole „Wybór z listy” musi mieć co najmniej jedną opcję');
        if (f.form_kind === 'internal' && f.form_fields.filter((x) => x.type === 'car').length > 1) return alert('Formularz może mieć jedno pole „Wybór auta / zespołu”');
      }
      Object.assign(row, {
        form_kind: f.form_kind || null,
        form_url: f.form_kind === 'external' ? f.form_url.trim() : null,
        form_fields: f.form_kind === 'internal' ? f.form_fields.map((x) => ({ ...x, label: x.label.trim() }))
          : f.form_kind === 'poll' ? options.filter((x) => x.label.trim()).map((x) => ({ id: x.id, label: x.label.trim() })) : [],
        form_season_id: f.form_kind === 'poll' ? null : f.form_season_id || null,
        form_until: f.form_kind ? fromLocalInput(f.form_until) : null,
      });
      if (f.form_kind === 'poll' || post.form_kind === 'poll') row.poll_multi = f.form_kind === 'poll' && f.poll_multi;
    }
    setBusy(true);
    const ok = await attempt(async () => {
      try {
        await (isNew ? db.insert('posts', { ...row, author: userLabel(s.user, s.account) || null }) : db.update('posts', post.id, row));
      } catch (err) {
        if (!/video_url/.test(err.message)) throw err;
        alert('Film w ogłoszeniu wymaga aktualizacji bazy: uruchom w Supabase → SQL Editor plik supabase/migrations/2026-12-30_ogloszenia_film.sql (niczego nie usuwa), a potem zapisz jeszcze raz.');
        throw new Error('Ogłoszenie nie zostało zapisane');
      }
    }, isNew ? 'Ogłoszenie opublikowane' : 'Zapisano ogłoszenie');
    setBusy(false);
    if (ok) onDone();
  };
  const bySeries = Object.entries(SERIES).map(([id, label]) => [label, seasons.filter((x) => x.series === id)]).filter(([, list]) => list.length);

  return html`<form class="card post-editor" onSubmit=${save}>
    <h3>${isNew ? 'Nowe ogłoszenie' : 'Edycja ogłoszenia'}</h3>
    <div class="post-editor-grid">
      <div>
        <label class="field"><span>Tytuł</span><input required value=${f.title} onInput=${set('title')} maxlength="120" placeholder="np. Ruszają zapisy na serię F2" /></label>
        <label class="field"><span>Treść</span><textarea rows="7" value=${f.body} onInput=${set('body')} placeholder="Treść ogłoszenia. Linki (https://…) staną się klikalne."></textarea></label>
      </div>
      <div>
        <span class="field-label">Zdjęcie albo film (opcjonalnie)</span>
        <div class="seg post-media">${[['image', 'Zdjęcie'], ['video', '▶ Film z YouTube']].map(([id, label]) => html`<button type="button"
          class=${`btn btn-sm ${f.media === id ? 'btn-accent' : ''}`} aria-pressed=${f.media === id} onClick=${() => setF((x) => ({ ...x, media: id }))}>${label}</button>`)}</div>
        ${f.media === 'video' ? html`<${VideoField} value=${f.video_url} onChange=${(url) => setF((x) => ({ ...x, video_url: url }))} />`
          : html`<${ImageField} kind="post" value=${f.image_url} onChange=${(url) => setF((x) => ({ ...x, image_url: url }))} />`}
      </div>
    </div>

    <div class="post-form-section">
      <span class="field-label">Dodatek do ogłoszenia</span>
      <div class="seg">
        ${[['', 'Bez dodatku'], ['internal', 'Formularz zgłoszeń'], ['external', 'Link do formularza'], ['poll', '📊 Głosowanie']].map(([id, label]) => html`<button type="button"
          class=${`btn btn-sm ${f.form_kind === id ? 'btn-accent' : ''}`} onClick=${() => setKind(id)}>${label}</button>`)}
      </div>
      ${f.form_kind === 'poll' ? html`<${PollEditor} f=${f} setF=${setF} options=${options} setOptions=${setOptions} />` : null}
      ${f.form_kind && f.form_kind !== 'poll' ? html`
        <p class="muted small">${f.form_kind === 'internal'
          ? 'Zgłaszają się osoby zalogowane przez Discord. Zgłoszenia przeglądasz w panelu (przycisk „Zgłoszenia” przy ogłoszeniu) — przyjętego kierowcę dodajesz do rezerwy wybranego sezonu, do pozostałych (nie widać ich na stronie) albo od razu do zespołu / auta. Zgłoszenia są usuwane automatycznie 30 dni po zakończeniu zapisów.'
          : 'Przycisk w ogłoszeniu otworzy podany formularz (np. Google Forms, Microsoft Forms). Zgłoszenia zbierasz w tamtym serwisie.'} Ogłoszenie jest na stronie głównej do końca zgłoszeń.</p>
        <div class="form-grid">
          <label class="field"><span>Sezon / wydarzenie${f.form_kind === 'external' ? ' (opcjonalnie)' : ''}</span>
            <select value=${f.form_season_id} onChange=${set('form_season_id')}>
              <option value="">— wybierz —</option>
              ${bySeries.map(([label, list]) => html`<optgroup label=${label}>${list.map((x) => html`<option value=${x.id}>${x.name}</option>`)}</optgroup>`)}
            </select></label>
          <label class="field"><span>Zgłoszenia do</span><${DateTimeInput} value=${f.form_until} onChange=${(v) => setF((x) => ({ ...x, form_until: v }))} /></label>
          ${f.form_kind === 'external' ? html`<label class="field span2"><span>Adres formularza</span>
            <input value=${f.form_url} onInput=${set('form_url')} placeholder="https://forms.gle/…" /></label>` : null}
        </div>
        ${f.form_kind === 'internal' ? html`
          ${count ? html`<p class="hint">Wysłano już ${count} zgłoszeń — zmiana pól nie zmienia ich odpowiedzi (usunięte pole zniknie z podglądu).</p>` : null}
          <${FieldsEditor} fields=${f.form_fields} onChange=${(list) => setF((x) => ({ ...x, form_fields: list }))}
            carDefaults=${carDefaults(seasons.find((x) => x.id === f.form_season_id))} />` : null}
      ` : null}
    </div>

    <div class="form-actions">
      <button class="btn btn-accent" disabled=${busy}>${busy ? 'Zapisywanie…' : isNew ? 'Opublikuj' : 'Zapisz'}</button>
      <button type="button" class="btn" onClick=${onCancel}>Anuluj</button>
    </div>
  </form>`;
}

const VIDEO_HELP = 'To nie wygląda na link do filmu na YouTube. Wklej adres filmu, np. https://www.youtube.com/watch?v=…';

/** Film zamiast zdjęcia: link do YouTube i podgląd taki, jak na stronie głównej. */
function VideoField({ value, onChange }) {
  const id = youtubeId(value);
  return html`<div class="image-field">
    <input value=${value} onInput=${(e) => onChange(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" aria-label="Link do filmu na YouTube" />
    ${value.trim() && !id ? html`<small class="post-video-bad">${VIDEO_HELP}</small>`
      : html`<small class="muted">Film rusza sam, gdy widać go na ekranie — bez dźwięku, bo z dźwiękiem przeglądarki by go zablokowały. Kliknięcie otwiera go w dużym oknie, już z dźwiękiem.</small>`}
    ${id ? html`<${AutoVideo} key=${value} url=${value} title="Podgląd filmu" />` : null}
  </div>`;
}

/** Głosowanie: odpowiedzi (min. 2), jedna albo kilka do wyboru, koniec głosowania. */
function PollEditor({ f, setF, options, setOptions }) {
  const patch = (i, label) => setOptions(options.map((x, j) => (j === i ? { ...x, label } : x)));
  return html`
    <p class="muted small">Pytanie do społeczności — wpisz je w tytule albo treści ogłoszenia. Głosują osoby zalogowane przez Discord
      (jeden głos na konto, do końca można go zmienić). Wyniki widać po oddaniu głosu i po zakończeniu; ogłoszenie zostaje
      na stronie głównej jeszcze 7 dni po zakończeniu, z wynikami.</p>
    <div class="form-grid">
      <label class="field"><span>Głosowanie do</span><${DateTimeInput} value=${f.form_until} onChange=${(v) => setF((x) => ({ ...x, form_until: v }))} /></label>
      <label class="check-inline"><input type="checkbox" checked=${f.poll_multi} onChange=${(e) => setF((x) => ({ ...x, poll_multi: e.target.checked }))} /> Można zaznaczyć kilka odpowiedzi</label>
    </div>
    <div class="fields-editor">
      <span class="field-label">Odpowiedzi</span>
      ${options.map((x, i) => html`<div class="poll-option-row" key=${x.id}>
        <span class="muted">${i + 1}.</span>
        <input value=${x.label} maxlength="120" placeholder=${i === 0 ? 'np. Spa-Francorchamps' : 'kolejna odpowiedź'} onInput=${(e) => patch(i, e.target.value)} />
        <button type="button" class="btn btn-xs btn-danger" disabled=${options.length <= 2} onClick=${() => setOptions(options.filter((_, j) => j !== i))} aria-label="Usuń odpowiedź">✕</button>
      </div>`)}
      <button type="button" class="btn btn-sm" onClick=${() => setOptions([...options, { id: newFieldId(), label: '' }])}>+ Dodaj odpowiedź</button>
    </div>`;
}

/** Głosowanie na liście ogłoszeń: stan, termin i bieżące wyniki (moderator widzi je zawsze). */
function PollRowInfo({ post }) {
  const open = formOpen(post);
  const st = useAsync(() => db.rpc('poll_state', { p_post: post.id }), [post.id]);
  return html`<div class="post-form-info small">
      <span class=${`tile-state ${open ? 'st-live' : 'st-done'}`}>${open ? 'Głosowanie trwa' : 'Głosowanie zakończone'}</span>
      ${post.poll_multi ? ' Wiele odpowiedzi' : ' Jedna odpowiedź'}${post.form_until ? ` · do ${formatDate(post.form_until)}${open ? ` (${timeLeft(post.form_until)})` : ''}` : ''}
      ${st.data?.results ? ` · zagłosowało: ${st.data.results.voters}` : ''}
    </div>
    ${st.data?.results ? html`<div class="poll-admin-results"><${PollResults} options=${post.form_fields || []} results=${st.data.results} /></div>` : null}
    ${st.error ? html`<div class="hint warn small">Głosowanie wymaga aktualizacji bazy (supabase/migrations/2026-11-02_glosowania.sql): ${st.error.message}</div>` : null}`;
}

/** Pola własnego formularza: nazwa, typ, wymagane, opcje listy; kolejność strzałkami. Nick i konto Discord dołączają się same. */
/** Domyślne ustawienia pola auta: event — rezerwacja, liga — sugestia; zespoły (F1) — 2 kierowców, auta z klasami — 3. */
const carDefaults = (season) => ({ mode: season?.series === 'inne' ? 'reserve' : 'suggest', max: season && seasonStyle(season) === 'lmu' ? 3 : 2 });

function FieldsEditor({ fields, onChange, carDefaults: defaults = carDefaults(null) }) {
  const patch = (i, p) => onChange(fields.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i, d) => {
    const list = [...fields];
    [list[i], list[i + d]] = [list[i + d], list[i]];
    onChange(list);
  };
  return html`<div class="fields-editor">
    <span class="field-label">Pola formularza <span class="muted">(nick i konto Discord dołączają się same)</span></span>
    ${fields.map((x, i) => html`<div class="form-field-row" key=${x.id}>
      <input class="ff-label" value=${x.label} placeholder="Nazwa pola, np. Numer startowy" onInput=${(e) => patch(i, { label: e.target.value })} />
      <select class="ff-type" value=${x.type} onChange=${(e) => patch(i, { type: e.target.value, ...(e.target.value === 'car' && !x.mode ? defaults : {}) })}>
        ${FIELD_TYPES.map(([id, label]) => html`<option value=${id}>${label}</option>`)}
      </select>
      <label class="check-inline"><input type="checkbox" checked=${!!x.required} onChange=${(e) => patch(i, { required: e.target.checked })} /> wymagane</label>
      <span class="ff-buttons">
        <button type="button" class="btn btn-xs icon-btn" disabled=${i === 0} onClick=${() => move(i, -1)} aria-label="W górę">↑</button>
        <button type="button" class="btn btn-xs icon-btn" disabled=${i === fields.length - 1} onClick=${() => move(i, 1)} aria-label="W dół">↓</button>
        <button type="button" class="btn btn-xs btn-danger" onClick=${() => onChange(fields.filter((_, j) => j !== i))} aria-label="Usuń pole">✕</button>
      </span>
      ${x.type === 'select' ? html`<input class="ff-options" value=${(x.options || []).join(', ')} placeholder="Opcje oddzielone przecinkami, np. PC, PlayStation, Xbox"
        onChange=${(e) => patch(i, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) })} />` : null}
      ${x.type === 'car' ? html`<div class="ff-options ff-car">
        <select value=${x.mode || 'suggest'} onChange=${(e) => patch(i, { mode: e.target.value })} aria-label="Tryb wyboru auta">
          ${CAR_MODES.map(([id, label]) => html`<option value=${id}>${label}</option>`)}
        </select>
        <label class="check-inline">kierowców na auto <input class="w-num" type="number" min="1" max="20" value=${x.max ?? 2} onChange=${(e) => patch(i, { max: Math.max(1, Number(e.target.value) || 1) })} /></label>
        <small class="muted">Lista aut z sezonu wybranego w formularzu. ${x.mode === 'reserve'
          ? 'Rezerwacja (eventy): wybór zajmuje miejsce do decyzji, pełnych aut nie da się wybrać, a przyjęcie wpisuje kierowcę do tego auta.'
          : 'Sugestia (ligi z weryfikacją): chętny wskazuje, czego chce, ale nic nie blokuje — przy przyjęciu wybierzesz auto albo rezerwę.'}</small>
      </div>` : null}
      ${x.type === 'image' ? html`<small class="ff-options muted">Jedno zdjęcie JPG, PNG albo WebP, zmniejszane do 1 MB. Widzi je tylko administracja, znika razem ze zgłoszeniem.</small>` : null}
    </div>`)}
    <button type="button" class="btn btn-sm" onClick=${() => onChange([...fields, { id: newFieldId(), label: '', type: 'text', required: false }])}>+ Dodaj pole</button>
  </div>`;
}
