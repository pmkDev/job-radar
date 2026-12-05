// Registry aller Quellen. Reihenfolge = Vorrang beim Dedupe innerhalb einer Art (Boards vor Aggregatoren).
//
// Adapter-Schnittstelle (später SourcePlugin im Repo pmkDev/job-radar):
//   id, label, kind: 'board' | 'aggregator', site, format: 'json' | 'xml' | 'text'
//   requests(config) → [{url, method?, headers?, body?, fallbacks?, label?, ctx?}]
//   parse(raw, ctx) → Job[]                 (rein, ohne I/O; getestet mit Fixtures)
//   next?(raw, req, page) → req | null      (Paginierung)
//   keep?(job, config) → bool               (Regionsfilter, z. B. DACH oder remote)
//   skip?(config) → '' | Grund              (z. B. fehlender Key)
//   fetchDescription?(job, transport, config) → Promise<string>   (Volltext für späteres Profil-Matching)
//   Boards zusätzlich: fromUrl?(text) → {slug, host?}, probe?(company) → req, count?(raw) → n, defaults?, caseInsensitive
import ashby from './ashby.js';
import greenhouse from './greenhouse.js';
import lever from './lever.js';
import workable from './workable.js';
import smartrecruiters from './smartrecruiters.js';
import personio from './personio.js';
import recruitee from './recruitee.js';
import arbeitnow from './arbeitnow.js';
import ba from './ba.js';
import jobicy from './jobicy.js';
import himalayas from './himalayas.js';

export const SOURCES = [ashby, greenhouse, lever, workable, smartrecruiters, personio, recruitee, arbeitnow, ba, jobicy, himalayas];
export const byId = Object.fromEntries(SOURCES.map(s => [s.id, s]));
