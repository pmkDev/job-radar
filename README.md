# job-radar

Job boards such as Ashby and Lever load a posting's text with JavaScript, so a plain request to the posting URL returns metadata but not the job description. job-radar takes a posting URL and returns the full posting in one normalized format by loading it from the platform's public API, without scraping or browser automation. Each platform is a small plugin, and you can use it from the command line, as a TypeScript library, or through a local MCP server for assistants such as Claude Desktop.

## Installation

Requires Node.js 22 or newer.

```bash
git clone https://github.com/pmkDev/job-radar.git
cd job-radar
npm install
```

## Example

```bash
npm run fetch -- https://jobs.ashbyhq.com/Ashby/d46e79d4-43fd-477f-aa06-25b604715223
```

```json
{
  "id": "ashby:d46e79d4-43fd-477f-aa06-25b604715223",
  "source": "ashby",
  "company": "Ashby",
  "title": "Strategy & Operations, Customer Success",
  "department": "Sales",
  "team": "Revenue Operations",
  "employmentType": "FullTime",
  "locations": [
    "Remote - US",
    "Remote - Canada"
  ],
  "workModel": "remote",
  "remote": true,
  "postedOn": "2026-11-02",
  "url": "https://jobs.ashbyhq.com/Ashby/d46e79d4-43fd-477f-aa06-25b604715223",
  "compensation": "$168,500 – $221,875 • Offers Equity • Multiple Ranges",
  "board": "Ashby",
  "descriptionText": "ROLE OVERVIEW\n\nIn this Strategy and Operations, Customer Suc…"
}
```

(The description is shortened here.) `id` is `<source>:<native id>`, `locations` is a list with the main location first, `workModel` is `remote`, `hybrid`, `on-site` or `unknown`, and `url` is the original posting URL, unchanged. Fields the source does not provide (department, team, employment type, posting date, compensation) are left out. This format replaces the earlier one with a single `location` and separate `postingUrl`/`applyUrl` fields.

On failure the CLI prints one line such as `POSTING_NOT_FOUND: …` to stderr and exits with code 1; wrong usage exits with code 2. The same function is available as a library from the `@job-radar/sources` workspace package: `resolvePosting(url, { transport })` returns the full posting or throws a `JobRadarError` (exported by `@job-radar/core`) with a `code` (`UNSUPPORTED_URL`, `POSTING_NOT_FOUND`, `BOARD_NOT_FOUND`, `NETWORK`, `RESPONSE_TOO_LARGE`, `UNEXPECTED_RESPONSE`, `NOT_CACHED`, and `PLUGIN_ERROR` when a plugin's own code throws, which points to a bug in the plugin, not in the source's answer). `transport` is optional; the default is `fetchTransport()` from `@job-radar/core`, which takes `{ fetch, maxBytes, timeoutMs }` (defaults: the global `fetch`, 10 MB, 15 s). An optional `cache` (`{ store }`, for example `memoryCacheStore()` from `@job-radar/core` or `fileCacheStore(directory)` from `@job-radar/core/node`) keeps the loaded job board and the full texts for later runs; the CLI keeps it in a fixed place, whatever the working directory is: `$XDG_CACHE_HOME/job-radar` (or `~/.cache/job-radar`) on Linux, `~/Library/Caches/job-radar` on macOS, `%LOCALAPPDATA%\job-radar\cache` on Windows (`defaultCacheDirectory()` from `@job-radar/core/node`). The environment variable `JOB_RADAR_CACHE_DIR` and the flag `--cache-dir <directory>` (`job-radar [--cache-dir <directory>] <posting-url>`) override it, the flag over the variable. A run (`runSources`, `resolvePosting`) removes cache entries, listing pages and full texts, older than 30 days (`retentionMs`) before it starts, except in mode `cached`; `loadDescription` does not prune. Within the board's freshness window (6 hours) a second `fetch` of a posting on the same board sends no request: Ashby's full texts come from its board listing and are kept per job when the board loads.

