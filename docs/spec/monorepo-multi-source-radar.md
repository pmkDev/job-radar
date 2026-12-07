# Spec: job-radar as a monorepo with a multi-source radar

Status: agreed, not yet implemented. Everything below describes planned work.

## Problem Statement

Today job-radar answers one question: "give me the full text of this one posting URL". It supports one platform (Ashby), and its CLI, library and MCP server all work on a single posting.

Someone who is looking for a job needs more than that. They want to see many open positions from many companies and job boards in one list, filter it down to what fits them (region, work model, role), keep track of which postings they find interesting or have applied to, and later let an AI agent rank the postings against their own profile. Doing this by hand means visiting dozens of career pages, each on a different applicant tracking system, and many of those pages load their content with JavaScript, so a plain request does not even return the job text.

A working prototype of such a radar exists outside this repository as plain JavaScript (eleven sources, a cache with revalidation, cross-source de-duplication and a browser UI). It is not typed, not tested at the level this repository requires, mixes the maintainer's personal search into its defaults, and is not usable by anyone else.

## Solution

The repository becomes a monorepo that turns the prototype into a typed, tested, publicly usable tool, while keeping everything that works today (CLI `fetch`, the library and the MCP tools `load_posting` and `split_posting`).

- One core package holds the posting model, the plugin contract, a runner with cache and revalidation, de-duplication and the HTTP limits. It has no runtime dependencies and runs in browsers and in Node.
- One sources package holds a plugin per job source: seven company boards (Ashby, Greenhouse, Lever, Workable, SmartRecruiters, Personio, Recruitee) and six aggregators (Arbeitnow, Bundesagentur für Arbeit, Jobicy, Himalayas, Remotive, Adzuna).
- Three apps use them: a CLI (fetch one posting, take a local snapshot, guided setup, status), the existing MCP server, and a web app (the radar UI) that is built as static files and runs locally, as a private claude.ai artifact and on GitHub Pages.
- Nothing about any individual's job search lives in the repository. Company lists, role presets, marks, API keys and profiles stay on the user's machine or in their browser.
- Matching a profile against postings with an AI agent is prepared (full posting text per job, a description cache) but gets its own spec.

## User Stories

### Browsing and filtering

1. As a job seeker, I want to see open positions from many companies and job boards in one table, so that I do not visit dozens of career pages.
2. As a job seeker, I want to filter by region (for example DACH, Europe, remote worldwide), so that I only see positions I could take.
3. As a job seeker, I want to filter by work model (remote, hybrid, on-site), so that I can rule out commutes I do not want.
4. As a job seeker, I want to filter by role presets and free text in the title, so that I find the roles that fit me.
5. As a job seeker, I want to filter by department, employment type, posting age, salary information and source, so that I can narrow down a long list.
6. As a job seeker, I want to sort the table by any column, so that I can see the newest or best-paid positions first.
7. As a job seeker, I want each row to link to the original posting unchanged, so that I apply on the company's own page.
8. As a job seeker, I want a posting that appears on a company board and on an aggregator to show up once, preferring the company board, so that duplicates do not clutter the list.
9. As a job seeker, I want same-named postings within one source to stay separate, so that two real openings are not merged.
10. As a job seeker, I want to see per source whether it loaded, came from the cache, was unchanged, failed or was skipped, and why, so that I can trust the list.

### Marks

