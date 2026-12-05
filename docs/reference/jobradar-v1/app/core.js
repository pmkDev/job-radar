// Jobradar Kern: normalisiertes Job-Format, Regionen/Rollen, Dedupe, Transport, Runner.
// Läuft unverändert im Browser (ES-Modul) und in Node >= 22. Keine Abhängigkeiten.
//
// Job (kompakt, so landet es in jobs.json und im UI):
//   id  eindeutige ID: Ashby = letztes URL-Segment (Altformat, Markierungen bleiben gültig),
//       alle anderen "<s>:<native id>"
//   s   Quelle (Adapter-ID)        c  Firma          t  Titel
//   d   Bereich                    tm Team           e  Anstellungsart
//   l   Orte (Array)               w  Remote|Hybrid|OnSite|''
//   r   remote (bool)              p  Datum YYYY-MM-DD
//   u   Link zur Originalstelle (unverändert, "Bewerben")
//   m   Gehaltstext                b  Board-Slug/Host (nur Boards, für fetchDescription)
//   v   Änderungsstempel der Stelle, falls die Quelle einen liefert (invalidiert den Description-Cache)

// ---------- Text-Helfer ----------

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', euro: '€', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•' };

/** HTML-Entities auflösen (&amp; &#39; &#x2F; &auml; …). */
export function htmlDecode(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENT[e] ?? ENT[e.toLowerCase()] ?? m;
  });
}

/** Whitespace normalisieren, Zero-Width-Zeichen entfernen. */
export function clean(s) {
  return String(s ?? '').replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim();
}

/** HTML (auch escaped wie bei Greenhouse) in Plain Text mit Absätzen umwandeln. */
export function htmlToText(html) {
  let s = String(html ?? '');
  if (/&lt;\/?[a-z]/i.test(s)) s = htmlDecode(s); // escaped HTML (Greenhouse content)
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|tr|section)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return htmlDecode(s).replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Datum aus ISO-String, Millisekunden oder Sekunden → YYYY-MM-DD. */
export function day(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number' || /^\d{9,13}$/.test(String(v))) {
    let n = Number(v);
    if (n < 1e11) n *= 1000; // Unix-Sekunden
    const d = new Date(n);
    return isNaN(d) ? '' : d.toISOString().slice(0, 10);
  }
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

const PERIOD = { year: '', yearly: '', annual: '', annually: '', 'per-year-salary': '', jahresgehalt: '', month: ' / Monat', monthly: ' / Monat', 'per-month-salary': ' / Monat', hour: ' / Std.', hourly: ' / Std.', 'per-hour-wage': ' / Std.', day: ' / Tag', daily: ' / Tag', 'per-day-wage': ' / Tag', week: ' / Woche', weekly: ' / Woche' };
const k = n => n >= 1000 ? (Math.round(n / 100) / 10).toString().replace(/\.0$/, '') + 'K' : String(Math.round(n));

/** Gehaltsspanne als kurzer Text, z. B. "EUR 65K – 70K". Leer, wenn nichts da ist. */
export function money(min, max, currency = '', period = '') {
  const a = Number(min) || 0, b = Number(max) || 0;
  if (!a && !b) return '';
  const range = a && b && a !== b ? `${k(a)} – ${k(b)}` : k(a || b);
  const p = PERIOD[String(period || '').toLowerCase()] ?? '';
  return clean(`${currency || ''} ${range}${p}`);
}

const uniq = a => [...new Set(a)];
const ID_RE = /[^\w.:-]+/g;

/**
 * Normalisierte Stelle bauen. Alle Adapter gehen hierüber, damit das Format überall gleich ist.
 * prefix=false nur für Ashby (Altformat der IDs).
 */
export function makeJob(s, f, { prefix = true } = {}) {
  const raw = String(f.id ?? '').replace(ID_RE, '_');
  const w = ({ remote: 'Remote', hybrid: 'Hybrid', onsite: 'OnSite', 'on-site': 'OnSite', on_site: 'OnSite' })[String(f.w || '').toLowerCase()] || '';
  const j = {
    c: clean(htmlDecode(f.c)), t: clean(htmlDecode(f.t)), d: clean(htmlDecode(f.d)), tm: clean(htmlDecode(f.tm)), e: clean(f.e),
    l: uniq((Array.isArray(f.l) ? f.l : [f.l]).map(x => clean(htmlDecode(x))).filter(Boolean)),
    w, r: f.r == null ? w === 'Remote' : !!f.r, p: day(f.p), u: String(f.u || ''), m: clean(f.m),
    s, id: prefix ? `${s}:${raw}` : raw,
  };
  if (f.b) j.b = String(f.b);
  if (f.v) j.v = String(f.v); // Änderungsstempel der Quelle (Description-Cache)
  return j;
}

