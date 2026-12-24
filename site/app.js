{
// Couchlist front end. Reads the JSON files that scripts/sync.mjs writes to data/.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PAGE = 60;
const MIN_VOTES = 500;       // below this, a rating is too thin to rank under "Best rated"
const TEXT_SHARDS = 40;      // must match scripts/sync.mjs

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('couchlist.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('couchlist.' + k, JSON.stringify(v)); } catch {} },
};
const NO_FILTERS = { q: '', type: '', min: 0, genre: '', decade: '', show: '' };
const f = { ...NO_FILTERS, sort: 'pop', ...store.get('filters', {}), q: '' };
const list = new Set(store.get('list', []));
const seen = new Set(store.get('seen', []));
let titles = [], byId = new Map(), result = [], shown = 0, pick = null, latestAdded = '';
const texts = {};

/* ---------- poster drawn in code, used until (or instead of) the real one ---------- */
const PALETTES = [
  ['#ff6b4a', '#ffd9c7', '#2b0f1e'], ['#0f6e6a', '#ffcf5c', '#fff6df'], ['#f3b6cf', '#c2255c', '#3a0a22'],
  ['#1e2a5a', '#ff8f6b', '#ffeadf'], ['#ffcc3d', '#2438d8', '#14152b'], ['#6a1f3d', '#ffb3a1', '#fff0ea'],
  ['#bfe3f2', '#1b5fa8', '#0c2440'], ['#33363f', '#e6e0d2', '#ffffff'],
];
const SHAPES = [
  '<circle cx="66" cy="50" r="38"/><circle cx="66" cy="50" r="20" fill="var(--c1)"/>',
  '<path d="M0 88 50 12l50 76z"/><circle cx="78" cy="22" r="10"/>',
  '<path d="M0 20h100v12H0zM0 42h100v12H0zM0 64h100v12H0z" transform="rotate(-24 50 50)"/>',
  '<path d="M100 0v84A84 84 0 0 1 16 0z"/>',
  '<path d="M10 90V52a18 18 0 0 1 36 0v38zM54 90V34a18 18 0 0 1 36 0v56z"/>',
  '<path d="M0 60q25-26 50 0t50 0v14q-25 26-50 0t-50 0zM0 26q25-26 50 0t50 0v12q-25 26-50 0t-50 0z"/>',
];
const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
function art(t, size = 'w342') {
  const h = Math.imul(hash(t.id + t.t), 2654435761) >>> 0, p = PALETTES[h >>> 29], s = SHAPES[(h >>> 12) % SHAPES.length];
  const longest = Math.max(...t.t.split(/\s+/).map(w => w.length));
  const fs = longest > 11 ? 19 : longest > 8 ? 23 : t.t.length > 24 ? 24 : 28;
  return `<span class="art" style="--c1:${p[0]};--c3:${p[2]};--fs:${fs}px">
    <svg viewBox="0 0 100 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true" fill="${p[1]}">${s}</svg><b>${esc(t.t)}</b>
    ${t.p ? `<img src="https://image.tmdb.org/t/p/${size}${esc(t.p)}" alt="" loading="lazy" decoding="async">` : ''}</span>`;
}
// A poster that fails to load is removed, which leaves the drawn one showing.
document.addEventListener('error', e => { if (e.target.matches?.('.art img')) e.target.remove(); }, true);

const badge = t => t.r
  ? `<span class="score ${t.r >= 7.5 ? '' : t.r >= 6 ? 'mid' : 'low'}">${t.r.toFixed(1)}<small>IMDb</small></span>`
  : '<span class="score none">Not rated</span>';
const length = t => !t.n ? '' : t.id[0] === 's' ? `${t.n} season${t.n > 1 ? 's' : ''}` : t.n < 60 ? `${t.n} min` : `${Math.floor(t.n / 60)} h ${t.n % 60} min`;
const meta = t => [t.id[0] === 's' ? 'Series' : 'Film', t.y, length(t)].filter(Boolean).join(', ');

const card = t => `<button type="button" class="card ${seen.has(t.id) ? 'isseen' : ''}" data-id="${esc(t.id)}">
  ${badge(t)}${list.has(t.id) ? '<span class="tag">My list</span>' : t.added && t.added === latestAdded ? '<span class="tag">New</span>' : ''}
  ${art(t)}<span class="name">${esc(t.t)}</span><span class="meta">${esc(meta(t))}</span></button>`;

/* ---------- filtering ---------- */
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const SORTS = {
  pop: (a, b) => b.pop - a.pop,
  r: (a, b) => (b.v >= MIN_VOTES) - (a.v >= MIN_VOTES) || (b.r || 0) - (a.r || 0) || b.v - a.v,
  y: (a, b) => (b.y || 0) - (a.y || 0) || b.pop - a.pop,
  added: (a, b) => (b.added || '').localeCompare(a.added || '') || b.pop - a.pop,
  t: (a, b) => a.t.localeCompare(b.t),
};
function apply() {
  const q = plain(f.q.trim());
  result = titles.filter(t =>
    (!q || t.key.includes(q)) && (!f.type || t.id[0] === f.type) && (!f.min || t.r >= f.min) &&
    (!f.genre || t.g.includes(f.genre)) && (!f.decade || Math.floor(t.y / 10) * 10 === +f.decade) &&
    (!f.show || (f.show === 'list' ? list.has(t.id) : f.show === 'seen' ? seen.has(t.id) : !seen.has(t.id)))
  ).sort(SORTS[f.sort] || SORTS.pop);
  shown = 0;
  $('grid').innerHTML = '';
  more();
  if (!result.length) $('grid').innerHTML = `<li class="empty">${f.show === 'list' && !list.size ? 'Your list is empty. Open a title and choose “Add to my list”.' : 'Nothing matches. Try a lower rating or clear the filters.'}</li>`;
  $('count').textContent = `${result.length.toLocaleString('en')} ${result.length === 1 ? 'title' : 'titles'}` +
    (f.sort === 'r' ? `. Those with under ${MIN_VOTES} votes come last.` : '');
  $('reset').hidden = Object.keys(NO_FILTERS).every(k => String(f[k]) === String(NO_FILTERS[k]));
  for (const id of ['type', 'min']) for (const b of $(id).children) b.setAttribute('aria-pressed', b.dataset.v === String(f[id]));
  for (const id of ['genre', 'decade', 'show', 'sort']) $(id).value = f[id];
  const { q: _, ...keep } = f;
  store.set('filters', keep);
}
function more() {
  $('grid').insertAdjacentHTML('beforeend', result.slice(shown, shown + PAGE).map(t => `<li>${card(t)}</li>`).join(''));
  shown = Math.min(shown + PAGE, result.length);
  $('more').hidden = shown >= result.length;
}

/* ---------- pick of the night ---------- */
async function overview(id) {
  const n = +id.slice(1) % TEXT_SHARDS;
  texts[n] ??= fetch(`data/text/${n}.json`).then(r => r.ok ? r.json() : {}).catch(() => { delete texts[n]; return {}; });
  return (await texts[n])[id] || '';
}
async function newPick() {
  const good = titles.filter(t => t.r >= 7.5 && t.v >= 5000 && !seen.has(t.id) && t !== pick);
  const pool = good.length ? good : titles;
  if (!pool.length) return;
  const t = pick = pool[Math.floor(Math.random() * pool.length)];
  const text = await overview(t.id);
  if (pick !== t) return;
  $('hero').innerHTML = `<div class="say"><p>Tonight, try</p><h2>${esc(t.t)}</h2><p class="lede">${esc(text)}</p>
    <div class="acts"><button type="button" class="btn solid" id="again">Pick another</button><button type="button" class="btn" data-id="${esc(t.id)}">Details</button></div></div>${card(t)}`;
}

/* ---------- details ---------- */
async function open(id) {
  const t = byId.get(id);
  if (!t) return;
  const text = await overview(id);
  const imdb = t.imdb ? `https://www.imdb.com/title/${encodeURIComponent(t.imdb)}/` : `https://www.imdb.com/find/?q=${encodeURIComponent(t.t)}`;
  $('dlg').innerHTML = `<button type="button" class="x" data-close aria-label="Close">×</button><div class="det">${art(t, 'w500')}<div>
    <h2 id="dlgTitle">${esc(t.t)}</h2><p class="genres">${esc(meta(t))}<br>${esc(t.g.join(', '))}</p>
    <div class="big">${badge(t)}<span>${t.r ? `${t.v.toLocaleString('en')} votes` : 'No IMDb rating yet'}</span></div>
    <p>${esc(text || 'No description available.')}</p>
    <div class="acts"><a class="btn solid" target="_blank" rel="noopener" href="https://www.netflix.com/search?q=${encodeURIComponent(t.t)}">Find on Netflix</a>
    <button type="button" class="btn" data-toggle="list" data-for="${esc(id)}"></button><button type="button" class="btn" data-toggle="seen" data-for="${esc(id)}"></button>
    <a class="btn" target="_blank" rel="noopener" href="${imdb}">IMDb page</a></div></div></div>`;
  label();
  if (!$('dlg').open) $('dlg').showModal();
}
function label() {
  for (const b of $('dlg').querySelectorAll('[data-toggle]')) {
    const isList = b.dataset.toggle === 'list', on = (isList ? list : seen).has(b.dataset.for);
    b.textContent = isList ? (on ? 'Remove from my list' : 'Add to my list') : (on ? 'Mark as not seen' : 'Mark as seen');
  }
}
$('dlg').addEventListener('click', e => {
  if (e.target === $('dlg') || e.target.closest('[data-close]')) return $('dlg').close();
  const b = e.target.closest('[data-toggle]');
  if (!b) return;
  const set = b.dataset.toggle === 'list' ? list : seen, id = b.dataset.for;
  set.has(id) ? set.delete(id) : set.add(id);
  store.set(b.dataset.toggle, [...set]);
  label();
  for (const c of document.querySelectorAll(`.card[data-id="${CSS.escape(id)}"]`)) c.outerHTML = card(byId.get(id));
});
$('dlg').addEventListener('close', () => { if (f.show) apply(); });

/* ---------- events ---------- */
document.addEventListener('click', e => {
  if (e.target.closest('#again')) return newPick();
  const c = e.target.closest('[data-id]');
  if (c) open(c.dataset.id);
});
for (const id of ['type', 'min']) $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (b) { f[id] = id === 'min' ? +b.dataset.v : b.dataset.v; apply(); } });
for (const id of ['genre', 'decade', 'show', 'sort']) $(id).addEventListener('change', e => { f[id] = e.target.value; apply(); });
let timer;
$('q').addEventListener('input', e => { clearTimeout(timer); timer = setTimeout(() => { f.q = e.target.value; apply(); }, 120); });
$('filters').addEventListener('submit', e => { e.preventDefault(); $('q').blur(); });
$('reset').addEventListener('click', () => { Object.assign(f, NO_FILTERS); $('q').value = ''; apply(); });
$('more').addEventListener('click', more);
const onEnd = new IntersectionObserver(es => { if (es[0].isIntersecting && shown && shown < result.length) more(); }, { rootMargin: '600px' });
onEnd.observe($('more'));
$('region').addEventListener('change', e => { store.set('region', e.target.value); load(e.target.value); });