11. As a job seeker, I want to mark postings as interesting, applied (with date) or hidden, so that I keep track of my search.
12. As a job seeker, I want views for open, interesting, applied, hidden and all postings, so that I can switch between my lists.
13. As a job seeker, I want marked postings that are no longer advertised to stay visible in their view, so that I do not lose my history.
14. As a job seeker, I want my marks stored only in my browser (or in my private artifact's own storage), so that nobody else sees them.

### Companies and sources

15. As a job seeker, I want to keep my own list of companies per board system, so that the radar covers the employers I care about.
16. As a job seeker, I want to find a company across all board systems by name, slug or board URL, so that I do not need to know which system it uses.
17. As a job seeker, I want to import and export my company list and settings as a file (never including API keys), so that I can move them between browsers and the CLI.
18. As a new user, I want a small neutral starter list of companies, so that the radar shows something useful before I configure it.
19. As a contributor, I want to add companies to the starter list by pull request, with a check that rejects malformed entries, so that the list stays clean.
20. As a job seeker, I want to switch sources on and off, so that I control where data comes from.
21. As a job seeker, I want unofficial sources to be clearly marked and off by default, so that I opt into them knowingly.

### Setup and keys

22. As a new user of the web app, I want a guided setup on first start that walks me through choosing sources, entering the API keys some sources need (with a link explaining where to get each key) and optionally importing my company list, so that I am productive in minutes.
23. As a new user, I want to test each key right where I enter it and see whether it works, so that I do not find out later.
24. As a new user, I want to skip any key and still use every other source, so that a missing key never blocks me.
25. As a user, I want to reopen the setup from the settings at any time, so that I can add a key later.
26. As a CLI user, I want the same guided setup in the terminal, with hidden key input, a test request per key and "Enter to skip", writing a local environment file that only I can read, so that the CLI, the snapshot and the MCP server all pick up my keys.
27. As a CLI user, I want a status command that shows which sources are active, which keys are set (yes/no, never the value) and how old the cache is, so that I can diagnose problems.
28. As a CLI user who has not run the setup, I want a one-line hint naming the setup command when a source is skipped for a missing key, so that I know what to do.
29. As a user, I want API keys never written to the cache, logs, error messages, exports or the artifact's shared storage, so that they cannot leak.

### Freshness and load on the sources

30. As a job seeker, I want repeated refreshes within a short time to cause no requests at all, so that the radar is fast and polite.
31. As a job seeker, I want stale entries to be revalidated with conditional requests, so that unchanged boards cost almost no data.
32. As a job seeker, I want a "reload everything" action that ignores the freshness window but still revalidates, so that I can force a check.
33. As a job seeker, I want to keep the last good data when a source fails, marked as an old state, so that a temporary outage does not empty my list.
34. As a user, I want to set the freshness window per source, so that I can trade freshness for load.

### Single posting, CLI and MCP

35. As a user of the CLI, I want `fetch <url>` to keep working for supported posting URLs and return the full posting, so that existing scripts keep working (with the documented format change).
36. As a user of an MCP-capable assistant, I want `load_posting` and `split_posting` to keep working, so that my assistant can still read postings.
37. As a CLI user, I want to take a snapshot of all configured sources into a local file, so that I can use the data offline or load it into my private artifact.
38. As a user, I want the full text of a posting available on demand from every source that offers it, cached for a long time and refreshed when the posting changes, so that a later matching step has the text it needs.

### Web app delivery and language

39. As a visitor, I want to use the radar on GitHub Pages without installing anything, querying the sources directly from my browser, so that I can try it immediately.
40. As the maintainer, I want to publish the same build as a private claude.ai artifact, where live queries go through the desktop app and the browser view shows a snapshot, so that I have one app instead of two.
41. As a user, I want the UI in English by default and in German when my browser prefers it, with a manual switch, so that I can read it comfortably.
42. As a contributor, I want to add a UI language by adding one dictionary file that the type checker forces to be complete, so that translations never silently miss a text.

### Terms of use and attribution

43. As a source operator, I want the radar to name and link my service where my terms ask for it and to link applications to the original URL unchanged, so that my terms are respected.
44. As a user, I want the README to list each source's terms in short, with a link, so that I know my obligations.
45. As the maintainer, I want the repository and its CI never to publish job data, so that the project does not redistribute postings.

### Contributors and maintainers

46. As a contributor, I want to add a new source by writing one plugin with a pure parse function and recorded fixtures, so that I need no network and touch no core code.
47. As a contributor, I want a plugin to declare its credentials, terms and attribution, so that the setup, the UI footer and the checks pick them up automatically.
48. As a maintainer, I want CI to show per package or app what failed, while the ruleset keeps requiring one check, so that failures are easy to locate and the gate stays strict.
49. As a maintainer, I want architecture rules (plugins are pure and independent, the core stays free of Node-only imports outside its Node entry, apps use public package exports) checked automatically, so that the structure does not erode.
50. As a maintainer, I want the review gate to also check claims in package and app READMEs and in docs, so that no README describes something the code does not do.
51. As the maintainer, I want the repository to contain nothing about my own job search (no target companies, no personal role presets, no marks, no profile), so that publishing the repository reveals nothing about me.

## Implementation Decisions

### 1. One plugin contract, pure parsing

- A plugin describes one source. It has an id, a label, a kind (`board` or `aggregator`), a site link, a response format (JSON or XML), whether it is official, its terms (link, plus attribution text and link where the source requires it) and the credentials it needs (id, label, environment variable name, whether required, a "how to get it" link and a hint).
- Listing: a plugin builds the requests for a configuration (`requests`), parses one raw response into job summaries (`parse`), optionally builds the follow-up request for pagination (`next`), optionally filters a job by region (`keep`) and optionally reports why it must be skipped for a configuration (`skip`, for example a missing key).
- Configuration: a source's configuration holds companies, search terms, credentials, its settings and the run's region. There are no per-plugin fields.
- Per-source settings: every source takes the same optional settings, a page limit (`maxPages`, pages per request chain) and a maximum age (`maxAgeDays`, only jobs published within that many days). A plugin declares a default and an upper bound for each where it needs them (for example Arbeitnow 10 pages; Bundesagentur 3 pages and 30 days). Apps set the settings by source id (CLI: the `sources` key of the local presets file; web app: the run options, a settings UI follows with the settings ticket). Untrusted settings are parsed by the core (whole numbers, page limit at least 1, age at least 0, unknown keys rejected).
- Regions in requests: the runner hands the run's region to every plugin. A plugin translates the generic regions into its own parameters where the source can filter by place (for example DACH to Jobicy's geo values germany, austria and switzerland, or to SmartRecruiters' countries de, at and ch). For a region it does not know (a user's own, also one that replaces a generic one under its id) or without a region, it asks without such a filter. There are no per-plugin region settings; the runner's region filter applies either way.
- Full text: a plugin optionally describes the request for a job's full text (`descriptionRequest`) and parses it (`parseDescription`). Sources whose list already contains the full text parse it from there.
- Single posting: a plugin optionally recognizes its posting URLs and extracts the company and native id (`postingFromUrl`). This replaces the current `canHandle`/`fetchPosting` pair.
- Boards additionally support finding a company: recognizing a board URL, probing a slug, counting jobs, and declaring whether slugs are case-insensitive plus a slug hint for the UI.
- Plugins perform no I/O and never import another plugin. All requests go through the runner.