/** Native ID ohne Quellenpräfix. */
export const nativeId = j => String(j.id || '').replace(/^[a-z]+:/, '');

// ---------- Regionen und Rollen (UI und Aggregator-Filter) ----------

const DE = 'germany|deutschland|berlin|munich|münchen|muenchen|hamburg|frankfurt|cologne|köln|koeln|stuttgart|düsseldorf|duesseldorf|dusseldorf|leipzig|dresden|nürnberg|nuremberg|hannover|hanover|bremen|dortmund|\\bessen\\b|\\bbonn\\b|mannheim|karlsruhe|heidelberg|freiburg|augsburg|münster|aachen|potsdam|mainz|wiesbaden|darmstadt|regensburg|\\bulm\\b|\\bkiel\\b|lübeck|rostock|erlangen|ingolstadt|wolfsburg|braunschweig|\\bjena\\b|bochum|duisburg|bielefeld|walldorf|baden-württemberg|bayern|bavaria|nordrhein|\\bnrw\\b|hessen|niedersachsen|sachsen|thüringen|brandenburg|schleswig-holstein|rheinland|saarland|mecklenburg';
const AT = 'austria|österreich|oesterreich|vienna|wien|\\bgraz\\b|\\blinz\\b|salzburg|innsbruck|klagenfurt';
const CH = 'switzerland|schweiz|suisse|svizzera|zurich|zürich|geneva|genf|genève|basel|\\bbern\\b|lausanne|lucerne|luzern|\\bzug\\b|st\\.? ?gallen|winterthur|lugano|liechtenstein';
export const DACH_SRC = `${DE}|${AT}|${CH}|\\bdach\\b`;
const EU_SRC = DACH_SRC + '|europe|european union|\\beu\\b|emea|cet|united kingdom|\\buk\\b|england|london|ireland|dublin|france|paris|spain|madrid|barcelona|portugal|lisbon|netherlands|nederland|amsterdam|belgium|brussels|italy|milan|rome|poland|warsaw|krakow|sweden|stockholm|denmark|copenhagen|norway|oslo|finland|helsinki|czech|prague|estonia|tallinn|latvia|riga|lithuania|vilnius|romania|bucharest|bulgaria|sofia|greece|athens|hungary|budapest|croatia|zagreb|serbia|belgrade|slovakia|slovenia|bosnia|albania|kosovo|montenegro|moldova|luxembourg';
const US_SRC = 'united states|\\busa?\\b|new york|san francisco|seattle|austin|boston|chicago|los angeles|denver|washington|atlanta|miami|sunnyvale|foster city|palo alto|mountain view|\\b(ca|ny|wa|tx|ma|il|ga|fl|co)\\b';
export const DACH_RE = new RegExp(DACH_SRC, 'i');
export const EU_RE = new RegExp(EU_SRC, 'i');
export const US_RE = new RegExp(US_SRC, 'i');
export const GLOBAL_RE = /global|worldwide|anywhere|weltweit/i;
export const DE_RE = new RegExp(DE, 'i');

export const workOf = j => j.w || (j.r ? 'Remote' : '');
const where = j => (j.l || []).join(' | ') + ' | ' + (j.t || '');

/** Regionen für den Filter. test(job) → bool. */
export const REGIONS = [
  { id: '', label: 'Alle Regionen', test: null },
  { id: 'dachremote', label: 'DACH oder remote (EU/weltweit)', test: j => DACH_RE.test(where(j)) || (workOf(j) === 'Remote' && (!j.l?.length || EU_RE.test(where(j)) || GLOBAL_RE.test(where(j)))) },
  { id: 'dach', label: 'DACH', test: j => DACH_RE.test(where(j)) },
  { id: 'eu', label: 'Europa', test: j => EU_RE.test(where(j)) },
  { id: 'de', label: 'Deutschland', test: j => DE_RE.test(where(j)) },
  { id: 'us', label: 'USA', test: j => US_RE.test(where(j)) },
  { id: 'global', label: 'Remote weltweit', test: j => GLOBAL_RE.test(where(j)) },
];

