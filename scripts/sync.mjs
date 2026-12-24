// Builds site/data from two free sources:
//   TMDB (availability from JustWatch) -> which titles Netflix has in each country, posters, descriptions
//   IMDb non-commercial dataset        -> rating and number of votes for each title
// Run:  TMDB_KEY=... node scripts/sync.mjs        (Node 22 or newer, no packages to install)
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const KEY = (env.TMDB_KEY || '').trim();
const REGIONS = (env.REGIONS || 'MK').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
const LANGUAGE = env.LANGUAGE_CODE || 'en-US';
const API = env.TMDB_API || 'https://api.themoviedb.org/3';
const RATINGS = env.IMDB_RATINGS || 'https://datasets.imdbws.com/title.ratings.tsv.gz';
const OUT = env.OUT_DIR || path.join(ROOT, 'site/data');
const CACHE = env.CACHE_FILE || path.join(ROOT, 'cache/titles.json');
const MIN_TITLES = +(env.MIN_TITLES || 100);       // fewer than this means something broke
const MIN_RATINGS = +(env.MIN_RATINGS || 500000);
const NETFLIX = 8;                                 // Netflix's provider id on TMDB
const PER_SECOND = 30, PARALLEL = 12, MAX_PAGES = 500;
const TEXT_SHARDS = 40;                            // must match site/app.js
const DAY = 864e5;
const KINDS = { m: 'movie', s: 'tv' };