### 2. Posting model

- A job summary has readable field names: id, source, company, title, department, team, employment type, locations (a list), work model (remote, hybrid, on-site or unknown), a remote flag, posting date, original URL (unchanged), compensation text, a board reference for sources that need it to load full text, and an optional change stamp.
- A full posting is a job summary plus its description text.
- Ids are `<source>:<native id>` for every source, without slashes. There is no legacy exception.
- This replaces the current single `location` string with a list of locations and changes the plugin contract. This breaking change is accepted at version 0.x.

### 3. Runner, cache and de-duplication (core)

- The runner runs plugins with a bounded concurrency, follows pagination with a hard page limit, tries fallback URLs (for example Lever's US then EU endpoint), applies region and role filters (role filters only for aggregators), and returns per-source status plus the jobs.
- The runner resolves each source's settings before it calls the plugin: the configured value, else the plugin's default; the plugin receives the resolved values. A value above the plugin's bound, or an invalid one, fails that source with `INVALID_CONFIG` and leaves the rest of the run alone. The runner enforces the page limit (never above the run's hard limit) and leaves out jobs older than the maximum age from every source, jobs without a date included in the result; the status counts them. A source that can filter by age also puts the age into its requests.
- The transport is an interface: a request (URL, method, headers, body) in, a response (status, text, headers, transferred bytes) out. Implementations: `fetch` for browsers and Node, curl through the claude.ai desktop app for the artifact. Timeout and size limits from the current HTTP helper apply to every transport (the size limit must allow aggregator pages of a few megabytes).
- The cache stores the normalized result per request, keyed by method, URL, body and parse context, never by headers. Entries hold fetch time, ETag, Last-Modified, the jobs, the follow-up request without headers, and the transferred bytes; raw responses are not stored.
- Cache modes: `stale` (no request within the freshness window, then a conditional request), `force` (ignore the window, still revalidate) and `cached` (no network). On failure an existing entry is used and the source is reported as partial with an old state.
- Conditional requests send `If-None-Match`/`If-Modified-Since` together with `Cache-Control: max-age=0` in Node (Express-based servers never answer 304 to `no-cache`). In browsers the transport relies on the browser cache (`no-cache` mode) instead, because custom `If-*` headers trigger CORS preflights.
- Default freshness windows: 6 hours for boards, 2 hours for aggregators, configurable per source.
- Storage is an interface with a memory store (tests), IndexedDB (browser), files (Node) and a wrapper that turns storage errors into "no cache".
- A description cache keeps full texts for 30 days and reloads when a job's change stamp changes.
- De-duplication works only across sources, keyed by normalized company, title and first location (legal forms, gender suffixes, umlauts and city aliases normalized). Boards win over aggregators. A remote aggregator job counts as a duplicate of a board job with the same company and title.
- Region and role definitions are data. The repository ships generic ones (regions such as DACH, Europe, Germany, US, remote worldwide; role presets across common tech roles: backend, frontend, data, ML/AI, platform/DevOps, engineering management, product, design). Users add their own presets and search terms locally.

