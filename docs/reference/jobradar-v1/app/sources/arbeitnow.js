// Arbeitnow Job Board API: Aggregator mit DE-Fokus, CORS offen, 300 Stellen pro Seite, neueste zuerst.
// Live geprüft 2026-12-05: `search` und `remote` werden ignoriert. Deshalb: die neuesten N Seiten laden
// (Default 10, Rate-Limit 50) und clientseitig filtern (DACH oder remote, danach Rollen-Presets im Kern).
// Volltext: in der Liste (`description`, HTML). Es gibt keinen Detail-Endpunkt.
// ToS: Rückverlinkung auf arbeitnow.com erwünscht, nicht kommerziell, nicht übermäßig abfragen.
import { makeJob, DACH_RE, getData, htmlToText, nativeId } from '../core.js';

const API = 'https://www.arbeitnow.com/api/job-board-api';
const REMOTE = /\bremote\b|home ?office/i;

export default {
  id: 'arbeitnow', label: 'Arbeitnow', kind: 'aggregator', site: 'https://www.arbeitnow.com', format: 'json', concurrency: 1,
  attribution: 'Stellen von Arbeitnow (arbeitnow.com).',
  fulltext: 'In der Liste: `description` (HTML). Kein Detail-Endpunkt; fetchDescription blättert die Seiten durch.',
  requests: ({ pages = 10 }) => [{ url: `${API}?page=1`, label: 'Seiten', ctx: { pages } }],
  next: (raw, req, page) => (raw?.links?.next && raw?.data?.length && page < req.ctx.pages ? { ...req, url: `${API}?page=${page + 1}` } : null),
  parse(raw) {
    return (raw?.data || []).map(j => {
      const r = !!j.remote || REMOTE.test(j.location || '');
      return makeJob('arbeitnow', {
        id: j.slug, c: j.company_name, t: j.title, d: (j.tags || [])[0], e: (j.job_types || []).join(', '),
        l: [j.location], w: r ? 'Remote' : '', r, p: j.created_at, u: j.url,
      });
    });
  },
  keep: j => j.r || DACH_RE.test(j.l.join(' | ')),
  async fetchDescription(job, transport, { pages = 10 } = {}) {
    for (let p = 1; p <= pages; p++) {
      const raw = await getData(transport, { url: `${API}?page=${p}` });
      const j = (raw.data || []).find(x => x.slug === nativeId(job));
      if (j) return htmlToText(j.description);
      if (!raw.links?.next) break;
    }
    return '';
  },
};
