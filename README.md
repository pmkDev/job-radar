# job-radar

[![evals (weekly run)](https://github.com/pmkDev/job-radar/actions/workflows/evals.yml/badge.svg?event=schedule)](https://github.com/pmkDev/job-radar/actions/workflows/evals.yml?query=event%3Aschedule)

The badge shows the last weekly real-model eval on `main` against its committed baseline; red means the run failed or a metric drifted beyond its tolerance ([details](docs/ai-features.md#the-eval-badge)).

job-radar collects job postings from public job-board APIs (Ashby, Lever, Greenhouse, SmartRecruiters, Personio, Recruitee, Workable and several aggregators) into one normalized format. Job boards such as Ashby and Lever load a posting's text with JavaScript, so a plain request to the posting URL returns metadata but not the job description; job-radar loads the full posting from the platform's public API instead, without scraping or browser automation. Each platform is a small plugin.

You can use it in several ways: as a web app (online, or on your own computer), on the command line, through a local MCP server for assistants such as Claude Desktop, as a private claude.ai artifact, and as a TypeScript library.

**Contents:** [Quick start](#quick-start) · [AI providers and your profile](#ai-providers-and-your-profile-web-app) · [Troubleshooting](#troubleshooting) · [Fetch one posting and the library](#fetch-one-posting) · [Sources](#sources) · [Sources and terms](#sources-and-terms) · [More](#more)

## Quick start

Pick the way that fits you. Every local way needs [Node.js](https://nodejs.org) 22 or newer and a clone of the repository (steps in each guide).

| Way | Needs | Where your API keys live |
| --- | --- | --- |
| [1. Online](#1-online-nothing-to-install) | a browser | the browser's storage |
| [2. Web app on your computer](#2-web-app-on-your-computer) | Node.js 22+ | the browser's storage |
| [3. Web app with the local proxy (Bundesagentur)](#3-web-app-with-the-local-proxy-bundesagentur) | Node.js 22+, two terminals | the browser's storage |
| [4. Command line (CLI)](#4-command-line-cli) | Node.js 22+ | `.job-radar/.env` |
| [5. MCP server for Claude Desktop](#5-mcp-server-for-claude-desktop) | Node.js 22+, Claude Desktop | `.job-radar/.env` |
| [6. claude.ai artifact](#6-claudeai-artifact) | a Claude session with the Artifact tool | the browser's storage |
| [7. Deploy the proxy on Cloudflare](#7-deploy-the-proxy-on-cloudflare) | Node.js 22+, a Cloudflare account | none (the proxy keeps nothing) |
| [8. Self-hosted with Docker](#8-self-hosted-with-docker) | Docker with Compose, a reverse proxy that ends TLS | the browser's storage; `.job-radar/.env` for the scheduled CLI |

Two things hold for every way:

- **Keys stay with you.** The web app keeps source keys only in the browser's `localStorage` and AI keys in memory unless you choose to remember them; the CLI and the MCP server read their keys from `.job-radar/.env`. No key is ever committed or exported; it is sent only to its own source or AI provider (through the proxy in way 3). What the app stores and sends is listed on its "Data and privacy" page; see [AI providers and your profile](#ai-providers-and-your-profile-web-app).
- **Most sources need no key.** The Bundesagentur (required), Adzuna (required, your own free account) and Himalayas (optional) are off until you switch them on; where to get each key is shown in the setup.

### 1. Online (nothing to install)

The web app is published at <https://pmkdev.github.io/job-radar/> (GitHub Pages; the [workflow](.github/workflows/pages.yml) deploys it on every push to `main`).

1. Open <https://pmkdev.github.io/job-radar/> in your browser.
2. The first start opens a setup assistant. Choose the sources (official ones are on, unofficial ones are off and explained). For a source that needs a key, an API key card appears: enter the key, or skip it. You can also import a company list; skip it to start with the [neutral starter list](docs/starter-companies.md).
3. Finish with "Done". The app loads the sources and shows a table of jobs and a status per source: how many jobs each returned, where they came from, why it was skipped and what failed.

What works here: every source that allows requests from browsers (CORS). The Bundesagentur and Himalayas show as "not available in the browser"; the Pages build has no proxy yet (see [Troubleshooting](#troubleshooting)).

Your data: marks (interesting, applied, hidden), filters, your company list and keys stay in the browser's storage on this device; nothing is sent to a job-radar server. If the address does not open, the Pages deployment may not have run yet; check the workflow linked above.

**Move your settings to another device.** Keys are never exported, so enter them again on the other device.

1. In "Settings", choose "Export settings"; it writes a file with the page limit and maximum age per source. On the other device, open "Settings" and choose "Import settings".
2. Under "Companies", export your list as `companies.json`; on the other device import that file there (or in the setup assistant).
3. Which sources are on and the freshness windows are not exported; set them again in "Settings".

### 2. Web app on your computer

1. Install Node.js 22 or newer, then clone the repository and install its packages:

   ```bash
   git clone https://github.com/pmkDev/job-radar.git
   cd job-radar
   npm install
   ```

2. Start the web app:

   ```bash
   npm run dev
   ```

3. Open `http://localhost:5173/` (Vite prints the address). You see the same setup assistant and table as online. Stop the server with Ctrl+C.

Your data: the browser keeps it per address, so `http://localhost:5173/` and the online app have separate keys, marks and settings. Move them with "Export settings", "Import settings" and the company export and import, as described in [way 1](#1-online-nothing-to-install); keys are never exported.

To build static files instead, run `npm run build`; the app is written to `apps/web/dist`.

The Bundesagentur still shows "not available in the browser" here. To use it, continue with way 3.

### 3. Web app with the local proxy (Bundesagentur)

The Bundesagentur's API sends no CORS headers, so a browser cannot call it directly. The [proxy](apps/proxy/README.md) (a small Cloudflare Worker) forwards the requests; you run it on your computer. You need way 2's clone, two terminals and the Bundesagentur's public API key (documented in the [bundesAPI project](https://github.com/bundesAPI/jobsuche-api); it is not part of this repository).

1. **Terminal 1**: start the proxy. No Cloudflare login is needed for local development.

   ```bash
   cd apps/proxy
   npx wrangler@4.171.1 dev
   ```

   Wait for `Ready on http://localhost:8787`. Leave this terminal open.

2. **Terminal 2**: in the repository root, start the web app with the proxy's address in the variable `VITE_JOB_RADAR_PROXY_URL`.

   macOS and Linux (bash, zsh):

   ```bash
   VITE_JOB_RADAR_PROXY_URL=http://localhost:8787 npm run dev
   ```

   Windows PowerShell (the variable stays set in that window):

   ```powershell
   $env:VITE_JOB_RADAR_PROXY_URL="http://localhost:8787"; npm run dev
   ```

3. Open the address Vite prints (`http://localhost:5173/`). In "Settings", turn on the Bundesagentur and enter its key ("Test and save" tests it through the proxy). The source then runs in the browser.

Good to know:

- Vite reads the variable **only when it starts**. If you set it later, stop the web app with Ctrl+C and start it again.
- If an old `npm run dev` is still running, it does not know the variable. Vite then refuses to start a second server for the project, or, when another program holds port 5173, starts the new one on `http://localhost:5174/`; read the address Vite prints. Stop the old server first. See [Troubleshooting](#troubleshooting).
- Only the Bundesagentur goes through the proxy. Himalayas stays unavailable in the browser; use the CLI or the artifact as a desktop app for it.
- The proxy answers only local development servers and the Pages app, and keeps nothing: no cache, no logs, no keys.
- Your key stays in the browser's storage and passes through the proxy in a request header only. Export and import of settings work as in [way 1](#1-online-nothing-to-install); keys are never exported.

### 4. Command line (CLI)

1. Clone and install as in [way 2](#2-web-app-on-your-computer) (Node.js 22 or newer).
2. Run the setup. It asks in the terminal:

   ```bash
   npm run setup
   ```

   - It lists the sources (official ones on, unofficial ones off); type a source's number to switch it on or off, then press Enter to continue.
   - For each chosen source that needs a key it shows what the key is for and where to get it, takes the key as hidden input, sends one test request and lets you skip with Enter.
   - It writes the keys and your choice of sources to `.job-radar/.env` in the repository (readable by you only, ignored by git). Do not commit that file.

3. Take a snapshot of the sources for your companies:

   ```bash
   npm run snapshot
   ```

   It prints a table (source, jobs, origin, age, bytes, note) and writes the jobs and the status of each source to `.job-radar/snapshot.json` (ignored by git; job data is never committed). The companies are the [neutral starter list](docs/starter-companies.md) plus your own list in `.job-radar/companies.json`, a JSON list such as `[{ "system": "ashby", "slug": "ExampleCo" }]`, with an optional `"name"`.

4. Look at what is configured:

   ```bash
   npm run status
   ```

   It sends no request. It lists each source, whether it is active, which keys are set (yes or no, never the value), the age of the snapshot, the environment file and the cache directory.

5. Find a company's board to add to your list (a name, a slug or a board URL):

   ```bash
   npm run find -- ExampleCo
   ```

   It prints the board system, slug, name and number of open jobs. Add the system and slug to `.job-radar/companies.json` yourself.

6. Show a snapshot in the artifact: open it as in [way 6](#6-claudeai-artifact) outside the desktop app and use "Open a snapshot file" there.

Your data: keys are in `.job-radar/.env`; the cache is in your user cache directory (`~/.cache/job-radar` on Linux; the others are in the [CLI reference](apps/cli/README.md#cache)). To use the same settings on another computer, copy `.job-radar/companies.json` and `.job-radar/presets.json` (never `.job-radar/.env`) and run `npm run setup` there. The web app's "Export settings" file (page limit and maximum age per source) uses the format of the `sources` key of `presets.json`, and its company export uses the format of `companies.json`; which sources are on is not exported, so choose them again in the setup.

All variables, options, regions and role presets: [apps/cli/README.md](apps/cli/README.md).

### 5. MCP server for Claude Desktop

The MCP server lets an assistant load a posting from its URL. It runs locally over stdio and has two tools, `load_posting` and `split_posting` ([details](apps/mcp/README.md)).

1. Clone and install as in [way 2](#2-web-app-on-your-computer), then build:

   ```bash
   npm run build
   ```

   The server is now `apps/mcp/dist/mcp.js`.

2. Add it to the Claude Desktop configuration file (`claude_desktop_config.json`). The path below is an invented example; use the absolute path of your clone:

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

3. Restart Claude Desktop, then ask the assistant to load a posting from its URL.

Your data: the server reads keys from `.job-radar/.env` in its working directory; set `JOB_RADAR_ENV_FILE` to an absolute path if your client starts it elsewhere. Nothing is exported. To check the server against the live API without Claude Desktop, run `npm run smoke:mcp -- <posting-url>`.

### 6. claude.ai artifact

The same web app runs as a private [claude.ai](https://claude.ai) artifact. A Claude session that has the Artifact tool publishes it on request; CI never does, and no job data is published.

1. Build the web app: `npm ci`, then `npm run build --workspace @job-radar/web` (writes `apps/web/dist`).
2. Ask the Claude session to publish `apps/web/dist/index.html` as a private artifact, with every file under `apps/web/dist/assets/` as a supporting file at the same relative path (`assets/<file name>`), and with the capabilities `{"db": {}, "user": {}, "desktop": {}}`.
3. Open the artifact in the Claude desktop app and choose "Install as app" in its menu. Click "Allow live queries" once; the app then loads every source, Bundesagentur and Himalayas included, through `curl`.
4. To update it, build again and have the session republish to the same artifact URL.

The artifact has no application log: "applied" is a mark with a date there, as before, and no application, mail classification, statistics or demotion patterns exist in it.

What you see depends on where you open it:

- **Installed as an app with full access**: the table, live.
- **Anywhere else** (a browser tab, the artifact panel, a phone): an empty table until you use "Open a snapshot file" and pick a `.job-radar/snapshot.json` from `npm run snapshot` (way 4). The file is read in the tab only and not kept.

Your data: marks go to the artifact's own database (one document per mark, in your private part); keys, settings, the company list and filters stay in the browser's `localStorage`. Export and import of settings work as in [way 1](#1-online-nothing-to-install); keys are never exported. More: [apps/web/README.md](apps/web/README.md#as-a-private-claudeai-artifact).

### 7. Deploy the proxy on Cloudflare

This is for the Bundesagentur in the Pages app or in a web build you serve from your own computer. The deployed proxy answers only the origin `https://pmkdev.github.io` and local development servers (`http://localhost` and `http://127.0.0.1`, any port); a web app on another address gets 403 until the allowlist in `apps/proxy/src/origins.ts` is changed. You need Node.js 22 or newer and a Cloudflare account (the free plan; check that it offers the Workers rate limiting binding). The steps are in [apps/proxy/README.md](apps/proxy/README.md#deploying-by-hand): log in with wrangler, deploy with `npx wrangler@4.171.1 deploy` from `apps/proxy`, check that the proxy refuses what it should, and build the web app with `VITE_JOB_RADAR_PROXY_URL` set to the Worker's URL. The proxy has not been deployed yet, and the Pages workflow does not set the variable yet.

### 8. Self-hosted with Docker

This runs the web app, its proxy and a scheduled snapshot on your own server, next to the ways above (nothing about them changes). The web app is static files behind nginx; a small proxy container replaces the Cloudflare Worker, so the Bundesagentur works in the browser; the CLI container writes `snapshot.json` to a volume. TLS ends at your own reverse proxy. You need Docker with Compose and a clone of the repository.

1. In the repository root, create the file for the CLI's keys and the settings of the compose file:

   ```sh
   mkdir -p .job-radar && cp .env.example .job-radar/.env
   cp .env.docker.example .env
   ```

   Enter the Bundesagentur key in `.job-radar/.env` if you use that source (the same keys as in [way 4](#4-command-line-cli)). Every setting in `.env` is optional and explained there; the web app's own keys are entered in its settings, as always, and stay in your browser.
2. Build and start:

   ```sh
   docker compose -f docker-compose.example.yml up --build -d
   ```

   The web app is now at `http://127.0.0.1:8080`. Only that port is published, and only on this machine; the proxy and the CLI have none.
3. Point your reverse proxy at it, for example `https://jobs.example.com` to `http://127.0.0.1:8080`. The page reaches the proxy under its own address (`/proxy/`), so the proxy needs no domain of its own and no CORS. If your reverse proxy sets `X-Forwarded-For`, set `TRUST_PROXY=2` in `.env` so that each visitor has a rate limit of their own (60 requests a minute); at the default `1`, everyone shares one.
4. Check that it refuses what it should. The first request is allowed on the allowlist (the Bundesagentur answers it, with 403 without a valid key); the others come from the proxy itself:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Sec-Fetch-Site: same-origin' 'http://127.0.0.1:8080/proxy/rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?was=x'
   curl -s -w ' [%{http_code}]\n' -H 'Sec-Fetch-Site: same-origin' http://127.0.0.1:8080/proxy/example.com/        # Target not allowed [403]
   curl -s -w ' [%{http_code}]\n' -H 'Origin: https://other.example.com' http://127.0.0.1:8080/proxy/example.com/  # Origin not allowed [403]
   curl -s -w ' [%{http_code}]\n' -X POST -H 'Sec-Fetch-Site: same-origin' http://127.0.0.1:8080/proxy/example.com/ # Only GET [405]
   ```
5. The `cli` service takes a snapshot at start and then every `JOB_RADAR_SCHEDULE` (6 hours by default); the file is replaced atomically, so a reader never sees half of it. Commands by hand, which leave the scheduled service alone:

   ```sh
   docker compose -f docker-compose.example.yml run --rm cli status
   docker compose -f docker-compose.example.yml run --rm cli snapshot
   docker compose -f docker-compose.example.yml run --rm cli setup
   ```

   The snapshot is `/data/.job-radar/snapshot.json` in the volume `job-radar-data`. To read it from outside (n8n, a script), mount that volume read-only into the other container, or copy it out: `docker compose -f docker-compose.example.yml cp cli:/data/.job-radar/snapshot.json .`.

To let the page call an AI server of your own (vLLM, LiteLLM, Ollama on another host), list its address in `VITE_JOB_RADAR_AI_ENDPOINTS` in `.env` and rebuild; the page's Content Security Policy admits only those addresses and the fixed providers. To let n8n or another remote client call the MCP tools, put `JOB_RADAR_MCP_TOKEN=<the output of openssl rand -hex 32>` into `.job-radar/.env` and start the optional service with `docker compose -f docker-compose.example.yml --profile mcp up --build -d`. It listens on `127.0.0.1:8788`; give it its own host name at your reverse proxy and send `Authorization: Bearer <token>` with every request to `/mcp` ([details](apps/mcp/README.md#over-http)). The images run as an unprivileged user, hold no key (they are built without `.job-radar/`, `.env` files and `profile.local.json`) and keep no request log. Details: [docker/](docker/), [apps/proxy/README.md](apps/proxy/README.md#running-it-on-node-self-hosted), [apps/web/README.md](apps/web/README.md#content-security-policy).

## AI providers and your profile (web app)

Only the web app uses an AI model today; the CLI and the MCP server do not. Everything here is optional: the job table works without a key for any AI provider. There is no job-radar server: profile, CVs, applications and telemetry stay in the browser and in your backup, and a prompt goes only to the provider you chose, after its own press ("Settings > Data and privacy" lists what goes where). The details of every feature are in [docs/ai-features.md](docs/ai-features.md).

**Providers.** The web app can call Anthropic, Gemini, OpenAI and Ollama. You pay the provider yourself. An AI key stays in memory for the visit unless you choose to remember it; use a dedicated key with a spending limit ([Keys](docs/ai-features.md#keys)).

| Provider | Key | Structured output | PDF input | Embeddings | Web search |
| --- | --- | --- | --- | --- | --- |
| Anthropic | required | yes | yes | no | yes |
| Gemini | required | yes | yes | yes | yes (Google Search grounding, as a request of its own: it is not combined with structured output) |
| OpenAI | required | yes (text) | no | yes | no |
| Ollama | optional | yes (text) | no | yes | no |

| Area | What you get | Details |
| --- | --- | --- |
| Setup | Presets assign a provider, a pinned model and a cost limit to every AI task; each call shows its estimate first and asks above the limit. | [Presets and AI tasks](docs/ai-features.md#presets-and-ai-tasks) |
| Profile | CV import from text or PDF with a review of every field, free-text facts, up to three role variants. | [CV import](docs/ai-features.md#cv-import), [Role variants](docs/ai-features.md#role-variants) |
| Matching | "Compute shortlist" ranks postings per role variant; "Explain fit" explains one posting, and its rating feeds the same dataset. | [web app README](apps/web/README.md#shortlist), [Rating from the explanation](docs/ai-features.md#rating-from-the-explanation) |
| Evidence check | Every statement of an explanation, CV line or answer is checked against the posting and the profile (synonym list, embeddings, a judge once calibrated). | [Evidence check](docs/ai-features.md#evidence-check-of-an-explanation) |
| Tailored CV | "Tailor CV" writes a CV from your facts only, with an editor, saved versions, an ATS check and DOCX and PDF export. | [CV generation](docs/ai-features.md#cv-generation-and-tailor-cv), [CV versions](docs/ai-features.md#cv-versions), [Out of scope](docs/ai-features.md#not-part-of-the-tailored-cv-and-answers) |
| Application answers | Drafts answers to pasted application questions sentence by sentence, with the same check, stored with the application. | [Application answers](docs/ai-features.md#application-answers) |
| Applications | An application log with the frozen posting, a status timeline, notes, mail classification, rejection summaries and demotion patterns. | [Applications](docs/ai-features.md#applications), [Demotion patterns](docs/ai-features.md#demotion-patterns) |
| Employer risk | "Research employer" checks six signals with web search, with sources, a cache and a risk penalty on the score. | [Employer research](docs/ai-features.md#employer-research), [Research cache](docs/ai-features.md#research-cache), [Risk penalty](docs/ai-features.md#risk-penalty-and-total-score), [Open positions](docs/ai-features.md#open-positions-per-company), [Citation check](docs/ai-features.md#citation-check-local-not-in-ci) |
| Evals and drift | A weekly real-model eval against a committed baseline (badge above), telemetry per AI call without content, data quality per source. | [Evals](docs/ai-features.md#evals-of-the-explanation), [Baseline](docs/ai-features.md#baseline-and-model-changes), [Telemetry](docs/ai-features.md#telemetry), [Data quality](docs/ai-features.md#data-quality-of-sources) |
| Your data | Backup of all local data without keys, persistent storage, a Content Security Policy and an optional privacy pre-commit hook. | [Data and privacy](docs/ai-features.md#data-and-privacy), [Backup](docs/ai-features.md#backup-and-persistent-storage), [CSP](docs/ai-features.md#content-security-policy), [Privacy guard hook](docs/ai-features.md#privacy-guard-hook) |
| Ollama | Running Ollama on your computer for the published page needs one origin setting per operating system. | [Ollama from the published page](docs/ai-features.md#ollama-from-the-published-page) |

## Troubleshooting

**"not available in the browser" for the Bundesagentur or Himalayas.** Their APIs send no CORS headers, so a browser cannot call them. The Bundesagentur works in the browser through the [proxy](apps/proxy/README.md); Himalayas does not (it is not on the proxy's allowlist).

- Online (Pages): the build has no proxy yet, so the Bundesagentur stays unavailable there. Use [way 3](#3-web-app-with-the-local-proxy-bundesagentur), the [CLI](#4-command-line-cli) or the [artifact as a desktop app](#6-claudeai-artifact).
- Locally: start the proxy and the web app as in [way 3](#3-web-app-with-the-local-proxy-bundesagentur). Set `VITE_JOB_RADAR_PROXY_URL` **when you start** `npm run dev`; Vite reads it only at start, so stop the server (Ctrl+C) and start it again after setting it. It must be an https address, or `http://localhost` / `http://127.0.0.1`; any other value is ignored and the source stays unavailable.
- Himalayas works in the CLI (`JOB_RADAR_SOURCES=himalayas`, key optional) and in the artifact as a desktop app.

**The Bundesagentur is still unavailable although you set the variable (an old `npm run dev` is still running).** Check the address Vite prints when it starts:

- Vite refuses to start a second server for the same project and says `Found another Vite dev process for this project`; stop the old one (Ctrl+C in its terminal) and start again.
- If another program holds port 5173, Vite starts on the next free port, `http://localhost:5174/`, and prints it. Your browser tab may still show the old server on 5173, which does not have the variable. Close the old server, or open the new address.
- The browser keeps settings and keys per address, so `localhost:5174` starts without what you entered on `localhost:5173`.

**An empty table in the claude.ai artifact.** Live queries run only in the artifact installed as an app in the Claude desktop app, with full access ("Allow live queries"). In a browser tab, the artifact panel or on a phone the table stays empty until you open a snapshot file ("Open a snapshot file", a `.job-radar/snapshot.json` from `npm run snapshot`).

**Recruitee needs a token from 10 February 2027.** Recruitee's documentation sets that date as the deadline for a token on every call, and calls without the `Authorization` header then answer 401. The token belongs to the employer, so job-radar cannot get one for arbitrary companies and has no token field. Recruitee is off by default (switch it on in the web app's settings, or with `JOB_RADAR_SOURCES=recruitee`); the web app says so in its settings, setup and footer, in English and German. A 401 from any source is shown as the error `UNAUTHORIZED` ("it requires a token or key that is missing or not accepted"), once per source, and is not retried within the run.

**A source is skipped with "no key".** Run `npm run setup` (CLI, MCP) or open "Settings" in the web app and enter the key. `npm run status` shows which keys are set.

## Fetch one posting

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

(The description is shortened here.)

- `id` is `<source>:<native id>`, `locations` is a list with the main location first, `workModel` is `remote`, `hybrid`, `on-site` or `unknown`, and `url` is the original posting URL, unchanged.
- Fields the source does not provide (department, team, employment type, posting date, compensation) are left out.
- This format replaces the earlier one with a single `location` and separate `postingUrl`/`applyUrl` fields.
- On failure the CLI prints one line such as `POSTING_NOT_FOUND: …` to stderr and exits with code 1; wrong usage exits with code 2.

### As a library

The same function is available from the `@job-radar/sources` workspace package: `resolvePosting(url, { transport })` returns the full posting or throws a `JobRadarError` (exported by `@job-radar/core`) with a `code`.

- **Codes:** `UNSUPPORTED_URL`, `POSTING_NOT_FOUND`, `BOARD_NOT_FOUND`, `NETWORK`, `RESPONSE_TOO_LARGE`, `UNEXPECTED_RESPONSE`, `NOT_CACHED`, and `PLUGIN_ERROR` when a plugin's own code throws, which points to a bug in the plugin, not in the source's answer.
- **`transport`** is optional; the default is `fetchTransport()` from `@job-radar/core`, which takes `{ fetch, maxBytes, timeoutMs }` (defaults: the global `fetch`, 10 MB, 15 s).
- **`cache`** is optional (`{ store }`, for example `memoryCacheStore()` from `@job-radar/core` or `fileCacheStore(directory)` from `@job-radar/core/node`). It keeps the loaded job board and the full texts for later runs. The CLI keeps its cache in a fixed place (see the [CLI reference](apps/cli/README.md#cache)).
- **Pruning:** a run (`runSources`, `resolvePosting`) removes cache entries, listing pages and full texts, older than 30 days (`retentionMs`) before it starts, except in mode `cached`; `loadDescription` does not prune.

For jobs a run returned, `loadDescription(job, { transport, cache, config, region })` from `@job-radar/sources` loads the full text on demand:

- With a cache, a text is reused for 30 days (`descriptionTtlMs` in the cache options) unless the job's change stamp changes; mode `cached` answers from the cache only.
- For Ashby the text comes from the board listing, so after a run with the same cache no further request is needed.
- For an aggregator whose text is only in its listing, a text without a cache entry reloads that listing once; pass the run's `region` (and the source's `config`) so the reload asks like the run did.
- A source whose `skip` rejects the configuration (for example a missing key) makes no request and fails with `INVALID_CONFIG` and the skip reason. A job whose source has no plugin fails with `UNKNOWN_SOURCE`.

### Profile file

`@job-radar/core` defines the profile format that the local profile file (`profile.local.json`, never committed) uses; [`profile.example.json`](profile.example.json) shows it with invented values. Nothing in the CLI or the MCP server reads the file yet.

- A profile has `schemaVersion` (1), `profileId`, `profileVersion` (raised on every change, so cached AI results for an older version are not reused), a `master` part and a list of `variants`.
- `master` holds the facts in six lists (`positions`, `skills`, `languages`, `education`, `certifications`, `contact`). Every fact has a stable `id` that is unique across all lists and may carry `"uncertain": true` until the user has confirmed it.
- A variant holds goals only: `targetRole`, `rolePresets`, `skillWeights` (1 to 5), `conditions` (`regions`, `workModels`, `minimumSalary` with `amount`, `currency` and `period`, `hours` with `partTime` and `hoursPerWeek`, `employmentTypes`, `languagesOfWork`), an optional `seniority` wish (a list of `junior`, `mid`, `senior`, `lead`, `principal`) and `factIds` that refer to facts. A variant that carries facts or refers to a missing fact is invalid. `changeProfile` and `changeVariant` leave a profile with at most `MAX_PROFILE_VARIANTS` (3) variants (a change that adds a fourth throws `INVALID_PROFILE`); reading is not limited.
- `parseProfile(unknown)` and `parseProfileText(text)` return a `Profile` or throw a `JobRadarError` with the code `INVALID_PROFILE` and a message that names the field. `changeProfile` and `changeVariant` return a new profile with the version raised and never change their input.
- Storage: `ProfileStore` (`load`, `save`) in `@job-radar/core` sits on a small `DocumentStore` (`get`, `put`, `remove`, `ids` over JSON values by text id), the shape that later stores of labels, applications and telemetry can use and a backend could implement. `memoryDocumentStore()` is the in-memory implementation. `save` returns the profile with `profileVersion` one above the higher of the stored and the given version, so every save raises it. `load` parses the stored value with `parseProfile`; a damaged value, or one written by a newer schema version, rejects with `INVALID_PROFILE`, and `save` then refuses too, so the stored value is never overwritten (tests check both). The web app keeps the profile in IndexedDB, see [apps/web/README.md](apps/web/README.md#profile-storage).
- Labels: `LabelStore` (`list`, `rate`, `remove`, `criteria`, `setCriteria`, `dataset`, `replaceDataset`) in `@job-radar/core` keeps one rating (0 to 3) of a posting for a role variant, with the day and a frozen `PostingSnapshot` (the posting's fields and full text) that a later change of the rating keeps. `parseLabel(unknown)` and `parseLabelDataset(unknown)` read the versioned label and dataset format (`LABEL_SCHEMA_VERSION`) and throw a `JobRadarError` with the code `INVALID_LABEL` that names the field at fault. `labelStoreOn(documentStore)` is the store on any `DocumentStore`; a stored label that cannot be read rejects with `INVALID_LABEL` and is left as it is. A dataset (`LabelDataset`) is the schema version, the rating `criteria` (a short free text, at most `CRITERIA_MAX_LENGTH` characters; a file without it reads as empty) and the labels; `serializeLabelDataset` writes the file text, `parseLabelDatasetText` reads it and throws `INVALID_LABEL` for text that is no JSON, a newer or unknown schema version and any invalid field, and `replaceDataset` checks a dataset before it changes anything. A real dataset is personal data: keep it in the ignored folder `datasets/local/` (or in a private place); the repository holds only invented datasets in `test/fixtures` folders, and a repository test fails when a dataset file is tracked anywhere else.

### CV extraction

`extractProfile(provider, { model, cvText, uiLanguage })` in `@job-radar/core` turns the text of a CV into a `ProfileDraft`: `master` facts (positions, skills with years, languages, education, certifications, contact) with stable ids built from their content (a readable slug of the title or name, plus a short hash of the whole entry when the slug alone would not tell entries apart: titles in non-Latin scripts, or the same title at one company from different months; so re-extracting the same CV, also with the entries in another order, gives the same ids; only entries that are exactly the same are numbered in order), an estimated `seniority` and `yearsOfExperience`, the `promptVersion` and whether the answer needed a repair. Values the model was unsure about carry `uncertain: true`. The prompt is a versioned module (`CV_EXTRACTION_PROMPT_VERSION`, currently `cv-extraction@3`, with its output schema); it is written in English, asks for text the model composes itself in the UI language and for quotes in the language of the CV. The model's answer is checked against the schema, where a month must match a `pattern` (`YYYY-MM`) so that a malformed month is repaired together with other schema problems, and against the rules of a stored profile (order of dates); an invalid answer gets one repair attempt, then the call throws `INVALID_MODEL_OUTPUT`. Nothing is saved. The CV text goes to the provider only: error messages hold no values from the answer or the CV (tests check this with an answer that echoes the CV, and that nothing is written to the console). Tests run on an invented CV with the fake provider.

`extractProfile` also takes the CV as a PDF (`document` instead of `cvText`, a base64 `application/pdf`); it then throws `UNSUPPORTED_CAPABILITY` before any request for a provider without the `pdfInput` capability (tests check this and that the document reaches the request). `extractFacts(provider, { model, text, uiLanguage, existing })` structures facts the user wrote in free text (prompt `free-text-facts@2`) into a draft of new facts for the same review: their ids are new (none repeats an id of `existing`), a fact that repeats an existing one (same title and company, skill name, language, degree and institution, certification name, or contact kind and value, ignoring case, accents, spaces and hyphens) is left out and counted in `skippedDuplicates`, and the existing facts are not changed (tests check all three). `planProfileExtraction(setting, { cvText | document, uiLanguage })` and `planFactsExtraction(setting, { text, uiLanguage })` plan the one call for the cost guard (`planBulkOperation`) with the model and limit of the task "CV extraction"; a PDF is counted by its size (a page per 50 kB, about 3,000 tokens a page). The app asks the user first when the plan needs confirmation. Profile format errors (`INVALID_PROFILE`) are thrown as `InvalidProfileError`, a `JobRadarError` that also carries `problem` (place, field and rule, never a value) so that an app can word them in its own language.

## Sources

Ashby, Lever, Greenhouse, SmartRecruiters, Personio, Recruitee, Workable, Arbeitnow, Jobicy, Remotive, Adzuna, Himalayas and the Bundesagentur für Arbeit are implemented. Unofficial sources are off by default (select them with `JOB_RADAR_SOURCES` in the CLI, or in the settings of the web app). Companies, filters and environment variables: [apps/cli/README.md](apps/cli/README.md); the web app: [apps/web/README.md](apps/web/README.md).

### Boards (one request chain per company)

- **SmartRecruiters** lists a company's postings from its public Posting API, 100 per page.
  - Per country for the regions `dach` (Germany, Austria, Switzerland), `germany` and `us`, and the whole board for every other region or without one (10 pages, 1000 postings, per board by default; a bigger board reaches the page limit, which the status note reports). The text of a posting comes from its detail request.
  - The API allows browsers (CORS). Its [terms](https://developers.smartrecruiters.com/docs/posting-api) have not been checked in detail and the plugin declares no attribution; you are responsible for complying.
- **Recruitee** lists a company's board from its public careers API (`<slug>.recruitee.com/api/offers/`, one request per company, no pagination); the full text (HTML) is in the list.
  - The work model comes from the `remote`, `hybrid` and `on_site` flags (remote wins over hybrid, hybrid over on-site), and the change stamp is `updated_at`.
  - The API allows browsers (CORS) and sends no cache validators, so every run loads the board again. The slug is the company's subdomain, and a posting URL is not resolved yet.
  - The plugin declares no attribution; its [terms](https://docs.recruitee.com/reference/intro-to-careers-site-api) have not been checked in detail and you are responsible for complying.
  - **Recruitee ends on 10 February 2027:** its documentation sets that date as the deadline for a token on every call, and calls without the `Authorization` header then answer 401. The token belongs to the employer (the Recruitee customer), so job-radar cannot get one for arbitrary companies and has no token field. The plugin is therefore marked unofficial, which turns Recruitee off by default (select it with `JOB_RADAR_SOURCES=recruitee`, or switch it on in the settings of the web app, which says so in the settings, the setup and the footer in English and German).
  - A 401 from any source is reported as the error code `UNAUTHORIZED` ("it requires a token or key that is missing or not accepted"), once per source, not retried within the run; the web app shows it as a failed source in its language.
- **Workable** reads the unofficial widget API of a company board (`workable` in `JOB_RADAR_SOURCES`); its terms were not checked, and its full-text request does not allow browsers of other sites, so it runs in Node only.

### Aggregators

- **Arbeitnow** is an aggregator: its API ignores search and remote parameters, so the snapshot reads its newest 10 pages by default (the setting `maxPages` changes this) and keeps jobs in DACH or remote (the flag, or "Homeoffice" in the location). Its terms ask for a link back to [arbeitnow.com](https://www.arbeitnow.com), moderate use and, for commercial use, contact with Arbeitnow ([API terms](https://www.arbeitnow.com/blog/job-board-api)); you are responsible for complying.
- **Jobicy** is an aggregator for remote jobs.
  - The snapshot asks for 100 jobs each for the Jobicy regions of the selected region (`dach`: germany, austria, switzerland; `dach-or-remote`: those plus europe and anywhere; `germany`: germany; `europe`: europe; `us`: usa; `remote-worldwide`: anywhere), or for the newest 100 jobs of every place without a region or with a region of your own, and takes the full text from the listing.
  - Its terms ask to credit Jobicy with a link and to send applicants to each job's original URL (the job's `url`); the snapshot names it ([API docs](https://jobi.cy/apidocs)).
- **Remotive** is an aggregator for remote jobs.
  - The snapshot sends one request for the newest 200 jobs (the API has no pages and no place filter, so the region filter of the run applies) and takes the full text from the listing; jobs appear there with a delay of 24 hours.
  - Its terms ask to link every job to its Remotive URL (the job's `url`, unchanged), to name Remotive as the source and not to pass the jobs on to other job boards (Jooble, Google Jobs, LinkedIn); the snapshot names it ([API docs](https://github.com/remotive-com/remote-jobs-api)).
  - The API asks for few requests, so the snapshot and the web app keep its answer for 6 hours instead of the 2 hours of the other aggregators (in the web app, the freshness window in the settings changes this).
- **Adzuna** (`JOB_RADAR_SOURCES=adzuna`) is an aggregator for Germany (`api.adzuna.com/v1/api/jobs/de/search`) and is off by default (the plugin is marked unofficial for that reason).
  - Every user brings their own free app id and app key from [developer.adzuna.com](https://developer.adzuna.com/signup), set as `JOB_RADAR_ADZUNA_APP_ID` and `JOB_RADAR_ADZUNA_APP_KEY` (never commit them); without both the source is skipped and sends nothing.
  - The API takes the keys only as query parameters, so every request URL holds them. The core therefore keeps them out of everything it keeps: the cache (keys and entries are stored with the keys replaced, and read back with the current ones), the status and its error messages (a message that carries a key shows `***`), and requests are named by their search term, never by their URL; the web app also keeps them only in the browser's `localStorage` entry for keys and never in an export.
  - Like the Bundesagentur it searches only with the roles chosen in the filters (else with "Software"), 50 jobs per page, newest first, 2 pages by default (setting `maxPages` up to 5), with the maximum age passed to the API.
  - The listing holds a short snippet of each text only; the posting date is `created`, a salary is shown only where the employer gave it (Adzuna's estimates are left out), and the application link is the redirect URL, unchanged.
  - The terms ask for the word "Adzuna" linked to the local Adzuna domain with every job: the plugin's site is `adzuna.de`, so only Germany is supported (other countries need a link per job). The free tier is meant for evaluation ([terms](https://developer.adzuna.com)); you are responsible for complying.
  - Whether browsers may call the API (CORS) could not be checked without a key: the plugin does not declare that they may not, so the web app calls it directly, and a failing call shows as a network error of the source.
- **Himalayas** (`JOB_RADAR_SOURCES=himalayas`) is an aggregator for remote jobs and is off by default (the plugin is marked unofficial for that reason): without a key Himalayas answers 429 after a few requests and blocks the client for hours.
  - A key is optional; set it as `JOB_RADAR_HIMALAYAS_API_KEY` (see [himalayas.app/api](https://himalayas.app/api); never commit it).
  - It searches each term of `JOB_RADAR_SEARCH_TERMS`, newest first, with Himalayas' country filter for the regions `dach` (one search per country: Germany, Austria, Switzerland; without a key Germany only, to keep the requests few), `germany` and `us` (the filter, according to its documentation, includes jobs open to people anywhere) and without one for every other region or without a region. It reads 20 per page and one page per term without a key (with a key 3 pages by default, setting `maxPages` up to 10); jobs past their `expiryDate` are left out; the full text (HTML) is in the list.
  - The posting date is Himalayas' `pubDate`, the time of the last update, not of the first publication. Every job links to its application link, unchanged.
  - The API has no CORS, so the source runs in Node and through the artifact transport only, and pages are revalidated with `Last-Modified`. The plugin declares a link to Himalayas as attribution, which the snapshot names.
  - Himalayas' terms ask for the unchanged application link and a visible link to Himalayas as the source, forbid passing jobs on to other job boards and require removing expired jobs; you are responsible for complying.
- **Bundesagentur für Arbeit** (`JOB_RADAR_SOURCES=ba`) is an aggregator behind the unofficially documented Jobsuche API, so it is marked unofficial and is off by default.
  - It needs the public API key that is documented in the [bundesAPI project](https://github.com/bundesAPI/jobsuche-api) (the key is not part of this repository); set it as `JOB_RADAR_BA_API_KEY`.
  - It searches only with the terms of the roles you chose (`JOB_RADAR_ROLES`, or the roles and search terms of your presets file), or with one broad term ("Software") when you chose nothing; `JOB_RADAR_SEARCH_TERMS` overrides both, and the status line names the terms used.
  - It searches for regular jobs (offer type 1) published in the last 30 days by default (setting `maxAgeDays`, 0 to 100), 100 per page and at most 3 pages per term by default (setting `maxPages`, up to 10), and keeps jobs in Germany, Austria, Switzerland and Liechtenstein, and jobs whose places name no country. "Home office possible" maps to hybrid, never to remote.
  - The search holds no full text: the library's `loadDescription(job, { config })` loads it with a second request per job (`config` carries the key).
  - The API has no CORS, so the source runs in Node, through the artifact transport and, in the web app, through the [proxy](apps/proxy/README.md); it sends no cache validators.
  - The plugin declares a link to the Bundesagentur's Jobsuche as attribution, which the snapshot names. Its terms have not been checked against the Bundesagentur's own conditions; you are responsible for complying.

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

The CLI's `snapshot` ends its output with a `Sources:` block and writes the same list as `credits` into `snapshot.json`; see the [CLI reference](apps/cli/README.md#snapshot).

## Adding a language

Each language of the web app is one typed dictionary in [`apps/web/src/i18n`](apps/web/src/i18n); the English one is the source of truth, and the type checker forces yours to have every text.

1. Copy `de.ts` and `de-setup.ts` to `<code>.ts` and `<code>-setup.ts` (for example `fr.ts`), translate the texts, and change `formatsFor("de")` to your language tag in both files. Keep the type `Messages` on the dictionary: a text you miss fails `npm run typecheck`. Give the generic regions and role presets their names in the two lookup tables at the top.
2. In `language.ts`, add the code to `LANGUAGES`, its own name to `LANGUAGE_NAMES` and the dictionary to `DICTIONARIES`.
3. Add a test next to the German ones in `apps/web/test/messages.test.ts` (a count with its plural, a date, a cache age), then run `npm run typecheck` and `npm test`.

## More

- [Roadmap](ROADMAP.md): what works today and what comes next; its list of open specs is generated from the issues and checked weekly.
- [`examples/n8n/`](examples/n8n/): an n8n workflow that rates an Ashby posting against a profile and emails the result, with the three nodes the Ashby plugin replaces.
- Reference per app: [CLI](apps/cli/README.md), [MCP server](apps/mcp/README.md), [web app](apps/web/README.md), [proxy](apps/proxy/README.md), [evaluation runner](apps/eval/README.md).
- Layout: an npm workspace with the packages [`packages/core`](packages/core) (posting model, plugin contract, runner, single-posting resolver, `fetch` transport with its timeout and size limits) and [`packages/sources`](packages/sources) (one plugin per job source), and the apps [`apps/cli`](apps/cli), [`apps/mcp`](apps/mcp), [`apps/web`](apps/web), [`apps/proxy`](apps/proxy) and [`apps/eval`](apps/eval) (the evaluation runner, with the local citation check). Repository-wide tests (architecture rules, privacy guard, review gate) live in [`test/`](test).
- Development: `npm run typecheck`, `npm test`, `npm run build` at the root cover every workspace; each workspace has the same three scripts (for example `npm test -w @job-radar/core`). A new workspace under `packages/*` or `apps/*` is picked up automatically (root `npm run build` runs each workspace's own `build`, and a workspace's `tsconfig.build.json` lists the projects it depends on in `references`; the web app is bundled by Vite instead); it only needs the same three scripts. Rules for contributions are in [`CODING_STANDARDS.md`](CODING_STANDARDS.md).
- Optional pre-commit hook: `npm run hooks:install` installs a hook that runs the privacy guard tests (`npm run privacy:check`) and stops a commit while the files you have staged contain personal-looking data such as a real email address or a token (it checks the staged content, not unstaged edits); `npm run hooks:remove` removes it again. Nothing changes for you if you do not install it, and `git commit --no-verify` skips it once. An existing pre-commit hook of your own is never overwritten. Running [gitleaks](https://github.com/gitleaks/gitleaks) locally (`gitleaks git --staged`) is recommended as well, but not required; CI runs it on every pull request.
- Every pull request is reviewed automatically on two axes (standards and spec) with the [`code-review` skill by Matt Pocock](https://github.com/mattpocock/skills) (MIT); the policy is in [`REVIEW.md`](REVIEW.md).

## License

[MIT](LICENSE)
