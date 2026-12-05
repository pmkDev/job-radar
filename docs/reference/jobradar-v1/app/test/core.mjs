import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { htmlToText, htmlDecode, day, money, makeJob, dedupe, dedupeKey, parseXml, xmlFind, xmlText, REGIONS, matchesRole, slugCandidates, findCompany, defaultSettings, configFor, runAll, curlTransport, splitCurlHeaders } from '../core.js';
import { SOURCES } from '../sources/index.js';
import { DEFAULT_SLUGS } from '../sources/ashby.js';

test('htmlToText: escaped HTML, Listen, Entities', () => {
  assert.equal(htmlToText('&lt;p&gt;Hallo &amp;amp; Welt&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Eins&lt;/li&gt;&lt;/ul&gt;'), 'Hallo & Welt\n\n• Eins');
  assert.equal(htmlDecode('K&uuml;che &#8211; &#x2F;'), 'Küche – /');
});

test('day: ISO, Millisekunden, Sekunden', () => {
  assert.equal(day('2026-10-19T11:17:24-04:00'), '2026-10-19');
  assert.equal(day(1796072328947), '2026-11-30');
  assert.equal(day(1796488244), '2026-12-05');
  assert.equal(day(''), '');
});

test('money', () => {
  assert.equal(money(65000, 70000, 'EUR'), 'EUR 65K – 70K');
  assert.equal(money(null, null, 'EUR'), '');
  assert.equal(money(30, 45, 'EUR', 'hourly'), 'EUR 30 – 45 / Std.');
});

test('makeJob: Präfix, ID ohne Schrägstrich, Arbeitsmodell', () => {
  const j = makeJob('x', { id: 'a/b c', t: ' A  &amp; B ', w: 'remote', l: ['Berlin', 'Berlin', ''], p: '2026-01-02T00:00:00Z', u: 'https://x' });
  assert.equal(j.id, 'x:a_b_c');
  assert.equal(j.t, 'A & B');
  assert.deepEqual([j.w, j.r, j.l, j.p], ['Remote', true, ['Berlin'], '2026-01-02']);
  assert.equal(makeJob('ashby', { id: 'u1' }, { prefix: false }).id, 'u1');
});

test('dedupe: quellenübergreifend, Boards vor Aggregatoren, innerhalb einer Quelle bleibt alles', () => {
  const agg = makeJob('ba', { id: '1', c: 'Beispiel GmbH', t: 'Engineering Manager (m/w/d)', l: ['München, Deutschland'] });
  const board = makeJob('greenhouse', { id: '2', c: 'Beispiel', t: 'Engineering Manager', l: ['Munich'] });
  const twin = makeJob('greenhouse', { id: '3', c: 'Beispiel', t: 'Engineering Manager', l: ['Munich'] });
  const other = makeJob('ba', { id: '4', c: 'Beispiel GmbH', t: 'Engineering Manager', l: ['Hamburg'] });
  assert.equal(dedupeKey(agg), dedupeKey(board));
  const kind = s => (s === 'ba' ? 'aggregator' : 'board');
  const out = dedupe([agg, board, twin, other, board], kind);
  assert.deepEqual(out.map(j => j.id), ['greenhouse:2', 'greenhouse:3', 'ba:4']);
  const remoteAgg = makeJob('jobicy', { id: '5', c: 'Beispiel', t: 'Engineering Manager', l: ['EMEA'], w: 'Remote' });
  assert.deepEqual(dedupe([remoteAgg, board], s => (s === 'jobicy' ? 'aggregator' : 'board')).map(j => j.id), ['greenhouse:2']);
});

test('parseXml: Mini-Parser entspricht der Struktur (CDATA, Entities, verschachtelt)', () => {
  const root = parseXml('<?xml version="1.0"?><r><a>x &amp; y</a><b><a>inner</a></b><c><![CDATA[<p>z</p>]]></c><d/></r>', { forceMini: true });
  assert.equal(root.tag, 'r');
  assert.equal(xmlText(root, 'a'), 'x & y');
  assert.equal(xmlFind(root, 'a').length, 2);
  assert.equal(xmlText(root, 'c'), '<p>z</p>');
  assert.equal(xmlText(root, 'd'), '');
  const personio = parseXml(readFileSync(new URL('./fixtures/personio.xml', import.meta.url), 'utf8'), { forceMini: true });
  assert.equal(xmlFind(personio, 'position').length, 2);
});

test('Regionen: DACH-Varianten der Aggregatoren, DACH oder remote', () => {
  const r = id => REGIONS.find(x => x.id === id).test;
  assert.ok(r('dach')({ l: ['Wesseling, Rheinland, Deutschland'], t: '' }));
  assert.ok(r('dach')({ l: ['Leoben, Österreich'], t: '' }));
  assert.ok(r('dach')({ l: ['Zürich'], t: '' }));
  assert.ok(!r('dach')({ l: ['Paris, France'], t: 'Processing Engineer' }));
  assert.ok(r('dachremote')({ l: ['EMEA'], t: '', w: 'Remote' }));
  assert.ok(r('dachremote')({ l: [], t: '', r: true }));
  assert.ok(!r('dachremote')({ l: ['New York, NY'], t: '', w: 'Remote' }));
});