### 4. Package layout and tooling

- npm workspaces. Packages: `core` (with a Node-only subpath for the file cache and Node transport, which its main entry never imports) and `sources` (all plugins, one subpath export per plugin, plus a registry). Apps: `cli`, `mcp`, `web`. A `matching` package is reserved for the matching spec.
- Packages build with the TypeScript compiler through project references, as plain ESM with type declarations and no bundler. Only the web app is bundled, with Vite.
- Tests run with Vitest across all workspaces. Root scripts `typecheck`, `test` and `build` keep their names and cover every workspace; each workspace also has its own.
- The core has no runtime dependencies. The MCP SDK and its schema library stay in the MCP app only.
- No linter is added; architecture rules are checked by a test in the style of the existing privacy guard.

### 5. Web app

- Preact with TSX, built by Vite. The TypeScript 7 compiler typechecks it; no second compiler version.
- Filtering, sorting, marks, the setup flow and settings are plain, tested modules without DOM access. Components only render.
- Storage and transport are injected: browser storage locally and on Pages, the artifact's own database for marks in the artifact, curl through the desktop app as the artifact's transport. API keys always stay in browser-local storage, also inside the artifact.
- Delivery: a static build for local use, the private artifact (published by a Claude session, not by CI) and GitHub Pages. Pages runs live only: each visitor's browser queries the CORS-enabled sources directly; sources without CORS report "not available in the browser", unless the web build names the CORS proxy of decision 12, which then forwards the sources on its allowlist (first the Bundesagentur). No snapshot is hosted.
- Internationalization: English is the default and source of truth; the German dictionary ships with it. Each language is a typed dictionary that must have every key of the English one. Dates, numbers and plurals use `Intl`. Region and role labels are translated through the dictionaries. Layout uses CSS logical properties. French and Spanish are left as "good first issue" tickets.

### 6. Setup and credentials

- One setup flow, driven by the plugins' credential declarations, exists in the web app (shown on first start, reopenable from settings) and in the CLI (`setup`). Steps: choose sources (official ones preselected, unofficial ones off and explained), one step per key with an explanation, a "how to get it" link, a test request and skip, optionally import a company list, then a summary.
- The CLI writes keys to a local environment file with owner-only permissions and keeps existing values that are skipped. CLI, snapshot and MCP read keys from environment variables (`JOB_RADAR_BA_API_KEY`, `JOB_RADAR_HIMALAYAS_API_KEY`), loaded from that file through Node's built-in env-file support, with no extra dependency. An example environment file with empty values is committed.
- A source whose required key is missing is skipped with status "skipped: no key". `status` lists sources, key presence (never values) and cache age.
- Keys go into request headers only. They are never part of cache keys or entries, logs, error messages, exports or the artifact database. The publicly documented Bundesagentur key value is not committed; the docs link to where it is documented.

### 7. Data and privacy

