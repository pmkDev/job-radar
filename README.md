# job-radar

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

## AI providers and your profile (web app)

Only the web app uses an AI model today; the CLI and the MCP server do not. Everything here is optional: the job table works without a key for any AI provider.

**Data and privacy.** There is no job-radar server. Open "Settings > Data and privacy" in the web app (English and German) for what stays in the browser, what is sent to which service and when, where keys live and what an export holds. It also says that applications (frozen posting, events, notes and, for a mail, only its class, day and a chosen excerpt) stay in the browser and in the backup, and that mail classification and the rejection summary send only redacted text, or, for the summary, aliased posting texts, to the provider you chose, or nothing when that provider is Ollama on your computer. It is also linked from the notice that appears before a CV is sent. Reference: [apps/web/README.md](apps/web/README.md#data-and-privacy).

**Providers.** The web app can call Anthropic, Gemini, OpenAI and Ollama. You pay the provider yourself.

| Provider | Key | Structured output | PDF input | Embeddings | Web search |
| --- | --- | --- | --- | --- | --- |
| Anthropic | required | yes | yes | no | yes |
| Gemini | required | yes | yes | yes | yes (Google Search grounding, as a request of its own: it is not combined with structured output) |
| OpenAI | required | yes (text) | no | yes | no |
| Ollama | optional | yes (text) | no | yes | no |

The table is what the adapters declare; "Settings > AI providers" shows the same with the reason for each gap and tests each key with one request of a few tokens. Among the features that send prompts are importing a CV, adding facts, suggesting role variants, "Explain fit" on a posting and, with web search, "Research employer" (which sends only the company name and the research request), "Classify mail" (the redacted mail text as shown) and "Summarise rejection patterns" (titles, frozen posting texts and saved excerpts under aliases, no notes or company names), each only after its own press. Embeddings are used by "Compute shortlist" in the web app (see its [README](apps/web/README.md#shortlist)) and, after "Explain fit", to compare the requirement and the quote of statements the synonym list could not decide (only those texts, to the provider of the embedding task, or nothing leaves the page with the browser model), which also sends the postings to rerank to the provider of the reranking task.

**Keys.** An AI key is kept in memory for the visit by default, so a reload forgets it. Only "Remember the key in this browser" writes it, in plain text, to the browser's `localStorage`. A key in a browser can be read by any script on the page and by anyone who uses the browser profile, so use a dedicated key with a spending limit (for example from a provider workspace with a limit). Keys are never exported, cached or shown in messages.

**Presets and AI tasks.** The setup assistant has an optional "AI providers" step: tick the providers you have, enter and test their keys, and a preset ("Anthropic only", "Gemini only", "Ollama only" or "Several providers") assigns a provider and a pinned model to every task, switching off what the providers you have cannot do and saying why (for example employer research with Ollama only, or the judge, which needs a second model family). "Settings > AI tasks" lists every task with an on/off switch, provider, model and cost limit, applies the presets again and warns when the judge and the explanation share a model family. "CV extraction" is used by CV import, facts and variant suggestions, and "Explanation" by "Explain fit" and "Employer research" by "Research employer" on a posting's detail page; the other tasks are configured for later work. The cost limit of "Explanation" is checked before "Explain fit" sends (the estimate is shown before the press, and above the limit, or for a model without a known price, the page asks first; a local Ollama model shows no price but a note that its quality decides the result; a finished explanation is stored in the browser and shown again without a request until the posting text, the profile, the role variant, the prompt or the model changes); the limit of "Employer research" is checked the same way before "Research employer" sends; the limit of "Rejection summary" is shown against the estimate before "Summarise rejection patterns" sends; the limits of "CV extraction" (CV import, facts and variant suggestions), "Mail classification" and "Reranking" are checked the same way before their requests; the limit of the embedding task is checked before a shortlist run embeds on a provider (Gemini): the run first looks up which posting chunks have no stored vector, and when the estimate for those is above the limit, or the model has no known price, it asks ("Embed anyway" or "Rank without embeddings"); declining sends nothing, ranks by keyword search alone and the list says so; a run whose vectors are all stored asks nothing, and the browser model and Ollama cost nothing (the core exports `planEmbedding`); the judge has no feature yet, and CV generation has none in the app yet either (the core has `generateCv`, below).

**Evidence check of an explanation.** Every statement of an explanation is checked without a generative model call (only the judge stage below may make one, and it is not active yet). A quote that is not in the posting (the lookup ignores case, accents, whitespace, line-break hyphenation, curly quotes and dash types) or a fact id that is not in the profile makes the statement "Unsupported". Otherwise the core's `quoteSupportsClaim(claim, quote)` marks it "Supported" when the claim's own words occur in the quote, or when every skill the claim names is named in the quote by a term or a synonym of the shipped skill and synonym list (`SKILL_SYNONYMS`, generic English and German skill vocabulary such as "K8s" for "Kubernetes" and "team lead" for "people management"; case and accents are ignored, whole words only). A statement the list cannot decide goes to the embedding stage when the embedding task under "AI tasks" is on and its model is available (the same setting that matching uses: a provider you set up, or the page model once you have downloaded it; an explanation never starts that download and does not wait for it): the claim and the quote are embedded in one call and compared by cosine similarity. At or above the upper threshold the statement is "Similar"; below the lower threshold it is "Unsupported" (the reason says the quote is not similar to the requirement); between them it is borderline. The thresholds are `DEFAULT_SIMILARITY_THRESHOLDS` in the core (version 1, upper 0.88, lower 0.78, a similarity exactly on the upper one is similar and exactly on the lower one is borderline); they are provisional guesses until they are calibrated on labelled statements, and `explainFit` takes other values in `similarity.thresholds` (invalid ones fail with `INVALID_OPTION` before any request). No embedding call is made for a statement the list or the quote and fact checks already decided, and none at all without an embedder; an embedder that fails leaves those statements unmarked instead of failing the explanation. A borderline statement goes to the judge stage: the "Judge" task under "AI tasks" (a model of another family than the explanation's, switched off when only one family is set up; the settings warn when the two share a family) is asked in one call whether each quote supports its claim, and its answer sets the status ("Supported", or "Unsupported" with the reason that the judge found the quote not to show the requirement). The judge counts only once it is calibrated against your labels, and no calibration exists yet (`explainFit` takes the state as `judge.calibration`; the app always passes "not-calibrated"), so in the app no judge call is made and every borderline statement is "Similar" with the note "not fully checked" (also in German: "nicht vollständig geprüft"). The same note applies when the judge task is off, its estimate (`planJudge`, against the judge task's own cost limit) is above its limit, or the call fails or answers unusably: a failing judge never makes a statement "Supported", the explanation is kept and `explanation.judge` reports what happened (`skipped` with a reason, `judged` or `failed` with an error code). Any other undecided statement (no embedder, or the embedder failed) carries no flag: it is not called unsupported, and the panel says it is not confirmed. A stored explanation keeps the marks it was made with, also when the embedding task is changed later. The same stages work on a single claim without a posting quote: the core's `checkClaimSupport(claim, factIds, facts, { similarity, judge })` first requires every fact id to exist (`checkFactIds`; otherwise "Unsupported"), then looks for the claim's terms in the text of those facts (`checkTermSupport`, the same list and synonyms) and sends what the list cannot decide through the embedding stage and the judge band as described above; `explainFit` uses the same steps. `parseSkillSynonyms` validates a list and fails with `INVALID_CONFIG` for an unknown field, a bad or repeated id, fewer than two terms, an empty term or a term in two entries. Stored explanations from before this check keep their old marks until they are explained again.

**Application answers (core only, no screen yet).** The core's `answerApplicationQuestion(provider, { model, question, variant, master, posting, similarity?, judge? })` drafts the answer to a pasted application form question as sentences, each with the profile fact ids it rests on, under the versioned prompt `application-answer@1`. The answer language follows the posting (German or English, counted from common words; `fallbackLanguage`, English by default, applies when the text does not tell). Every sentence goes through the same evidence check as an explanation: no fact id, or an id that is not in the profile, makes it "unsupported"; so does a sentence that names a skill of the shipped skill list that its facts do not name. Otherwise the list marks it "supported", and what it cannot decide goes through the embedding stage and the judge band as in `explainFit`, or stays "unchecked". An empty question, or one longer than `MAX_QUESTION_CHARS` (2,000), fails with `INVALID_OPTION` before any request; an answer that breaks the schema gets one repair attempt, then fails with `INVALID_MODEL_OUTPUT`. `planApplicationAnswer(setting, options)` gives the cost estimate before the call, against the limit of the "CV generation" task, which the answer uses. The result is a draft to review; nothing is stored or sent. **Stored answers (core and backup only, no screen yet).** The core's `applicationAnswerStoreOn(documentStore)` keeps an answer linked to an application (`applicationId`) with the pasted question and every version: the checked draft first (sentences with fact ids, marks, prompt version and model), then each edit as a new version that leaves the earlier ones unchanged. `save`, `get`, `listFor(applicationId)`, `edit`, `remove`, `dataset` and `replaceDataset` read back what was written, equal. Answers are part of the backup (section `application-answers`): an import checks every answer first and leaves the stored ones untouched when the file is invalid or newer; a stored value that cannot be read is reported with `INVALID_ANSWER` and left as it is. The app does not save a drafted answer yet, so an export has no such section until a screen does.

**CV import.** "Settings > Profile" takes a CV pasted as text or chosen as a PDF (a PDF only for Anthropic or Gemini; Ollama and OpenAI take text). A notice names the provider and model and nothing is sent before you confirm it. You review and correct every extracted field (uncertain ones first) and nothing is saved before you press Save. "Add facts" structures text you write or dictate into new facts for the same review. The profile stays in the browser's IndexedDB.

**Role variants.** "Settings > Role variants" keeps up to three variants (target role, role presets, skill weights and hard conditions such as region, work model, minimum salary and hours). A variant never changes your facts. The tool can suggest variants from your facts after a notice (with the seniority and years of experience your last CV import estimated, until you reload the page); you accept, edit or discard each. Choosing a variant in the sidebar presets the region, work model and role filters. The profile and variants can be exported as `profile.local.json`, the format described under [Profile file](#profile-file).

**CV generation (core only).** The core's `generateCv(provider, { model, variant, master, posting })` asks the provider for a structured CV and returns it: sections (`summary`, `experience`, `skills`, `education`, `languages`) made of lines, each line with the ids of the profile facts it rests on (at least one), plus the schema version (`CV_ANSWER_SCHEMA_VERSION`) and the prompt version (`CV_PROMPT_VERSION`). The model sees only the facts of the variant (all facts when it names none), never name or contact; the prompt allows rephrasing, reordering and the posting's terms where the referenced facts support them. The CV follows the posting's language (German or English, by `postingLanguage`; English when it cannot be told, or set `language`), and the standard headings of that language come from the code (`CV_HEADINGS`). Name and contact are copied from the profile, whatever the model answers. An answer that breaks the schema is repaired once; a second one fails with `INVALID_MODEL_OUTPUT`. The profile is not changed. `planCvGeneration(setting, options)` gives the cost estimate for the "CV generation" task before the call. `generateCv` itself does not check whether the lines are backed by their facts; `checkCvEvidence(cv, master, { similarity?, judge? })` does, as a separate pure step, and returns the CV with a status per line (`supported`, `similar`, `unsupported`, or `unchecked` when the skill list cannot decide and no embedder is given) and `needsAttention`, the list of unsupported lines. A line with no fact id, an id that is not in the profile, or a listed skill its facts do not name (the skill's id is given in `unsupportedTerms`, so a posting term backed through the synonym list, such as K8s for Kubernetes, passes) is `unsupported`. Only text and fact ids are read, so an edited or already checked CV is checked again the same way. Nothing stores the CV, and no screen blocks export yet. The web app has a deterministic DOCX renderer for a structured CV (`renderCvDocx` in `apps/web/src/cv-docx.ts`, library `docx`, loaded on first use as its own chunk; no screen calls it yet): one column, the name as the title and the other contact entries in the next line, then each non-empty section under its standard heading (German or English by the CV's language) with its lines in order, and no table, column, text box or image. The same CV gives the same document content (only the library's own time stamps differ). German umlauts and the rest of Unicode are kept. There is no PDF renderer yet. **ATS checks (core, pure, no screen yet).** `checkAtsLayout(cv, extractedText)` reports four rules as pass or fail, each with a reason: `single-column` (no tab or wide gap in a CV line or in the extracted text), `standard-headings` (every non-empty section uses the standard heading of the CV's language; a non-standard one is named), `extractable-text` (text is present, long enough and not garbled) and `reading-order` (every heading and line is found in the extracted text, in the CV's order, ignoring case, accents and wrapping). The caller extracts the text; nothing renders a PDF yet. `atsKeywordCoverage(cv, mustHaveTerms)` gives the percentage (one decimal) of the posting's must-have terms that the CV's lines name as whole words, ignoring case and through the synonym list, with the found and missing terms; the terms come from the met and missing must-haves of "Explain fit". An empty term list gives `available: false`, never 100 %.

**Backup and persistent storage.** "Settings > Data & setup" exports all local data (profile, variants, ratings, open-position history, applications, demotion patterns, fit explanations, employer research, telemetry records, marks, filters, settings, AI task settings and company list; never keys) as one file and imports it again after checking it. The app asks the browser to keep its data (persistent storage), shows the answer, and reminds you to export when a profile is saved and the last export is more than 14 days old.

**Applications.** Marking a posting "applied" in the web app (outside the claude.ai artifact, which has no application store and keeps the mark as before) also stores an application in the browser database: the posting's fields and full text frozen at that moment, the active role variant, the day and a first event "applied". The posting may later disappear from its source; the application keeps it. Where the text cannot be loaded the application is made without it and says so. Changing the applied date moves the application's date. Removing the applied mark removes an application that holds only "applied"; if it has later events or notes, the app asks whether to discard or keep it. Applied marks from before the application log are migrated on the start: each gets an application with the mark's day and the kept copy of the posting, without text (the application says so), unless an application for the posting exists; the marks stay unchanged and a later start makes nothing again. Marks or applications that cannot be read are reported, never overwritten. Applications are part of the backup; an invalid or newer-version file is rejected before anything is replaced. The core exports `applicationStoreOn(documentStore)`, `parseApplication` and `parseApplicationDataset`. **Application log.** In the web app (not in the claude.ai artifact, which has no application log page or navigation entry) "Applications" in the sidebar opens a page that lists the applications newest first with company, title, status and the day of the last event; the status is the latest event of the timeline. An application opens with its frozen posting (still readable when the posting is no longer advertised), its facts, the role variant, the CV version when linked, a timeline of dated events (acknowledged, invitation, several interviews, offer, rejection) the user can add, edit and remove, and notes. An event on a day that does not exist or before the application is refused. **No answer and overdue** are derived each time the log is shown and never stored: while an application has no rejection and no offer and its last event is more than the period old (30 days unless changed; an event exactly 30 days old is not yet older), the log shows "No answer", or "Overdue" instead once an invitation exists. A new event shows the real status again at once, and changing the period changes the display without rewriting any application. The period is a positive whole number of days under "Applications" in the settings (browser storage, with the other settings; an empty field means 30, anything else is refused); the section appears only where there is an application log. "No answer" is therefore not an event the user adds. The core exports `withEventAdded`, `withEventChanged`, `withEventRemoved`, `withNotes`, `applicationStatus`, `applicationDisplayStatus`, `DEFAULT_NO_ANSWER_DAYS`, `isNoAnswerPeriod`, `lastEventOn` and `applicationsNewestFirst`. **Backfill form.** "Add a past application" on the log page records an application sent before using job-radar: company, job title and the day applied are required, the link is optional but must start with http:// or https://, and the day must be a real day (a day such as 30 February is refused). Every problem is shown beside its field and nothing is stored until all pass. Pasted posting text is stored in the snapshot; without it (or with only whitespace) the application says that its text is missing. The snapshot is made from the form and has no source (source id `backfill`, empty source name, no location, work model not stated), the first event is "applied" on the given day, and no role variant or applied mark is created. The application appears in the log like any other, takes events and notes, and is part of the backup. Adding the same company and title twice makes two separate applications. The core exports `backfilledApplication`, `isBackfilled`, `BACKFILL_SOURCE_ID`. **Paste a mail.** The page has a "Paste a mail" button. It opens a dialog where you paste the text of a mail; "Redact and show preview" then shows it after local redaction, before anything else happens: email addresses, phone numbers (German and international formats, also after labels such as "Tel." or "Phone"), the signature (from a `-- ` delimiter or a German or English sign-off such as "Mit freundlichen Grüßen" or "Best regards" to the end of the mail or to a quoted earlier message; phone-app footers such as "Sent from my iPhone") and, best effort, postal addresses (German and English street endings, a five-digit postcode before a city) are replaced by `[email]`, `[phone]`, `[address]` and `[signature removed]`. Dates, years, times and numbers after a reference label ("Ref.", "Aktenzeichen") stay. The preview names what was removed, says that redaction is best effort and that you check the text, and can be edited. Names in the text are not recognised and stay. Nothing is stored: the mail lives in the dialog until it closes. **Classify a mail.** Below the preview, "Classify mail" sends that text, exactly as shown, and nothing else of the mail, to the provider of the "Mail classification" task under "AI tasks" (Anthropic or Gemini with a key; Ollama on this device, then nothing leaves it, and the dialog says which of the two applies). The core redacts the text once more before the call, so only redacted text reaches a provider; if your edit put something back that redaction removes, the dialog shows the text again and asks you to press the button once more. The answer is validated against a schema (class: acknowledgement, invitation, rejection, question or other; company; role; confidence from 0 to 1) under a versioned prompt (`mail-classification@1`); an invalid answer gets one repair attempt and then ends in a readable message. A company or role the mail does not name is shown as "unknown". A task that is switched off, or whose provider is not set up, answers the press with the reason and sends nothing; a press whose estimate is above the task's cost limit, or whose model has no known price, asks first. Mails longer than 8,000 characters are cut and the result says so. The result is a proposal and is not saved by itself. **Match and confirm a mail.** Below the result, the dialog proposes the application the mail is about. A deterministic similarity of the company and the role the mail names with each application's company and title (no AI; case, legal forms such as GmbH or Ltd and accents are ignored, a one-letter slip or swap or a short form of the name still matches, and the company counts for 70 % when the mail names both) ranks the applications; several applications at one company are told apart by the title. A mail that names no plausible company proposes nothing, and the application is then picked by hand; a mail that names no company is matched on its title alone, which must agree closely. You confirm or change the application, the status (acknowledgement sets "Acknowledged", invitation sets "Invitation", rejection sets "Rejection"; an offer is not a mail class and is chosen by hand, as is "Interview"), the day (today at first) and an optional excerpt: select a passage in the mail text and press "Use selected text", or type one (at most 500 characters; email addresses and phone numbers are removed from it once more when saving). Nothing is written until "Save to the log"; "Cancel" closes the dialog and changes nothing. A saved status adds one event with the status, the day and the excerpt to the application's timeline, where the excerpt is shown under the event and is kept when the event's day or kind is edited; an event before the application is refused. A question or another mail ("Note only") adds no event and changes no status: one line `day · Mail, class: excerpt` is appended to the application's notes. Nothing else of the mail is stored, so nothing else is in the backup. The core exports `rankApplicationsForMail`, `statusForMailClass`, `withMailRecorded` and `MAX_EXCERPT_CHARS`, and `redactMail`, `classifyMail` and `planMailClassification`, which work without Node-only imports. **Statistics.** Below the list, the log shows a "Statistics" section, calculated on this device from the applications without AI (core: `applicationStatistics`, `THIN_GROUP_SIZE`). Three tables group the applications by role variant, by role preset (matched against the frozen title; a title that names several presets counts in each) and by source. Each row shows the number of applications, the answer rate, the invitation rate, the median days from the application to its first answer, and the number of pending applications. Every rate is shown with the counts behind it ("66.7% (2 of 3)"). The answer rate counts applications with any event beyond "applied" (a stored "no answer" is not an event the user adds and does not count); the invitation rate counts applications with an invitation, an interview or an offer. An application without any answer that is not older than the no-answer period is pending and left out of the rates; one older than the period ("No answer") counts as unanswered, and an "overdue" one has an invitation and so counts as answered and invited. An application that was acknowledged and then went silent shows "No answer" in the list but counts as answered, because it has an event beyond "applied". A group with fewer than 5 rated applications (not counting pending ones) is marked "thin". Applications without a variant, without a role preset named by the title, or without a known source (an empty source label) form a "None" group of their own. The median time uses the first answer, in whole days, and is the mean of the two middle values for an even number. The section follows the no-answer period of the settings and is not shown while the log is empty. **Rejection patterns.** Below the statistics, "Rejection patterns" has a button "Summarise rejection patterns" that asks an AI model which reasons recur across your rejected applications (core: `rejectionSummaryScope`, `planRejectionSummary`, `summarizeRejections`; the task "Rejection summary" under "AI tasks", Anthropic Sonnet by default, limit 0.25 USD). It never runs by itself and nothing is sent when the page loads. Pressing the button first shows what would be sent and the estimate: the provider and model, how many rejected postings and saved excerpts (the titles and frozen texts of the postings, each cut at 3,000 characters, and the excerpts you saved from mails, run through the mail redaction once more; never your notes, company names, links or dates), the estimated cost against the limit of the task (a local Ollama model says it runs on this device and costs nothing; a model without a known price says the cost is unknown), and that only the newest 30 rejected applications are covered when there are more. The call is made only after you press "Send and summarise", also when the estimate is within the limit; above the limit the text says so and the same press confirms it. An application counts as rejected when its timeline has a rejection event. With fewer than 3 rejected applications the press explains and sends nothing. The model answers under a versioned prompt (`rejection-summary@2`) with up to six themes, each with a title, one or two sentences, the applications it rests on, which it names by aliases, and optionally a suggested demotion pattern (a label and up to three regular expressions); an invalid answer gets one repair attempt and then ends in a readable message. The core checks every theme against the applications it sent: aliases it did not send are dropped, and a theme that does not rest on at least two applications of the log is left out and counted ("1 reason was left out"). The result lists each theme with links to the applications it relies on, says that a posting does not tell you why a company declined, and is not saved: it is gone when you leave the page, and it creates or changes no demotion pattern by itself. **Suggested patterns.** A theme with a suggested pattern shows it under the theme as an inactive suggestion: the label, the patterns, the evidence (the theme and the applications above) and the weight it would get. A suggestion is in no pattern list and so has no effect on any score or shortlist order until you press "Accept and activate", which adds it to "Demotion patterns" as a new entry that is switched on, with the default weight of 10 % (change or remove it in the settings; the scores use the new list at once). Accepting runs the same check as the list editor: a suggestion with a pattern that is empty, too short or long, not a regular expression, too broad or slow is shown as unusable with the reason per pattern, and its accept button is disabled. "Ignore" stores the suggestion's patterns (case and order ignored) in the browser (section `ignored-pattern-suggestions` of the backup), so that it is not offered again after a new summary or a restart; a suggestion whose patterns are already in the list is not offered either. Without browser storage no suggestion is shown; a stored pattern list that cannot be read is left untouched and nothing is added. The core exports `acceptSuggestion`, `pendingSuggestions`, `patternSuggestionFrom` and `patternSetKey`.

**Demotion patterns.** In the web app (where there is an application log, so not in the claude.ai artifact) "Demotion patterns" in the settings keeps a list of requirements that, in your experience, lead nowhere (for example years of people management). An entry has a label, one or more patterns (regular expressions, one per line, matched without regard to case and accents), a weight (a whole number of percent from 1 to 30) and a switch on or off. A pattern is refused with its reason when it is empty, shorter than 3 or longer than 200 characters, not a valid regular expression, too broad (it matches the empty text or at least three of eight unrelated sample sentences), or nests unbounded repeats such as `(a+)+` or `(a|aa)+` (they can take exponential time); the same check runs when the list is read from storage or imported. The editor has a test box: paste a text (a made-up sample is offered) and the matches of the patterns being edited are highlighted; nothing is stored or sent. Matching is bounded: only the first 20,000 characters of a text are searched (the test box says so), and a pattern that takes longer than 100 ms on a text is skipped and named while the others still apply (one regular expression run cannot be interrupted, so this is checked after the run; the nested-repeat check and the text limit are what keep a run short, and other slow shapes such as `a*a*a*b` are not detected). The list is kept in browser storage and is part of the backup (section `demotion-patterns`); an import checks every entry before it replaces the list. **Pattern penalty.** Patterns that are switched on are matched deterministically (no AI) against the loaded text of a posting: each matching entry costs its weight once, together at most 30 %, and the penalty combines multiplicatively with the fit and the employer risk penalty: total = fit × (1 − risk penalty) × (1 − pattern penalty), rounded (for example fit 80, risk 10 %, patterns 25 % give 80 × 0.90 × 0.75 = 54). A matching posting is demoted, never removed; without an active pattern, or for a posting whose text is not loaded, the score is unchanged. In the shortlist the pattern penalty is shown beside the total, and a posting whose text could not be loaded is marked "text not loaded"; the list is ordered by the combined total. In the explanation of a posting the matched entries are listed with the matching text and their points, and the penalty is a figure of its own apart from the fit and the risk penalty. Changes to the list apply after the settings are closed. Suggestions from rejections are described under "Rejection patterns". The core exports `parseDemotionPatterns`, `patternProblem`, `findPatternMatches` and `matchPatterns` (which also returns the skipped patterns and whether the text was cut), and `assessPatterns` and `combinedTotal` for the penalty (`orderShortlistByTotal` takes the patterns and the loaded texts as an optional fourth argument).

**Telemetry.** The web app records one entry per AI call in the browser database (IndexedDB, object store `telemetry`): start time, provider, model, task and prompt version when known, latency, tokens, estimated cost, schema failures, retries and cache hit, and the error code of a failed call. Never the prompt, the answer, a document, a key or an error message. Today the key test and the calls that go through the app's provider factory leave records; the task and prompt version are not set there yet, and the rerank cache hits are not reported in the app yet. Nothing is sent anywhere and the page's Content Security Policy is unchanged. The records are part of the backup (section `telemetry`); an invalid or newer-version section rejects the whole import before anything is replaced, and a record with a field the format does not know (a prompt, say) is invalid. "Settings > Telemetry" (English and German) shows the records: the estimated cost per month and task, and the error rate, median and 95th-percentile latency and cache hit share per task and provider, with an "Export as JSON" button that saves all records as one file (`job-radar-telemetry-<date>.json`, the same schema and fields as the backup section). The page says that all costs are estimates and that nothing is sent anywhere. The error rate is the share of calls sent to a provider that failed or had an answer that did not follow the schema; cache hits are in neither the error rate nor the latency. The figures are pure functions of the core: `costByMonthAndTask`, `callQuality` and `qualityByTaskAndProvider`. The core also exports `TelemetryStore`, `memoryTelemetryStore`, `parseTelemetryDataset` and `telemetrySinkOn(store)`.

**Open positions per company.** After each live load the web app records, per company board (by `companyIdentity`), how many positions are open: at most one count per board and day (a second load the same day replaces it), kept for 24 months in the browser database and part of the backup. Only a board source that answered completely counts (no error, no page limit, no item the plugin could not read), so a failed or skipped source never records a zero. The count is what the source listed, before the age, region and role filters of the view (`SourceStatus.openPositions`), so a board records under the default region filter too. A configured company that a complete source lists no job for records 0, so that the trend shows the drop (unless a source that did not answer completely listed it). If the stored history of a company cannot be read, only that company is skipped, the rest is recorded and the page names the company. The detail page states the trend ("12 open positions, 4 weeks ago 7. The number is growing."); `openPositionTrend` needs at least 3 observations over at least 14 days, the latest at most 30 days old, and otherwise the page says the history is still too short. The core exports `openPositionStoreOn(documentStore)`, `openPositionCounts`, `recordOpenPositions` and `openPositionTrend`.

**Rating from the explanation.** Under each explanation the page offers the same 0-to-3 rating as the list and the detail view, for the explained posting and role variant: it creates or changes the same label (the first one freezes the posting's fields and full text, a later change keeps that snapshot), shows an existing rating of that variant, and can remove it, so the feedback goes into the same dataset. It appears only where the page can rate (a label store and a profile). The explanation's own score is shown as "Fit score" in a section of its own, and the risk breakdown below repeats that figure under the same name beside the penalty and the total score, which never replace it.

**Risk penalty and total score.** The core's `assessRisk(fit, signals)` turns a fit (0 to 100) and the known employer signals into a penalty and a total: total = fit × (1 − penalty), rounded. The six signals are company size, funding, legal disputes, layoffs, ratings and growth; a signal that is not given is unknown, adds nothing and is counted ("5 of 6 signals unknown"). Each finding that points to risk costs the points of `RISK_WEIGHTS`, a table by company size class (under 50, 50 to 250, 250 to 1000, over 1000 employees, and an `unknown` row equal to 50 to 250 that applies while the size is unknown); the sum is capped at 30 points. `parseRiskWeights` validates a table (every weight a whole number of points from 0 to the cap, so an edited table cannot raise the cap). In the web app "Settings > Risk weights" edits the table by size class and finding, with the defaults beside the values and a reset; the edited table applies at once to every explanation and every stored research result without a request, and is kept in the browser and in the backup file. The growth signal is fed from the app's own data (`growthSignal(openPositionTrend(...))`: a shrinking trend costs points, a growing or stable one none, too little history is unknown); company size, funding, layoffs, legal disputes and employer ratings are fed by the employer research below; a rating stays unknown unless the search cites it. A low rating costs points from the same table (`rating.low`: 6, 5, 4 and 3 points for under 50, 50 to 250, 250 to 1000 and over 1000 employees); a fine one costs nothing. Each kind of legal dispute (with customers, employees, competitors or authorities) costs its own points from the same table, so the same dispute costs fewer points at a larger company (with customers: 10, 8, 6 and 3 points for under 50, 50 to 250, 250 to 1000 and over 1000 employees); `assessRisk` takes the legal signal once per kind and lists each dispute with its kind and source (`RiskSignalLine.disputes`). The detail page shows fit, penalty and total next to each other in the fit explanation of the web app, without any AI call of its own.

**Employer research.** `assessEmployer(provider, { model, company, history })` researches one company with the provider's web search (the research task: Anthropic with its web search tool by default, Gemini with Google Search grounding; Ollama has no web search, so research is off there and the page says so). It asks one question per signal and per kind of legal dispute, in eight searches: company size (under 50, 50 to 250, 250 to 1000, over 1000 employees), funding and financial situation (strained or sound), layoffs in the last 24 months (recent or none), the overall employer rating (low: below 3.0 out of 5 or an equally low share of positive ratings; fine: 3.0 or better) and whether the company is a party to a legal dispute that is open or was filed in the last 24 months with its customers, its employees, its competitors or public authorities (one search per kind, answered `dispute` or `none`, so that the citations of a search belong to its kind alone; the query asks for no individual to be named). Each answer starts with a `Finding: <label>` line; the source is not taken from the text but from the provider's citation (link, title, quoted text), and job-radar sets the retrieval date from its own clock when the search returns. A signal or dispute whose answer has no label, no citation, or a citation without a web address (http or https) or without quoted text is unknown, never guessed, and a dispute without a source never costs anything; so is one the search found nothing for. The result lists the disputes (`disputes`, one entry per kind with its citation) next to the signals, and the web app's panel and the calculation text show kind and source of each. The legal signal counts as known only when a dispute was found or all four kinds have a cited statement that there is none, so a partly answered search still counts as unknown in "n of 6 signals unknown". The employer rating counts only where the search cites it: job-radar's own code makes no request to any rating site, it only reads the provider's citations (link, title, quoted text), and the query asks for the company's overall figure on the cited page, never for single reviews or reviewers. A rating the answer mentions without a usable citation is unknown, costs nothing and is counted among the unknown signals; the panel then says "unknown" for it. The known signals feed `assessRisk` (the size picks the weight row), together with the growth signal from the posting-count history; `planEmployerResearch` estimates the cost for the cost guard, with each search priced at the provider's own charge (Anthropic 0.01 USD, Gemini 0.014 USD) on top of the tokens. The prompt and the answer format are versioned together (`EMPLOYER_RESEARCH_PROMPT_VERSION`, now `employer-research@4`: the disputes came with `@2`, the rating with `@3` and Gemini's quotes with `@4`, so results kept for an older version are no longer offered and the research asks again). Only the company name is sent. Gemini's grounding gives no passage of the source, so with Gemini the quote is the text segment of the answer that the grounding links to the source (the segments of one source are joined); a finding whose source no segment links to, or that has no source link at all, is unknown as before, and the panel shows the segment as the quote, which is the model's own statement of what the source says, not a copy from the page. Tests run on a scripted fake provider with recorded results for invented companies, never on the network.

**Research cache.** A finished research is kept per company (`companyIdentity`, so every spelling of the name and every posting of the company share it) with the day it was made, in `researchStoreOn(documents)`; the web app keeps it in the browser's IndexedDB (object store `employer-research`, database version 9) and in the backup (section `employer-research`, which holds the signals with their sources and the model and prompt version, and no key). `cachedResearch(store, companyKey, now)` returns it with its freshness and makes no request: a result of up to `RESEARCH_VALIDITY_DAYS` (30) days is fresh, an older one is stale (`researchFreshness`), and it is returned as stale, neither used silently nor deleted. A result made with another `EMPLOYER_RESEARCH_PROMPT_VERSION` (so also every result kept before the disputes were added) or stored in another `RESEARCH_SCHEMA_VERSION` counts as none; a backup that still holds such a result is read all the same. `rememberResearch` stores a new result in place of the old one. Only the researched signals and disputes are stored; the penalty and the growth signal are worked out when the result is shown.

**Citation check (local, not in CI).** `npm run citation-check -- <research.json>` opens each cited URL of stored research results once, without crawling, and reports how many quoted texts the pages hold (found, not found, unreachable, login required); see [apps/eval](apps/eval/README.md). It makes real requests, so no workflow runs it, and no result of it is committed. Until it has been run on real research, how often a provider's quote matches its page is unmeasured.

**Content Security Policy.** Every build of the web app limits where the page may connect: the job sources, the proxy of the build and the AI providers (Anthropic, Gemini, OpenAI and Ollama on `localhost:11434`); see [apps/web/README.md](apps/web/README.md#content-security-policy). So an AI endpoint of your own choice (for example LM Studio on another port) works only in the local web app started with `npm run dev`, which sets no policy; the published page and a built copy keep the fixed addresses.

**Ollama from the published page.** Ollama runs on your computer, and the page can reach it only when Ollama allows the page's origin and the browser lets the page reach your local network. Use `https://pmkdev.github.io` for the published page, or the address Vite prints (for example `http://localhost:5173`) for the local web app, and restart Ollama completely afterwards:

- **macOS:** run `launchctl setenv OLLAMA_ORIGINS "https://pmkdev.github.io"` in Terminal, then quit Ollama from the menu bar and start it again.
- **Linux (systemd):** run `sudo systemctl edit ollama.service`, add `Environment="OLLAMA_ORIGINS=https://pmkdev.github.io"` under `[Service]`, then run `sudo systemctl daemon-reload && sudo systemctl restart ollama`.
- **Windows:** run `setx OLLAMA_ORIGINS "https://pmkdev.github.io"` in a terminal. It affects only programs started afterwards, so quit Ollama from its tray icon and make sure no process still listens on port 11434 (for example in Task Manager); otherwise the tray app restarts the old process with the old setting. Then start Ollama again.
- **Browser:** Chrome and Firefox ask for permission to access devices on your local network when the page first calls `localhost:11434`; allow it (or allow it later in the site settings). **Safari is not supported** for Ollama from the page.
- Without the origin Ollama answers 403, which a browser shows as a failed connection, so the key test says "Ollama could not be reached, or it did not allow this page". If you entered a key, a 403 may also come from a proxy in front of Ollama that did not accept it, and the test names both causes. The model must be installed (`ollama pull <model>`; the settings name the one the preset uses). A 404 that does not name a model is reported as a wrong endpoint address, not as a missing model.

Checked by hand on Windows with Chrome and Firefox against the published page on 2026-12-11; the macOS and Linux commands follow Ollama's documented setting and were not tried.

**Privacy guard hook.** An optional pre-commit hook runs the privacy guard before a commit (`npm run hooks:install`; see [More](#more)).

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

- [Roadmap](ROADMAP.md): what works today and what comes next.
- [`examples/n8n/`](examples/n8n/): an n8n workflow that rates an Ashby posting against a profile and emails the result, with the three nodes the Ashby plugin replaces.
- Reference per app: [CLI](apps/cli/README.md), [MCP server](apps/mcp/README.md), [web app](apps/web/README.md), [proxy](apps/proxy/README.md), [evaluation runner](apps/eval/README.md).
- Layout: an npm workspace with the packages [`packages/core`](packages/core) (posting model, plugin contract, runner, single-posting resolver, `fetch` transport with its timeout and size limits) and [`packages/sources`](packages/sources) (one plugin per job source), and the apps [`apps/cli`](apps/cli), [`apps/mcp`](apps/mcp), [`apps/web`](apps/web), [`apps/proxy`](apps/proxy) and [`apps/eval`](apps/eval) (the evaluation runner, with the local citation check). Repository-wide tests (architecture rules, privacy guard, review gate) live in [`test/`](test).
- Development: `npm run typecheck`, `npm test`, `npm run build` at the root cover every workspace; each workspace has the same three scripts (for example `npm test -w @job-radar/core`). A new workspace under `packages/*` or `apps/*` is picked up automatically (root `npm run build` runs each workspace's own `build`, and a workspace's `tsconfig.build.json` lists the projects it depends on in `references`; the web app is bundled by Vite instead); it only needs the same three scripts. Rules for contributions are in [`CODING_STANDARDS.md`](CODING_STANDARDS.md).
- Optional pre-commit hook: `npm run hooks:install` installs a hook that runs the privacy guard tests (`npm run privacy:check`) and stops a commit while the files you have staged contain personal-looking data such as a real email address or a token (it checks the staged content, not unstaged edits); `npm run hooks:remove` removes it again. Nothing changes for you if you do not install it, and `git commit --no-verify` skips it once. An existing pre-commit hook of your own is never overwritten. Running [gitleaks](https://github.com/gitleaks/gitleaks) locally (`gitleaks git --staged`) is recommended as well, but not required; CI runs it on every pull request.
- Every pull request is reviewed automatically on two axes (standards and spec) with the [`code-review` skill by Matt Pocock](https://github.com/mattpocock/skills) (MIT); the policy is in [`REVIEW.md`](REVIEW.md).

## License

[MIT](LICENSE)