/** Rollen-Presets: [Label, Matcher mit test(titel)]. Index 0 = alle. */
export const ROLES = [
  ['Alle', null],
  ['Engineering Manager', /engineering manager|manager,? (software |platform |product )?engineering|head of (software |platform )?engineering|director,? (of )?(software )?engineering|vp,? (of )?engineering|engineering lead|leiter(in)? (der )?(software)?entwicklung|teamleit\w* (software)?entwicklung/i],
  ['Applied AI & Agents', /applied ai|ai engineer|\bai\b.*engineer|\bki\b.*(engineer|entwickler)|\bagents?\b|agentic|\bllms?\b|genai|generative ai|machine learning engineer|ml engineer/i],
  ['Forward Deployed', /forward[- ]deployed|solutions? architect|deployment strategist/i],
  ['Software Architect', /architect|architekt/i],
  ['Cloud & Plattform', { test: t => /\bcloud\b|platform|plattform|infrastructure|\binfra\b|devops|\bsre\b|site reliability|kubernetes|reliability engineer/i.test(t) && !/product manager|marketing|sales|account (executive|manager)|partner|recruit|designer|counsel|customer success|vertrieb/i.test(t) }],
  ['Staff & Principal', /\b(staff|principal)\b.*engineer/i],
];
export const matchesRole = t => ROLES.some(([, re]) => re && re.test(t));

/** Suchbegriffe für Aggregatoren mit Suchparameter (BA, Himalayas), passend zu den Rollen-Presets. */
export const SEARCH_TERMS = ['Engineering Manager', 'Head of Engineering', 'AI Engineer', 'Machine Learning Engineer', 'Forward Deployed Engineer', 'Solutions Architect', 'Software Architect', 'Platform Engineer', 'Cloud Engineer', 'DevOps Engineer', 'Staff Engineer', 'Principal Engineer'];

// ---------- Dedupe ----------

const GENDER = /\(\s*(?:[mwfdx*]\s*\/\s*)+[mwfdx*]\s*\)|\(\s*(?:all genders?|alle geschlechter|gn\*?|[mwfd])\s*\)|\b[mwf]\s*\/\s*[mwf]\s*\/\s*[dx*](?=\s|$)/gi;
const ALIAS = { münchen: 'munich', muenchen: 'munich', köln: 'cologne', koeln: 'cologne', wien: 'vienna', zürich: 'zurich', genf: 'geneva', nürnberg: 'nuremberg', hannover: 'hanover', düsseldorf: 'dusseldorf', duesseldorf: 'dusseldorf' };
const fold = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const LEGAL = /\b(gmbh|ag|se|kg|co|inc|ltd|llc|plc|bv|sa|sas|sarl|oy|ab|as|aps|group|holding|gmbh & co\.? kg)\b\.?/g;

export function normCompany(c) { return fold(c).replace(/&/g, ' ').replace(LEGAL, ' ').replace(/[^a-z0-9]+/g, ''); }
export function normTitle(t) { return fold(String(t || '').replace(GENDER, ' ')).replace(/[^a-z0-9]+/g, ' ').trim(); }
export function normPlace(l) {
  const first = String((Array.isArray(l) ? l[0] : l) || '').split(/[,;|/(]| - /)[0].trim().toLowerCase();
  return fold(ALIAS[first] || first).replace(/[^a-z0-9]+/g, '');
}
export const dedupeKey = j => `${normCompany(j.c)}|${normTitle(j.t)}|${normPlace(j.l)}`;

/**
 * Doppelte Stellen QUELLENÜBERGREIFEND entfernen (Firma + Titel + erster Ort, normalisiert).
 * Boards haben Vorrang vor Aggregatoren; sonst gewinnt die zuerst gesehene Quelle.
 * Innerhalb einer Quelle bleibt alles erhalten (gleichnamige Stellen am selben Ort sind dort oft echte
 * Einzelstellen, und Markierungen hängen an ihrer ID). Gleiche IDs fallen immer weg.
 * Sonderfall: Remote-Stelle eines Aggregators + Board-Stelle mit gleicher Firma und gleichem Titel → Dublette.
 * kindOf(s) → 'board' | 'aggregator'
 */
export function dedupe(jobs, kindOf = () => 'board') {
  const rank = j => (kindOf(j.s) === 'board' ? 0 : 1);
  const ordered = jobs.map((j, i) => [j, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]);
  const owner = new Map(), boardCT = new Set(), ids = new Set(), out = [];
  for (const [j] of ordered) {
    const key = dedupeKey(j), ct = `${normCompany(j.c)}|${normTitle(j.t)}`;
    if (ids.has(j.id) || (owner.has(key) && owner.get(key) !== j.s)) continue;
    // Remote-Stellen der Aggregatoren nennen Regionen statt Städte (EMEA, Anywhere): dort zählt der Ort nicht.
    if (rank(j) === 1 && j.r && boardCT.has(ct)) continue;
    if (!owner.has(key)) owner.set(key, j.s);
    if (rank(j) === 0) boardCT.add(ct);
    ids.add(j.id); out.push(j);
  }
  return out;
}

// ---------- XML (Personio) ----------
// Einheitlicher Baum {tag, children, text}. Browser: DOMParser, Node: kleiner eigener Parser.

function xmlTreeFromDom(el) {
  const node = { tag: el.nodeName, children: [], text: '' };
  for (const c of el.childNodes) {
    if (c.nodeType === 1) node.children.push(xmlTreeFromDom(c));
  }
  node.text = el.textContent || '';
  return node;
}

function xmlTreeMini(src) {
  const root = { tag: '#root', children: [], text: '' }, stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)(?:\s[^>]*?)?(\/?)>|([^<]+)/g;
  let m;
  const addText = t => { for (const n of stack) n.text += t; };
  while ((m = re.exec(src))) {
    if (m[1] != null) addText(m[1]);
    else if (m[2]) { while (stack.length > 1 && stack.pop().tag !== m[2]); }
    else if (m[3]) {
      const node = { tag: m[3], children: [], text: '' };
      stack[stack.length - 1].children.push(node);
      if (!m[4]) stack.push(node);
    } else if (m[5] != null) addText(htmlDecode(m[5]));
  }
  return root.children[0] || root;
}