- The repository ships a small neutral starter list of companies (two to three per board system, chosen fresh by a neutral rule such as the board vendor's own board or a large well-known board; not derived from anyone's personal list), validated by a schema test (known system, valid slug, no extra fields). Contributions come by pull request.
- Personal company lists live in an untracked local file for the CLI and in browser storage or the artifact database for the web app. Personal role presets and search terms are local too. There is no default slug list inside a plugin.
- Test fixtures keep the structure of real API responses but use invented companies, slugs, ids and low-entropy texts.
- The privacy guard is extended: no local data files tracked, the starter list matches its schema, fixtures under every package are scanned, and no API key or bearer values appear in code, fixtures or docs.

### 8. Terms, attribution and publishing

- The repository and its CI never publish job data. The snapshot command writes to an ignored local path only. There is no scheduled workflow that produces snapshots, because workflow artifacts of a public repository are downloadable.
- The UI links aggregators in the source column, lists all sources in the footer, and always uses the source's original posting or application URL unchanged.
- Workable (unofficial widget) and Bundesagentur (unofficially documented API) are marked unofficial and off by default. Himalayas is off by default because of its rate limit without a key.
- A "Sources and terms" section in the README summarizes each source's terms with a link and states that users are responsible for complying, including Arbeitnow's request to be contacted for commercial use.
- Requests use a generic user agent without personal identifiers.

### 9. Matching boundary

- No backend is part of this spec, apart from the CORS proxy of decision 12, which forwards requests and holds no data. A self-hosted server mode (static UI, proxy for sources without CORS, MCP over HTTP, scheduled runs) is planned as a later container image with its own spec.
- The matching logic will live in a pure package behind an LLM client interface, so that the same logic can run behind MCP tools, in the browser with a user's own key, through the artifact's "ask Claude" capability or on a server. Where it runs first is decided in the matching spec.
- The MCP server stays a first-class app. This spec only moves it into the monorepo; new tools (for example searching jobs) belong to the matching spec.

### 10. CI, review gate and release

- `ci.yml` runs parallel jobs per workspace (core, sources, cli, mcp, web) plus a repository job (architecture rules, privacy guard, starter-list schema), each with typecheck, test and build where applicable. A final job named `ci` depends on all of them, always runs and fails unless every job succeeded. The ruleset keeps requiring `ci`, `gitleaks` and `review` unchanged. No path filters.
- `gitleaks` is unchanged.
- A separate workflow deploys the web app to GitHub Pages. It is not a required check.
- `REVIEW.md` extends its documentation-claims rule to package and app READMEs and to docs. `CODING_STANDARDS.md` adds: plugins are pure and do no I/O; the core imports no Node-only modules outside its Node entry; apps import packages only through their public exports.
- Changes to workflows, `REVIEW.md` and `CODING_STANDARDS.md` are merged by hand ("manual merge"), as `CLAUDE.md` requires.
- No npm publication for now; all workspaces stay private but are built publish-ready. The repository has one version (0.x), tagged in git with short GitHub release notes per milestone. License stays MIT.

### 11. Migration order

- Strangler approach: `main` stays green and usable after every pull request.
- First the gate changes (review policy, coding standards, CI jobs), then moving the existing code into workspaces without behaviour change, then a tracer bullet through the new plugin contract (Ashby, runner with cache, single-posting resolution and CLI `fetch` on top of it). After that, the other sources, de-duplication, snapshot, setup and status, the web app in slices, the Pages workflow and the documentation can proceed in parallel.
- Issue #16 is closed as completed (its tickets are done). Issue #25 (Greenhouse on the old contract) is closed as superseded by this spec. The n8n example stays unchanged.

### 12. Proxy for sources without CORS (amendment of 2026-12-07)

A deliberate exception to "no backend", approved by the maintainer: the Bundesagentur's Jobsuche API sends no CORS headers, so the browser cannot call it.

