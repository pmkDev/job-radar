// Adapter-Tests: Fixture (anonymisiert) → parse → normalisiertes Job-Format.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SOURCES, byId } from '../sources/index.js';
import { parseXml, runSource } from '../core.js';

const fx = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const json = name => JSON.parse(fx(name));
const KEYS = ['c', 't', 'd', 'tm', 'e', 'l', 'w', 'r', 'p', 'u', 'm', 's', 'id'];

function shape(jobs, s) {
  for (const j of jobs) {
    for (const k of KEYS) assert.ok(k in j, `${s}: Feld ${k} fehlt`);
    assert.equal(j.s, s);
    assert.ok(Array.isArray(j.l));
    assert.match(j.p, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(j.u, /^https:\/\//);
    assert.ok(['', 'Remote', 'Hybrid', 'OnSite'].includes(j.w));
    if (s !== 'ashby') assert.ok(j.id.startsWith(s + ':'), j.id);
    assert.doesNotMatch(j.id, /\//, 'IDs ohne Schrägstrich (DB-Dokument-ID)');
  }
}

test('alle Adapter haben die einheitliche Schnittstelle', () => {
  for (const a of SOURCES) {
    assert.ok(a.id && a.label && ['board', 'aggregator'].includes(a.kind), a.id);
    assert.equal(typeof a.requests, 'function');
    assert.equal(typeof a.parse, 'function');
    assert.equal(typeof a.fetchDescription, 'function', `${a.id}: fetchDescription`);
    assert.ok(a.fulltext, `${a.id}: Volltext-Doku`);
  }
});

test('ashby: Altformat der ID, Firmenname, Gehalt, ungelistete raus', () => {
  const jobs = byId.ashby.parse(json('ashby.json'), { company: { slug: 'beispiel' } });
  shape(jobs, 'ashby');
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0], {
    c: 'beispiel', t: 'Engineering Manager, Platform', d: 'Engineering', tm: 'Platform', e: 'FullTime',
    l: ['Berlin', 'Remote, Germany'], w: 'Hybrid', r: true, p: '2026-11-30',
    u: 'https://jobs.ashbyhq.com/beispiel/00000000-0000-0000-0000-000000000001', m: '€90K – €110K',
    s: 'ashby', id: '00000000-0000-0000-0000-000000000001', b: 'beispiel',
  });
  const named = byId.ashby.parse(json('ashby.json'), { company: { slug: 'beispiel', name: 'Beispiel' } });
  assert.equal(named[0].c, 'Beispiel');
});

test('ashby: Requests je Firma', () => {
  const r = byId.ashby.requests({ companies: [{ slug: 'a' }, { slug: 'b' }] });
  assert.equal(r.length, 2);
  assert.equal(r[0].url, 'https://api.ashbyhq.com/posting-api/job-board/a?includeCompensation=true');
});

test('greenhouse: ohne content, mit pay_transparency, Remote-Heuristik', () => {
  const [req] = byId.greenhouse.requests({ companies: [{ slug: 'beispiel' }] });
  assert.match(req.url, /pay_transparency=true/);
  assert.doesNotMatch(req.url, /content=true/);
  const jobs = byId.greenhouse.parse(json('greenhouse.json'), { company: { slug: 'beispiel', name: 'Beispiel' } });
  shape(jobs, 'greenhouse');
  assert.equal(jobs.length, 3);
  assert.deepEqual([jobs[0].id, jobs[0].c, jobs[0].w, jobs[0].r, jobs[0].p, jobs[0].e, jobs[0].m], ['greenhouse:1001', 'Beispiel', 'Remote', true, '2026-11-20', 'Full-time', 'EUR 90K – 120K']);
  assert.deepEqual(jobs[0].l, ['Remote, Germany', 'Remote, Austria']);
  assert.deepEqual([jobs[1].w, jobs[1].r, jobs[1].l], ['Hybrid', false, ['Munich', 'Zurich']]);
  assert.deepEqual([jobs[2].w, jobs[2].r], ['OnSite', false]);
});

test('lever: workplaceType, Millisekunden-Datum, Gehalt, EU-Fallback', () => {
  const [req] = byId.lever.requests({ companies: [{ slug: 'beispiel' }] });
  assert.equal(req.url, 'https://api.lever.co/v0/postings/beispiel?mode=json');
  assert.deepEqual(req.fallbacks, ['https://api.eu.lever.co/v0/postings/beispiel?mode=json']);
  const jobs = byId.lever.parse(json('lever.json'), { company: { slug: 'beispiel' } });
  shape(jobs, 'lever');
  assert.deepEqual([jobs[0].w, jobs[0].r, jobs[0].p, jobs[0].tm, jobs[0].e, jobs[0].m], ['Hybrid', false, '2026-11-30', 'Infrastructure', 'Permanent', 'EUR 80K – 100K']);
  assert.deepEqual(jobs[0].l, ['Berlin', 'Hamburg']);
  assert.deepEqual([jobs[1].w, jobs[1].r], ['Remote', true]);
  assert.equal(jobs[2].w, '');
});

test('workable: telecommuting, versteckte Orte, Firmenname aus Konto', () => {
  const jobs = byId.workable.parse(json('workable.json'), { company: { slug: 'beispiel' } });
  shape(jobs, 'workable');
  assert.deepEqual([jobs[0].id, jobs[0].c, jobs[0].w, jobs[0].r, jobs[0].l], ['workable:AAAA0001', 'Beispiel Labs', 'Remote', true, ['Berlin, Berlin, Germany']]);
  assert.deepEqual([jobs[1].d, jobs[1].w, jobs[1].l], ['Operations', '', ['Paris, France']]);
});

test('smartrecruiters: Länderfilter, Paginierung, case-sensitive ID in URL', () => {
  const reqs = byId.smartrecruiters.requests({ companies: [{ slug: 'BeispielGroup' }] });
  assert.equal(reqs.length, 3);
  assert.match(reqs[0].url, /companies\/BeispielGroup\/postings\?limit=100&offset=0&country=de$/);
  const raw = json('smartrecruiters.json');
  const next = byId.smartrecruiters.next(raw, reqs[0], 1);
  assert.match(next.url, /offset=2&country=de$/);
  assert.equal(byId.smartrecruiters.next(raw, { ...reqs[0], ctx: { ...reqs[0].ctx, maxPages: 1 } }, 1), null);
  const jobs = byId.smartrecruiters.parse(raw, { company: { slug: 'BeispielGroup' } });
  shape(jobs, 'smartrecruiters');
  assert.deepEqual([jobs[0].w, jobs[0].c, jobs[0].u], ['Hybrid', 'Beispiel Gruppe', 'https://jobs.smartrecruiters.com/BeispielGroup/1000000000001']);
  assert.deepEqual([jobs[1].w, jobs[1].r, jobs[1].l], ['Remote', true, ['Wien, at']]);
});

test('personio: XML mit Mini-Parser (Node), Zusatz-Büros, Remote-Heuristik', () => {
  const root = parseXml(fx('personio.xml'), { forceMini: true });
  const jobs = byId.personio.parse(root, { company: { slug: 'beispiel' } });
  shape(jobs, 'personio');
  assert.equal(jobs.length, 2);
  assert.deepEqual(jobs[0], {
    c: 'Beispiel GmbH', t: 'Senior Platform Engineer (m/w/d) & SRE', d: 'Engineering', tm: 'Platform', e: 'permanent, full-time',
    l: ['Munich', 'Berlin', 'Remote'], w: 'Remote', r: true, p: '2026-11-15', u: 'https://beispiel.jobs.personio.de/job/1001',
    m: '', s: 'personio', id: 'personio:1001', b: 'beispiel.jobs.personio.de',
  });
  assert.equal(jobs[1].u, 'https://beispiel.jobs.personio.de/job/1002');
  assert.equal(jobs[1].c, 'beispiel');
});

test('personio: Host-Varianten und .com-Fallback', () => {
  const [a, b] = byId.personio.requests({ companies: [{ slug: 'beispiel' }, { slug: 'x', host: 'x.jobs.personio.com' }] });
  assert.equal(a.url, 'https://beispiel.jobs.personio.de/xml');
  assert.deepEqual(a.fallbacks, ['https://beispiel.jobs.personio.com/xml']);
  assert.deepEqual([b.url, b.fallbacks], ['https://x.jobs.personio.com/xml', []]);
});

test('recruitee: Arbeitsmodell, Zero-Width-Zeichen, Gehalt', () => {
  const jobs = byId.recruitee.parse(json('recruitee.json'), { company: { slug: 'beispiel' } });
  shape(jobs, 'recruitee');
  assert.deepEqual([jobs[0].d, jobs[0].w, jobs[0].l, jobs[0].p], ['Engineering', 'Hybrid', ['Vienna, Austria'], '2026-12-01']);
  assert.deepEqual([jobs[1].w, jobs[1].r, jobs[1].l, jobs[1].m], ['Remote', true, ['Homeoffice'], 'EUR 60K – 73K']);
});

test('arbeitnow: Sekunden-Datum, Homeoffice = remote, DACH-Filter, Paginierung', () => {
  const raw = json('arbeitnow.json');
  const jobs = byId.arbeitnow.parse(raw);
  shape(jobs, 'arbeitnow');
  assert.equal(jobs[0].p, '2026-12-05');
  assert.deepEqual([jobs[1].r, jobs[1].w], [true, 'Remote']);
  assert.deepEqual(jobs.filter(byId.arbeitnow.keep).map(j => j.id), ['arbeitnow:engineering-manager-berlin-1001', 'arbeitnow:devops-engineer-remote-1002', 'arbeitnow:social-media-manager-1004']);
  const [req] = byId.arbeitnow.requests({ pages: 2 });
  assert.match(byId.arbeitnow.next(raw, req, 1).url, /page=2$/);
  assert.equal(byId.arbeitnow.next(raw, req, 2), null);
});

test('ba: Hybrid statt Remote, Länder, Gehalt, Key-Pflicht, Header', () => {
  assert.ok(byId.ba.skip({ key: '' }));
  assert.equal(byId.ba.skip({ key: 'x' }), '');
  const [req] = byId.ba.requests({ terms: ['Engineering Manager'], key: 'test-key' });
  assert.match(req.url, /\/pc\/v6\/jobs\?was=Engineering%20Manager&/);
  assert.doesNotMatch(req.url, /arbeitszeit=ho/);
  assert.equal(req.headers['X-API-Key'], 'test-key');
  const raw = json('ba.json');
  assert.match(byId.ba.next(raw, { ...req, ctx: { ...req.ctx, pages: 2 } }, 1).url, /page=2$/);
  const jobs = byId.ba.parse(raw);
  shape(jobs, 'ba');
  assert.deepEqual(jobs[0], {
    c: 'Beispiel GmbH', t: 'Software Engineer (m/w/d)', d: 'Softwareentwickler/in', tm: '', e: 'Vollzeit, unbefristet',
    l: ['Leipzig, Deutschland'], w: 'Hybrid', r: false, p: '2026-11-30',
    u: 'https://www.arbeitsagentur.de/jobsuche/jobdetail/10000-1000000001-S', m: 'EUR 65K – 70K', s: 'ba', id: 'ba:10000-1000000001-S',
  });
  assert.deepEqual([jobs[1].l, jobs[1].e, jobs[1].m, jobs[1].w], [['Wien, Österreich'], 'Teilzeit', '', '']);
  assert.deepEqual(jobs.filter(byId.ba.keep).length, 2, 'Niederlande fällt raus');
});

test('jobicy: Entities, Geo-Liste, Gehalt, alles remote', () => {
  const reqs = byId.jobicy.requests({});
  assert.deepEqual(reqs.map(r => r.ctx.geo), ['germany', 'austria', 'switzerland', 'europe', 'anywhere']);
  const jobs = byId.jobicy.parse(json('jobicy.json'));
  shape(jobs, 'jobicy');
  assert.deepEqual([jobs[0].t, jobs[0].m, jobs[0].w, jobs[0].r, jobs[0].id], ['Staff Software Engineer & Mentor', 'EUR 150K – 180K', 'Remote', true, 'jobicy:1001']);
  assert.deepEqual(jobs[1].l, ['EMEA', 'LATAM']);
});

test('himalayas: standardmäßig aus, Bearer-Key, applicationLink unverändert, DACH zuerst', () => {
  assert.equal(byId.himalayas.enabledByDefault, false);
  const [req] = byId.himalayas.requests({ terms: ['Staff Engineer'], key: 'test-key' });
  assert.equal(req.headers.Authorization, 'Bearer test-key');
  assert.equal(byId.himalayas.requests({ terms: ['x'], key: '' })[0].headers, undefined);
  const jobs = byId.himalayas.parse(json('himalayas.json'));
  shape(jobs, 'himalayas');
  assert.equal(jobs[0].u, 'https://himalayas.app/companies/beispiel/jobs/staff-engineer?utm_source=api');
  assert.deepEqual(jobs[0].l, ['Germany', 'Austria', 'France']);
  assert.deepEqual([jobs[0].m, jobs[0].p, jobs[0].id], ['EUR 100K – 130K', '2026-12-05', 'himalayas:beispiel_staff-engineer']);
  assert.deepEqual(jobs[1].l, ['Worldwide']);
});

test('runSource: Paginierung, Fehlerstatus, Rollenfilter für Aggregatoren', async () => {
  const pages = { 1: json('arbeitnow.json'), 2: { data: [], links: { next: null } } };
  const transport = async req => ({ status: 200, text: JSON.stringify(pages[req.url.match(/page=(\d+)/)[1]]) });
  const { jobs, status } = await runSource(byId.arbeitnow, { pages: 3 }, transport);
  assert.equal(status.state, 'ok');
  assert.equal(status.requests, 2);
  assert.deepEqual(jobs.map(j => j.t), ['Engineering Manager (m/w/d)', 'DevOps Engineer'], 'Social Media Manager fällt durch den Rollenfilter');
  const fail = await runSource(byId.greenhouse, { companies: [{ slug: 'x' }] }, async () => ({ status: 404, text: 'Not Found' }));
  assert.equal(fail.status.state, 'error');
  assert.equal(fail.status.errors[0].error, 'HTTP 404');
  const skipped = await runSource(byId.ba, { terms: ['x'], key: '' }, async () => { throw new Error('darf nicht laufen'); });
  assert.equal(skipped.status.state, 'skipped');
});

test('runSource: Lever fällt bei 404 auf EU zurück', async () => {
  const seen = [];
  const transport = async req => { seen.push(req.url); return /api\.eu\./.test(req.url) ? { status: 200, text: fx('lever.json') } : { status: 404, text: '{}' }; };
  const { jobs, status } = await runSource(byId.lever, { companies: [{ slug: 'beispiel' }] }, transport);
  assert.equal(status.state, 'ok');
  assert.equal(jobs.length, 3);
  assert.equal(seen.length, 2);
});