/** XML parsen → Wurzelknoten. Nutzt DOMParser, falls vorhanden. */
export function parseXml(text, { forceMini = false } = {}) {
  if (!forceMini && typeof globalThis.DOMParser === 'function') {
    const doc = new globalThis.DOMParser().parseFromString(String(text), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('XML nicht lesbar');
    return xmlTreeFromDom(doc.documentElement);
  }
  return xmlTreeMini(String(text));
}
export const xmlChild = (n, tag) => n?.children.find(c => c.tag === tag) || null;
export const xmlChildren = (n, tag) => n?.children.filter(c => c.tag === tag) || [];
export const xmlText = (n, tag) => clean(xmlChild(n, tag)?.text ?? '');
export function xmlFind(n, tag, out = []) { for (const c of n?.children || []) { if (c.tag === tag) out.push(c); else xmlFind(c, tag, out); } return out; }

// ---------- Transport ----------
// Ein Transport ist async (req) → {status, text, headers: {etag, lastModified}, bytes, url}.
// req = {url, method?, headers?, body?}. Er wirft nur bei Netzwerkfehlern; HTTP-Fehler (auch 304) kommen als status.
// transport.conditional = true heißt: If-None-Match/If-Modified-Since dürfen gesetzt werden und 304 kommt durch.

const hdr = (get) => ({ etag: get('etag') || '', lastModified: get('last-modified') || '' });

/**
 * fetch-basierter Transport.
 * Node: sendet Conditional Requests selbst (conditional = true), gzip/br fragt undici automatisch an.
 * Browser: keine eigenen If-*-Header (sie würden CORS-Preflights auslösen), stattdessen cache: 'no-cache',
 * d. h. der Browser revalidiert mit seinem HTTP-Cache selbst und liefert dann 200 aus dem Cache.
 */
export function fetchTransport({ fetch: f = globalThis.fetch, timeoutMs = 60000, conditional = typeof window === 'undefined' } = {}) {
  const t = async req => {
    const r = await f(req.url, { method: req.method || 'GET', headers: req.headers, body: req.body, signal: AbortSignal.timeout(timeoutMs), ...(conditional ? {} : { cache: 'no-cache' }) });
    const text = r.status === 304 ? '' : await r.text();
    const len = Number(r.headers.get('content-length'));
    return { status: r.status, text, headers: hdr(k => r.headers.get(k)), bytes: Number.isFinite(len) && len > 0 ? len : r.status === 304 ? 0 : null, url: req.url };
  };
  t.conditional = conditional;
  return t;
}

/** Header-Blöcke von `curl -D -` vom Anfang der Ausgabe lösen (Proxy-CONNECT, Redirects, 100 Continue). */
export function splitCurlHeaders(out) {
  let head = '', rest = out;
  while (/^HTTP\/[\d.]+ \d{3}/.test(rest)) {
    const m = rest.match(/\r?\n\r?\n/);
    if (!m) break;
    head = rest.slice(0, m.index);
    rest = rest.slice(m.index + m[0].length);
  }
  const map = {};
  for (const line of head.split(/\r?\n/).slice(1)) { const i = line.indexOf(':'); if (i > 0) map[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim(); }
  return { headers: map, body: rest };
}

/**
 * curl über die Claude-Desktop-App (claude.use('desktop')). Umgeht CORS und die Artifact-CSP.
 * Fragt immer komprimiert an (--compressed), gibt Header (-D -), Status und übertragene Bytes zurück.
 * desktop.childProcess.spawn(cmd, args) muss Node-ähnliche Streams liefern.
 */
export function curlTransport(desktop, { win = false, timeoutSec = 90 } = {}) {
  const MARK = '\n@@JOBRADAR_HTTP_STATUS@@';
  const t = req => new Promise((resolve, reject) => {
    const args = ['-sS', '-L', '--compressed', '-D', '-', '--max-time', String(timeoutSec), '-X', req.method || 'GET'];
    for (const [k, v] of Object.entries(req.headers || {})) args.push('-H', `${k}: ${v}`);
    if (req.body != null) args.push('--data-binary', typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
    args.push('-w', MARK + '%{http_code} %{size_download}', req.url);
    let out = '', err = '';
    const dec = new TextDecoder(); // UTF-8 kann über Chunk-Grenzen gehen
    const cp = desktop.childProcess.spawn(win ? 'curl.exe' : 'curl', args);
    cp.stdout.on('data', c => { out += typeof c === 'string' ? c : dec.decode(c, { stream: true }); });
    cp.stderr.on('data', c => { err += c; });
    cp.on('error', reject);
    cp.on('close', code => {
      const i = out.lastIndexOf(MARK);
      if (code !== 0 || i < 0) return reject(new Error(err.trim() || 'curl ' + code));
      const [status, size] = out.slice(i + MARK.length).trim().split(/\s+/).map(Number);
      const { headers, body } = splitCurlHeaders(out.slice(0, i));
      resolve({ status: status || 0, text: body, headers: hdr(k => headers[k]), bytes: Number.isFinite(size) ? size : null, url: req.url });
    });
  });
  t.conditional = true;
  return t;
}

/** Begrenzt gleichzeitige Aufrufe eines Transports. */
export function limitTransport(transport, max = 8) {
  let active = 0; const queue = [];
  const next = () => { if (active >= max || !queue.length) return; active++; const [req, res, rej] = queue.shift(); transport(req).then(res, rej).finally(() => { active--; next(); }); };
  const t = req => new Promise((res, rej) => { queue.push([req, res, rej]); next(); });
  t.conditional = transport.conditional;
  return t;
}

export class HttpError extends Error {
  constructor(status, url) { super(status === 429 ? 'HTTP 429 (Rate-Limit)' : `HTTP ${status}`); this.status = status; this.url = url; }
}

/**
 * Request ausführen, bei 404 die Fallback-URLs probieren (z. B. Lever EU). preferUrl kommt zuerst
 * (die URL, unter der der Cache-Eintrag zuletzt geladen wurde). Gibt die Transport-Antwort zurück,
 * 2xx und 304 gelten als Erfolg.
 */
export async function fetchResponse(transport, req, preferUrl) {
  let urls = [req.url, ...(req.fallbacks || [])];
  if (preferUrl && urls.includes(preferUrl)) urls = [preferUrl, ...urls.filter(u => u !== preferUrl)];
  let last;
  for (const url of urls) {
    const res = await transport({ ...req, url });
    res.url ||= url;
    if (res.status === 404 && url !== urls[urls.length - 1]) { last = res; continue; }
    if (res.status === 304 || (res.status >= 200 && res.status < 300)) return res;
    throw new HttpError(res.status, url);
  }
  throw new HttpError(last?.status || 0, req.url);
}

/** Antworttext dekodieren (json | xml | text). */
export function decode(text, fmt = 'json') {
  try {
    if (fmt === 'json') return JSON.parse(text);
    if (fmt === 'xml') return parseXml(text);
    return text;
  } catch (e) { throw new Error(`Antwort nicht lesbar (${fmt}): ${e.message}`); }
}

/** Einen Request ausführen und dekodieren (ohne Cache, z. B. für fetchDescription und „Firma finden“). */
export async function getData(transport, req, format = 'json') {
  const res = await fetchResponse(transport, req);
  if (res.status === 304) throw new HttpError(304, res.url);
  return decode(res.text, req.format || format);
}

// ---------- Cache ----------
// Ein Store ist {get(key), put(key, value), clear()} (async). Browser: IndexedDB, Node: Dateien (cache-node.mjs),
// Tests: memoryStore. Gespeichert wird das normalisierte Ergebnis (Job[]) je Request, nicht die Rohantwort:
//   req:<key>  → {fetchedAt, etag, lastModified, url, jobs, next, bytes}
//   desc:<id>  → {fetchedAt, v, text}          (Volltext je Stelle, für späteres Profil-Matching)

const HOUR = 3600e3;
export const DEFAULT_TTL_H = { board: 6, aggregator: 2 };

/** Cache-Schlüssel: Methode, URL, Body und ctx (ctx beeinflusst das Parse-Ergebnis, z. B. Firmenname). Header (Keys!) nicht. */
export function cacheKey(req) {
  return `req:${req.method || 'GET'} ${req.url}\n${req.body == null ? '' : typeof req.body === 'string' ? req.body : JSON.stringify(req.body)}\n${JSON.stringify(req.ctx || {})}`;
}

export function memoryStore() {
  const m = new Map();
  return { get: async k => structuredClone(m.get(k)), put: async (k, v) => { m.set(k, structuredClone(v)); }, clear: async () => m.clear(), size: () => m.size };
}

/** IndexedDB-Store (Browser). null, wenn IndexedDB fehlt. Fehler fängt safeStore ab. */
export function idbStore(name = 'jobradar-cache') {
  if (typeof indexedDB === 'undefined') return null;
  let dbp;
  const open = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('IndexedDB blockiert'));
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('kv', mode), r = fn(t.objectStore('kv'));
      t.oncomplete = () => res(r?.result);
      t.onerror = t.onabort = () => rej(t.error || new Error('IndexedDB-Fehler'));
    });
  };
  return { get: k => tx('readonly', s => s.get(k)), put: (k, v) => tx('readwrite', s => s.put(v, k)), clear: () => tx('readwrite', s => s.clear()) };
}

