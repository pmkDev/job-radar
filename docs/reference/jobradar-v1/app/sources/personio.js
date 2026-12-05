// Personio XML-Feed: ein Feed pro Firma unter eigener Subdomain ({slug}.jobs.personio.de/xml, alternativ .com).
// XML: im Browser DOMParser, in Node ein minimaler eigener Parser (core.parseXml).
// Volltext: in der Liste (`jobDescriptions/jobDescription` name/value, CDATA-HTML); fetchDescription lädt den Feed neu.
// Remote: kein Feld, nur Heuristik auf Ort und Titel.
import { makeJob, getData, htmlToText, xmlFind, xmlText, xmlChild, xmlChildren, nativeId } from '../core.js';

const hostOf = co => co.host || (String(co.slug).includes('.') ? co.slug : `${co.slug}.jobs.personio.de`);
const REMOTE = /\bremote\b|home ?office|mobiles? arbeiten|anywhere/i;

export default {
  id: 'personio', label: 'Personio', kind: 'board', site: 'https://www.personio.de', format: 'xml', caseInsensitive: true,
  slugHelp: '<slug>.jobs.personio.de (oder kompletter Host)',
  fulltext: 'In der Liste: `jobDescriptions/jobDescription` (name/value, HTML). Kein Detail-Call nötig.',
  fromUrl: s => { const m = s.match(/([\w-]+)\.jobs\.personio\.(de|com)/i); return m && { slug: m[1], host: `${m[1]}.jobs.personio.${m[2].toLowerCase()}` }; },
  requests: ({ companies }) => companies.map(co => {
    const host = hostOf(co);
    const alt = !co.host && !String(co.slug).includes('.') ? [`https://${co.slug}.jobs.personio.com/xml`] : [];
    return { url: `https://${host}/xml`, fallbacks: alt, label: host, ctx: { company: co, host } };
  }),
  parse(root, { company = {}, host }) {
    host ||= hostOf(company);
    return xmlFind(root, 'position').map(p => {
      const offices = [xmlText(p, 'office'), ...xmlChildren(xmlChild(p, 'additionalOffices'), 'office').map(o => o.text)];
      const name = xmlText(p, 'name'), remote = REMOTE.test(offices.join(' ') + ' ' + name);
      return makeJob('personio', {
        id: xmlText(p, 'id'), c: company.name || xmlText(p, 'subcompany') || company.slug, t: name,
        d: xmlText(p, 'department'), tm: xmlText(p, 'recruitingCategory'),
        e: [xmlText(p, 'employmentType'), xmlText(p, 'schedule')].filter(Boolean).join(', '),
        l: offices, w: remote ? 'Remote' : '', r: remote, p: xmlText(p, 'createdAt'),
        u: xmlText(p, 'applyUrl') || `https://${host}/job/${xmlText(p, 'id')}`, b: host,
      });
    });
  },
  async fetchDescription(job, transport) {
    const root = await getData(transport, { url: `https://${job.b}/xml` }, 'xml');
    const p = xmlFind(root, 'position').find(x => xmlText(x, 'id') === nativeId(job));
    return p ? xmlFind(p, 'jobDescription').map(d => `${xmlText(d, 'name')}\n${htmlToText(xmlChild(d, 'value')?.text)}`).join('\n\n') : '';
  },
};
