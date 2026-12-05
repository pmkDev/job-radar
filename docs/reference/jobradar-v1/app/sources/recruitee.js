// Recruitee Careers API: ein Board pro Firma unter eigener Subdomain ({slug}.recruitee.com/api/offers/).
// CORS spiegelt den Origin. Volltext in der Liste (`description`, `requirements`, HTML).
import { makeJob, money, getData, htmlToText, nativeId } from '../core.js';

const hostOf = co => co.host || (String(co.slug).includes('.') ? co.slug : `${co.slug}.recruitee.com`);

export default {
  id: 'recruitee', label: 'Recruitee', kind: 'board', site: 'https://recruitee.com', format: 'json', caseInsensitive: true,
  slugHelp: '<slug>.recruitee.com (oder kompletter Host)',
  fulltext: 'In der Liste: `description` und `requirements` (HTML). Kein Detail-Call nötig.',
  fromUrl: s => { const m = s.match(/([\w-]+)\.recruitee\.com/i); return m && { slug: m[1] }; },
  requests: ({ companies }) => companies.map(co => ({ url: `https://${hostOf(co)}/api/offers/`, label: hostOf(co), ctx: { company: co } })),
  parse(raw, { company = {} }) {
    return (raw?.offers || []).map(o => {
      const locs = (o.locations || []).map(l => [l.city, l.country].filter(Boolean).join(', ')).filter(Boolean);
      const s = o.salary || {};
      return makeJob('recruitee', {
        id: o.id, c: company.name || o.company_name || company.slug, t: o.title, d: o.department, e: o.employment_type_code,
        l: locs.length ? locs : [o.location], w: o.remote ? 'Remote' : o.hybrid ? 'Hybrid' : o.on_site ? 'OnSite' : '', r: !!o.remote,
        p: o.published_at || o.created_at, u: o.careers_url, v: o.updated_at, m: money(s.min, s.max, s.currency, s.period), b: hostOf(company),
      });
    });
  },
  async fetchDescription(job, transport) {
    const raw = await getData(transport, { url: `https://${job.b}/api/offers/` });
    const o = (raw.offers || []).find(x => String(x.id) === nativeId(job));
    return o ? [o.description, o.requirements].filter(Boolean).map(htmlToText).join('\n\n') : '';
  },
};