/**
 * Store absichern: Jeder Fehler (privater Modus, Quota, gesperrte Website-Daten) schaltet den Cache ab,
 * die Abfrage läuft dann normal ohne Cache weiter. store = null → kein Cache.
 */
export function safeStore(store) {
  let broken = !store;
  const guard = (fn, fallback) => async (...a) => {
    if (broken) return fallback;
    try { return await fn(...a); } catch { broken = true; return fallback; }
  };
  return {
    get: guard(k => store.get(k), undefined),
    put: guard((k, v) => store.put(k, v), undefined),
    clear: guard(() => store.clear(), undefined),
    get ok() { return !broken; },
  };
}

/** TTL einer Quelle in ms: settings.ttl[id] (Stunden) oder adapter.ttlHours oder Default je Art. */
export function ttlFor(adapter, settings = {}) {
  const h = Number(settings.ttl?.[adapter.id] ?? adapter.ttlHours ?? DEFAULT_TTL_H[adapter.kind] ?? 6);
  return Math.max(0, h) * HOUR;
}

const reqForStore = r => r && { url: r.url, method: r.method, body: r.body, fallbacks: r.fallbacks, label: r.label, ctx: r.ctx };

/**
 * Eine Seite laden, mit Cache.
 * mode: 'stale' (Default: frische Einträge ohne Request), 'force' (TTL ignorieren, aber revalidieren),
 *       'cached' (nur Cache, kein Netz).
 * → {jobs, next, origin: 'cache' | '304' | 'net' | 'stale', bytes, fetchedAt}
 */