const sleep = ms => new Promise(r => setTimeout(r, ms));
let slot = 0;
async function tmdb(url, params = {}) {
  const u = new URL(API + url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const headers = { accept: 'application/json' };
  if (KEY.length > 40) headers.authorization = `Bearer ${KEY}`; else u.searchParams.set('api_key', KEY);
  for (let attempt = 1; ; attempt++) {
    const now = Date.now();
    slot = Math.max(slot + 1000 / PER_SECOND, now);
    await sleep(slot - now);
    let res, problem;
    try { res = await fetch(u, { headers, signal: AbortSignal.timeout(30000) }); if (res.ok) return await res.json(); problem = `status ${res.status}`; }
    catch (e) { problem = e.message; }
    if (res?.status === 401) throw new Error('TMDB rejected the key. Check the TMDB_KEY secret.');
    if (res?.status === 404) return null;
    if (attempt === 6) throw new Error(`TMDB ${url} failed: ${problem}`);
    await sleep((+res?.headers.get('retry-after') || 2 ** attempt / 2) * 1000);
  }
}
async function pool(items, fn) {
  const it = items[Symbol.iterator]();
  await Promise.all(Array.from({ length: PARALLEL }, async () => { for (const x of it) await fn(x); }));
}
const range = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

// Every title Netflix has in one country. TMDB stops at page 500, so a longer list is also read from the other end.
async function catalogue(region, kind) {
  const found = new Map();
  const field = kind === 'm' ? 'primary_release_date' : 'first_air_date';
  const page = async (dir, n) => {
    const d = await tmdb(`/discover/${KINDS[kind]}`, { watch_region: region, with_watch_providers: NETFLIX, sort_by: `${field}.${dir}`, include_adult: 'false', language: LANGUAGE, page: n });
    for (const r of d?.results || []) found.set(kind + r.id, r);
    return d;
  };
  const first = await page('desc', 1);
  const pages = first?.total_pages || 0;
  await pool(range(2, Math.min(pages, MAX_PAGES)), n => page('desc', n));
  if (pages > MAX_PAGES) await pool(range(1, Math.min(pages - MAX_PAGES + 1, MAX_PAGES)), n => page('asc', n));
  if (pages > MAX_PAGES * 2) console.warn(`${region}: more titles than TMDB lets us list; some are missing.`);
  console.log(`${region} ${KINDS[kind]}: ${found.size} of ${first?.total_results ?? 0}`);
  return found;
}

const SPLIT = { 'Action & Adventure': ['Action', 'Adventure'], 'Sci-Fi & Fantasy': ['Science Fiction', 'Fantasy'], 'War & Politics': ['War'] };
const genres = list => [...new Set((list || []).flatMap(g => SPLIT[g.name] || [g.name]))];

// IMDb id, length, genres and description. Kept in a cache so a daily run only asks for what is new or old.
async function details(id, cache, today) {
  const old = cache[id];
  const age = old ? Date.parse(today) - Date.parse(old.checked) : Infinity;
  const limit = (old?.imdb ? 30 + +id.slice(1) % 15 : 4) * DAY;
  if (old && old.lang === LANGUAGE && age < limit) return old;
  const kind = id[0];
  const d = await tmdb(`/${KINDS[kind]}/${id.slice(1)}`, { language: LANGUAGE, append_to_response: 'external_ids' });
  if (!d) return old;
  return cache[id] = {
    ...old, checked: today, lang: LANGUAGE,
    imdb: d.imdb_id || d.external_ids?.imdb_id || '',
    n: (kind === 'm' ? d.runtime : d.number_of_seasons) || 0,
    g: genres(d.genres), text: d.overview || '',
  };
}

async function ratings(wanted) {
  const res = await fetch(RATINGS);
  if (!res.ok) throw new Error(`IMDb ratings download failed: status ${res.status}`);
  const body = Readable.fromWeb(res.body), gunzip = zlib.createGunzip();
  body.on('error', e => gunzip.destroy(e));
  const out = new Map();
  let rows = 0;
  for await (const line of readline.createInterface({ input: body.pipe(gunzip), crlfDelay: Infinity })) {
    const [id, r, v] = line.split('\t');
    if (!id.startsWith('tt')) continue;
    rows++;
    if (wanted.has(id)) out.set(id, [+r, +v]);
  }
  if (rows < MIN_RATINGS) throw new Error(`IMDb ratings file looks incomplete (${rows} rows).`);
  return out;
}

async function main() {
  if (!KEY) throw new Error('TMDB_KEY is missing. Add your free TMDB key first (see README).');
  const today = env.TODAY || new Date().toISOString().slice(0, 10);
  const cache = await fs.readFile(CACHE, 'utf8').then(JSON.parse).catch(() => ({}));

  const names = new Map((await tmdb('/watch/providers/regions', { language: 'en-US' })).results.map(r => [r.iso_3166_1, r.english_name]));
  const found = new Map();
  for (const region of REGIONS) {
    if (!names.has(region)) throw new Error(`TMDB has no streaming data for "${region}". Choose from: ${[...names.keys()].join(', ')}`);
    const all = new Map([...await catalogue(region, 's'), ...await catalogue(region, 'm')]);
    if (all.size < MIN_TITLES) throw new Error(`Only ${all.size} Netflix titles found for ${region}, so the site was left as it is.`);
    found.set(region, all);
  }

  const ids = [...new Set([...found.values()].flatMap(m => [...m.keys()]))];
  let done = 0;
  await pool(ids, async id => {
    await details(id, cache, today);
    if (++done % 1000 === 0) console.log(`Details: ${done} of ${ids.length}`);
  });
  const score = await ratings(new Set(ids.map(id => cache[id]?.imdb).filter(Boolean)));

  await fs.mkdir(path.join(OUT, 'text'), { recursive: true });
  const regions = [], text = Array.from({ length: TEXT_SHARDS }, () => ({}));
  for (const [region, all] of found) {
    const titles = [], known = Object.values(cache).some(x => x.added && region in x.added);
    for (const [id, r] of all) {
      const c = cache[id];
      if (!c) continue;
      // The first run cannot know when a title arrived, so only later arrivals are marked as new.
      c.added ??= {};
      c.added[region] ??= known ? today : '';
      const [rating, votes] = score.get(c.imdb) || [0, 0];
      const name = r.title || r.name, original = r.original_title || r.original_name;
      titles.push({
        id, t: name, ...(original !== name && { o: original }), y: +(r.release_date || r.first_air_date || '').slice(0, 4),
        r: rating, v: votes, g: c.g, n: c.n, pop: Math.round((r.popularity || 0) * 10) / 10,
        ...(r.poster_path && { p: r.poster_path }), ...(c.imdb && { imdb: c.imdb }), ...(c.added[region] && { added: c.added[region] }),
      });
      text[+id.slice(1) % TEXT_SHARDS][id] = c.text;
    }
    await fs.writeFile(path.join(OUT, `${region}.json`), JSON.stringify({ titles }));
    regions.push({ code: region, name: names.get(region), count: titles.length });
    console.log(`${region}: ${titles.length} titles, ${titles.filter(t => t.r).length} with an IMDb rating`);
  }
  for (const [i, t] of text.entries()) await fs.writeFile(path.join(OUT, `text/${i}.json`), JSON.stringify(t));
  await fs.writeFile(path.join(OUT, 'index.json'), JSON.stringify({ updated: today, regions }));
  await fs.mkdir(path.dirname(CACHE), { recursive: true });
  await fs.writeFile(CACHE, JSON.stringify(cache));
}
main().catch(e => { console.error('\nSync stopped: ' + e.message); process.exitCode = 1; });
