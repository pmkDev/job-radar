// Workable Widget-API (inoffiziell, ohne Key): ein Board pro Firma, CORS offen.
// Volltext: NICHT in der Liste. Detail-Call `apply.workable.com/api/v2/accounts/{slug}/jobs/{shortcode}`
// (laut quellen.md ungetestet) → fetchDescription.
// Achtung: Unbekannte Slugs → 404, viele 404 hintereinander → 429-Drosselung.
import { makeJob, getData, htmlToText, nativeId } from '../core.js';

const API = 'https://apply.workable.com/api/';

export default {
  id: 'workable', label: 'Workable', kind: 'board', site: 'https://www.workable.com', format: 'json', caseInsensitive: true,
  slugHelp: 'apply.workable.com/<slug>',
  fulltext: 'Nicht in der Liste. Detail-Call `/api/v2/accounts/{slug}/jobs/{shortcode}` (ungetestet).',
  fromUrl: s => { const m = s.match(/apply\.workable\.com\/(?!j\/)(?:api\/v\d\/(?:widget\/)?accounts\/)?([^/?#\s]+)/i); return m && { slug: m[1] }; },
  requests: ({ companies }) => companies.map(co => ({ url: `${API}v1/widget/accounts/${encodeURIComponent(co.slug)}`, label: co.slug, ctx: { company: co } })),
  parse(raw, { company = {} }) {
    return (raw?.jobs || []).map(j => makeJob('workable', {
      id: j.shortcode, c: company.name || raw.name || company.slug, t: j.title, d: j.department || j.function, e: j.employment_type,
      l: j.locations?.length ? j.locations.filter(x => !x.hidden).map(x => [x.city, x.region, x.country].filter(Boolean).join(', ')) : [[j.city, j.country].filter(Boolean).join(', ')],
      w: j.telecommuting ? 'Remote' : '', r: !!j.telecommuting, p: j.published_on || j.created_at, u: j.url || j.shortlink, b: company.slug,
    }));
  },
  async fetchDescription(job, transport) {
    const raw = await getData(transport, { url: `${API}v2/accounts/${encodeURIComponent(job.b)}/jobs/${nativeId(job)}` });
    return [raw.description, raw.requirements, raw.benefits].filter(Boolean).map(htmlToText).join('\n\n');
  },
};