export async function loadPage(adapter, req, page, transport, { cache, ttlMs = 6 * HOUR, mode = 'stale', now = Date.now } = {}) {
  const key = cacheKey(req);
  const entry = cache ? await cache.get(key) : undefined;
  const use = (origin, bytes = 0) => ({ jobs: entry.jobs, next: entry.next && { ...entry.next, headers: req.headers }, origin, bytes, fetchedAt: entry.fetchedAt });
  if (entry && (mode === 'cached' || (mode !== 'force' && now() - entry.fetchedAt < ttlMs))) return use('cache');
  if (mode === 'cached') throw new Error('nicht im Cache');
  const cond = {};
  if (entry && transport.conditional) {
    if (entry.etag) cond['If-None-Match'] = entry.etag;
    if (entry.lastModified) cond['If-Modified-Since'] = entry.lastModified;
    // fetch hängt bei eigenen If-*-Headern sonst "Cache-Control: no-cache" an; Express-Server (Lever,
    // SmartRecruiters) antworten dann nie mit 304.
    if (entry.etag || entry.lastModified) cond['Cache-Control'] = 'max-age=0';
  }
  let res;
  try {
    res = await fetchResponse(transport, { ...req, headers: { ...req.headers, ...cond } }, entry?.url);
  } catch (e) {
    if (entry) { const r = use('stale'); r.error = e; return r; } // alter Stand statt Fehler
    throw e;
  }
  if (res.status === 304 && entry) {
    entry.fetchedAt = now();
    await cache.put(key, entry);
    return use('304', res.bytes || 0);
  }
  if (res.status === 304) throw new HttpError(304, res.url); // 304 ohne Eintrag (sollte nicht vorkommen)
  const raw = decode(res.text, req.format || adapter.format);
  const jobs = adapter.parse(raw, req.ctx || {});
  const next = adapter.next?.(raw, req, page) || null;
  const fetchedAt = now();
  if (cache) await cache.put(key, { fetchedAt, etag: res.headers?.etag || '', lastModified: res.headers?.lastModified || '', url: res.url, jobs, next: reqForStore(next), bytes: res.bytes ?? null });
  return { jobs, next, origin: 'net', bytes: res.bytes ?? null, fetchedAt };
}

