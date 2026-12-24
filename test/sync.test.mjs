// Runs the real sync script against a stand-in for TMDB and IMDb.  node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

test('sync builds the catalogue, joins ratings and keeps working on later runs', async () => {
  let movies = 45, detailCalls = 0, failures = 2, broken = false;
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/ratings') return res.end(zlib.gzipSync('tconst\taverageRating\tnumVotes\n' + Array.from({ length: 200 }, (_, i) => `tt${i}\t${(5 + i % 50 / 10).toFixed(1)}\t${i * 10}`).join('\n')));
    if (u.searchParams.get('api_key') !== 'k') return send({}, 401);
    if (failures-- > 0) return send({}, 429);
    if (u.pathname === '/watch/providers/regions') return send({ results: [{ iso_3166_1: 'MK', english_name: 'North Macedonia' }] });
    const list = u.pathname.match(/^\/discover\/(movie|tv)$/);
    if (list) {
      if (u.searchParams.get('with_watch_providers') !== '8' || u.searchParams.get('watch_region') !== 'MK') return send({}, 400);
      const film = list[1] === 'movie', base = film ? 0 : 100, p = +u.searchParams.get('page');
      const total = broken ? 0 : film ? movies : 10;
      const results = Array.from({ length: total }, (_, i) => film
        ? { id: i, title: 'Film ' + i, release_date: '2020-01-01', popularity: i, poster_path: '/a.jpg' }
        : { id: base + i, name: 'Show ' + i, first_air_date: '', popularity: i }).slice((p - 1) * 20, p * 20);
      return send({ results, total_pages: Math.ceil(total / 20), total_results: total });
    }
    detailCalls++;
    const [, kind, id] = u.pathname.match(/^\/(movie|tv)\/(\d+)$/);
    if (id === '3') return send({}, 404);
    send(kind === 'movie'
      ? { imdb_id: 'tt' + id, runtime: 90, genres: [{ name: 'Drama' }], overview: 'About ' + id }
      : { external_ids: { imdb_id: id === '109' ? null : 'tt' + id }, number_of_seasons: 2, genres: [{ name: 'Sci-Fi & Fantasy' }], overview: '' });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'couchlist-'));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const run = (extra = {}) => new Promise(r => {
    const p = spawn(process.execPath, ['scripts/sync.mjs'], { env: { ...process.env, TMDB_KEY: 'k', REGIONS: 'MK', TMDB_API: url, IMDB_RATINGS: url + '/ratings', OUT_DIR: dir + '/data', CACHE_FILE: dir + '/cache/t.json', MIN_TITLES: 5, MIN_RATINGS: 100, TODAY: '2026-12-24', ...extra } });
    let err = '';
    p.stderr.on('data', d => err += d);
    p.on('close', code => r({ code, err }));
  });
  const read = async f => JSON.parse(await fs.readFile(`${dir}/data/${f}`, 'utf8'));
  try {
    assert.deepEqual(await run(), { code: 0, err: '' });
    let { titles } = await read('MK.json');
    assert.equal(titles.length, 54);                       // 45 + 10, minus the one TMDB no longer has
    const film = titles.find(t => t.id === 'm12');
    assert.deepEqual([film.r, film.v, film.y, film.added], [6.2, 120, 2020, undefined]);
    assert.deepEqual(titles.find(t => t.id === 's101').g, ['Science Fiction', 'Fantasy']);
    assert.equal(titles.find(t => t.id === 's109').r, 0);  // no IMDb id: listed, not rated
    assert.equal((await read('text/12.json')).m12, 'About 12');

    detailCalls = 0; movies = 46;                          // one film arrives the next day
    assert.equal((await run({ TODAY: '2026-12-25' })).code, 0);
    ({ titles } = await read('MK.json'));
    assert.deepEqual(titles.filter(t => t.added).map(t => [t.id, t.added]), [['m45', '2026-12-25']]);
    assert.equal(detailCalls, 2);                          // the new film and the missing one; the rest from cache

    broken = true;                                         // an empty answer must not wipe the site
    const bad = await run();
    assert.equal(bad.code, 1);
    assert.match(bad.err, /left as it is/);
    assert.equal((await read('MK.json')).titles.length, 55);
    assert.match((await run({ TMDB_KEY: 'wrong' })).err, /rejected the key/);
    assert.match((await run({ TMDB_KEY: '' })).err, /TMDB_KEY is missing/);
  } finally { srv.close(); }
});
