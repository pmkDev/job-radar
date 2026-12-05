// Jobicy Remote Jobs API: Aggregator nur für Remote-Stellen, CORS offen, max. 100 je Aufruf.
// geo-Slugs: germany, austria, switzerland, europe, anywhere (dach ist KEIN Slug). Der Filter liefert auch
// Stellen mit breiterem jobGeo (EMEA, Anywhere), die für das Land zulässig sind. Danach Rollenfilter im Kern.
// ToS (friendlyNotice): Jobicy sichtbar mit Link nennen, "Bewerben" zeigt unverändert auf `url`.
// Volltext: in der Liste (`jobDescription`, HTML). Kein Detail-Endpunkt bekannt.
import { makeJob, money, getData, htmlToText, nativeId } from '../core.js';

const API = 'https://jobicy.com/api/v2/remote-jobs';
export const GEOS = ['germany', 'austria', 'switzerland', 'europe', 'anywhere'];

export default {
  id: 'jobicy', label: 'Jobicy', kind: 'aggregator', site: 'https://jobicy.com', format: 'json', concurrency: 2,
  attribution: 'Remote-Stellen von Jobicy (jobicy.com).',
  fulltext: 'In der Liste: `jobDescription` (HTML) und `jobExcerpt`. fetchDescription lädt die Geo-Listen neu.',
  requests: ({ geos = GEOS }) => geos.map(g => ({ url: `${API}?count=100&geo=${encodeURIComponent(g)}`, label: g, ctx: { geo: g } })),
  parse(raw) {
    return (raw?.jobs || []).map(j => makeJob('jobicy', {
      id: j.id, c: j.companyName, t: j.jobTitle, d: (j.jobIndustry || [])[0], e: (j.jobType || [])[0],
      l: String(j.jobGeo || '').split(/\s*,\s*/), w: 'Remote', r: true, p: j.pubDate, u: j.url,
      m: money(j.salaryMin, j.salaryMax, j.salaryCurrency, j.salaryPeriod),
    }));
  },
  async fetchDescription(job, transport, { geos = GEOS } = {}) {
    for (const g of geos) {
      const raw = await getData(transport, { url: `${API}?count=100&geo=${g}` });
      const j = (raw.jobs || []).find(x => String(x.id) === nativeId(job));
      if (j) return htmlToText(j.jobDescription);
    }
    return '';
  },
};