test('Rollen-Presets', () => {
  assert.ok(matchesRole('Engineering Manager (m/w/d)'));
  assert.ok(matchesRole('Senior AI Engineer'));
  assert.ok(!matchesRole('Regional Immigration Fulfillment Manager'));
  assert.ok(!matchesRole('Social Media Manager'));
});

test('defaultSettings: verifizierte Firmen je System plus Ashby-Defaults, Himalayas aus', () => {
  // companies.json is omitted from this reference (seed list, see #37); a minimal inline sample instead.
  const companies = [
    { name: 'Anthropic', system: 'greenhouse', slug: 'anthropic', verified: true },
    { name: 'Personio', system: 'personio', slug: 'personio-jobs', verified: false },
    { name: 'Aleph Alpha', system: 'ashby', slug: 'alephalpha', verified: true },
  ];
  const s = defaultSettings(SOURCES, companies);
  assert.equal(s.enabled.himalayas, false);
  assert.equal(s.enabled.ba, true);
  assert.ok(s.companies.greenhouse.some(c => c.slug === 'anthropic' && c.name === 'Anthropic'));
  assert.ok(!s.companies.personio.some(c => c.slug === 'personio-jobs'), 'unverifiziert nicht als Default');
  assert.ok(s.companies.ashby.some(c => c.slug === 'alephalpha'));
  for (const slug of DEFAULT_SLUGS) assert.ok(s.companies.ashby.some(c => c.slug === slug), slug);
  assert.deepEqual(configFor(SOURCES.find(a => a.id === 'ba'), s).key, '');
});

test('runAll: aus/übersprungen, Status je Quelle, Dedupe', async () => {
  const s = defaultSettings(SOURCES, []);
  for (const id in s.enabled) s.enabled[id] = id === 'recruitee' || id === 'ba';
  s.companies.recruitee = [{ slug: 'beispiel' }];
  const transport = async () => ({ status: 200, text: readFileSync(new URL('./fixtures/recruitee.json', import.meta.url), 'utf8') });
  const { sources, jobs } = await runAll(SOURCES, s, transport);
  assert.equal(sources.recruitee.state, 'ok');
  assert.equal(sources.recruitee.count, 2);
  assert.equal(sources.ba.state, 'skipped');
  assert.equal(sources.ashby.state, 'off');
  assert.equal(jobs.length, 2);
});

test('slugCandidates und findCompany', async () => {
  assert.deepEqual(slugCandidates('Trade Republic GmbH'), ['traderepublic', 'trade-republic', 'TradeRepublic']);
  assert.deepEqual(slugCandidates('BoschGroup'), ['BoschGroup', 'boschgroup']);
  const transport = async req => (req.url === 'https://beispiel.recruitee.com/api/offers/'
    ? { status: 200, text: readFileSync(new URL('./fixtures/recruitee.json', import.meta.url), 'utf8') }
    : { status: 404, text: '' });
  const hits = await findCompany('Beispiel', SOURCES, transport);
  assert.deepEqual(hits.map(h => [h.system, h.slug, h.name, h.count]), [['recruitee', 'beispiel', 'Beispiel AG', 2]]);
  const viaUrl = await findCompany('https://beispiel.recruitee.com/o/x', SOURCES, transport);
  assert.equal(viaUrl.length, 1);
});

test('curlTransport: Methode, Header, Body, Status, ETag, Bytes, Proxy-Header-Block', async () => {
  let args;
  const out = 'HTTP/1.1 200 Connection established\r\n\r\nHTTP/2 201\r\netag: W/"v1"\r\nlast-modified: Sat, 05 Dec 2026 18:00:00 GMT\r\n\r\n{"ok":"ä"}\n@@JOBRADAR_HTTP_STATUS@@201 345';
  const bytes = new TextEncoder().encode(out);
  const fake = { childProcess: { spawn: (cmd, a) => {
    args = a;
    const h = {};
    const cp = { stdout: { on: (e, f) => (h.out = f) }, stderr: { on: () => {} }, on: (e, f) => (h[e] = f) };
    // UTF-8-Zeichen bewusst über zwei Chunks verteilt
    const cut = out.indexOf('ä') + 1;
    setTimeout(() => { h.out(bytes.slice(0, cut)); h.out(bytes.slice(cut)); h.close(0); });
    return cp;
  } } };
  const t = curlTransport(fake);
  assert.equal(t.conditional, true);
  const res = await t({ url: 'https://x.test/a', method: 'POST', headers: { 'X-API-Key': 'k' }, body: '{"a":1}' });
  assert.deepEqual(res, { status: 201, text: '{"ok":"ä"}', headers: { etag: 'W/"v1"', lastModified: 'Sat, 05 Dec 2026 18:00:00 GMT' }, bytes: 345, url: 'https://x.test/a' });
  assert.ok(args.includes('--compressed') && args.includes('-D') && args.includes('POST') && args.includes('X-API-Key: k') && args.includes('{"a":1}') && args.at(-1) === 'https://x.test/a');
});

test('splitCurlHeaders: Redirect-Ketten, Body ohne Header', () => {
  const r = splitCurlHeaders('HTTP/1.1 302 Found\r\nlocation: x\r\n\r\nHTTP/1.1 200 OK\r\nETag: "a"\r\n\r\nBODY');
  assert.deepEqual([r.headers.etag, r.body], ['"a"', 'BODY']);
  assert.deepEqual(splitCurlHeaders('plain').body, 'plain');
});
