# @job-radar/cli

The job-radar command line: `fetch` (one posting), `snapshot`, `setup`, `status` and `find`. Step-by-step instructions are in the [Quick start of the main README](../../README.md#4-command-line-cli); this page is the reference.

Run the commands from the repository root with the npm scripts (`npm run fetch`, `snapshot`, `setup`, `status`, `find`); `npm run build` also writes the compiled CLI to `apps/cli/dist`.

## Exit codes and errors

- `fetch` prints one line such as `POSTING_NOT_FOUND: …` to stderr on failure and exits with code 1.
- Wrong usage exits with code 2. `snapshot` exits with 1 when a source loaded nothing (the previous snapshot file is then left as it is) and with 2 for an invalid configuration.
- `find` exits with 1 when no board has jobs.

## Cache

The CLI keeps its cache in a fixed place, whatever the working directory is:

- Linux: `$XDG_CACHE_HOME/job-radar`, or `~/.cache/job-radar`
- macOS: `~/Library/Caches/job-radar`
- Windows: `%LOCALAPPDATA%\job-radar\cache`

(`defaultCacheDirectory()` from `@job-radar/core/node`.) The environment variable `JOB_RADAR_CACHE_DIR` and the flag `--cache-dir <directory>` (`job-radar [--cache-dir <directory>] <posting-url>`) override it, the flag over the variable. `snapshot` uses the same cache directory as `fetch`, not `.job-radar/`.

- Within a board's freshness window (6 hours), a second `fetch` of a posting on the same board sends no request: Ashby's full texts come from its board listing and are kept per job when the board loads.
- A run removes cache entries (listing pages and full texts) older than 30 days before it starts, except in mode `cached`.

## Snapshot

`npm run snapshot` fetches every enabled source for a list of companies and writes the jobs and the status of each source to `.job-radar/snapshot.json` in the working directory. Git ignores `.job-radar/`; job data is never committed or published.

- It prints a table with source, jobs, origin (`loaded`, `unchanged`, `cache` or `old`), the age of cached pages, transferred bytes and a note on what was skipped or failed.
- Its output ends with a `Sources:` block, and `snapshot.json` holds the same list as `credits`: one entry per source that loaded jobs, with its name, its site and the attribution text and link the plugin declares (the same rule as the web footer). It does not list terms links or the "terms not checked" notes of the web footer.
- When `snapshot` skips a source for a missing required key, it prints a one-line hint naming `job-radar setup`.
- The status table's note says how many jobs each source lost to the maximum age, the region, the role filter and de-duplication.

Which sources exist, and what each one does, is in the [main README](../../README.md#sources).

### Companies

Companies come from two lists that are merged:

- the [neutral starter list](../../docs/starter-companies.md) in the repository (a few public Ashby, Lever, Greenhouse, SmartRecruiters, Personio and Recruitee boards; the rule for choosing them is documented there), and
- your own list in `.job-radar/companies.json` (or the file named in `JOB_RADAR_COMPANIES`), which stays on your machine. It is a JSON list of `{ "system": "ashby", "slug": "ExampleCo" }` entries, with an optional `"name"`; a wrong system, slug or extra field is rejected with `INVALID_CONFIG`.

### Environment options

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
| `JOB_RADAR_ENV_FILE` | path | the environment file that `setup` writes and every command reads, instead of `.job-radar/.env` |

## Setup

`npm run setup` (`job-radar setup`) guides you through the configuration in the terminal.

- It lists the sources (official ones on, unofficial ones off and marked) and asks for the key of each chosen source that declares one: what it is for, a link to where you get it, hidden input, one test request, Enter to skip. It ends with a summary.
- It writes the keys and the chosen sources (`JOB_RADAR_SOURCES`) to `.job-radar/.env` (or the file named in `JOB_RADAR_ENV_FILE`), creates the file readable by you only (mode 600) and leaves the keys you skip as they are.
- The file is untracked (git ignores `.env` files and `.job-radar/`). [`.env.example`](../../.env.example) lists the variables with empty values if you prefer to fill the file in by hand.
- The CLI (`fetch`, `snapshot`, `setup`, `status`) and the MCP server read that file at start-up with Node's env-file support; variables that are already set in your shell win. The MCP server looks for `.job-radar/.env` in its working directory, so set `JOB_RADAR_ENV_FILE` to an absolute path when your client starts it elsewhere.
- Neither command prints a key; the test request's failure message names the HTTP status, never the key.

## Status

`npm run status` (`job-radar status`) sends no request. It prints:

- each source, whether it is active, which of its keys are set (yes or no, never the value) and how old its data in the last snapshot is;
- the snapshot's age, the environment file and the cache directory.

The MCP server has no tool that runs sources yet, so it does not report skipped sources.

## Find a company

`npm run find -- <company name, slug or board URL>` (`job-radar find`) looks for a company on the board systems that support it and are among the active sources (unofficial Workable and Recruitee only when `JOB_RADAR_SOURCES` lists them; Ashby, Greenhouse, Lever, Personio, Recruitee, SmartRecruiters, Workable). It prints the system, slug, the name on the board and the number of open jobs, most jobs first. It is not a snapshot and writes nothing.

- A board URL (or a posting URL), with or without `https://`, such as `jobs.lever.co/exampleco`, costs one request; an address that no board system recognizes is rejected with `UNSUPPORTED_URL`.
- A name such as `Example Co GmbH` is reduced to the slugs `example-co` and `exampleco` (a legal form at the end of the name is dropped), each tried on every system, so a query sends at most about 18 requests, never more than four at a time; a slug written with capitals is also tried as typed on systems where case matters.
- A board with no open jobs is not listed, and a probe that fails (network, an answer that cannot be read) is named on stderr, because the company may still have a board there.
- To follow a company, add its system and slug to your company list (`.job-radar/companies.json`) yourself.

## De-duplication, regions and role presets

- Jobs that several sources list are de-duplicated across sources: two jobs are the same when company, title and first location are the same after normalizing (legal forms such as GmbH, gender markers such as (m/w/d), accents and umlauts, city aliases such as Munich/München).
- A board wins over an aggregator; a remote job from an aggregator is also a duplicate of a board job with the same company and title. Same-named jobs within one source stay.
- Regions and role presets are data in `@job-radar/core` (`REGIONS`, `ROLE_PRESETS`). Generic regions: DACH, DACH or remote, Europe, Germany, US, remote worldwide. Generic roles: backend, frontend, full-stack, data, ML/AI, platform/DevOps, engineering management, product, design.
- `inRegion(job, region)`, `matchesRole(title, presets)` and `dedupeJobs(jobs, kinds)` are exported, and `runSources` takes `region`, `roles` (presets or `false`) and `dedupe` options.
- The region matches the job's locations as whole words, ignoring case and accents; remote jobs without a location are only in regions that say so ("DACH or remote"). Role patterns are regular expressions on the lower-cased, accent-free title.

## Your own presets

Your own regions, role presets, search terms and per-source settings live in `.job-radar/presets.json` (untracked). A preset with the id of a generic one replaces it. The search terms are sent to every aggregator, together with those of the active role presets, unless `JOB_RADAR_SEARCH_TERMS` is set, which replaces them:

```json
{
  "regions": [{ "id": "nordics", "label": "Nordics", "places": ["Stockholm", "Oslo"], "remotePlaces": ["Scandinavia"], "remoteWithoutPlace": false }],
  "roles": [{ "id": "technical-writing", "label": "Technical writing", "titlePatterns": ["technical writer"], "excludePatterns": [], "searchTerms": ["Technical Writer"] }],
  "searchTerms": ["Rust Engineer"],
  "sources": { "arbeitnow": { "maxPages": 5 }, "ba": { "maxAgeDays": 14 } }
}
```

An invalid file is rejected with `INVALID_CONFIG` before any request is sent.

### Settings per source

- Every source takes the same two optional settings under `sources`, by source id: `maxPages` (pages per request chain, at least 1) and `maxAgeDays` (only jobs published within that many days, at least 0).
- A source declares its defaults and upper bounds (Arbeitnow 10 pages; SmartRecruiters 10 pages per board; Bundesagentur 3 pages up to 10, 30 days up to 100; Himalayas 3 pages up to 10). A value above a bound fails that source with `INVALID_CONFIG`, and no source reads more pages than the run's hard limit of 50.
- The runner leaves out jobs older than `maxAgeDays` from every source (jobs without a date stay) and counts them as "too old"; a source that can filter by age, such as the Bundesagentur, also asks for that age.
- The selected region (`JOB_RADAR_REGION`) is also handed to the sources, which translate the generic regions into their own parameters (Jobicy, SmartRecruiters, Himalayas); a region of your own, also one that replaces a generic one under its id, gets no such parameters. The region filter applies either way.
- In the library, settings go into `SourceConfig.settings` and `runSources` takes a `now` clock for the age; the web app's `loadRadar` takes `region` and `settings`.

## Docker

`docker/cli.Dockerfile` builds the compiled CLI (see [way 8 of the main README](../../README.md#8-self-hosted-with-docker) for the whole setup). The image's entrypoint is the CLI and its default command is `snapshot`; `docker run --rm job-radar-cli status` and every other command work as on the host.

- **`/data`** is the working directory, so `.job-radar/` (company list, presets, environment file, `snapshot.json`) is `/data/.job-radar/` and lives on the volume. **`/cache`** is `JOB_RADAR_CACHE_DIR`. Both belong to the image's user `node` (uid 1000); a bind mount has to be writable for that user.
- **Keys** come from the environment (`--env-file`, or `env_file:` in compose) or from `/data/.job-radar/.env`; the image holds none. Shell variables win over the file, as everywhere.
- **`schedule`** is the one command the image adds: it runs `snapshot` now and then every `JOB_RADAR_SCHEDULE` (a number and `m`, `h` or `d`, from `5m` to `30d`, for example `6h`) until the container stops. A failed run is logged and the next one still happens. A bad value exits with 2. Cron syntax is not supported.
- Every run writes `snapshot.json` through a temporary file and a rename, so a reader never sees a half-written file.
