// Himalayas Remote Jobs API: Aggregator nur für Remote-Stellen. KEIN CORS (nur curl/Snapshot).
// Ohne Key nach wenigen Aufrufen 429 mit ca. 4,8 h Sperre → standardmäßig AUS. Mit Key: Authorization: Bearer.
// Suche: /jobs/api/search?q=…&country=…&sort=recent&page=N (20 je Seite). Ein Länderfilter schließt Worldwide ein.
// ToS: "Bewerben" nutzt applicationLink unverändert, sichtbarer Link auf himalayas.app, keine Weitergabe an andere Börsen.
// Volltext: in der Liste (`description`, HTML).
import { makeJob, money, DACH_RE, getData, htmlToText } from '../core.js';

const API = 'https://himalayas.app/jobs/api/search';
const search = (q, country, page) => `${API}?q=${encodeURIComponent(q)}&country=${encodeURIComponent(country)}&sort=recent&page=${page}`;

export default {
  id: 'himalayas', label: 'Himalayas', kind: 'aggregator', site: 'https://himalayas.app', format: 'json', concurrency: 1,
  enabledByDefault: false, keyHelp: 'https://himalayas.app/api',
  attribution: 'Remote-Stellen von Himalayas (himalayas.app).',
  fulltext: 'In der Liste: `description` (HTML) und `excerpt`. fetchDescription sucht über die Suche erneut.',
  requests: ({ terms, key, country = 'Germany', pages = 1 }) => terms.map(q => ({ url: search(q, country, 1), headers: key ? { Authorization: `Bearer ${key}` } : undefined, label: q, ctx: { q, country, pages } })),
  next(raw, req, page) {
    const { q, country, pages } = req.ctx;
    return page < pages && page * 20 < (raw.totalCount || 0) ? { ...req, url: search(q, country, page + 1) } : null;
  },
  parse(raw) {
    return (raw?.jobs || []).map(j => {
      const lr = j.locationRestrictions || [];
      const l = lr.length ? [...lr.filter(x => DACH_RE.test(x)), ...lr.filter(x => !DACH_RE.test(x))] : ['Worldwide'];
      const slug = String(j.guid || j.applicationLink || '').split('?')[0].split('/').filter(Boolean).pop();
      return makeJob('himalayas', {
        id: `${j.companySlug || ''}_${slug || j.title}`, c: j.companyName, t: j.title, d: (j.parentCategories || [])[0] || (j.categories || [])[0],
        e: j.employmentType, l, w: 'Remote', r: true, p: j.pubDate, u: j.applicationLink || j.guid, v: j.pubDate,
        m: money(j.minSalary, j.maxSalary, j.currency, j.salaryPeriod),
      });
    });
  },
  async fetchDescription(job, transport, { key } = {}) {
    const raw = await getData(transport, { url: search(job.t, 'Germany', 1), headers: key ? { Authorization: `Bearer ${key}` } : undefined });
    const j = (raw.jobs || []).find(x => (x.applicationLink || x.guid) === job.u);
    return j ? htmlToText(j.description) : '';
  },
};
