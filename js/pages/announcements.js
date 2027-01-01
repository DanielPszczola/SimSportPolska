import { useState, useEffect, useRef } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { html, cached, plural, formatDate, ZoomImage, AutoVideo, youtubeId, showRest } from '../ui.js';
import { SignupBox, postOnHome, formOpen, timeLeft } from './signup.js';
import { PollBox } from './poll.js';

// Ogłoszenia na stronie głównej: posty moderatorów i administratorów (tytuł, zdjęcie albo film, treść).
// Kolejność ustawia się w panelu (Ogłoszenia → „Zmień kolejność”). Bez ogłoszeń blok się nie wyświetla.
// Ogłoszenie z formularzem zgłoszeń jest na stronie głównej do końca zapisów (signup.js).

// tabela dochodzi w aktualizacji bazy — bez niej strona działa dalej (brak ogłoszeń)
export const loadPosts = () => cached('posts', () => db.list('posts', { order: ['created_at', false] }).catch(() => []));

/** Nowe ogłoszenie nie ma jeszcze miejsca (position), więc jest na początku. Baza bez aktualizacji: po staremu, najpierw przypięte. */
export const sortPosts = (posts) => [...posts].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || Number(!!b.pinned) - Number(!!a.pinned));

/** „Zapisy: jeszcze 3 dni”, „Głosowanie: zakończone”; puste, gdy ogłoszenie nie ma dodatku. */
export const formLabel = (post) => (post.form_kind ? `${post.form_kind === 'poll' ? 'Głosowanie' : 'Zapisy'}${post.form_until ? `: ${timeLeft(post.form_until)}` : ''}` : '');

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g;

/** Treść jako zwykły tekst; adresy http(s) stają się linkami. */
export function PostBody({ text }) {
  const parts = String(text || '').split(URL_RE);
  return html`<div class="post-body">${parts.map((p, i) => (i % 2 ? html`<a href=${p} target="_blank" rel="noopener">${p}</a>` : p))}</div>`;
}

export const CARDS = 3; // tyle ogłoszeń jest na stronie; pozostałe otwierają się w oknie, więc strona nie rośnie razem z ich liczbą

export function Announcements({ posts }) {
  const list = sortPosts(posts.filter((p) => postOnHome(p)));
  if (!list.length) return null;
  const rest = list.slice(CARDS);
  const active = rest.find((p) => formOpen(p)); // trwające zapisy albo głosowanie widać też na przycisku
  return html`<section class="announcements">
    <div class="page-head"><h2>Ogłoszenia${rest.length ? html` <span class="post-count">${list.length}</span>` : null}</h2></div>
    ${list.slice(0, CARDS).map((p) => html`<${PostCard} key=${p.id} post=${p} />`)}
    ${rest.length ? html`<button type="button" class="btn show-more" onClick=${() => showRest('Pozostałe ogłoszenia', rest, (p) => html`<${PostCard} key=${p.id} post=${p} />`)}>
      Pokaż jeszcze ${plural(rest.length, 'ogłoszenie', 'ogłoszenia', 'ogłoszeń')}
      ${active ? html`<span class="post-tag">${formLabel(active)}</span>` : null}
    </button>` : null}
  </section>`;
}

function PostCard({ post }) {
  return html`<article class="post-card">
    ${youtubeId(post.video_url) ? html`<${AutoVideo} url=${post.video_url} title=${post.title} />`
      : post.image_url ? html`<div class="post-img"><${ZoomImage} src=${post.image_url} alt=${post.title} /></div>` : null}
    <div class="post-main">
      <div class="post-meta">${[formatDate(post.created_at, false), post.author].filter(Boolean).join(' · ')}</div>
      <h3>${post.title}</h3>
      ${post.body ? html`<${PostText} text=${post.body} />` : null}
      ${post.form_kind === 'poll' ? html`<${PollBox} post=${post} />` : post.form_kind ? html`<${SignupBox} post=${post} />` : null}
    </div>
  </article>`;
}

/** Treść: kilka pierwszych wierszy bez pustych linii, a gdy jest dłuższa — „Czytaj dalej” rozwija całą. */
function PostText({ text }) {
  const box = useRef(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    // rozwinięta treść zawsze się mieści, więc mierzymy tylko skróconą
    const seen = new ResizeObserver(([{ target: e }]) => { if (e.className) setLong(e.scrollHeight > e.clientHeight + 2); });
    seen.observe(box.current);
    return () => seen.disconnect();
  }, [text]);
  return html`<div class=${open ? '' : 'post-clamp'} ref=${box}><${PostBody} text=${open ? text : text.replace(/\n\s*\n/g, '\n')} /></div>
    ${long ? html`<button type="button" class="link more" aria-expanded=${open} onClick=${() => setOpen(!open)}>${open ? 'Zwiń' : 'Czytaj dalej'}</button>` : null}`;
}