For jobs a run returned, `loadDescription(job, { transport, cache, config, region })` from `@job-radar/sources` loads the full text on demand. With a cache, a text is reused for 30 days (`descriptionTtlMs` in the cache options) unless the job's change stamp changes; mode `cached` answers from the cache only. For Ashby the text comes from the board listing, so after a run with the same cache no further request is needed. For an aggregator whose text is only in its listing, a text without a cache entry reloads that listing once; pass the run's `region` (and the source's `config`) so the reload asks like the run did. A source whose `skip` rejects the configuration (for example a missing key) makes no request and fails with `INVALID_CONFIG` and the skip reason. A job whose source has no plugin fails with `UNKNOWN_SOURCE`.

## Snapshot

`npm run snapshot` fetches every enabled source for a list of companies and writes the jobs and the status of each source to `.job-radar/snapshot.json` in the working directory (git ignores `.job-radar/`; job data is never committed or published). It prints a table with source, jobs, origin (`loaded`, `unchanged`, `cache` or `old`), the age of cached pages, transferred bytes and a note on what was skipped or failed. The snapshot uses the same cache directory as `fetch` (`JOB_RADAR_CACHE_DIR` or `--cache-dir <directory>`, see above), not `.job-radar/`. The exit code is 1 when a source loaded nothing (the previous snapshot file is then left as it is), 2 for an invalid configuration. Ashby, Lever, Greenhouse, SmartRecruiters, Personio, Recruitee, Workable, Arbeitnow, Jobicy, Remotive and the Bundesagentur für Arbeit are implemented; unofficial sources are off by default (select them with `JOB_RADAR_SOURCES`). Workable reads the unofficial widget API of a company board (`workable` in `JOB_RADAR_SOURCES`); its terms were not checked, and its full-text request does not allow browsers of other sites, so it runs in Node only. Arbeitnow is an aggregator: its API ignores search and remote parameters, so the snapshot reads its newest 10 pages by default (the setting `maxPages` changes this) and keeps jobs in DACH or remote (the flag, or "Homeoffice" in the location). Its terms ask for a link back to [arbeitnow.com](https://www.arbeitnow.com), moderate use and, for commercial use, contact with Arbeitnow ([API terms](https://www.arbeitnow.com/blog/job-board-api)); you are responsible for complying. Jobicy is an aggregator for remote jobs: the snapshot asks for 100 jobs each for the Jobicy regions of the selected region (`dach`: germany, austria, switzerland; `dach-or-remote`: those plus europe and anywhere; `germany`: germany; `europe`: europe; `us`: usa; `remote-worldwide`: anywhere), or for the newest 100 jobs of every place without a region or with a region of your own, and takes the full text from the listing. Its terms ask to credit Jobicy with a link and to send applicants to each job's original URL (the job's `url`); the snapshot names it ([API docs](https://jobi.cy/apidocs)). Remotive is an aggregator for remote jobs: the snapshot sends one request for the newest 200 jobs (the API has no pages and no place filter, so the region filter of the run applies) and takes the full text from the listing; jobs appear there with a delay of 24 hours. Its terms ask to link every job to its Remotive URL (the job's `url`, unchanged), to name Remotive as the source and not to pass the jobs on to other job boards (Jooble, Google Jobs, LinkedIn); the snapshot names it ([API docs](https://github.com/remotive-com/remote-jobs-api)). The API asks for few requests, so the snapshot and the web app keep its answer for 6 hours instead of the 2 hours of the other aggregators (in the web app, the freshness window in the settings changes this).

The Bundesagentur für Arbeit source (`JOB_RADAR_SOURCES=ba`) is an aggregator behind the unofficially documented Jobsuche API, so it is marked unofficial and is off by default. It needs the public API key that is documented in the [bundesAPI project](https://github.com/bundesAPI/jobsuche-api) (the key is not part of this repository); set it as `JOB_RADAR_BA_API_KEY`. It searches only with the terms of the roles you chose (`JOB_RADAR_ROLES`, or the roles and search terms of your presets file), or with one broad term ("Software") when you chose nothing; `JOB_RADAR_SEARCH_TERMS` overrides both, and the status line names the terms used. It searches for regular jobs (offer type 1) published in the last 30 days by default (setting `maxAgeDays`, 0 to 100), 100 per page and at most 3 pages per term by default (setting `maxPages`, up to 10), and keeps jobs in Germany, Austria, Switzerland and Liechtenstein, and jobs whose places name no country. "Home office possible" maps to hybrid, never to remote. The search holds no full text: the library's `loadDescription(job, { config })` loads it with a second request per job (`config` carries the key). The API has no CORS, so the source runs in Node and through the artifact transport only, and it sends no cache validators. The plugin declares a link to the Bundesagentur's Jobsuche as attribution, which the snapshot names. Its terms have not been checked against the Bundesagentur's own conditions; you are responsible for complying.

SmartRecruiters lists a company's postings from its public Posting API, 100 per page: per country for the regions `dach` (Germany, Austria, Switzerland), `germany` and `us`, and the whole board for every other region or without one (10 pages, 1000 postings, per board by default; a bigger board reaches the page limit, which the status note reports); the text of a posting comes from its detail request. The API allows browsers (CORS). Its [terms](https://developers.smartrecruiters.com/docs/posting-api) have not been checked in detail and the plugin declares no attribution; you are responsible for complying.

Recruitee lists a company's board from its public careers API (`<slug>.recruitee.com/api/offers/`, one request per company, no pagination); the full text (HTML) is in the list. The work model comes from the `remote`, `hybrid` and `on_site` flags (remote wins over hybrid, hybrid over on-site), and the change stamp is `updated_at`. The API allows browsers (CORS) and sends no cache validators, so every run loads the board again. The slug is the company's subdomain, and a posting URL is not resolved yet. The plugin declares no attribution; its [terms](https://docs.recruitee.com/reference/intro-to-careers-site-api) have not been checked in detail and you are responsible for complying. **Recruitee ends on 10 February 2027:** its documentation sets that date as the deadline for a token on every call, and calls without the `Authorization` header then answer 401. The token belongs to the employer (the Recruitee customer), so job-radar cannot get one for arbitrary companies and has no token field. The plugin is therefore marked unofficial, which turns Recruitee off by default (select it with `JOB_RADAR_SOURCES=recruitee`, or switch it on in the settings of the web app, which says so in the settings, the setup and the footer in English and German). A 401 from any source is reported as the error code `UNAUTHORIZED` ("it requires a token or key that is missing or not accepted"), once per source, not retried within the run; the web app shows it as a failed source in its language.

The Adzuna source (`JOB_RADAR_SOURCES=adzuna`) is an aggregator for Germany (`api.adzuna.com/v1/api/jobs/de/search`) and is off by default (the plugin is marked unofficial for that reason): every user brings their own free app id and app key from [developer.adzuna.com](https://developer.adzuna.com/signup), set as `JOB_RADAR_ADZUNA_APP_ID` and `JOB_RADAR_ADZUNA_APP_KEY` (never commit them); without both the source is skipped and sends nothing. The API takes the keys only as query parameters, so every request URL holds them. The core therefore keeps them out of everything it keeps: the cache (keys and entries are stored with the keys replaced, and read back with the current ones), the status and its error messages (a message that carries a key shows `***`), and requests are named by their search term, never by their URL; the web app also keeps them only in the browser's `localStorage` entry for keys and never in an export. Like the Bundesagentur it searches only with the roles chosen in the filters (else with "Software"), 50 jobs per page, newest first, 2 pages by default (setting `maxPages` up to 5), with the maximum age passed to the API. The listing holds a short snippet of each text only; the posting date is `created`, a salary is shown only where the employer gave it (Adzuna's estimates are left out), and the application link is the redirect URL, unchanged. The terms ask for the word "Adzuna" linked to the local Adzuna domain with every job: the plugin's site is `adzuna.de`, so only Germany is supported (other countries need a link per job). The free tier is meant for evaluation ([terms](https://developer.adzuna.com)); you are responsible for complying. Whether browsers may call the API (CORS) could not be checked without a key: the plugin does not declare that they may not, so the web app calls it directly, and a failing call shows as a network error of the source.

The Himalayas source (`JOB_RADAR_SOURCES=himalayas`) is an aggregator for remote jobs and is off by default (the plugin is marked unofficial for that reason): without a key Himalayas answers 429 after a few requests and blocks the client for hours. A key is optional; set it as `JOB_RADAR_HIMALAYAS_API_KEY` (see [himalayas.app/api](https://himalayas.app/api); never commit it). It searches each term of `JOB_RADAR_SEARCH_TERMS`, newest first, with Himalayas' country filter for the regions `dach` (one search per country: Germany, Austria, Switzerland; without a key Germany only, to keep the requests few), `germany` and `us` (the filter, according to its documentation, includes jobs open to people anywhere) and without one for every other region or without a region, 20 per page and one page per term without a key (with a key 3 pages by default, setting `maxPages` up to 10); jobs past their `expiryDate` are left out; the full text (HTML) is in the list. The posting date is Himalayas' `pubDate`, the time of the last update, not of the first publication. Every job links to its application link, unchanged. The API has no CORS, so the source runs in Node and through the artifact transport only, and pages are revalidated with `Last-Modified`. The plugin declares a link to Himalayas as attribution, which the snapshot names. Himalayas' terms ask for the unchanged application link and a visible link to Himalayas as the source, forbid passing jobs on to other job boards and require removing expired jobs; you are responsible for complying.

Companies come from two lists that are merged:

- the [neutral starter list](docs/starter-companies.md) in the repository (a few public Ashby, Lever, Greenhouse, SmartRecruiters, Personio and Recruitee boards; the rule for choosing them is documented there), and
- your own list in `.job-radar/companies.json` (or the file named in `JOB_RADAR_COMPANIES`), which stays on your machine. It is a JSON list of `{ "system": "ashby", "slug": "ExampleCo" }` entries, with an optional `"name"`; a wrong system, slug or extra field is rejected with `INVALID_CONFIG`.

Environment options:

| Variable | Values | Effect |
|---|---|---|
| `JOB_RADAR_SOURCES` | comma-separated source ids, e.g. `ashby` | only these sources (default: every official source) |
| `JOB_RADAR_CACHE_MODE` | `stale` (default), `force`, `cached`, `off` | `force` ignores the freshness window but still revalidates, `cached` uses no network, `off` neither reads nor writes the cache |
| `JOB_RADAR_COMPANIES` | path | local company list instead of `.job-radar/companies.json` |
| `JOB_RADAR_REGION` | `dach`, `dach-or-remote`, `europe`, `germany`, `us`, `remote-worldwide`, or an id from your presets file | keep only jobs in that region, from every source (default: no region filter) |
| `JOB_RADAR_ROLE_FILTER` | `on` (default), `off` | aggregators only: leave out jobs whose title names none of the role presets; boards are never filtered by role |
| `JOB_RADAR_ROLES` | comma-separated preset ids, e.g. `backend,data` | use only these role presets for the filter and the search terms (default: all) |
| `JOB_RADAR_PRESETS` | path | local presets file instead of `.job-radar/presets.json` |
| `JOB_RADAR_SEARCH_TERMS` | comma-separated terms, e.g. `Example Developer, Platform` | search terms for the sources that search (the Bundesagentur; every selected source gets them, the others ignore them); a term cannot contain a comma; replaces the search terms of the role presets and of your presets file |
| `JOB_RADAR_HIMALAYAS_API_KEY` | the Himalayas API key | optional key of the Himalayas source, sent as a bearer token in a request header only; never commit it |
| `JOB_RADAR_ADZUNA_APP_ID`, `JOB_RADAR_ADZUNA_APP_KEY` | the app id and app key of your Adzuna account | the keys of the Adzuna source, which puts them into the request URL (the API takes no header); they are kept out of the cache, the snapshot and every message; without both the source is skipped. Never commit them |
| `JOB_RADAR_BA_API_KEY` | the Jobsuche API key | the key of the Bundesagentur source; without it the source is skipped with "no key". It goes into request headers only; never commit it |

`npm run setup` (`job-radar setup`) guides you through the configuration in the terminal: it lists the sources (official ones on, unofficial ones off and marked), asks for the key of each chosen source that declares one (with what it is for, a link to where you get it, hidden input, one test request, Enter to skip) and ends with a summary. It writes the keys and the chosen sources (`JOB_RADAR_SOURCES`) to `.job-radar/.env` (or the file named in `JOB_RADAR_ENV_FILE`), creates the file readable by you only (mode 600) and leaves the keys you skip as they are. The file is untracked (git ignores `.env` files and `.job-radar/`); [`.env.example`](.env.example) lists the variables with empty values if you prefer to fill the file in by hand. The CLI (`fetch`, `snapshot`, `setup`, `status`) and the MCP server read that file at start-up with Node's env-file support; variables that are already set in your shell win. The MCP server looks for `.job-radar/.env` in its working directory, so set `JOB_RADAR_ENV_FILE` to an absolute path when your client starts it elsewhere. Neither command prints a key; the test request's failure message names the HTTP status, never the key.

`npm run status` (`job-radar status`) prints each source, whether it is active, which of its keys are set (yes or no, never the value) and how old its data in the last snapshot is, plus the snapshot's age, the environment file and the cache directory. It sends no request. When `snapshot` skips a source for a missing required key, it prints a one-line hint naming `job-radar setup`. The MCP server has no tool that runs sources yet, so it does not report skipped sources.

`npm run find -- <company name, slug or board URL>` (`job-radar find`) looks for a company on the board systems that support it and are among the active sources (unofficial Workable and Recruitee only when `JOB_RADAR_SOURCES` lists them; Ashby, Greenhouse, Lever, Personio, Recruitee, SmartRecruiters, Workable) and prints the system, slug, the name on the board and the number of open jobs, most jobs first; it is not a snapshot and writes nothing. A board URL (or a posting URL), with or without `https://`, such as `jobs.lever.co/exampleco` costs one request; an address that no board system recognizes is rejected with `UNSUPPORTED_URL`. A name such as `Example Co GmbH` is reduced to the slugs `example-co` and `exampleco` (a legal form at the end of the name is dropped), each tried on every system, so a query sends at most about 18 requests, never more than four at a time; a slug written with capitals is also tried as typed on systems where case matters. A board with no open jobs is not listed, and a probe that fails (network, an answer that cannot be read) is named on stderr, because the company may still have a board there. The exit code is 1 when no board has jobs. To follow a company, add its system and slug to your company list (`.job-radar/companies.json`) yourself.

Jobs that several sources list are de-duplicated across sources: two jobs are the same when company, title and first location are the same after normalizing (legal forms such as GmbH, gender markers such as (m/w/d), accents and umlauts, city aliases such as Munich/München). A board wins over an aggregator; a remote job from an aggregator is also a duplicate of a board job with the same company and title. Same-named jobs within one source stay. The status table's note says how many jobs each source lost to the maximum age, the region, the role filter and de-duplication.

Regions and role presets are data in `@job-radar/core` (`REGIONS`, `ROLE_PRESETS`, generic ones: DACH, DACH or remote, Europe, Germany, US, remote worldwide; backend, frontend, full-stack, data, ML/AI, platform/DevOps, engineering management, product, design). `inRegion(job, region)`, `matchesRole(title, presets)` and `dedupeJobs(jobs, kinds)` are exported, and `runSources` takes `region`, `roles` (presets or `false`) and `dedupe` options. The region matches the job's locations as whole words, ignoring case and accents; remote jobs without a location are only in regions that say so ("DACH or remote"). Role patterns are regular expressions on the lower-cased, accent-free title.

Your own regions, role presets, search terms and per-source settings live in `.job-radar/presets.json` (untracked). A preset with the id of a generic one replaces it. The search terms are sent to every aggregator, together with those of the active role presets, unless `JOB_RADAR_SEARCH_TERMS` is set, which replaces them:

```json
{
  "regions": [{ "id": "nordics", "label": "Nordics", "places": ["Stockholm", "Oslo"], "remotePlaces": ["Scandinavia"], "remoteWithoutPlace": false }],
  "roles": [{ "id": "technical-writing", "label": "Technical writing", "titlePatterns": ["technical writer"], "excludePatterns": [], "searchTerms": ["Technical Writer"] }],
  "searchTerms": ["Rust Engineer"],
  "sources": { "arbeitnow": { "maxPages": 5 }, "ba": { "maxAgeDays": 14 } }
}
```

Every source takes the same two optional settings under `sources`, by source id: `maxPages` (pages per request chain, at least 1) and `maxAgeDays` (only jobs published within that many days, at least 0). A source declares its defaults and upper bounds (Arbeitnow 10 pages; SmartRecruiters 10 pages per board; Bundesagentur 3 pages up to 10, 30 days up to 100; Himalayas 3 pages up to 10); a value above a bound fails that source with `INVALID_CONFIG`, and no source reads more pages than the run's hard limit of 50. The runner leaves out jobs older than `maxAgeDays` from every source (jobs without a date stay) and counts them as "too old"; a source that can filter by age, such as the Bundesagentur, also asks for that age. The selected region (`JOB_RADAR_REGION`) is also handed to the sources, which translate the generic regions into their own parameters (Jobicy, SmartRecruiters, Himalayas); a region of your own, also one that replaces a generic one under its id, gets no such parameters. The region filter applies either way. In the library, settings go into `SourceConfig.settings` and `runSources` takes a `now` clock for the age; the web app's `loadRadar` takes `region` and `settings`.

An invalid file is rejected with `INVALID_CONFIG` before any request is sent.

See the [roadmap](ROADMAP.md) for what works today and what comes next.

## Web app

`npm run dev` starts the web app ([`apps/web`](apps/web), Preact built by Vite) at `http://localhost:5173/`. Your browser queries the sources directly: the app runs the official sources that allow requests from browsers (CORS) for your company list, which is the [neutral starter list](docs/starter-companies.md) until you change it, asks the sources for the selected region ("DACH or remote" at the start; a change loads again, from the cache within its freshness window) and shows a table with company, title, locations, work model, salary, posting date, source and a link to the original posting (unchanged), plus a status per source: how many jobs it returned, where its pages came from (`loaded`, `unchanged`, `from cache`, `old state`), why it was skipped and what failed. A source without CORS is listed as "not available in the browser", unless the build names a [proxy](#proxy-for-sources-without-cors) that forwards it; unofficial sources are off. Results are kept in the browser's IndexedDB with the same freshness windows as the CLI, so a reload within the window sends no request; after it, the browser revalidates through its own HTTP cache instead of sending `If-*` headers, which would trigger CORS preflights. `npm run build` writes the app as static files (HTML, JavaScript, CSS) to `apps/web/dist`. The table narrows by region (the generic regions, or anywhere), work model, role presets, free text in the title, department or team (all words must appear), department, employment type, posting age (7, 30 or 90 days; jobs without a date stay, show "no date" and are explained by a hint next to the filter), only jobs that state a salary, and source; every column except the link sorts (newest first at the start; jobs without a value come last in both directions; the salary column sorts by the first number in the text, such as `70,000`, `60k`, `€60.000` or `55-65k`; a monthly or hourly figure is not converted). The filters, the sort order and the chosen list are kept in the browser's `localStorage`. Every job can be marked as interesting, applied (dated with the day you marked it, editable) or hidden, and unmarked again with a second click; the buttons above the table switch between the lists open (not applied, not hidden, interesting ones included), interesting, applied, hidden and all, and a list combines with the filters. A marked job keeps a copy of what the source advertised, so it stays in its list as "no longer advertised" once its source stops listing it. That is only said when the source answered completely, left nothing out (page limit, age, role filter, duplicates) and the job lies in the region the jobs were loaded for; otherwise the job just stays in its list. Marks are stored as versioned JSON in the browser's `localStorage` only (in the claude.ai artifact, in its own database; see below), and a save merges with what another tab saved meanwhile; marks the app cannot read (damaged, or from a newer version) are left untouched and not editable. The "Companies" button opens your company list, grouped by board system: remove a company, find one by name, slug or board URL across all board systems that a browser can call (the search of `findCompany`, the same as `job-radar find`) and add a hit with one click, export the list as `companies.json` (the schema of the CLI's file: `system`, `slug` and an optional `name`; only these fields are ever written, so an export never holds an API key) and import such a file (its companies are added, companies already on the list keep their entry, an invalid file changes nothing). The list is kept in the browser's `localStorage`; a stored list the app cannot read is left untouched and not editable. The source column links the name of an aggregator (a source of kind `aggregator`) to its site, and a footer under the table names and links every source (the attribution text and link the plugin declares, else the source's name linked to its site), links its terms and says "terms not yet checked" or "terms not checked in detail" for the sources listed under [Sources and terms](#sources-and-terms). On the first start a setup assistant guides you: choose sources (official ones are on, unofficial ones are off and explained), one card per API key a source declares (explanation, "how to get it" link, hidden input, a test request, skip), an optional company list import and a summary; it is the state machine of the CLI's `job-radar setup` (`@job-radar/core`), so both ask the same questions. The "Settings" button reopens it and changes the sources, the freshness window per source (hours), the maximum age and the page limit per source, and the keys. API keys are stored only in one entry of the browser's `localStorage`, by the name of their environment variable, and are sent to their source in a request header only: they are never part of an export, the IndexedDB cache, a source status or a message (tests check this). A source without CORS (Bundesagentur, Himalayas) cannot be called from a browser, so its key is saved untested (the Bundesagentur's is tested through the proxy when one is configured); in the artifact installed as a desktop app (below) it is tested through curl. The settings file ("Export settings", "Import settings") follows the CLI's `presets.json` for what the web app has an equivalent for, the `sources` key (page limit and maximum age per source); which sources are on and the freshness windows are not exported, and `regions`, `roles` and `searchTerms` of an imported file are ignored. The Bundesagentur searches only with the terms of the roles chosen in the filters, else with "Software", as in the CLI snapshot. The UI is English, or German when your browser prefers it; "Settings" has a language switch ("Same as the browser", English, Deutsch) that is kept in the browser's `localStorage`. Dates, counts and plurals follow the language through `Intl`, text sorts by its rules, and the generic regions and role presets are translated; a region or role you defined yourself keeps its label, and a salary stays as the source words it. French and Spanish are not translated yet.

### Proxy for sources without CORS

[`apps/proxy`](apps/proxy) is a minimal Cloudflare Worker that lets the browser call the Bundesagentur's Jobsuche API, which sends no CORS headers. It forwards GET requests to an allowlist only (the Bundesagentur's search and job detail paths and its `X-API-Key` header), answers only the Pages app (`https://pmkdev.github.io`) and local development servers, applies a rate limit per client address, and stores nothing: no cache, no logs, no job data, keys or search terms. When the web build sets `VITE_JOB_RADAR_PROXY_URL` to the proxy's URL (https, or http on a local address), the app outside claude.ai sends the Bundesagentur's requests through it, runs the source in the browser and tests its key there; unset, the proxy is off. The proxy is deployed by hand with wrangler; its [README](apps/proxy/README.md) has the steps. It has not been deployed yet.

### As a private claude.ai artifact

The same build runs as a private [claude.ai](https://claude.ai) artifact. At start the app checks where it runs (through `window.claude`, the artifact runtime) and picks its transport and storage:

- **Outside claude.ai** (`npm run dev`, a static build, GitHub Pages): as described above, with the Bundesagentur through the proxy when the build names one.
- **Installed as an app** from the Claude desktop app ("Install as app" in the artifact's menu): live queries run through `curl`, which the app starts as a process (the artifact's `desktop` capability with its `full-access` permission; the app asks for it once, after a click on "Allow live queries"). Every source works there, Bundesagentur and Himalayas included, and the setup tests their keys. A request asks for a compressed transfer, follows redirects to https only, revalidates with `If-None-Match`/`If-Modified-Since` (the source may answer 304) and reports the bytes curl received; the timeout and size limit of the other transports apply, and at most 6 requests run at once. The URL, the headers (API keys included) and the body go to curl on its standard input as a config file, never on its command line. Response headers need curl 7.83 or newer; with an older curl the app loads pages in full instead of revalidating them. Without full access the app shows the snapshot view below and says that live queries are off.
- **Anywhere else** (a browser tab, the artifact panel of the Claude apps, a phone): no live queries. "Open a snapshot file" shows a `.job-radar/snapshot.json` that `npm run snapshot` wrote: its jobs, the state of each source and how old it is. The file is read in the browser tab only and not kept; this view has no setup, settings or keys.

Inside the artifact, marks go to the artifact's own database (its `db` capability), one document per mark in the viewer's private part (`data/users/<viewer id>/job-radar/marks`); according to the platform documentation, nobody else with access to the artifact, its owner included, can read it (not yet verified in a live run); where the database or the viewer's id is not available (for example a signed-out view), marks stay in the browser's `localStorage`. API keys, settings, the company list and the filters stay in the browser's `localStorage` in the artifact too: nothing but marks is written to the artifact's database (a test checks that a tested key never reaches it).

Publishing is done by a Claude session that has the Artifact tool, on request, never by CI; the repository and its CI publish no job data:

1. Build the web app: `npm ci`, then `npm run build --workspace @job-radar/web` (writes `apps/web/dist`).
2. Ask the Claude session to publish `apps/web/dist/index.html` as a private artifact, with every file under `apps/web/dist/assets/` as a supporting file at the same relative path (`assets/<file name>`), and with the capabilities `{"db": {}, "user": {}, "desktop": {}}`. The build's `index.html` already carries the desktop manifest (`{"permissions": ["full-access"]}`).
3. To update it, build again and have the session republish to the same artifact URL; asset file names change with every build, so the files of the previous build can be removed. According to the platform documentation, marks in the artifact's database survive a republish (not yet verified in a live run).
4. Open the artifact in the Claude desktop app and choose "Install as app" for live queries.

Never publish a snapshot or any other job data with the artifact; open snapshot files in the browser view instead.

### Adding a language

Each language of the web app is one typed dictionary in [`apps/web/src/i18n`](apps/web/src/i18n); the English one is the source of truth, and the type checker forces yours to have every text.

1. Copy `de.ts` and `de-setup.ts` to `<code>.ts` and `<code>-setup.ts` (for example `fr.ts`), translate the texts, and change `formatsFor("de")` to your language tag in both files. Keep the type `Messages` on the dictionary: a text you miss fails `npm run typecheck`. Give the generic regions and role presets their names in the two lookup tables at the top.
2. In `language.ts`, add the code to `LANGUAGES`, its own name to `LANGUAGE_NAMES` and the dictionary to `DICTIONARIES`.
3. Add a test next to the German ones in `apps/web/test/messages.test.ts` (a count with its plural, a date, a cache age), then run `npm run typecheck` and `npm test`.

## Sources and terms

job-radar fetches postings from the public interfaces of the sources below, on your machine or in your browser. The repository and its CI publish no job data: snapshots are written to an ignored local path only, and the test fixtures are invented. Every source has its own terms; **you are responsible for complying with them**, including Arbeitnow's request to be contacted for commercial use. The summaries below repeat what the plugins declare (a terms link, and an attribution text and link where the source asks for one) and what this README already says about each source; they are not legal advice. Every posting link in the web app is the source's original URL, unchanged.

| Source | Terms or API documentation | What the repository documents |
| --- | --- | --- |
| Ashby | [Public job posting API](https://developers.ashbyhq.com/docs/public-job-posting-api) | Terms not yet checked; no attribution is declared. |
| Greenhouse | [Job Board API](https://developers.greenhouse.io/job-board.html) | Terms not yet checked; no attribution is declared. |
| Lever | [Postings API](https://github.com/lever/postings-api) | Terms not yet checked; no attribution is declared. |
| Personio | [Open job positions](https://developer.personio.de/docs/retrieving-open-job-positions) | Terms not yet checked; no attribution is declared. |
| SmartRecruiters | [Posting API](https://developers.smartrecruiters.com/docs/posting-api) | Terms not checked in detail; no attribution is declared. |
| Recruitee (off by default, ends 10 Feb 2027) | [Careers site API](https://docs.recruitee.com/reference/intro-to-careers-site-api) | Terms not checked in detail; no attribution is declared. From 10 February 2027 every call needs a token of the employer. |
| Workable (unofficial, off by default) | [workable.com](https://www.workable.com) (the terms page was not reachable) | Terms not checked. |
| Arbeitnow (aggregator) | [API terms](https://www.arbeitnow.com/blog/job-board-api) | Asks for a link back to [arbeitnow.com](https://www.arbeitnow.com), moderate use and, for commercial use, contact with Arbeitnow. The plugin declares the attribution "Jobs from Arbeitnow". |
| Jobicy (aggregator) | [API docs](https://jobi.cy/apidocs) | Asks to credit Jobicy with a link and to send applicants to each job's original URL. The plugin declares the attribution "Remote jobs from Jobicy". |
| Adzuna (aggregator, off by default, your own key) | [developer.adzuna.com](https://developer.adzuna.com) | Asks for the word "Adzuna" linked to the local Adzuna domain with every job and the unchanged redirect URL; the free tier is meant for evaluation. The plugin declares the attribution "Jobs by Adzuna" (adzuna.de, Germany only). |
| Remotive (aggregator) | [API docs](https://github.com/remotive-com/remote-jobs-api) | Asks to link every job to its Remotive URL and to name Remotive as the source, forbids passing jobs on to other job boards (Jooble, Google Jobs, LinkedIn) and asks for few requests; jobs are delayed by 24 hours. The plugin declares the attribution "Remote jobs from Remotive". |
| Himalayas (aggregator, off by default) | [himalayas.app/api](https://himalayas.app/api) | Asks for the unchanged application link and a visible link to Himalayas as the source, forbids passing jobs on to other job boards and requires removing expired jobs. The plugin declares the attribution "Remote jobs from Himalayas". |
| Bundesagentur für Arbeit (aggregator, unofficial, off by default) | [bundesAPI Jobsuche documentation](https://github.com/bundesAPI/jobsuche-api) | Terms not checked against the Bundesagentur's own conditions. The plugin declares the attribution "Jobsuche der Bundesagentur für Arbeit". |

The CLI's `snapshot` ends its output with a `Sources:` block and writes the same list as `credits` into `snapshot.json`: one entry per source that loaded jobs, with its name, its site and the attribution text and link the plugin declares (the same rule as the web footer). It does not list terms links or the "terms not checked" notes of the web footer.

## MCP server

The MCP server lets an assistant load a posting from its URL. It runs locally and talks over stdio only; there is no HTTP mode yet. It has two tools:

- `load_posting(url)`: the full posting in the format of the example above.
- `split_posting(url)`: the posting without its description text, plus the description cut into sections by their headings. Each section has a `heading`, a `kind` hint (`must-have`, `nice-to-have`, `requirements`, `responsibilities`, `benefits`, `about-company` or `other`) guessed from the heading alone, and its `text`. The split uses fixed rules, no language model.

Both results carry a notice that the posting text is untrusted data written by a third party. Errors come back as an error result with the same one-line `CODE: message` format as the CLI.

Build the project, then add the server to the Claude Desktop configuration file (`claude_desktop_config.json`). The path below is an invented example; use the absolute path of your clone:

```json
{
  "mcpServers": {
    "job-radar": {
      "command": "node",
      "args": ["/home/alex/projects/job-radar/apps/mcp/dist/mcp.js"]
    }
  }
}
```

```bash
npm run build
```

If Claude Desktop runs on Windows and the clone is inside WSL, start the server through `wsl.exe` instead:

```json
{
  "mcpServers": {
    "job-radar": {
      "command": "wsl.exe",
      "args": ["node", "/home/alex/projects/job-radar/apps/mcp/dist/mcp.js"]
    }
  }
}
```

Restart Claude Desktop after changing the file. `npm run mcp` starts the server from source for development.

To check the server against the live API without Claude Desktop, run `npm run smoke:mcp -- <posting-url>`: it starts the server over stdio, calls both tools and prints a short summary (it needs network access and is not part of the tests). To see how the section split treats real posting texts, put them as `*.txt` files into `test/local/` (ignored by git, never committed) and run `npm run split:local`.

## More

- [`examples/n8n/`](examples/n8n/): an n8n workflow that rates an Ashby posting against a profile and emails the result, with the three nodes the Ashby plugin replaces.
- Layout: an npm workspace with the packages [`packages/core`](packages/core) (posting model, plugin contract, runner, single-posting resolver, `fetch` transport with its timeout and size limits) and [`packages/sources`](packages/sources) (one plugin per job source), and the apps [`apps/cli`](apps/cli), [`apps/mcp`](apps/mcp) and [`apps/web`](apps/web). Repository-wide tests (architecture rules, privacy guard, review gate) live in [`test/`](test).
- Development: `npm run typecheck`, `npm test`, `npm run build` at the root cover every workspace; each workspace has the same three scripts (for example `npm test -w @job-radar/core`). A new workspace under `packages/*` or `apps/*` is picked up automatically (root `npm run build` runs each workspace's own `build`, and a workspace's `tsconfig.build.json` lists the projects it depends on in `references`; the web app is bundled by Vite instead); it only needs the same three scripts. Rules for contributions are in [`CODING_STANDARDS.md`](CODING_STANDARDS.md).
- Every pull request is reviewed automatically on two axes (standards and spec) with the [`code-review` skill by Matt Pocock](https://github.com/mattpocock/skills) (MIT); the policy is in [`REVIEW.md`](REVIEW.md).

## License

[MIT](LICENSE)
