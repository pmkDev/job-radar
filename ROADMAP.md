# Roadmap

Only what is implemented and covered by tests is listed under Done.

## Done

- Repository with CI (typecheck, tests, build), secret scanning and an automated two-axis review gate for pull requests.
- Arbeitnow plugin (aggregator): reads the newest pages of the job-board API (10 by default), filters to DACH or remote itself and takes the full text from the listing; its attribution (link back to Arbeitnow) is declared in the plugin; no output shows it yet.
- Bundesagentur für Arbeit plugin (unofficial aggregator, off by default): searches the Jobsuche API per search term with a key from `JOB_RADAR_BA_API_KEY` in a request header, maps "home office possible" to hybrid and loads the full text through the detail request. The plugin contract gained `descriptionRequest(job, config)` for it; `snapshot` reads `JOB_RADAR_SEARCH_TERMS` and the credential variables. No live run has been done yet.
- Jobicy plugin (aggregator, remote jobs only): reads 100 jobs each for the Jobicy regions of the selected region (or the newest 100 of every place) and takes the full text from the listing; its attribution (credit with a link) is declared in the plugin; no output shows it yet.
- Himalayas plugin (aggregator for remote jobs, off by default because of its rate limit without a key): searches per term, with its country filter for the regions DACH, Germany and US, and an optional bearer key from `JOB_RADAR_HIMALAYAS_API_KEY`; it declares no CORS and the attribution. One live request confirmed the response structure and that the API sends no CORS headers.
- Ashby plugin: loads a posting by its URL from Ashby's public job-board API, including the salary band when published.
- Lever plugin: lists a company's board from Lever's public Postings API (US host, EU host as fallback; full texts in the listing, work model, salary range when published) and recognizes Lever posting URLs. The EU host is verified only against Lever's demo board, not against a real company board.
- Greenhouse plugin: lists a board from Greenhouse's public Job Board API with pay bands (no `content`), loads a job's text from its detail request and resolves Greenhouse posting URLs; the starter list holds three Greenhouse boards.
- SmartRecruiters plugin: lists a company's postings (per country for the regions DACH, Germany and US, otherwise the whole board; 100 per page, paged by offset) from SmartRecruiters' public Posting API, loads a posting's text from its detail request and resolves SmartRecruiters posting URLs; the starter list holds two SmartRecruiters boards. Live-checked on 2026-12-06 (CORS open) with the countries `de`, `at` and `ch`.
- Personio plugin: lists a board from Personio's public XML feed (`<slug>.jobs.personio.de`, `.com` host as fallback, verified only against invented fixtures; full texts in the listing, conditional requests with ETag), reads XML with a small dependency-free parser in the core (Node and browsers), guesses remote from offices and title, and resolves Personio posting URLs. Boards on newer Personio hosts (`*.app.personio.com`) are a known gap; the starter list holds two Personio boards.
- Recruitee plugin: lists a company's board from Recruitee's public careers API (`<slug>.recruitee.com/api/offers/`; full texts in the listing, work model from the `remote`/`hybrid`/`on_site` flags, salary band when published, change stamp from `updated_at`, no cache validators). Live-checked on 2026-12-06 (CORS open); the starter list holds one Recruitee board, because no second neutral board of the candidate pool answers.
- Workable plugin: lists a board from Workable's unofficial widget API (`apply.workable.com/api/v1/widget/accounts/<slug>`; unofficial, off by default, terms not checked), takes remote from `telecommuting`, loads the full text from the detail request (`/api/v2/accounts/<slug>/jobs/<shortcode>`; checked live against one board on 2026-12-06: its CORS header allows only `apply.workable.com`, so the plugin runs in Node, not in browsers; a job has no change stamp, so a cached full text is reloaded only after 30 days), and resolves `apply.workable.com/<slug>/j/<shortcode>` URLs.
- Plugin contract with pure plugins (they build requests and parse responses, no I/O), a runner that sends every request through an injected transport (pagination with a hard page limit, fallback URLs, a status per source) and a `fetch` transport with timeout and size limits. Ashby is the first plugin on it.
- Cache with revalidation in the runner: no request within the freshness window (6 hours for boards, 2 for aggregators, configurable per source), conditional requests after it, a `force` mode that ignores the window but still revalidates, a `cached` mode without network, and the last good state when a source fails. Stores in memory and in files (Node); storage errors never fail a run. The status per source reports where its pages came from, the cache age, received bytes and jobs the plugin could not read.
- Full text on demand for jobs a run returned, with a description cache: texts are kept for 30 days and reloaded when the job's change stamp changes. Ashby's texts come from its board listing without an extra request, so a second `fetch` within the board's freshness window sends no request. A 404 for a posting's full text reports `POSTING_NOT_FOUND`.
- Posting format with readable fields, a list of locations and ids `<source>:<native id>`; single-posting resolver and library entry point.
- CLI that prints the posting as JSON, with clear error codes for unsupported URLs, unknown companies, closed postings, network failures and timeouts, oversized and unexpected responses, and `PLUGIN_ERROR` for bugs in a plugin's own code.
- Privacy guard: tests fail if examples or fixtures contain email addresses, n8n credentials or account identifiers.
- Architecture tests (`test/architecture.test.ts`): plugins import no other plugin and no I/O or Node-only module, the core's main entry imports no Node-only module, and apps (tests included) import packages only through their public exports. Each rule is tested against a deliberately broken temporary example and against the repository.
- `job-radar snapshot`: runs the enabled sources for the neutral starter list (Ashby and Greenhouse boards chosen by a documented rule) merged with an untracked local company list, writes the jobs and the per-source status to an ignored local file and prints a status table. Environment options select sources and the cache mode (`stale`, `force`, `cached`, `off`). The starter list has a schema test; the privacy guard also scans the fixtures of every workspace, fails on API key or bearer values in tracked files, and checks that local data (company list, environment file, snapshot) is ignored and untracked.
- Web app (`apps/web`, Preact and Vite): runs the official sources that allow CORS for the starter list from the browser, with the `fetch` transport (browser revalidation through `no-cache`) and an IndexedDB cache, and shows the jobs in a table with a status per source; sources without CORS are shown as not available in the browser. UI texts come from a typed English dictionary. Filters (region, work model, role presets, text, department, employment type, posting age, salary given, source) and sorting by every column are pure modules, kept in the browser's `localStorage`; the selected region is also handed to the sources. Marks (interesting, applied with date, hidden) and the views open, interesting, applied, hidden and all are pure modules behind a storage interface with a `localStorage` implementation; marked jobs that are no longer advertised stay in their view. Company lists: the user's own list (starting from the starter list) with add, remove, find across board systems (`findCompany`) with one-click add, import and export in the schema of the CLI's `companies.json` (export through a field allowlist, tested to hold no key values), kept in `localStorage`. Model, IndexedDB store, render (happy-dom) and static-build tests.
- Cross-source de-duplication, generic regions and role presets (data in the core), applied by the runner and the snapshot (`JOB_RADAR_REGION`, `JOB_RADAR_ROLE_FILTER`, `JOB_RADAR_ROLES`); local regions, role presets and search terms in an untracked presets file. Tested with worked examples (German and English place names, gender markers).
- Per-source settings: every source takes an optional page limit (`maxPages`) and maximum age (`maxAgeDays`) in `SourceConfig.settings`, with defaults and upper bounds declared by the plugin; the runner enforces the page limit, filters every source by age (undated jobs stay) and hands the run's region to the plugins, which translate the generic regions into their own parameters (Jobicy, SmartRecruiters, Himalayas). Set in the `sources` key of the presets file and through `loadRadar` in the web app (no settings UI yet; the web app passes the region it has selected).
- Finding a company across the board systems: `findCompany` in the core takes a company name, a slug or a board URL and returns the boards that list jobs (system, slug, name on the board, job count; most jobs first). A board URL (or a posting URL) names its system and slug and costs one request; a name is reduced to up to two slug spellings that are tried on every board system, with four requests in flight at most; a slug is also tried as typed on systems where case matters. Ashby, Greenhouse, Lever, Personio, Recruitee, SmartRecruiters and Workable declare how. `job-radar find <query>` prints the result. Tested with a fake transport.
- Sanitized example n8n workflow that rates a posting against a profile.
- Local MCP server (stdio) with two tools: `load_posting` and `split_posting`, which cuts the description into sections with kind hints by fixed rules. A smoke script checks it against the live API.

## In progress

- Nothing at the moment.

## Next

- More sources (see `docs/spec/monorepo-multi-source-radar.md`).
- Company research from public sources with citations (funding, team size, culture).
- Cheat sheet generated from the posting, the research and a local profile.
- MCP tool for company research, once the research exists.
- MCP server over HTTP, so that n8n can call the tools remotely.
- Radar in n8n: several sources, de-duplication, a sheet as application tracker, error handling and notifications.

## Later

- Plugins for Greenhouse and Lever (both have public APIs).
- Fallback plugin for pasted posting text or forwarded emails.
- Matching a CV against a posting's requirements with named gaps.

## Open questions

- LinkedIn without scraping: its terms forbid automated fetching. Options are text the user pastes in or email alerts.
- Company career pages without a public API.