/**
 * Volltext einer Stelle mit Description-Cache (lange TTL, Default 30 Tage).
 * Invalidiert, wenn sich job.v (Änderungsstempel der Quelle, z. B. Greenhouse updated_at) ändert.
 */
export async function getDescription(job, adapter, transport, config, cache, { ttlMs = 30 * 24 * HOUR, now = Date.now } = {}) {
  const key = `desc:${job.id}`;
  const e = cache ? await cache.get(key) : undefined;
  if (e && (e.v || '') === (job.v || '') && now() - e.fetchedAt < ttlMs) return e.text;
  const text = await adapter.fetchDescription(job, transport, config);
  if (cache) await cache.put(key, { fetchedAt: now(), v: job.v || '', text });
  return text;
}

// ---------- Settings → Adapter-Config ----------

/**
 * Standard-Einstellungen. companies: {system: [{slug, name?, host?}]} aus companies.json (verified)
 * plus Ashby-Defaults des Adapters.
 */
export function defaultSettings(adapters, companiesJson = []) {
  const companies = {};
  for (const a of adapters) if (a.kind === 'board') companies[a.id] = [];
  for (const co of companiesJson) {
    if (!co.verified || !companies[co.system] || !co.slug) continue;
    companies[co.system].push(Object.fromEntries(Object.entries({ slug: co.slug, name: co.name, host: co.host, region: co.region }).filter(([, v]) => v)));
  }
  for (const a of adapters) {
    if (a.kind !== 'board' || !a.defaults) continue;
    const have = new Set(companies[a.id].map(c => c.slug.toLowerCase()));
    for (const slug of a.defaults) if (!have.has(slug.toLowerCase())) companies[a.id].push({ slug });
  }
  const enabled = Object.fromEntries(adapters.map(a => [a.id, a.enabledByDefault !== false]));
  const ttl = Object.fromEntries(adapters.map(a => [a.id, a.ttlHours ?? DEFAULT_TTL_H[a.kind] ?? 6]));
  return { enabled, companies, terms: [...SEARCH_TERMS], keys: { ba: '', himalayas: '' }, roleFilter: true, arbeitnowPages: 10, ttl };
}

/** Konfiguration für einen Adapter aus den Einstellungen ableiten. */
export function configFor(adapter, s) {
  return {
    companies: s.companies?.[adapter.id] || [],
    terms: s.terms?.length ? s.terms : SEARCH_TERMS,
    key: s.keys?.[adapter.id] || '',
    pages: adapter.id === 'arbeitnow' ? (Number(s.arbeitnowPages) || 10) : undefined,
    roleFilter: s.roleFilter !== false,
    ...(s.options?.[adapter.id] || {}),
  };
}

// ---------- Runner ----------

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, queue.length)) }, async () => { while (queue.length) await fn(queue.shift()); }));
}

/**
 * Eine Quelle abfragen. Status: {id, label, kind, state, count, requests, errors[{target, error}], ms, note?,
 *   cache: {hit, notModified, net, stale, bytes, oldest}}
 * requests zählt nur echte HTTP-Aufrufe. state: ok | partial | error | skipped | off
 * opts.cache: Store (safeStore), opts.ttlMs, opts.mode ('stale' | 'force' | 'cached')
 */
export async function runSource(adapter, config, transport, { onProgress, maxPagesHard = 50, cache = null, ttlMs, mode = 'stale', now = Date.now } = {}) {
  const t0 = Date.now();
  const st = { id: adapter.id, label: adapter.label, kind: adapter.kind, state: 'ok', count: 0, requests: 0, errors: [], ms: 0, cache: { hit: 0, notModified: 0, net: 0, stale: 0, bytes: 0, bytesKnown: false, oldest: 0 } };
  const skip = adapter.skip?.(config);
  if (skip) return { jobs: [], status: { ...st, state: 'skipped', note: skip } };
  let reqs;
  try { reqs = adapter.requests(config); } catch (e) { return { jobs: [], status: { ...st, state: 'error', errors: [{ target: '', error: e.message }] } }; }
  if (!reqs.length) return { jobs: [], status: { ...st, state: 'skipped', note: 'keine Firmen/Suchbegriffe konfiguriert' } };
  const jobs = [];
  const c = st.cache;
  await pool(reqs, adapter.concurrency || 4, async first => {
    let req = first, page = 1;
    while (req && page <= maxPagesHard) {
      try {
        const r = await loadPage(adapter, req, page, transport, { cache, ttlMs, mode, now });
        if (r.origin !== 'cache') st.requests++;
        c[{ cache: 'hit', 304: 'notModified', net: 'net', stale: 'stale' }[r.origin]]++;
        if (r.bytes != null) { c.bytes += r.bytes; c.bytesKnown ||= r.origin !== 'cache'; }
        if (r.origin !== 'net') c.oldest = Math.min(c.oldest || Infinity, r.fetchedAt);
        if (r.error) st.errors.push({ target: first.label || first.url, error: `${r.error.message} (alter Stand aus dem Cache)` });
        jobs.push(...r.jobs);
        req = r.next || null;
      } catch (e) {
        if (mode !== 'cached' || page === 1) st.errors.push({ target: first.label || first.url, error: e.message || String(e) });
        if (mode !== 'cached') st.requests++;
        req = null;
      }
      page++;
      onProgress?.(st);
    }
  });
  let out = adapter.keep ? jobs.filter(j => adapter.keep(j, config)) : jobs;
  if (adapter.kind === 'aggregator' && config.roleFilter !== false) out = out.filter(j => matchesRole(j.t));
  const ids = new Set();
  out = out.filter(j => !ids.has(j.id) && ids.add(j.id));
  st.count = out.length;
  st.raw = jobs.length;
  st.ms = Date.now() - t0;
  st.state = !st.errors.length ? 'ok' : jobs.length ? 'partial' : 'error';
  return { jobs: out, status: st };
}

