// Cache-Logik mit gemocktem Transport: TTL-Treffer, 304, 200, force, nur Cache, alter Stand bei Fehler,
// Paginierung aus dem Cache, Fallback ohne Speicher, Description-Cache, Dateicache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { byId } from '../sources/index.js';
import { runSource, runAll, loadPage, memoryStore, safeStore, cacheKey, getDescription, ttlFor, defaultSettings } from '../core.js';
import { SOURCES } from '../sources/index.js';
import { fileStore } from '../cache-node.mjs';

const fx = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const H = 3600e3;

/** Transport-Mock: zählt Aufrufe, merkt sich Header, Antwort per Funktion. */
function mock(answer) {
  const calls = [];
  const t = async req => { calls.push(req); return answer(req, calls.length); };
  t.conditional = true;
  t.calls = calls;
  return t;
}
const ok = (text, etag = 'W/"v1"', lastModified = '') => ({ status: 200, text, headers: { etag, lastModified }, bytes: 100 });
const gh = byId.greenhouse;
const cfg = { companies: [{ slug: 'beispiel', name: 'Beispiel' }] };

test('200-Pfad: lädt, parst und speichert das normalisierte Ergebnis samt ETag', async () => {
  const store = memoryStore(), t = mock(() => ok(fx('greenhouse.json')));
  const { jobs, status } = await runSource(gh, cfg, t, { cache: safeStore(store), ttlMs: 6 * H, now: () => 1000 });
  assert.equal(jobs.length, 3);
  assert.deepEqual([status.requests, status.cache.net, status.cache.bytes], [1, 1, 100]);
  const [req] = gh.requests(cfg);
  const e = await store.get(cacheKey(req));
  assert.equal(e.etag, 'W/"v1"');
  assert.equal(e.fetchedAt, 1000);
  assert.equal(e.jobs[0].id, 'greenhouse:1001', 'Job[] statt Rohantwort');
  assert.ok(!('text' in e));
});

test('TTL-Treffer: kein Request, solange der Eintrag jünger als die TTL ist', async () => {
  const store = safeStore(memoryStore()), t = mock(() => ok(fx('greenhouse.json')));
  await runSource(gh, cfg, t, { cache: store, ttlMs: 6 * H, now: () => 0 });
  const r = await runSource(gh, cfg, t, { cache: store, ttlMs: 6 * H, now: () => 5 * H });
  assert.equal(t.calls.length, 1);
  assert.deepEqual([r.status.requests, r.status.cache.hit, r.status.cache.oldest, r.jobs.length], [0, 1, 0, 3]);
});

test('304-Pfad: Conditional Request nach Ablauf, Eintrag weiterverwenden, fetchedAt erneuern', async () => {
  const store = memoryStore();
  const t = mock((req, n) => (n === 1 ? ok(fx('greenhouse.json'), 'W/"v1"', 'Sat, 05 Dec 2026 18:00:00 GMT') : { status: 304, text: '', headers: {}, bytes: 0 }));
  await runSource(gh, cfg, t, { cache: safeStore(store), ttlMs: 6 * H, now: () => 0 });
  const r = await runSource(gh, cfg, t, { cache: safeStore(store), ttlMs: 6 * H, now: () => 7 * H });
  assert.equal(t.calls[1].headers['If-None-Match'], 'W/"v1"');
  assert.equal(t.calls[1].headers['If-Modified-Since'], 'Sat, 05 Dec 2026 18:00:00 GMT');
  assert.equal(t.calls[1].headers['Cache-Control'], 'max-age=0');
  assert.deepEqual([r.status.cache.notModified, r.status.requests, r.jobs.length], [1, 1, 3]);
  assert.equal((await store.get(cacheKey(gh.requests(cfg)[0]))).fetchedAt, 7 * H);
});

test('200 nach Ablauf: neue Daten ersetzen den Eintrag', async () => {
  const store = safeStore(memoryStore());
  const one = JSON.stringify({ jobs: JSON.parse(fx('greenhouse.json')).jobs.slice(0, 1) });
  const t = mock((req, n) => (n === 1 ? ok(fx('greenhouse.json')) : ok(one, 'W/"v2"')));
  await runSource(gh, cfg, t, { cache: store, ttlMs: H, now: () => 0 });
  const r = await runSource(gh, cfg, t, { cache: store, ttlMs: H, now: () => 2 * H });
  assert.deepEqual([r.status.cache.net, r.jobs.length], [1, 1]);
  const r3 = await runSource(gh, cfg, t, { cache: store, ttlMs: H, now: () => 2 * H + 1 });
  assert.deepEqual([r3.status.cache.hit, r3.jobs.length, t.calls.length], [1, 1, 2]);
});

