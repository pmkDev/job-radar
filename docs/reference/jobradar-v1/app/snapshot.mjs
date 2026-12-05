#!/usr/bin/env node
// Snapshot aller Quellen → jobs.json ({fetched, fetchedAt, sources, jobs}). Node >= 22, keine Abhängigkeiten.
// Nutzt dieselben Adapter wie die HTML-Seite.
//
// Umgebungsvariablen (alle optional, Keys nie in Dateien ablegen):
//   BA_API_KEY          X-API-Key der Bundesagentur (Wert: github.com/bundesAPI/jobsuche-api). Ohne Key wird die BA übersprungen.
//   HIMALAYAS_API_KEY   Himalayas-Key. Mit Key ist Himalayas aktiv.
//   HIMALAYAS=1         Himalayas auch ohne Key aktivieren (Rate-Limit beachten).
//   SOURCES=a,b         Nur diese Quellen (IDs wie in sources/index.js).
//   ARBEITNOW_PAGES=10  Seitenzahl Arbeitnow (300 Stellen je Seite).
//   OUT=jobs.json       Zieldatei.
//   CACHE=0             Dateicache (app/.cache/) abschalten. CACHE_DIR=… anderer Ort.
//   FORCE=1             TTL ignorieren, aber per ETag/Last-Modified revalidieren ("Alles neu laden").
//   CLEAR_CACHE=1       Cache vorher löschen.
//   TTL_<ID>=Stunden    TTL je Quelle, z. B. TTL_GREENHOUSE=12 (Default: Boards 6 h, Aggregatoren 2 h).
// Hinter einem HTTPS-Proxy (HTTPS_PROXY) startet sich das Skript mit NODE_USE_ENV_PROXY=1 neu, damit fetch den Proxy nutzt.
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SOURCES } from './sources/index.js';
import { fetchTransport, runAll, defaultSettings, safeStore } from './core.js';
import { fileStore } from './cache-node.mjs';

const env = process.env;
if ((env.HTTPS_PROXY || env.https_proxy) && !env.NODE_USE_ENV_PROXY) {
  const r = spawnSync(process.execPath, ['--disable-warning=UNDICI-EHPA', ...process.execArgv, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...env, NODE_USE_ENV_PROXY: '1' } });
  process.exit(r.status ?? 1);
}

const here = p => fileURLToPath(new URL(p, import.meta.url));
// companies.json is optional (omitted from the repo reference, see #37): without it the company lists start empty.
const companies = await readFile(here('./companies.json'), 'utf8').then(JSON.parse, e => { if (e.code === 'ENOENT') return []; throw e; });
const settings = defaultSettings(SOURCES, companies);
settings.keys.ba = env.BA_API_KEY || '';
settings.keys.himalayas = env.HIMALAYAS_API_KEY || '';
settings.enabled.himalayas = !!(env.HIMALAYAS_API_KEY || env.HIMALAYAS === '1');
if (env.ARBEITNOW_PAGES) settings.arbeitnowPages = Number(env.ARBEITNOW_PAGES);
for (const id in settings.ttl) if (env['TTL_' + id.toUpperCase()]) settings.ttl[id] = Number(env['TTL_' + id.toUpperCase()]);
if (env.SOURCES) { const only = new Set(env.SOURCES.split(',').map(s => s.trim())); for (const id in settings.enabled) settings.enabled[id] &&= only.has(id); }

const store = env.CACHE === '0' ? null : fileStore(env.CACHE_DIR || here('./.cache'));
if (store && env.CLEAR_CACHE === '1') await store.clear();
const t0 = Date.now();
const { sources, jobs } = await runAll(SOURCES, settings, fetchTransport({ timeoutMs: 90000, conditional: true }), {
  limit: 8, cache: store && safeStore(store), mode: env.FORCE === '1' ? 'force' : 'stale',
  onProgress: st => { if (process.stderr.isTTY) process.stderr.write(`\r${st.label.padEnd(16)} ${st.requests} Aufrufe …   `); },
});
const now = new Date();
const fetched = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const out = env.OUT || here('./jobs.json');
await writeFile(out, JSON.stringify({ fetched, fetchedAt: now.toISOString(), sources, jobs }));

if (process.stderr.isTTY) process.stderr.write('\r' + ' '.repeat(50) + '\r');
const kb = n => (n / 1024).toFixed(0).padStart(7);
console.log(`Quelle            Status    Aufrufe  Cache  304  neu   KB übertr.   roh  behalten  nach Dedupe  Fehler`);
for (const s of SOURCES.map(a => sources[a.id])) {
  const c = s.cache || {};
  console.log(`${s.label.padEnd(17)} ${s.state.padEnd(9)} ${String(s.requests).padStart(7)} ${String(c.hit ?? 0).padStart(6)} ${String(c.notModified ?? 0).padStart(4)} ${String(c.net ?? 0).padStart(4)} ${c.bytesKnown ? kb(c.bytes) : '      ?'}     ${String(s.raw ?? 0).padStart(5)} ${String(s.count).padStart(9)} ${String(s.kept ?? 0).padStart(12)}  ${s.note || s.errors.slice(0, 3).map(e => `${e.target}: ${e.error}`).join('; ')}${s.errors.length > 3 ? ` (+${s.errors.length - 3})` : ''}`);
}
console.log(`\n${jobs.length} Stellen nach Dedupe, ${new Set(jobs.map(j => j.c)).size} Firmen, ${((Date.now() - t0) / 1000).toFixed(0)} s → ${out}`);
