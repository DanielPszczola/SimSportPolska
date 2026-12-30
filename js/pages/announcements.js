import { useState, useRef } from '../../vendor/preact-htm.js';
import { db } from '../db.js';
import { html, cached, formatDate, ZoomImage, AutoVideo, youtubeId } from '../ui.js';
import { SignupBox, postOnHome } from './signup.js';
import { PollBox } from './poll.js';

// Ogłoszenia na stronie głównej: posty moderatorów i administratorów (tytuł, zdjęcie albo film, treść).
// Przypięte na początku, potem od najnowszych. Bez ogłoszeń blok się nie wyświetla.
// Ogłoszenie z formularzem zgłoszeń jest na stronie głównej do końca zapisów (signup.js).

// tabela dochodzi w aktualizacji bazy — bez niej strona działa dalej (brak ogłoszeń)
export const loadPosts = () => cached('posts', () => db.list('posts', { order: ['created_at', false] }).catch(() => []));

export const sortPosts = (posts) => [...posts].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g;

/** Treść jako zwykły tekst; adresy http(s) stają się linkami. */
export function PostBody({ text }) {
  const parts = String(text || '').split(URL_RE);
  return html`<div class="post-body">${parts.map((p, i) => (i % 2 ? html`<a href=${p} target="_blank" rel="noopener">${p}</a>` : p))}</div>`;
}

const SHOWN = 3;

/** 1 ogłoszenie, 2–4 ogłoszenia, 5+ ogłoszeń (12–14 ogłoszeń). */
const postsWord = (n) => (n === 1 ? 'ogłoszenie' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'ogłoszenia' : 'ogłoszeń');

export function Announcements({ posts }) {
  const [all, setAll] = useState(false);
  const ref = useRef(null);
  const list = sortPosts((posts || []).filter((p) => postOnHome(p)));
  if (!list.length) return null;
  const hidden = list.length - SHOWN;
  const toggle = () => {
    // po zwinięciu wracamy do początku ogłoszeń, jeśli użytkownik przewinął niżej
    if (all && ref.current && ref.current.getBoundingClientRect().top < 0) ref.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setAll(!all);
  };
  return html`<section class="announcements" ref=${ref}>
    <div class="page-head"><h2>Ogłoszenia${list.length > SHOWN ? html` <span class="post-count">${list.length}</span>` : null}</h2></div>
    <div class="post-grid">${(all ? list : list.slice(0, SHOWN)).map((p) => html`<${PostCard} key=${p.id} post=${p} />`)}</div>
    ${hidden > 0 ? html`<button class=${`btn post-more ${all ? 'open' : ''}`} aria-expanded=${all} onClick=${toggle}>
      ${all ? html`<span aria-hidden="true">▴</span> Zwiń ogłoszenia`
        : html`<span aria-hidden="true">▾</span> Pokaż jeszcze ${hidden} ${postsWord(hidden)} <span class="post-more-total">(wszystkich ${list.length})</span>`}
    </button>` : null}
  </section>`;
}

function PostCard({ post }) {
  const [open, setOpen] = useState(false);
  const long = (post.body || '').length > 280;
  return html`<article class=${`post-card ${post.pinned ? 'pinned' : ''}`}>
    ${youtubeId(post.video_url) ? html`<${AutoVideo} url=${post.video_url} title=${post.title} />`
      : post.image_url ? html`<div class="post-img"><${ZoomImage} src=${post.image_url} alt=${post.title || ''} /></div>` : null}
    <div class="post-main">
      <div class="post-meta muted">${post.pinned ? html`<span class="badge badge-next">📌 Przypięte</span>` : null}
        ${formatDate(post.created_at, false)}${post.author ? ` · ${post.author}` : ''}</div>
      <h3>${post.title}</h3>
      <div class=${long && !open ? 'post-clamp' : ''}><${PostBody} text=${post.body} /></div>
      ${long ? html`<button class="link" onClick=${() => setOpen(!open)}>${open ? 'Zwiń' : 'Czytaj dalej'}</button>` : null}
      ${post.form_kind === 'poll' ? html`<${PollBox} post=${post} />` : post.form_kind ? html`<${SignupBox} post=${post} />` : null}
    </div>
  </article>`;
}