test('ohne Validatoren: normal neu laden, keine If-*-Header', async () => {
  const store = safeStore(memoryStore()), t = mock(() => ok(fx('recruitee.json'), '', ''));
  const c = { companies: [{ slug: 'beispiel' }] };
  await runSource(byId.recruitee, c, t, { cache: store, ttlMs: H, now: () => 0 });
  await runSource(byId.recruitee, c, t, { cache: store, ttlMs: H, now: () => 2 * H });
  assert.equal(t.calls.length, 2);
  assert.ok(!('If-None-Match' in (t.calls[1].headers || {})) && !('If-Modified-Since' in (t.calls[1].headers || {})));
});

test('force: TTL ignorieren, aber revalidieren', async () => {
  const store = safeStore(memoryStore());
  const t = mock((req, n) => (n === 1 ? ok(fx('greenhouse.json')) : { status: 304, text: '', headers: {}, bytes: 0 }));
  await runSource(gh, cfg, t, { cache: store, ttlMs: 6 * H, now: () => 0 });
  const r = await runSource(gh, cfg, t, { cache: store, ttlMs: 6 * H, now: () => 1, mode: 'force' });
  assert.deepEqual([t.calls.length, r.status.cache.notModified], [2, 1]);
});

test('Browser-Transport ohne Conditional: keine If-*-Header, Antwort 200 wird neu geparst', async () => {
  const store = safeStore(memoryStore()), t = mock(() => ok(fx('greenhouse.json')));
  t.conditional = false;
  await runSource(gh, cfg, t, { cache: store, ttlMs: H, now: () => 0 });
  await runSource(gh, cfg, t, { cache: store, ttlMs: H, now: () => 2 * H });
  assert.equal(t.calls[1].headers?.['If-None-Match'], undefined);
});

test('mode cached: nur Cache, kein Netz; fehlende Einträge als Fehler', async () => {
  const store = safeStore(memoryStore()), t = mock(() => ok(fx('greenhouse.json')));
  const miss = await runSource(gh, cfg, t, { cache: store, mode: 'cached' });
  assert.deepEqual([t.calls.length, miss.status.state, miss.status.errors[0].error], [0, 'error', 'nicht im Cache']);
  await runSource(gh, cfg, t, { cache: store, now: () => 0 });
  const hit = await runSource(gh, cfg, t, { cache: store, mode: 'cached', now: () => 99 * H });
  assert.deepEqual([t.calls.length, hit.jobs.length], [1, 3]);
});

test('Fehler beim Revalidieren: alter Stand aus dem Cache statt leerer Quelle', async () => {
  const store = safeStore(memoryStore());
  const t = mock((req, n) => (n === 1 ? ok(fx('greenhouse.json')) : { status: 429, text: '', headers: {} }));
  await runSource(gh, cfg, t, { cache: store, ttlMs: H, now: () => 0 });
  const r = await runSource(gh, cfg, t, { cache: store, ttlMs: H, now: () => 2 * H });
  assert.deepEqual([r.jobs.length, r.status.state, r.status.cache.stale], [3, 'partial', 1]);
  assert.match(r.status.errors[0].error, /429.*alter Stand/);
});

test('Paginierung: Folgeseiten kommen auch aus dem Cache, Header (Keys) werden nicht gespeichert', async () => {
  const store = memoryStore();
  const page2 = JSON.stringify({ maxErgebnisse: 250, ergebnisliste: JSON.parse(fx('ba.json')).ergebnisliste.slice(0, 1).map(j => ({ ...j, referenznummer: '10000-1000000009-S' })) });
  const t = mock(req => ok(/page=2/.test(req.url) ? page2 : fx('ba.json'), ''));
  const c = { terms: ['Engineering Manager'], key: 'test-key', pages: 2, roleFilter: false };
  const a = await runSource(byId.ba, c, t, { cache: safeStore(store), ttlMs: H, now: () => 0 });
  const b = await runSource(byId.ba, c, t, { cache: safeStore(store), ttlMs: H, now: () => 1 });
  assert.equal(t.calls.length, 2);
  assert.deepEqual([b.status.cache.hit, b.status.raw], [2, a.status.raw]);
  const all = JSON.stringify([...(await Promise.all([store.get(cacheKey(byId.ba.requests(c)[0]))]))]);
  assert.doesNotMatch(all, /test-key/, 'kein Key im Cache');
});

