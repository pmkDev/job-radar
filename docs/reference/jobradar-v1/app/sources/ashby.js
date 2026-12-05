// Ashby Posting API: ein Board pro Firma, CORS offen, Volltext in der Liste.
// Volltext: Feld `descriptionPlain` (bzw. `descriptionHtml`) in der Liste; fetchDescription lädt das Board neu.
import { makeJob, getData } from '../core.js';

/** Bisherige Startliste (Jobradar v1). Wird mit den verifizierten Ashby-Firmen aus companies.json gemischt. */
export const DEFAULT_SLUGS = []; // Seed list omitted from this reference, see #37.

const API = 'https://api.ashbyhq.com/posting-api/job-board/';
const url = slug => `${API}${encodeURIComponent(slug)}?includeCompensation=true`;

export default {
  id: 'ashby', label: 'Ashby', kind: 'board', site: 'https://www.ashbyhq.com', format: 'json',
  defaults: DEFAULT_SLUGS, caseInsensitive: true,
  slugHelp: 'jobs.ashbyhq.com/<slug>',
  fulltext: 'In der Liste: `descriptionPlain` (Plain Text) und `descriptionHtml`. Kein Detail-Call nötig.',
  fromUrl: s => { const m = s.match(/jobs\.ashbyhq\.com\/([^/?#\s]+)/i); return m && { slug: m[1] }; },
  requests: ({ companies }) => companies.map(co => ({ url: url(co.slug), label: co.slug, ctx: { company: co } })),
  parse(raw, { company = {} }) {
    return (raw?.jobs || []).filter(j => j.isListed !== false).map(j => {
      const comp = j.compensation || {};
      return makeJob('ashby', {
        id: String(j.jobUrl || '').split('/').filter(Boolean).pop() || j.id,
        c: company.name || company.slug, t: j.title, d: j.department, tm: j.team, e: j.employmentType,
        l: [j.location, ...(j.secondaryLocations || []).map(x => x.location)],
        w: j.workplaceType, r: !!j.isRemote, p: j.publishedAt, u: j.jobUrl,
        m: comp.scrapeableCompensationSalarySummary || comp.compensationTierSummary || '', b: company.slug,
      }, { prefix: false });
    });
  },
  async fetchDescription(job, transport) {
    const raw = await getData(transport, { url: url(job.b) });
    const j = (raw.jobs || []).find(x => String(x.jobUrl || '').endsWith('/' + job.id));
    return j?.descriptionPlain || '';
  },
};