- `apps/proxy` is a minimal Cloudflare Worker. The web app sends a proxied source's request as `GET <proxy>/<host>/<path>?<query>`; the proxy forwards it to `https://<host>/<path>?<query>` and streams the answer back with its status and content type.
- It may forward only GET requests to an allowlist of upstreams, each a host, its API paths (checked after URL normalization) and the request headers it may pass on (first: `rest.arbeitsagentur.de`, the search and job detail paths, `X-API-Key`). Every other host, path and method is refused before any upstream request; the CORS preflight is answered by the proxy and never forwarded. Redirects are not followed.
- It answers browsers only from `https://pmkdev.github.io` and local development servers (`http://localhost` and `http://127.0.0.1` on any port), with CORS headers for that origin only; a request without an allowed `Origin` is refused.
- It stores nothing: no cache (every answer is `Cache-Control: no-store`, the upstream request `cache: "no-store"`), no logs (it writes none and Workers Logs are off), no job data, keys, client ids, search terms or request contents. A key the browser sends passes through in its header only. It never repeats the request's URL, headers or key in an answer.
- Abuse protection suited to a free tier: the origin check and Cloudflare's rate limiting binding (60 requests per client address and minute); without the binding the proxy refuses to forward. Its counters are Cloudflare's, kept per location for the period only.
- It passes on no cookies, credentials or client addresses of the browser and sends a generic user agent.
- The web app uses it outside the artifact when its build sets `VITE_JOB_RADAR_PROXY_URL` (https, or http on a local address); unset, the proxy is off and the sources without CORS stay unavailable in the browser. The app's list of proxied sources must match the proxy's allowlist. The plugin contract is unchanged.
- A further source, for example one that needs a user's own key, is added as one allowlist entry (host, paths, key header). The key stays in the browser's storage and passes through in its header, as for the Bundesagentur.
- The proxy is deployed by hand with wrangler from the maintainer's Cloudflare account; no workflow deploys it, and no Cloudflare token or other secret is in the repository.

## Testing Decisions

- A good test exercises behaviour through a public interface and survives refactoring: resolve a URL and get a posting or an error, run sources and get jobs and statuses, apply a filter and get rows. No assertions on private helpers or on call counts of internals. Expected values come from fixtures and worked examples, never from re-running the code's own logic.
- No live network in tests. Plugins are tested with trimmed, invented fixtures that keep the real response structure.
- Seams (agreed):
  1. Plugin parsing: for each plugin, `parse`, `next`, `keep` and `parseDescription` against fixtures.
  2. Runner with a fake transport and a fake clock: freshness window, conditional requests and 304, fallback to the old state, pagination and its hard limit, fallback URLs, errors, keys never in cache entries or error messages.
  3. De-duplication and single-posting resolution (`resolvePosting`).
  4. CLI as a process and MCP over an in-memory transport (prior art: the existing CLI and MCP server tests).
  5. Web: the model modules (filters, sorting, marks, settings, setup flow) without DOM, plus a small render test of the main components.
  6. Proxy: the request handler with a fake upstream and a fake rate limiter (allowlist, methods, origins, preflight, forwarded headers, redirects, rate limit, nothing cached or logged).
  7. Repository: architecture rules, privacy guard (prior art: the existing repository privacy test), starter-list schema, each plugin's terms and credential declarations.
- No browser end-to-end tests in CI for now.

## Out of Scope

- Profile upload and matching postings against a profile (own spec).
- New MCP tools such as searching jobs (matching spec).
- A backend or server beyond the CORS proxy of decision 12, MCP over HTTP, a container image, scheduled runs.
- Publishing packages to npm and a release workflow.
- Hosting snapshots or any job data publicly.
- Translating posting content; UI languages beyond English and German.
- Sources beyond the eleven listed; LinkedIn and career pages without a public API.
- Migrating marks from the earlier prototype.

## Further Notes

- Measured behaviour of the sources that informs the defaults: most company boards and three aggregators answer conditional requests with 304; Workable, Recruitee and the Bundesagentur send no validators. Compression reduces transfers by a factor of 4 to 13, except Personio. Arbeitnow ignores its search and remote parameters, so its plugin reads the newest pages and filters itself. Lever's EU endpoint and Workable's detail call are not verified against a real board yet; Personio boards on newer hosts may need a second host pattern.
- Terms in short: Himalayas allows display with an unchanged application link and a visible source link, forbids passing jobs on to other boards and requires removing expired jobs; Jobicy requires credit with a link and application buttons pointing to the original URL; Arbeitnow asks for a link back, moderate use and contact for commercial use.