test('Fallback ohne Speicher: defekter Store schaltet den Cache ab, Abfrage läuft weiter', async () => {
  const broken = { get: async () => { throw new Error('QuotaExceeded'); }, put: async () => { throw new Error('x'); }, clear: async () => { throw new Error('x'); } };
  const store = safeStore(broken), t = mock(() => ok(fx('greenhouse.json')));
  const r = await runSource(gh, cfg, t, { cache: store, ttlMs: H });
  assert.deepEqual([r.jobs.length, r.status.state, store.ok], [3, 'ok', false]);
  const none = await runSource(gh, cfg, t, { cache: safeStore(null) });
  assert.equal(none.jobs.length, 3);
  const noCache = await runSource(gh, cfg, t, {});
  assert.equal(noCache.jobs.length, 3);
});

test('loadPage: Lever-Eintrag merkt sich die EU-URL und fragt sie zuerst', async () => {
  const store = safeStore(memoryStore());
  const t = mock(req => (/api\.eu\./.test(req.url) ? ok(fx('lever.json')) : { status: 404, text: '', headers: {} }));
  const [req] = byId.lever.requests({ companies: [{ slug: 'beispiel' }] });
  await loadPage(byId.lever, req, 1, t, { cache: store, ttlMs: H, now: () => 0 });
  await loadPage(byId.lever, req, 1, t, { cache: store, ttlMs: H, now: () => 2 * H });
  assert.deepEqual(t.calls.map(c => /api\.eu\./.test(c.url)), [false, true, true]);
});

test('TTL je Quelle: Defaults 6 h/2 h, überschreibbar', () => {
  const s = defaultSettings(SOURCES, []);
  assert.deepEqual([s.ttl.greenhouse, s.ttl.arbeitnow], [6, 2]);
  assert.equal(ttlFor(gh, s), 6 * H);
  assert.equal(ttlFor(byId.jobicy, { ttl: { jobicy: 0.5 } }), 0.5 * H);
});

test('runAll reicht Cache und TTL je Quelle durch', async () => {
  const s = defaultSettings(SOURCES, []);
  for (const id in s.enabled) s.enabled[id] = id === 'recruitee';
  s.companies.recruitee = [{ slug: 'beispiel' }];
  s.ttl.recruitee = 1;
  const store = safeStore(memoryStore()), t = mock(() => ok(fx('recruitee.json'), ''));
  await runAll(SOURCES, s, t, { cache: store, now: () => 0 });
  const { sources } = await runAll(SOURCES, s, t, { cache: store, now: () => 0.5 * H });
  assert.equal(sources.recruitee.cache.hit, 1);
  await runAll(SOURCES, s, t, { cache: store, now: () => 2 * H });
  assert.equal(t.calls.length, 2);
});

test('Description-Cache: lange TTL, invalidiert bei geändertem Änderungsstempel', async () => {
  const store = safeStore(memoryStore());
  let n = 0;
  const adapter = { fetchDescription: async () => `Text ${++n}` };
  const job = { id: 'greenhouse:1001', v: '2026-12-01T10:00:00-04:00' };
  assert.equal(await getDescription(job, adapter, null, {}, store, { now: () => 0 }), 'Text 1');
  assert.equal(await getDescription(job, adapter, null, {}, store, { now: () => 20 * 24 * H }), 'Text 1');
  assert.equal(await getDescription({ ...job, v: '2026-12-04T10:00:00-04:00' }, adapter, null, {}, store, { now: () => 20 * 24 * H }), 'Text 2');
  assert.equal(await getDescription({ ...job, v: '2026-12-04T10:00:00-04:00' }, adapter, null, {}, store, { now: () => 60 * 24 * H }), 'Text 3', 'TTL abgelaufen');
  assert.equal(await getDescription(job, adapter, null, {}, null), 'Text 4', 'ohne Cache');
});

test('fileStore (Node): get/put/clear', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jobradar-'));
  try {
    const s = fileStore(join(dir, '.cache'));
    assert.equal(await s.get('a'), undefined);
    await s.put('req:GET https://x.test/a', { fetchedAt: 1, jobs: [{ id: 'x:1' }] });
    assert.deepEqual(await s.get('req:GET https://x.test/a'), { fetchedAt: 1, jobs: [{ id: 'x:1' }] });
    await s.clear();
    assert.equal(await s.get('req:GET https://x.test/a'), undefined);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
