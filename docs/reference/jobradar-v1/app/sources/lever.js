// Lever Postings API: ein Board pro Firma, US-Host zuerst, bei 404 EU-Host (api.eu.lever.co).
// Volltext: in der Liste (`descriptionPlain`, `lists[]`, `additionalPlain`); fetchDescription holt die Einzelstelle.
import { makeJob, money, getData, htmlToText, nativeId } from '../core.js';

const US = 'https://api.lever.co/v0/postings/', EU = 'https://api.eu.lever.co/v0/postings/';
const hosts = co => (co.region === 'eu' ? [EU, US] : [US, EU]);

export default {
  id: 'lever', label: 'Lever', kind: 'board', site: 'https://www.lever.co', format: 'json', caseInsensitive: true,
  slugHelp: 'jobs.lever.co/<slug>',
  fulltext: 'In der Liste: `descriptionPlain`, `lists[]` (HTML), `additionalPlain`. Einzelstelle: `/v0/postings/{slug}/{id}?mode=json`.',
  fromUrl: s => { const m = s.match(/(?:jobs|api)(?:\.eu)?\.lever\.co\/(?:v0\/postings\/)?([^/?#\s]+)/i); return m && { slug: m[1], ...(/\.eu\./i.test(s) ? { region: 'eu' } : {}) }; },
  requests: ({ companies }) => companies.map(co => {
    const [a, b] = hosts(co);
    return { url: `${a}${encodeURIComponent(co.slug)}?mode=json`, fallbacks: [`${b}${encodeURIComponent(co.slug)}?mode=json`], label: co.slug, ctx: { company: co } };
  }),
  parse(raw, { company = {} }) {
    return (Array.isArray(raw) ? raw : []).map(j => {
      const c = j.categories || {}, s = j.salaryRange;
      return makeJob('lever', {
        id: j.id, c: company.name || company.slug, t: j.text, d: c.department, tm: c.team, e: c.commitment,
        l: c.allLocations?.length ? c.allLocations : [c.location], w: j.workplaceType === 'unspecified' ? '' : j.workplaceType,
        r: j.workplaceType === 'remote', p: j.createdAt, u: j.hostedUrl,
        m: s ? money(s.min, s.max, s.currency, s.interval) : (j.salaryDescriptionPlain || ''), b: company.slug,
      });
    });
  },
  async fetchDescription(job, transport) {
    const [a, b] = hosts({});
    const raw = await getData(transport, { url: `${a}${encodeURIComponent(job.b)}/${nativeId(job)}?mode=json`, fallbacks: [`${b}${encodeURIComponent(job.b)}/${nativeId(job)}?mode=json`] });
    return [raw.descriptionPlain, ...(raw.lists || []).map(l => `${l.text}\n${htmlToText(l.content)}`), raw.additionalPlain].filter(Boolean).join('\n\n');
  },
};
