// Greenhouse Job Board API: ein Board pro Firma, CORS offen.
// Bewusst OHNE content=true (Anthropic sonst ca. 10 MB), MIT pay_transparency=true (Gehalt).
// Volltext: Detail-Call GET /v1/boards/{slug}/jobs/{id} → `content` (HTML, escaped) → fetchDescription.
// Remote: kein Standardfeld. Metadaten "Location Type"/"Workplace Type", sonst Heuristik auf den Ortstext.
import { makeJob, money, getData, htmlToText, nativeId } from '../core.js';

const API = 'https://boards-api.greenhouse.io/v1/boards/';
const meta = (j, re) => {
  const m = (j.metadata || []).find(x => re.test(x.name || ''));
  const v = m?.value;
  return Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v);
};
const REMOTE = /\bremote\b|anywhere|home ?office|home[- ]based|work from home|\bwfh\b/i;

export default {
  id: 'greenhouse', label: 'Greenhouse', kind: 'board', site: 'https://www.greenhouse.com', format: 'json', caseInsensitive: true,
  slugHelp: 'boards.greenhouse.io/<slug>',
  fulltext: 'Nicht in der Liste (ohne content=true). Detail-Call `/v1/boards/{slug}/jobs/{id}` liefert `content` (escaped HTML).',
  fromUrl: s => { const m = s.match(/greenhouse\.io\/(?:v1\/boards\/)?([^/?#\s]+)/i); return m && m[1] !== 'embed' && { slug: m[1] }; },
  requests: ({ companies }) => companies.map(co => ({ url: `${API}${encodeURIComponent(co.slug)}/jobs?pay_transparency=true`, label: co.slug, ctx: { company: co } })),
  parse(raw, { company = {} }) {
    return (raw?.jobs || []).map(j => {
      const loc = String(j.location?.name || '');
      const type = meta(j, /^(location|workplace|work) ?type$|remote status/i);
      const remote = /remote/i.test(type) || (!type && REMOTE.test(loc));
      const pay = (j.pay_input_ranges || [])[0];
      return makeJob('greenhouse', {
        id: j.id, c: company.name || j.company_name || company.slug, t: j.title,
        d: j.departments?.[0]?.name || meta(j, /^department$/i), e: meta(j, /employment type|time type|types? of hiring/i),
        l: loc.split(/\s*[;|]\s*/), w: /hybrid/i.test(type) ? 'Hybrid' : remote ? 'Remote' : /on-?site|office/i.test(type) ? 'OnSite' : '',
        r: remote, p: j.first_published || j.updated_at, u: j.absolute_url, v: j.updated_at,
        m: pay ? money(pay.min_cents / 100, pay.max_cents / 100, pay.currency_type) : '', b: company.slug,
      });
    });
  },
  async fetchDescription(job, transport) {
    const raw = await getData(transport, { url: `${API}${encodeURIComponent(job.b)}/jobs/${nativeId(job)}` });
    return htmlToText(raw.content);
  },
};
