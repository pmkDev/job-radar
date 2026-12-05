# Reference: Jobradar v1 (prototype)

Frozen copy of the working multi-source prototype that the monorepo migration (spec #27) ports into TypeScript packages. It is **reference material, not part of the build**: nothing here is imported, type-checked or published, and it will be removed once the migration tickets are done.

The prototype notes (`app/README.md`, `quellen.md`) are in German, as they were written.

## Contents

| Path | What it is |
|---|---|
| `app/core.js` | Job format, regions and roles, dedupe, XML, transports (fetch, curl), runner, cache (TTL, ETag/Last-Modified, 304), description cache, company finder |
| `app/sources/*.js` | One adapter per source (Ashby, Greenhouse, Lever, Workable, SmartRecruiters, Personio, Recruitee, Arbeitnow, Bundesagentur für Arbeit, Jobicy, Himalayas); `index.js` is the registry |
| `app/index.html` | Browser UI (claude.ai artifact or local HTTP server) |
| `app/snapshot.mjs`, `app/cache-node.mjs` | Node snapshot script and file cache |
| `app/test/` | `node --test` suite with anonymized fixtures (run `npm test` inside `app/`) |
| `app/README.md` | Architecture, adapter interface, cache design, migration notes |
| `quellen.md` | Live-verified API behaviour per source: endpoints, fields, pagination, limits, CORS, ToS and attribution, caching and compression |

## Deliberate omissions

- **Seed company list** (`companies.json` and the Ashby default slugs): left out until it is reviewed in #37. The UI and `snapshot.mjs` still reference `companies.json`; without it they start with empty company lists.
- **Snapshot data** (`jobs.json`) and caches: generated, never committed.
- **API keys**: none. The Bundesagentur key is publicly documented at [bundesAPI/jobsuche-api](https://github.com/bundesAPI/jobsuche-api) and is supplied at runtime (`BA_API_KEY` or the UI settings).

Test files are named `test/*.mjs` instead of `*.test.mjs` so that the repository's Vitest run does not pick them up; `node --test` still finds them in `test/`.
