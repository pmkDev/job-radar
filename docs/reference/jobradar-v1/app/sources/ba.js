// Bundesagentur für Arbeit, Jobsuche (inoffizielle, öffentlich dokumentierte API, siehe github.com/bundesAPI/jobsuche-api).
// Suche NUR über /pc/v6/jobs, Details NUR über /pc/v4/jobdetails/{base64(refnr)}. Header X-API-Key nötig.
// Den Key gibt der Nutzer selbst ein (UI: Einstellungen, localStorage; Node: BA_API_KEY). Nie im Code.
// Kein CORS: im Browser nur über curl (Desktop-App) oder Snapshot.
// Homeoffice: `homeofficemoeglich` ist meist TEILWEISE Homeoffice → w='Hybrid', r=false. `arbeitszeit=ho` liefert 0 Treffer.
// Volltext: NICHT in der Liste. Detail-Call → `stellenangebotsBeschreibung` (Plain Text).
import { makeJob, money, DACH_RE, getData } from '../core.js';

const BASE = 'https://rest.arbeitsagentur.de/jobboerse/jobsuche-service';
const SIZE = 100;
const LAND = { DEUTSCHLAND: 'Deutschland', OESTERREICH: 'Österreich', SCHWEIZ: 'Schweiz', LIECHTENSTEIN: 'Liechtenstein' };
const title = s => String(s || '').toLowerCase().replace(/(^|[\s-])\p{L}/gu, m => m.toUpperCase());
const search = (term, page, days) => `${BASE}/pc/v6/jobs?was=${encodeURIComponent(term)}&angebotsart=1&veroeffentlichtseit=${days}&size=${SIZE}&page=${page}`;
const b64 = s => (typeof btoa === 'function' ? btoa(s) : Buffer.from(s).toString('base64'));

export default {
  id: 'ba', label: 'Bundesagentur', kind: 'aggregator', site: 'https://www.arbeitsagentur.de/jobsuche/', format: 'json', concurrency: 2,
  needsKey: true, keyHelp: 'https://github.com/bundesAPI/jobsuche-api',
  attribution: 'Jobsuche der Bundesagentur für Arbeit (inoffizielle API, Doku: github.com/bundesAPI/jobsuche-api).',
  fulltext: 'Nicht in der Liste. Detail-Call `/pc/v4/jobdetails/{base64(refnr)}` mit X-API-Key → `stellenangebotsBeschreibung`.',
  skip: ({ key }) => (key ? '' : 'kein API-Key (Einstellungen bzw. BA_API_KEY)'),
  /** days: veröffentlicht seit (0–100), pages: Seiten je Suchbegriff (je 100 Treffer). */
  requests: ({ terms, key, days = 30, pages = 1 }) => terms.map(term => ({ url: search(term, 1, days), headers: { 'X-API-Key': key }, label: term, ctx: { term, days, pages } })),
  next(raw, req, page) {
    const { term, days, pages } = req.ctx;
    return page < pages && page * SIZE < (raw.maxErgebnisse || 0) ? { ...req, url: search(term, page + 1, days) } : null;
  },
  parse(raw) {
    return (raw?.ergebnisliste || []).map(j => {
      const vertrag = { BEFRISTET: 'befristet', UNBEFRISTET: 'unbefristet' }[j.vertragsdauer] || '';
      const zeit = j.arbeitszeitVollzeit === true ? 'Vollzeit' : j.arbeitszeitVollzeit === false ? 'Teilzeit' : '';
      return makeJob('ba', {
        id: j.referenznummer, c: j.firma, t: j.stellenangebotsTitel, d: j.hauptberuf, e: [zeit, vertrag].filter(Boolean).join(', '),
        l: (j.stellenlokationen || []).map(s => [s.adresse?.ort, LAND[s.adresse?.land] || title(s.adresse?.land)].filter(Boolean).join(', ')),
        w: j.homeofficemoeglich ? 'Hybrid' : '', r: false, p: j.datumErsteVeroeffentlichung, v: j.aenderungsdatum,
        u: `https://www.arbeitsagentur.de/jobsuche/jobdetail/${encodeURIComponent(j.referenznummer)}`,
        m: j.verguetungsangabe && j.verguetungsangabe !== 'KEINE_ANGABEN' ? money(j.gehaltsspanneVon, j.gehaltsspanneBis, 'EUR') : '',
      });
    });
  },
  keep: j => !j.l.length || DACH_RE.test(j.l.join(' | ')),
  async fetchDescription(job, transport, { key }) {
    const ref = String(job.id).replace(/^ba:/, '');
    const raw = await getData(transport, { url: `${BASE}/pc/v4/jobdetails/${b64(ref)}`, headers: { 'X-API-Key': key } });
    return raw.stellenangebotsBeschreibung || '';
  },
};
