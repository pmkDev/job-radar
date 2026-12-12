# @job-radar/web

The job-radar web app: Preact, built by Vite. Step-by-step instructions (online, local, with the proxy, as a claude.ai artifact) are in the [Quick start of the main README](../../README.md#quick-start); this page is the reference.

`npm run dev` (from the repository root) starts it at `http://localhost:5173/`. `npm run build` writes it as static files (HTML, JavaScript, CSS) to `apps/web/dist`; asset paths are relative, so the build works from any folder, for example a GitHub Pages subpath.

## What it shows

Your browser queries the sources directly. The app:

- runs the official sources that allow requests from browsers (CORS) for your company list, which is the [neutral starter list](../../docs/starter-companies.md) until you change it;
- asks the sources for the selected region ("DACH or remote" at the start; a change loads again, from the cache within its freshness window);
- shows a table with company, title, locations, work model, salary, posting date, source and a link to the original posting (unchanged), plus a status per source: how many jobs it returned, where its pages came from (`loaded`, `unchanged`, `from cache`, `old state`), why it was skipped and what failed.

## Layout

- A **sidebar** stays in place while the table scrolls. It holds the lists (open, interesting, applied, hidden, all, each with its count, the selected one highlighted), every source with a coloured state dot (ok, partly failed, failed, off or unavailable) and its job count, with its state in words as a tooltip, and at the bottom Companies and Settings, which open in a panel at the side of the page (Esc or its close button closes it).
- The **top bar** names the selected list, has one search field in the centre (title, department, team), and shows the job count, how old the loaded data is ("updated 12 min ago", kept current while the page is open) and a refresh icon that spins while loading.
- The **filter icon** in the search field, with a badge counting the active filters, opens a card with the company search, the role chips and the detailed filters (Esc closes it). While the card is closed, the active filters show as removable chips under the top bar.
- The marks are icon buttons; each keeps its name ("Mark interesting: title at company") as its accessible label.
- The snapshot view and the artifact use the same layout, with the snapshot controls under the top bar; there the age is the snapshot's.

A source without CORS is listed as "not available in the browser", unless the build names a [proxy](#proxy-for-sources-without-cors) that forwards it. Unofficial sources are off.

Results are kept in the browser's IndexedDB with the same freshness windows as the CLI, so a reload within the window sends no request; after it, the browser revalidates through its own HTTP cache instead of sending `If-*` headers, which would trigger CORS preflights.

## Filters and sorting

- The table narrows by region (the generic regions, or anywhere), work model, role presets, free text in the title, department or team (all words must appear; the search field in the top bar), department, employment type, posting age (7, 30 or 90 days; jobs without a date stay, show "no date" and are explained by a hint next to the filter), only jobs that state a salary, source and company.
- The **company search** at the top of the filter card suggests, as you type, the companies of all loaded jobs (any list, any filter) with their job counts, most jobs first, at most 8. A click or Enter on a suggestion filters the list to that company, shown as a chip "Company: Acme"; emptying the field, the chip or "Reset filters" removes it. Matching is loose: case and accents are ignored, and "Acme" also finds "Acme Inc." but not "Acmesoft". A name that no loaded job has (at least 2 characters, no suggestion) is searched for on the job boards once you stop typing for 700 ms (the search of `findCompany`, over the board systems the browser can reach); the field says so while it runs. The best board (most jobs) is added to your company list unless that board is on it already, the jobs reload and the list is filtered to the company. A confirmation names the board and its open jobs and how many of them are in the list (or that all lie outside the chosen region), offers **Undo** (removes the added company and clears the filter) and lists the other boards found as "Also found" with an add button each. If no board has the company, the field says so and hints to try the name from the careers URL; a failed search is shown too, and a newer query always replaces an older result. A "Search the job boards" entry under the suggestions starts the search by hand. In the snapshot view (no live queries) the field only knows the snapshot and says when none matches.
- Every column except the link sorts (newest first at the start; jobs without a value come last in both directions). The salary column sorts by the first number in the text, such as `70,000`, `60k`, `€60.000` or `55-65k`; a monthly or hourly figure is not converted.
- The filters, the sort order and the chosen list are kept in the browser's `localStorage`.

## Job detail page

- A click on a row of the table (or Enter on a focused row) opens the posting's detail page in place of the table; the sidebar stays. Clicks on the links, the mark buttons and the date field in the row do what they did before. A click on a list or a source in the sidebar closes the page.
- The page shows the company, the title and the posting's full text, and a card on the right (above the text below about 1000 px) with "Open posting", the marks, the application date of an applied posting and the facts: location, work model, salary, date posted, department, employment type and source. A posting its source no longer advertises says so. "Back" returns to the list with the filters and the scroll position kept.
- Where the app runs live, the text is loaded from the posting's source with the same transport, cache and API keys as the radar, so sources that need a key load their texts too. It shows a placeholder while loading, a message when it cannot be loaded ("Open posting" stays), and is kept in memory so that a text opened once does not load again during the visit. In the snapshot view there is no full text: the page shows the facts and "Open posting" with a note.
- The text is shown as text, never as HTML: a line of at most 60 characters without closing punctuation that more text follows is a heading, lines starting with "• ", "- " or "– " form lists, and http(s) addresses become links that open in a new tab with `noopener noreferrer`.
- The open posting's id is in the address (`?job=<id>`), so a reload or a bookmark opens the page again. Opening pushes a history entry; the browser's back button and Esc return to the list. "Back" and the breadcrumb close the page the same way: back in history when the page was opened from the list, otherwise the list is pushed.
- A sticky bar on top holds "Back", the breadcrumb ("Jobs › list › company › title") and a stepper. "Jobs" and the list's name return to the list; the company closes the page and sets the company filter. The stepper's buttons and the keys j (next) and k (previous) move through the list as filtered and sorted, show the position ("3 / 38") and do nothing at the ends or while typing. Stepping replaces the history entry, so back always leads to the list. A posting marked hidden while open stays open, with no position in the list.

### Explain fit

- The detail page of a posting has a "Fit explanation" part between the title and the text, with one "Explain fit" button per role variant of the saved profile (the variant's name is on the button when there are several). Nothing runs before a button is pressed: the list and opening a posting never call a provider, and one press makes one call for this one posting (plus at most one repair attempt when the answer does not fit the schema).
- The call goes to the provider and model of the task "Explanation" (the settings under "AI tasks"); the part names them next to the button. It sends the posting's text, cut after the first 12,000 characters, and the facts of the variant (all facts but contact details when the variant names none), and asks for the answer in the language of the page. The text has to be loaded first, so the button is off until it is, and the snapshot view, which has no full text, says so.
- With the task switched off, a provider that is not set up or one without structured output, the press shows the reason and sends nothing.
- The verdict shows the score (0 to 100), the must-haves that fit, each with the posting's quote and the profile fact it relies on, the must-haves that are missing, the nice-to-haves that fit and that are missing, and a short impression. A statement whose quote is not in the posting (found tolerant of case, spacing and line breaks, with `findQuote`) or whose fact id is not in the profile is flagged "Unsupported" with the reason. The other statements carry no status: no check for support exists yet, so nothing is shown as supported. The verdict is kept in memory only while the page shows the posting; nothing is cached or stored.
- The function and the versioned prompt (`explainFit`, `EXPLANATION_PROMPT_VERSION` in `@job-radar/core`) are tested with the fake provider in `packages/core/test/explain.test.ts`; `apps/web/test/explain-fit.test.tsx` covers the panel.

## Marks

- Every job can be marked as interesting, applied (dated with the day you marked it, editable) or hidden, and unmarked again with a second click.
- The lists in the sidebar switch between the lists open (not applied, not hidden, interesting ones included), interesting, applied, hidden and all; a list combines with the filters.
- A marked job keeps a copy of what the source advertised, so it stays in its list as "no longer advertised" once its source stops listing it. That is only said when the source answered completely, left nothing out (page limit, age, role filter, duplicates) and the job lies in the region the jobs were loaded for; otherwise the job just stays in its list.
- Marks are stored as versioned JSON in the browser's `localStorage` only (in the claude.ai artifact, in its own database; see [below](#as-a-private-claudeai-artifact)), and a save merges with what another tab saved meanwhile. Marks the app cannot read (damaged, or from a newer version) are left untouched and not editable.

## Companies

The "Companies" entry in the sidebar opens your company list, grouped by board system.

- Remove a company, or find one by name, slug or board URL across all board systems that a browser can call (the search of `findCompany`, the same as `job-radar find`) and add a hit with one click.
- Export the list as `companies.json` (the schema of the CLI's file: `system`, `slug` and an optional `name`; only these fields are ever written, so an export never holds an API key) and import such a file (its companies are added, companies already on the list keep their entry, an invalid file changes nothing).
- The list is kept in the browser's `localStorage`; a stored list the app cannot read is left untouched and not editable.

## Sources in the table

The source column links the name of an aggregator (a source of kind `aggregator`) to its site. A footer under the table names and links every source (the attribution text and link the plugin declares, else the source's name linked to its site), links its terms and says "terms not yet checked" or "terms not checked in detail" for the sources listed under [Sources and terms](../../README.md#sources-and-terms).

## Setup assistant and settings

- On the first start a setup assistant guides you: choose sources (official ones are on, unofficial ones are off and explained), one card per API key a source declares (explanation, "how to get it" link, hidden input, a test request, skip), an optional "AI providers" step, an optional company list import and a summary. It is the state machine of the CLI's `job-radar setup` (`@job-radar/core`), so both ask the same questions; the AI providers step is part of that state machine too, but only the web app starts it with providers, so the terminal setup is unchanged.
- The "AI providers" step: tick Anthropic, Gemini and Ollama (OpenAI is not in the task registry yet), enter and test the key of each one that needs one (Ollama needs none), then see the preset ("Anthropic only", "Gemini only", "Ollama only" for one provider, "Several providers" for more; another can be picked before accepting). The preset gives every task a provider and model; the tasks it switches off are listed with the reason in the user's language (for example the judge, which needs a second model family, or research with Ollama, which has no web search). Skipping the step changes nothing. The keys follow the session-only default of the AI providers section: they stay in memory for the visit and reach `localStorage` only for a provider that is remembered. The step appears only where keys can be tested, which is the case in the running app. Ollama chosen in the step counts as set up for this visit only; after a reload it needs a key, an endpoint or a key test again (see #331).
- The "Settings" entry in the sidebar reopens it and changes the sources, the freshness window per source (hours), the maximum age and the page limit per source, and the keys.
- The Bundesagentur searches only with the terms of the roles chosen in the filters, else with "Software", as in the CLI snapshot.

### Keys

- API keys are stored only in one entry of the browser's `localStorage`, by the name of their environment variable, and are sent to their source in a request header only (Adzuna's go into the request URL, see its entry in the [source list](../../README.md#sources)). They are never part of an export, the IndexedDB cache, a source status or a message (tests check this).
- A source without CORS (Bundesagentur, Himalayas) cannot be called from a browser, so its key is saved untested; the Bundesagentur's is tested through the proxy when one is configured. In the artifact installed as a desktop app (below) it is tested through curl.

### AI providers

- "Settings > AI providers" takes an Anthropic key, a Gemini key, an OpenAI key and an optional Ollama key, tests each with one small request (a few tokens for Anthropic, at most 512 for Gemini, OpenAI and Ollama, whose thinking counts too), and lists what the provider can do (structured output, PDF input, embeddings, web search) with the reason for what it cannot. The key test is the only request this section sends. Prompts are sent by four features only: [importing a CV and adding facts](#profile-import), [suggesting role variants](#role-variants) (each after a notice that names the provider and the model) and [Explain fit](#explain-fit) on a posting's detail page (the part names them next to the button; one press, one posting).
- Gemini is called with plain requests, not Google's JS SDK, and with only the headers `x-goog-api-key` and `content-type` (an extra header can fail the browser's CORS preflight). Its API would also take the key as a `key=` query parameter; job-radar never does, so the key stays out of URLs, browser history and error messages (tests check the URL and the messages). Gemini's Google Search grounding is a request of its own: `searchWeb` sends the query with the `google_search` tool and returns text and citations, while structured generation sends `responseMimeType` and `responseJsonSchema` and no tool. Gemini's documentation does not describe Google Search together with structured output, so job-radar never sends both in one request, and a grounded answer is text with citations, not JSON. No feature calls `searchWeb` yet. A wrong Gemini key is answered with HTTP 400, which the key test reports as "not accepted". The request shapes follow Google's current `generateContent` documentation but have not been tried against the live API yet.
- A key is held in memory for the visit by default, so a reload forgets it. Only "Remember the key in this browser" writes it to the same `localStorage` entry as the source keys (`JOB_RADAR_ANTHROPIC_API_KEY`, `JOB_RADAR_GEMINI_API_KEY`, `JOB_RADAR_OPENAI_API_KEY`, `JOB_RADAR_OLLAMA_API_KEY`); turning it off removes the stored key. A key is never part of the settings file, the cache, a status or a message (tests check this).
- OpenAI and Ollama share one adapter (the OpenAI-compatible chat completions and embeddings API): structured output from text and embeddings, no PDF input and no web search. An OpenAI key is required (no request is sent without one); an Ollama key is optional, because a local Ollama needs none. The OpenAI key test uses `gpt-4.1-nano-2025-04-14`, the Ollama test the model of the "Ollama only" preset (`qwen3:14b`, which has to be installed). Neither has been tried against the live service yet; the request shapes follow the documented API and the tests run against invented answers in the shape of each service.
- The endpoint is checked before use: it needs `http://` or `https://`, no user name, password, query or fragment, and `https://` unless it is on this machine. A bare `http://localhost:11434` becomes `http://localhost:11434/v1`. On a page with the Content Security Policy (every build, the published page included, see [below](#content-security-policy)) only OpenAI's own endpoint and `http://localhost:11434/v1` are accepted; the section then shows the endpoint as fixed and says why. A freely chosen endpoint (for example LM Studio on another port) works only in the local development server (`npm run dev`), which sets no policy: the page counts as the local web app when it is served from `localhost`, `127.0.0.1` or `[::1]` and has no policy tag. It is kept in `localStorage` under `job-radar.web.ai-endpoints`, never in the settings file.
- Ollama from the published page needs three things, which the section shows with copyable commands for each system:
  1. Ollama must allow the page's origin through `OLLAMA_ORIGINS` (`https://pmkdev.github.io` for the published page; in the local web app, its own address, for example `http://localhost:5173`). Without it Ollama answers 403, which a browser shows as a failed connection (a CORS error); the key test then reports "Ollama could not be reached, or it did not allow this page" and points to the setup help, because a network failure and a missing origin look the same from the page.
  2. Ollama must be restarted completely after the setting changed. macOS: `launchctl setenv OLLAMA_ORIGINS "<origin>"`, then quit Ollama from the menu bar and start it again. Linux (systemd): `sudo systemctl edit ollama.service`, add `Environment="OLLAMA_ORIGINS=<origin>"` under `[Service]`, then `sudo systemctl daemon-reload && sudo systemctl restart ollama`. Windows: `setx OLLAMA_ORIGINS "<origin>"` affects only programs started afterwards; quit Ollama from its tray icon and make sure no process still listens on port 11434 (for example in Task Manager), because the tray app otherwise restarts the old process, which still has the old setting; then start Ollama again.
  3. The browser must let the page reach your local network. Chrome and Firefox both ask for permission to access devices on the local network when the page first calls `localhost:11434`; allow it (if you refused, allow it in the site settings of the page). Safari is not supported for Ollama.

  Checked by hand on Windows against Chrome and Firefox from the published page on 2026-12-11; the macOS and Linux steps follow Ollama's documented setting and were not tried; the tests check the texts and the error mapping, not the browsers or the operating systems.
- A key in a browser can be read by any script on the page and by anyone using the browser profile. The section says so and recommends a dedicated key with a spending limit.

### Browser embedding model

The embedding task runs by default on a model in the page (`Xenova/multilingual-e5-small`, the candidate until the matching spec's eval decides). The runtime is `@huggingface/transformers` with the ONNX runtime for WebAssembly, bundled into the build: `npm run build` emits `assets/browser-embedding.worker-<hash>.js` (the runtime and the worker), `assets/ort-wasm-simd-threaded-<hash>.wasm` and its loader `assets/ort-wasm-simd-threaded-<hash>.js`, all inside the `index.html` and `assets/` the Pages workflow allows. The runtime's second, unused WebAssembly build (27 MB) is left out of the output. The page's own script only starts the worker: the main bundle grew by about 9 kB (the settings panel and texts), the runtime is not part of it, and the worker and the WebAssembly file are fetched only when the user starts the model.

- **Weights.** They are downloaded once from `huggingface.co` at a pinned commit (`packages/core/src/browser-model-pin.ts`, written by `npm run pin:browser-model`): per file its size and SHA-256. The page downloads them itself (so the Content Security Policy applies), checks size and hash of every file, keeps them in the browser's Cache API (a kept file is checked again before use) and hands the verified bytes to the worker, which has no network and answers every request the runtime makes from those bytes, even where the runtime names `main`. A file that does not match is never used. A test fails if the pin is not a full commit hash.
- **Not pinned yet.** The pin in the repository holds zeros (commit, sizes and hashes), because the weights could not be downloaded where this was written. Until `npm run pin:browser-model` has been run on a machine that reaches Hugging Face and its diff committed, "Download the model" fails with a message that says the weights are not pinned, and nothing is downloaded.
- **Progress and failure.** "Settings > AI tasks" shows, on the embedding row while the provider is "In this browser", the download with its progress, the start, that the model is ready, or the reason of a failure with a button to try again. A failure never switches to another provider; the embedder fails with the same error.
- **Texts.** Every text gets E5's `query: ` prefix, because the embedder interface does not tell a query from a posting. The model's cache name holds the model id and the first 12 digits of the commit, so a new pin recomputes the vectors.
- **Tests** use a fake fetch and a fake model; the real weights are never downloaded and the real runtime never runs in tests. Not checked in a real browser: the download from Hugging Face (including the redirect host), the worker under the page's policy, the WebAssembly load and the speed. See the pull request for the list.

### Content Security Policy

`npm run build` puts a static Content Security Policy into `index.html` as a `<meta http-equiv>` tag (GitHub Pages sets no headers). It allows scripts and styles from the page itself only (`default-src 'none'`, `script-src 'self'`, no third-party script), no form submission, no `<base>` tag, and these connections:

- the hosts of every source that runs in the browser, taken from the sources' own requests (a company's own host on a board system, such as `<company>.recruitee.com`, becomes `https://*.recruitee.com`); a source the browser cannot call (Himalayas, Workable) adds nothing;
- the proxy of the build (`VITE_JOB_RADAR_PROXY_URL`) when one is set, and not the Bundesagentur's own host, which the browser reaches through the proxy only;
- the fixed AI providers: `api.anthropic.com`, `generativelanguage.googleapis.com`, `api.openai.com`, and Ollama on `http://localhost:11434`. Their addresses are the constants the adapters use (`@job-radar/core`), so a provider cannot be added without the policy following.
- the host of the browser embedding model's weights: `huggingface.co`, and `cas-bridge.xethub.hf.co`, the content delivery network its large files are redirected to (a redirect is checked by `connect-src` too). Both come from `BROWSER_MODEL` in `@job-radar/core` (`browser-model.ts`), which also builds the download addresses, so the policy follows the pin. Nothing else was added to `connect-src` for the model; the runtime is part of the build, so `script-src` is unchanged. `cas-bridge.xethub.hf.co` is what Hugging Face serves LFS files from at the time of writing and has not been tried here (see [Browser embedding model](#browser-embedding-model)).

`src/content-security-policy.ts` derives the policy; `vite.config.ts` injects it at `<!-- policy:build -->` in `index.html`. Tests (`content-security-policy.test.ts`, `build.test.ts`) fail when a source request or an AI adapter calls a host that the policy does not admit, when the policy admits a host nobody calls, and when the built page lacks the policy.

A policy fixed at build time cannot admit an address chosen later, so a freely chosen AI endpoint works only in the development server (`npm run dev`), which gets no policy. A build served from your own machine (`npm run preview`, any static server) keeps the policy and the endpoint stays fixed there. Not covered: a redirect of a source to another host is blocked by `connect-src` too, and the page as a claude.ai artifact has not been tried under the policy (the artifact platform may add its own rules); live queries there run through curl and need no `connect-src`.

### AI tasks

The "AI tasks" section of the settings lists every task of the task registry (CV extraction, embeddings, reranking, explanation, judge, employer research, mail classification, CV generation). Each row has an on/off switch, the provider, the pinned model id and a cost limit in USD. The settings are kept in `localStorage` under `job-radar.web.ai-tasks` (no key is part of them); a missing or invalid field falls back to the registry default.

- The cost limit is stored with the task, and `planBulkOperation` in `@job-radar/core` can decide from it whether an operation needs a confirmation, but no operation of the app calls it yet: the four features that send prompts make one request per click (plus at most one repair attempt when the answer does not fit the schema), after their own notice, so the limit has no effect today.
- Of the eight tasks "CV extraction" and "Explanation" are used by features: CV import, free-text facts and variant suggestions use the provider and model of the first, "Explain fit" on the detail page those of the second. The other tasks (embeddings, reranking, judge, employer research, mail classification, CV generation) are listed so that a preset can configure them for later specs; nothing runs them yet, and the page's own embedding model is loaded only when the user starts its download (see [Browser embedding model](#browser-embedding-model)) and no feature embeds with it yet.
- A provider the user has not set up cannot be chosen: its option is disabled and names the reason. Anthropic and Gemini count as set up with a key, Ollama (which needs none) with a key, a chosen endpoint or a key test that worked in this visit, and the embedding model in the page always. A provider without a capability the task needs (Anthropic has no embeddings, Ollama no web search, the page's model embeds only) is disabled with that reason whatever keys are set. A task cannot be switched on while its provider cannot run it; it can always be switched off.
- Moving a task to another provider also sets that provider's pinned model from the presets. A model id that is empty, contains "latest" or (Ollama) has no tag, and a cost limit that is not a number of 0 or more, are not saved; the row says why.
- The page offers the four presets as buttons. A preset uses the providers that are set up (the buttons are disabled while none is), replaces the settings of every task including the cost limits, and lists what it switched off and why until a task is changed by hand. The same function (`applyAiPreset` in `@job-radar/core`) serves the setup assistant.
- The warning that judge and explanation share a model family shows while both are on and share one, and goes when that changes. The registry and the checks live in `@job-radar/core`; the tests (`apps/web/test/settings-ai-tasks.test.tsx`) cover the rows, the persistence across a reload, the disabled choices with their reasons, the warning, the presets and both languages; `apps/web/test/setup-ai-step.test.tsx` covers the assistant step.

## Ratings

- A posting can be rated 0 to 3 for a role variant: in the list for the variant chosen in the sidebar (or the only one), in the detail page for every variant of the profile. Buttons 0 to 3 set the rating, a cross removes it; a rating is shown again after a reload.
- The first rating of a posting for a variant stores a label: the variant id, the rating, the day and a frozen snapshot of the posting's fields and full text, so the label outlives the posting. The text is loaded on demand when the detail page has not loaded it. Where it cannot be loaded (the snapshot-file view, a failing source) nothing is saved and the user is told why.
- Changing a rating updates the rating and the day and keeps the first snapshot. Ratings are separate from marks: marking or hiding never creates or changes a rating, and rating never changes a mark.
- Labels are kept in the object store `labels` of the IndexedDB database `job-radar-data` (database version 2), behind the core's `LabelStore`, together with the rating criteria (one more document in the same object store). The core's `parseLabel` and `parseLabelDataset` read the versioned label and dataset format and throw `INVALID_LABEL` for invalid data; labels that cannot be read are left untouched and not editable.
- Settings, "Data": "Export dataset" saves `job-radar-labels-<date>.json` in the versioned dataset format (schema version, rating criteria, labels with their frozen postings). "Import dataset" checks the whole file first; a file that is no JSON, of a newer schema version or invalid in any field shows an error and changes nothing, a valid file replaces the stored ratings and criteria and the page reloads. The file never holds an API key (a test checks it).
- The rating criteria are a short free text (up to 2000 characters) next to the dataset, edited in the same place and saved on request. They travel with the dataset file and with the export of all data, which also carries the ratings (section `labels`).
- The dataset holds personal data and full posting texts: keep exports in the ignored folder `datasets/local/` of the repository or in a private place, never in a commit.

### Profile storage

- The profile (master facts and role variants) is kept in the browser's IndexedDB, in the object store `profile` of the database `job-radar-data`. That database is separate from the cache database `job-radar-cache`, so clearing the cache never touches the profile; later stores of the user's own data (labels, applications) join it. `indexedDbProfileStore()` implements the core's `ProfileStore`.
- Saving raises the profile version. Reading validates the stored value with the profile parser; a value that is damaged or was written by a newer schema version is reported (`INVALID_PROFILE`) and left as it is, and saving is refused until the user decides what to do with it. The profile page (below) is the first part of the app that reads and saves it.
- The profile store sends no request and does not read or write the `localStorage` entry of the API keys (tests check both). It is not part of the settings file.


### Profile import

The "Profile" section of the settings imports a CV pasted as text or chosen as a PDF file, and adds facts the CV lacks:

1. The user pastes the CV text and presses "Extract profile". The provider and model are the ones of the "CV extraction" task on the AI tasks page; if the task is off, its provider is not set up or cannot produce structured output, the page says so and does not start. Text input needs no document capability, so every configured provider works.
2. A notice names the provider (and model) the text goes to and says that nothing is saved before the result is confirmed. Only after the user confirms it is the text sent; until then no request leaves the page and nothing is stored.
3. The review lists every extracted field for editing: positions, skills, languages, education, certifications and contact; a fact can also be removed. Facts the model was unsure about are marked ("Unsure: please check") and listed first. The estimated seniority and years of experience are shown but not stored, as the profile format has no field for them yet.
4. "Save profile" runs the corrected facts through the profile parser (a field the format does not accept, such as a month that is not `YYYY-MM`, is reported and nothing is saved) and saves through the profile store, which raises `profileVersion`. Saving is the confirmation: the saved facts carry no `uncertain` marks. The pasted text is dropped from memory after the save.
5. A failed extraction shows the error and keeps the pasted text. If the stored profile is unreadable (damaged or from a newer version), the import does not start.

If a profile is already saved, a new import replaces its facts only after the user ticks "Replace the facts of the saved profile". The saved profile's `profileId` and role variants are kept; a variant's reference to a fact that the new import does not have is dropped, and the page says how many. Because the id never changes, the store's silent replacement of a profile with another id (issue #327) cannot happen through this page. The yes holds for the version it was given for: a profile that was saved in another tab while the review was open is not replaced without a fresh confirmation. The review stays while the user looks at another settings section, but is lost when the settings dialog closes.

#### PDF and free-text facts

- **PDF.** Under "CV source" the user can choose "PDF file" instead of pasting text. The option is available only when the provider of the CV extraction task can read PDFs (Anthropic, Gemini); for Ollama and OpenAI-compatible endpoints it is disabled and the page says to paste the CV as text. The file is sent as document input of the structured request. Before anything is sent, a file that is not a PDF (by type or name, or because its bytes do not start with `%PDF-`), is empty or is larger than 10 MB is rejected with a message. The notice names the provider and model and says that the file is sent from this browser straight to the provider; the review and save are the same as for pasted text. The file is held in memory only and is dropped after the save.
- **Free-text facts.** "Add facts" takes text the user writes or dictates (with the dictation of the phone or operating system) about things the CV lacks. The same provider and notice apply. The provider structures it into facts with new ids; facts the profile holds already are left out and counted, never changed. The review shows only the new facts; "Save profile" adds them to the saved profile (facts, variants and id stay) and raises `profileVersion`. Declining the review leaves the stored profile as it was. If the saved profile changed in another tab while the review was open, nothing is added and the user discards the review and adds the facts again, because the new ids were free only in the older version. Without a saved profile the facts start a new one.
- Tests (`profile-import-pdf-facts.test.tsx`, `profile-import-logic.test.ts`) use a tiny PDF with invented content that the test generates, run in English and German, and check that nothing is sent before the notice is confirmed, that an unsuitable file never reaches the provider, and that existing facts are untouched.

Tests (`profile-import.test.tsx`, `profile-import-logic.test.ts`) run the whole path with the fake provider, in English and German, and check that nothing is sent or saved before the notice and the review are confirmed.

### Role variants

The settings section "Role variants" keeps two or three search directions beside the master profile, each with a target role, role presets, skill weights (1 to 5), an optional seniority wish and hard conditions (regions, work models, a minimum salary with currency and period, part-time and hours per week, employment types, languages of work). Region ids are the core's (`europe`, `dach`, ...), not free text.

- A profile holds at most `MAX_PROFILE_VARIANTS` (3) variants. The page states the limit and its count and switches "New variant" off at the limit; `changeVariant` and `changeProfile` refuse a change that adds a fourth. A profile file that already holds more still loads, and its variants can be edited and deleted.
- A form that is not valid (a negative salary floor, a currency that is no three letter code, hours outside 1 to 80, a language that is no code, an empty name or target role, a skill listed twice) is not saved; the page says which field is wrong and why, in the language of the app. Anything else the profile parser refuses is shown with its message, and nothing is stored.
- Saving, editing and deleting a variant apply the change to the stored profile through `changeVariant` (or `changeProfile` for a deletion) and store it, so each change raises `profileVersion`. Deleting asks first. The seniority wish is set by ticking levels and cleared by ticking none; it is then left out of the stored variant.
- A variant refers to facts by id; the page lists the facts to tick as references and has no input that changes a fact. Tests check that the facts are equal before and after every create, edit and delete, and that a variant that refers to a fact another tab removed is refused without storing anything.
- Tests (`settings-variants.test.tsx`, `variant-form.test.ts`) run in English and German.

### Selecting a variant

When the saved profile has role variants, the sidebar lists them under "Role variants". Choosing one presets the filters that have a counterpart in a variant: the region (the first region of the variant that the filters know), the work model (only when the variant names exactly one) and the role presets (those the variant lists). A wish without a filter (minimum salary, hours, employment types, languages of work) is ignored, and every other filter stays as it was. The filters can still be changed by hand without changing the variant. Choosing the selected variant again presets them again, and "Reset filters" deselects it. The choice is kept with the other view settings, so a reload keeps it; the variants are read on start and again when the settings dialog closes, and a variant that is no longer in the profile is not shown as selected. Tested in `variant-select.test.tsx` and `variant-filters.test.ts`.

### Backup and persistent storage

"Settings > Data & setup" holds the backup:

- **Export all data** writes one file, `job-radar-export-<date>.json` (`format: "job-radar-export"`, a format version and one section per store): the profile with its role variants, the telemetry records of AI calls (names, numbers and versions only, no prompt or answer), marks, filters and sort order, source settings, AI task settings, the custom AI endpoints (only in the local web app, where they are allowed) and the company list. The cache is not exported. API keys are never part of the file: neither source keys nor AI keys have a section, and a test checks that an export of a browser holding a key does not contain it. The file is not encrypted and holds what the CV held, so keep it private.
- **Import all data** checks the whole file first and changes nothing when it is not valid JSON, not an export, from a newer format version or holds a section its store cannot take; sections that no store of this version knows are ignored and named. A store without a section keeps its data. After a restore the page reloads, so that the app does not write its old state over the restored data. Keys are entered again.
- **Profile file** exports and imports only the profile and its variants as `profile.local.json`, the format of the core's profile parser.
- **Persistent storage.** On start the app calls `navigator.storage.persist()` (after `persisted()`, so granted data is not asked about again) and shows the answer under "Data & setup": granted, denied (the browser may delete the data when space runs low) or unsupported. It never waits for the answer and works with any of them.
- **Export reminder.** While a profile is saved, a banner reminds the user to export when there has been no export yet or the last one is more than 14 days old. The time of the last export is kept in its own `localStorage` entry and is not part of an export.

Tests: `backup.test.tsx`, `local-data.test.ts`, `local-data-stores.test.ts`, `persistent-storage.test.ts`, `export-reminder.test.ts`.

### Data and privacy

"Settings > Data and privacy" (English and German) states what the app does with the user's data: there is no job-radar server and no analytics or tracking code; what stays in the browser (the profile and variants and the source cache in IndexedDB, marks, filters, settings and the company list in `localStorage`, in the claude.ai artifact the marks in the artifact's database); what is sent to which service and when (job sources, an AI provider after a notice that names it, the text of one posting and the facts of a variant when "Explain fit" is pressed, the key test); where keys live (AI keys in memory unless remembered, source keys in `localStorage`, never exported); what an export holds; and a table of the AI providers with the address their requests go to, whether a key is needed and what each adapter can do. The table reads the addresses, key requirement and capabilities from the code that uses them, so it cannot drift from the adapters. The page mentions the [Content Security Policy](#content-security-policy) and links here instead of repeating it. It is a section of the settings, and the notice before a pasted CV, a CV file or free-text facts are sent links to it (the import stays as it is while the page is open). The notice before variant suggestions has no link. `settings-privacy.test.tsx` checks the page's provider, storage and key facts and the link in both languages; every statement on it was checked against the code it describes (key storage in `key-store.ts` and `ai-keys.ts`, the notices in the profile and variant pages, the export in `local-data-stores.ts`, the policy in `content-security-policy.ts`).

### Settings file

"Export settings" and "Import settings" in the settings follow the CLI's `presets.json` for what the web app has an equivalent for:

- Exported and imported: the `sources` key (page limit and maximum age per source).
- Not exported: which sources are on, and the freshness windows. `regions`, `roles` and `searchTerms` of an imported file are ignored.

### Colour scheme

"Settings" has a colour scheme switch: Light, Dark, Paper and System. Paper is a warm off-white page with near-black ink and headings and posting text in a serif face from your system's fonts (no web font is loaded). System, the default, follows your operating system's light or dark setting and switches with it while the page is open. The choice is kept in the browser's `localStorage`. The styles take every colour from the tokens in [`src/color-schemes.css`](src/color-schemes.css), one value set per scheme.

### Language

The UI is English, or German when your browser prefers it. "Settings" has a language switch ("Same as the browser", English, Deutsch) that is kept in the browser's `localStorage`. Dates, counts and plurals follow the language through `Intl`, text sorts by its rules, and the generic regions and role presets are translated; a region or role you defined yourself keeps its label, and a salary stays as the source words it. French and Spanish are not translated yet. How to add a language: [Adding a language](../../README.md#adding-a-language).

## Proxy for sources without CORS

[`apps/proxy`](../proxy) is a minimal Cloudflare Worker that lets the browser call the Bundesagentur's Jobsuche API, which sends no CORS headers.

- It forwards GET requests to an allowlist only (the Bundesagentur's search and job detail paths and its `X-API-Key` header), answers only the Pages app (`https://pmkdev.github.io`) and local development servers, applies a rate limit per client address, and stores nothing: no cache, no logs, no job data, keys or search terms.
- When the web build sets `VITE_JOB_RADAR_PROXY_URL` to the proxy's URL (https, or http on a local address), the app outside claude.ai sends the Bundesagentur's requests through it, runs the source in the browser and tests its key there. Unset, the proxy is off. `npm run dev` reads the variable only when the dev server starts.
- The proxy is deployed by hand with wrangler; its [README](../proxy/README.md) has the steps. It has not been deployed yet.
- The Pages workflow does not set the variable yet, so the Pages app keeps the Bundesagentur unavailable.

## As a private claude.ai artifact

The same build runs as a private [claude.ai](https://claude.ai) artifact. At start the app checks where it runs (through `window.claude`, the artifact runtime) and picks its transport and storage:

- **Outside claude.ai** (`npm run dev`, a static build, GitHub Pages): as described above, with the Bundesagentur through the proxy when the build names one.
- **Installed as an app** from the Claude desktop app ("Install as app" in the artifact's menu): live queries run through `curl`, which the app starts as a process (the artifact's `desktop` capability with its `full-access` permission; the app asks for it once, after a click on "Allow live queries"). Every source works there, Bundesagentur and Himalayas included, and the setup tests their keys. Without full access the app shows the snapshot view below and says that live queries are off.
  - A request asks for a compressed transfer, follows redirects to https only, revalidates with `If-None-Match`/`If-Modified-Since` (the source may answer 304) and reports the bytes curl received; the timeout and size limit of the other transports apply, and at most 6 requests run at once.
  - The URL, the headers (API keys included) and the body go to curl on its standard input as a config file, never on its command line.
  - Response headers need curl 7.83 or newer; with an older curl the app loads pages in full instead of revalidating them.
- **Anywhere else** (a browser tab, the artifact panel of the Claude apps, a phone): no live queries. "Open a snapshot file" shows a `.job-radar/snapshot.json` that `npm run snapshot` wrote: its jobs, the state of each source and how old it is. The file is read in the browser tab only and not kept; this view has no setup, settings or keys.

### Where the artifact stores things

- Marks go to the artifact's own database (its `db` capability), one document per mark in the viewer's private part (`data/users/<viewer id>/job-radar/marks`). According to the platform documentation, nobody else with access to the artifact, its owner included, can read it (not yet verified in a live run).
- Where the database or the viewer's id is not available (for example a signed-out view), marks stay in the browser's `localStorage`.
- API keys, settings, the company list and the filters stay in the browser's `localStorage` in the artifact too: nothing but marks is written to the artifact's database (a test checks that a tested key never reaches it).

### Publishing

Publishing is done by a Claude session that has the Artifact tool, on request, never by CI; the repository and its CI publish no job data.

1. Build the web app: `npm ci`, then `npm run build --workspace @job-radar/web` (writes `apps/web/dist`).
2. Ask the Claude session to publish `apps/web/dist/index.html` as a private artifact, with every file under `apps/web/dist/assets/` as a supporting file at the same relative path (`assets/<file name>`), and with the capabilities `{"db": {}, "user": {}, "desktop": {}}`. The build's `index.html` already carries the desktop manifest (`{"permissions": ["full-access"]}`).
3. To update it, build again and have the session republish to the same artifact URL; asset file names change with every build, so the files of the previous build can be removed. According to the platform documentation, marks in the artifact's database survive a republish (not yet verified in a live run).
4. Open the artifact in the Claude desktop app and choose "Install as app" for live queries.

Never publish a snapshot or any other job data with the artifact; open snapshot files in the browser view instead.