/* ---------- loading ---------- */
const getJSON = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); };
async function load(code) {
  titles = (await getJSON(`data/${encodeURIComponent(code)}.json`)).titles;
  for (const t of titles) t.key = plain(t.t + ' ' + (t.o || ''));
  byId = new Map(titles.map(t => [t.id, t]));
  latestAdded = titles.reduce((m, t) => t.added > m ? t.added : m, '');
  const options = (id, first, vals, text = v => v) => { $(id).innerHTML = `<option value="">${first}</option>` + vals.map(v => `<option value="${esc(v)}">${esc(text(v))}</option>`).join(''); if (!vals.map(String).includes(String(f[id]))) f[id] = ''; };
  options('genre', 'All genres', [...new Set(titles.flatMap(t => t.g))].sort());
  options('decade', 'Any year', [...new Set(titles.filter(t => t.y).map(t => Math.floor(t.y / 10) * 10))].sort((a, b) => b - a), v => v + 's');
  apply();
  newPick();
}
(async () => {
  try {
    const info = await getJSON('data/index.json');
    const codes = info.regions.map(r => r.code), saved = store.get('region');
    const code = codes.includes(saved) ? saved : codes[0];
    $('region').innerHTML = info.regions.map(r => `<option value="${esc(r.code)}">${esc(r.name)}</option>`).join('');
    $('region').value = code;
    $('regionBox').hidden = codes.length < 2;
    $('regionText').textContent = codes.length < 2 ? 'Netflix in ' + info.regions[0].name : '';
    $('note').textContent = info.sample
      ? `Preview with ${info.regions[0].count} sample titles. Ratings, votes and season counts here are approximate; the live app replaces them with IMDb's own numbers.`
      : `Catalogue and ratings last updated ${info.updated}.`;
    await load(code);
  } catch (e) {
    console.error(e);
    $('count').textContent = 'The titles could not be loaded. Check your connection and reload the page.';
  }
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