/**
 * Alle aktivierten Quellen parallel abfragen (mit optionalem Cache), dann deduplizieren.
 * opts: cache (safeStore), mode ('stale' | 'force' | 'cached'), limit (parallele Requests)
 * → {sources: {id: status}, jobs}
 */
export async function runAll(adapters, settings, transport, { onProgress, limit = 8, cache = null, mode = 'stale', now } = {}) {
  const t = limitTransport(transport, limit);
  const sources = {}, all = [];
  await Promise.all(adapters.map(async a => {
    if (settings.enabled?.[a.id] === false) { sources[a.id] = { id: a.id, label: a.label, kind: a.kind, state: 'off', count: 0, requests: 0, errors: [], ms: 0 }; onProgress?.(sources[a.id]); return; }
    const { jobs, status } = await runSource(a, configFor(a, settings), t, { onProgress, cache, mode, now, ttlMs: ttlFor(a, settings) });
    sources[a.id] = status; all.push(...jobs); onProgress?.(status);
  }));
  const order = new Map(adapters.map((a, i) => [a.id, i]));
  all.sort((x, y) => order.get(x.s) - order.get(y.s));
  const kind = Object.fromEntries(adapters.map(a => [a.id, a.kind]));
  const jobs = dedupe(all, s => kind[s]);
  for (const st of Object.values(sources)) st.kept = jobs.filter(j => j.s === st.id).length;
  return { sources, jobs };
}

// ---------- Firma finden ----------

/** Kandidaten-Slugs aus einem Namen: "Trade Republic" → traderepublic, trade-republic, TradeRepublic … */
export function slugCandidates(q) {
  const s = clean(q).replace(/\b(gmbh|ag|se|inc|ltd|llc)\b\.?/gi, '').trim();
  if (!s) return [];
  const words = s.split(/[\s_]+/).filter(Boolean);
  const lower = words.join('').toLowerCase();
  return uniq([s.includes(' ') ? null : s, lower, words.join('-').toLowerCase(), words.map(w => w[0].toUpperCase() + w.slice(1)).join(''), words.join('').toUpperCase().length <= 5 ? words.join('').toUpperCase() : null].filter(Boolean)).filter(x => /^[\w.-]+$/.test(x));
}

/**
 * Alle Board-Systeme nach einer Firma durchsuchen.
 * Eingabe: Name, Slug oder Board-URL. → [{system, label, slug, host?, name, count}]
 */
export async function findCompany(query, adapters, transport, { onProgress } = {}) {
  const boards = adapters.filter(a => a.kind === 'board');
  const q = clean(query);
  const direct = [];
  for (const a of boards) { const m = a.fromUrl?.(q); if (m) direct.push([a, m]); }
  const tries = direct.length ? direct : boards.flatMap(a => slugCandidates(q).filter(s => !a.caseInsensitive || s === s.toLowerCase()).map(slug => [a, { slug }]));
  const hits = [], seen = new Set();
  let done = 0;
  await pool(tries, 4, async ([a, co]) => {
    const req = a.probe ? a.probe(co) : a.requests({ companies: [co] })[0];
    try {
      const raw = await getData(transport, req, a.format);
      const jobs = a.parse(raw, req.ctx || { company: co });
      const count = a.count ? a.count(raw) : jobs.length;
      const key = a.id + '|' + co.slug.toLowerCase();
      if (count > 0 && !seen.has(key)) { seen.add(key); hits.push({ system: a.id, label: a.label, ...co, name: jobs[0]?.c || co.slug, count }); }
    } catch { /* nicht gefunden */ }
    onProgress?.(++done, tries.length);
  });
  return hits.sort((x, y) => y.count - x.count);
}
