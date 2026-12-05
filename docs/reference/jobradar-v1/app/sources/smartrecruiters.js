// SmartRecruiters Posting API: ein Board pro Firma, ohne Key, CORS offen. Die Firmen-ID ist CASE-SENSITIVE.
// Große Boards (Bosch > 5.000): deshalb Länderfilter (Default de, at, ch) und Paginierung limit=100/offset.
// Volltext: NICHT in der Liste. Detail-Call `/v1/companies/{id}/postings/{postingId}` → jobAd.sections (HTML).
import { makeJob, getData, htmlToText, nativeId } from '../core.js';

const API = 'https://api.smartrecruiters.com/v1/companies/';
const LIMIT = 100;
const list = (slug, country, offset = 0) => `${API}${encodeURIComponent(slug)}/postings?limit=${LIMIT}&offset=${offset}${country ? `&country=${country}` : ''}`;

export default {
  id: 'smartrecruiters', label: 'SmartRecruiters', kind: 'board', site: 'https://www.smartrecruiters.com', format: 'json',
  caseInsensitive: false, concurrency: 3,
  slugHelp: 'jobs.smartrecruiters.com/<CompanyId> (Groß-/Kleinschreibung beachten)',
  fulltext: 'Nicht in der Liste. Detail-Call `/v1/companies/{id}/postings/{postingId}` → `jobAd.sections.*.text` (HTML).',
  fromUrl: s => { const m = s.match(/(?:jobs|careers|api)\.smartrecruiters\.com\/(?:v1\/companies\/)?([^/?#\s]+)/i); return m && { slug: m[1] }; },
  /** countries: ISO-2 klein, [] = ohne Länderfilter. maxPages je Land. */
  requests: ({ companies, countries = ['de', 'at', 'ch'], maxPages = 20 }) => companies.flatMap(co => (countries.length ? countries : [''])
    .map(cc => ({ url: list(co.slug, cc), label: `${co.slug}${cc ? ' ' + cc : ''}`, ctx: { company: co, cc, maxPages } }))),
  next(raw, req, page) {
    const { company, cc, maxPages } = req.ctx;
    const got = (raw.offset || 0) + (raw.content?.length || 0);
    return raw.content?.length && got < (raw.totalFound || 0) && page < maxPages ? { ...req, url: list(company.slug, cc, got) } : null;
  },
  probe: co => ({ url: `${API}${encodeURIComponent(co.slug)}/postings?limit=1`, ctx: { company: co } }),
  count: raw => raw?.totalFound || 0,
  parse(raw, { company = {} }) {
    return (raw?.content || []).map(j => {
      const loc = j.location || {};
      return makeJob('smartrecruiters', {
        id: j.id, c: company.name || j.company?.name || company.slug, t: j.name, d: j.function?.label || j.department?.label,
        tm: j.department?.label && j.function?.label ? j.department.label : '', e: j.typeOfEmployment?.label,
        l: [loc.fullLocation || [loc.city, loc.country].filter(Boolean).join(', ')], w: loc.remote ? 'Remote' : loc.hybrid ? 'Hybrid' : '',
        r: !!loc.remote, p: j.releasedDate, u: `https://jobs.smartrecruiters.com/${encodeURIComponent(company.slug || j.company?.identifier)}/${j.id}`, b: company.slug,
      });
    });
  },
  async fetchDescription(job, transport) {
    const raw = await getData(transport, { url: `${API}${encodeURIComponent(job.b)}/postings/${nativeId(job)}` });
    return Object.values(raw.jobAd?.sections || {}).map(s => [s.title, htmlToText(s.text)].filter(Boolean).join('\n')).filter(Boolean).join('\n\n');
  },
};
