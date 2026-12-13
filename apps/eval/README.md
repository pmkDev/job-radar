# @job-radar/eval

The evaluation runner. It reads a rating dataset (the label format of `@job-radar/core`, with the profile whose variants it rates), ranks the postings rated for each role variant with a matching stage, and reports how well the ranking agrees with the ratings.

```
npm run eval                                   # BM25 on the invented golden dataset, checked against the committed thresholds
npm run eval -- --dataset <folder or file>     # a dataset from a path
npm run eval -- --local <name>                 # datasets/local/<name>, the ignored folder for real datasets
npm run eval -- --search                       # split the ratings, pick BM25 parameters on the training part, report the test part
npm run eval -- --stage fused                  # BM25, dense and their Reciprocal Rank Fusion side by side
npm run eval -- --stage reranked               # the fused top 100 reranked by a fake reranker, next to the three rankings it builds on
npm run eval -- --compare-models --fake-models # the two candidate browser models compared with fake hashing models (what CI runs; no weights)
npm run eval -- --task explanation             # the explanation task on the invented explanation dataset, checked against the committed thresholds
npm run eval -- --task cv                      # the CV quality task on the invented CV dataset (unsupported lines, ATS rules), checked against the committed thresholds
npm run eval -- --task mail-classification     # the mail classification task on the invented mails, with the fake classifier, checked against the committed thresholds
npm run eval -- --task mail-classification --provider ollama --model qwen3:14b   # the same mails, answered by a real model (locally; not run in CI)
```

Real models for the matching stages are chosen with environment variables (see "Real models" below):

```
JOB_RADAR_EVAL_RERANK_PROVIDER=anthropic JOB_RADAR_ANTHROPIC_API_KEY=... npm run eval -- --stage reranked --cost-ceiling 0.5
JOB_RADAR_EVAL_EMBEDDING_PROVIDER=browser npm run eval -- --stage fused   # the app's browser model, run in Node (downloads the weights the first time)
```

A dataset folder holds `labels.json` and `profile.json`; for a single file the profile is `--profile <file>` or the `profile.json` beside it. Real datasets are personal data: keep them in `datasets/local/` (git ignores it) and never commit them or their results.

## Explanation task

`--task explanation` measures the explanation of a posting's fit (`explainFit` of the core) instead of a ranking. It reads an explanation dataset (`--dataset <folder>`, or `--local <name>`): a folder with `profile.json` (the profile format) and `cases.json`, which holds invented postings, each for one variant of the profile and optionally with the user's 0-to-3 `rating` of it, and for every posting the scripted answers of three runs (a run lists the answers to the request and to its repair request, so an invalid first answer can be scripted). Without `--dataset` and `--local` it measures the invented dataset in `packages/core/test/fixtures/explanation-dataset/`. The model is a fake explainer (`fake-explainer-v1`) that gives the scripted answers: no network, no cost, so the numbers guard the schema check, the evidence check and the metrics, and say nothing about a real model. The matching options (`--stage`, the K options, `--query-builder`, `--fusion-constant`, `--search`, `--update-baseline`) are refused with this task.

Every posting is explained three times, and the report prints:

- **Schema validity**: the share of requests whose first answer follows the schema. An answer that needs the repair attempt is counted as `repaired` and does not count as valid; a request whose answers never follow the schema is `failed` and adds no statements and no score.
- **Unsupported statements**: the share of the met must-haves and nice-to-haves (every run) whose quote is not in the posting or whose fact id is not in the profile; the target is zero. A statement the skill and synonym list cannot decide stays `unchecked` and is reported apart, not counted as unsupported. The eval runs without an embedder, so the embedding stage (`similar`) does not take part in it.
- **Score spread**: per posting the highest minus the lowest score over its three runs (0 to 100), then the mean and the maximum over postings.

The report and the run record (`<date>-explanation.json` in `.job-radar/eval-runs/`, with the AI calls of the run beside it as `.telemetry.jsonl`) name the model, the prompt version (`EXPLANATION_PROMPT_VERSION`) and the version of the answer schema (`EXPLANATION_ANSWER_SCHEMA_VERSION`, raised with every change to the schema), and hold counts and numbers only, no posting, quote or statement. The results table skips these records.

`thresholds/explanation-golden.json` holds the limits for the invented dataset: schema validity at least 0.9, unsupported rate at most 0, and no posting whose score spread is above 10 points. The run exits with 1 when a limit is missed (`--thresholds <file>` names another file; the committed ones are checked only for the invented dataset). `npm test` runs the task against the invented dataset (`test/explanation-eval.test.ts`), so CI fails when a limit is missed or a metric changes. The metrics have tests with hand-computed examples (`test/explanation-metrics.test.ts`). The report also shows the agreement with the user's labels: the Spearman rank correlation (from -1 to 1; tied ratings share the mean of their ranks) of the explanation score, taken as the mean over the runs of a posting, with the 0-to-3 rating, over all rated postings and per variant. With fewer than three rated postings (`MIN_LABELS_FOR_AGREEMENT`) the report says "too few labels" instead of a number, and it says "not defined" when all ratings or all scores are equal. A posting without a rating, or whose requests all failed, is left out. The run record (`ratingAgreement`, record schema version 2) stores the same values, or the reason there is none. The agreement has no threshold yet, because the fake explainer's scripted scores say nothing about a real model; it shows what a real model's scores would be measured with. The LLM judge's agreement (Cohen's kappa) is not measured yet.

## CV quality task

`--task cv` measures the CVs that `generateCv` of the core writes: whether every line is backed by the profile, and whether the layout follows the ATS rules. It reads a CV dataset (`--dataset <folder>`, or `--local <name>`): a folder with `profile.json` and `cases.json`, which holds invented postings, each for one variant of the profile, with the must-have terms of the posting and the one answer a fake CV model gives (sections of lines with fact ids). Without `--dataset` and `--local` it measures the invented dataset in `packages/core/test/fixtures/cv-dataset/`, which has an English and a German posting. The model is fake (`fake-cv-v1`): no network, no cost, so the numbers guard the evidence check, the ATS rules and the metrics, and say nothing about a real model. The matching options (`--stage`, the K options, `--query-builder`, `--fusion-constant`, `--search`, `--update-baseline`) and `--provider` and `--model` are refused with this task; the real-model run of the existing `evals` workflow does not cover it yet.

For every case the task generates the CV, checks each line with `checkCvEvidence` (the skill list and the fact check; no embedding or judge stage) and the layout with `checkAtsLayout`, taking as extracted text the CV's headings and lines one per line, and measures the keyword coverage of the must-have terms with `atsKeywordCoverage`. The report prints, per variant and over all variants:

- the **share of unsupported lines** (unsupported lines divided by all lines; the target is 0), with the counts of supported and unchecked lines,
- the **result of each ATS rule** (`single-column`, `standard-headings`, `extractable-text`, `reading-order`) as the number of CVs that passed it,
- the **keyword coverage**: the mean percentage of the must-have terms found in the CV, or `n/a` when no posting has terms.

A case marked `control` holds a deliberately unsupported line (it cites a fact the profile does not have). It is checked like the others but reported apart and left out of the share: the report says how many control cases the evidence check caught, and the run fails (exit 1, with or without a thresholds file) when it misses one, because the metric would then miss unsupported lines.

`thresholds/cv-golden.json` holds the limits for the invented dataset: unsupported-line share at most 0, every CV passing every ATS rule, a mean keyword coverage of at least 80 percent. The run exits with 1 when a limit is missed or a control line is not caught (`--thresholds <file>` names another file; the committed ones are checked only for the invented dataset). `npm test` runs the task against the invented dataset (`test/cv-eval.test.ts`), so CI fails when the share passes the threshold. The run record (`<date>-cv.json` in `.job-radar/eval-runs/`, with the AI calls beside it as `.telemetry.jsonl`) holds the same numbers overall and per variant, and counts only: no posting, CV line or term. The results table skips these records.

## Citation check (local, not in CI)

`npm run citation-check -- <research.json> [--out <file>]` is a maintainer's check of the sources behind employer research. It reads stored research results (the research file of the app or its backup section), opens every cited URL once with a plain `GET` through the core's `fetch` transport and reports how many of the quoted texts the page holds (the comparison of `findQuote`: case, whitespace, dashes and quote marks do not matter, a changed word does). Findings per quote:

- **found** and **not found** (the page was read and the quote is, or is not, on it). The validity rate is found divided by found plus not found; it is `n/a` when no page could be read.
- **unreachable** (a connection error, a timeout, a page above the size limit or a non-2xx answer other than 401 and 403) and **login required** (401, 403, or a page with a password field that does not hold the quote). Both say nothing about the quote and are not in the validity rate.

Rules: each cited URL is requested exactly once per run, however many quotes cite it; no link on a page is followed and nothing is crawled (the HTTP redirects of the request itself are the only hops `fetch` makes); no browser automation. Nothing of a page is kept but the verdict, which is why it fits the no-scraping rule: it verifies a source the user's own research already cited and republishes nothing. It needs no keys and is not part of CI: no workflow runs it, and `npm test` runs it only against a fake transport and invented pages (`test/citation-check.test.ts`), never on the network.

The report (verdict per quote with company, signal and URL, counts and the rate; no quote and no page text) goes to `.job-radar/citation-checks/<date>-citations.json`, which git ignores, or to `--out`. Real research results and their reports are local data: never commit them or paste them into issues or pull requests. Exit codes: 0 success, 2 wrong usage or invalid input.

## Mail classification task

`--task mail-classification` measures the classification of a pasted mail (`classifyMail` of the core, the "Paste a mail" feature of the application log) and the matching of its answer to an application. It reads a mail dataset (`--dataset <folder or file>`, or `--local <name>`): a folder with `mails.json`, which holds invented applications and invented mails. Without `--dataset` and `--local` it measures the invented golden set in `packages/core/test/fixtures/mail-dataset/`: 24 mails, 12 German and 12 English, each with the expected class, company and role and the application it belongs to. Every class (acknowledgement, invitation, rejection, question, other) and every edge case appears in both languages: an automatic reply (an automatic confirmation and an out-of-office reply), a rejection that says "maybe later" and keeps the applicant on file, and a mail that names no company. All names, companies, addresses and phone numbers are invented, addresses sit at reserved example domains (`example.com`, `example.org`, `example.net`), and the privacy guard scans the folder like every fixture.

For every mail the task pastes the raw text (with addresses, phone numbers and a signature) through the app's own `classifyMail`, so the prompt, the redaction and the schema check are the app's. The report prints:

- **Class accuracy** and a **confusion table** (rows: expected class, columns: answered class; a mail whose answers never follow the schema is a `failed` column and counts as wrong).
- **Company accuracy** and **role accuracy**: the share of mails where the model named what the mail names (case, legal forms such as GmbH and accents of a company do not matter, "Brightloom" is not "Brightloom Example GmbH"), or rightly left it out (null) where the mail names none; named and left-out mails are counted apart.
- **Match accuracy**: from the company and role the model named, `rankApplicationsForMail` proposes applications; a mail counts as matched when the first proposal is the expected application, or when nothing is proposed for a mail that belongs to no application.
- **Redaction**: what would be sent to the provider is checked for any address or phone number (by shape) and for every invented string the dataset lists as sensitive per mail (addresses, phone numbers, streets, names of the signature). The target is no mail with a finding. A finding names the kind and the mail id, never the text.

**Fake classifier.** Without `--provider` the classifier is a fake (`fake-mail-classifier-v1`): it answers from the dataset, repeating the expected class, company and role with confidence 0.9, except where a mail's `fake` field scripts another answer (five scripted errors, so that the confusion table and the metrics have errors to count: a "maybe later" rejection answered as `other`, an out-of-office reply as an acknowledgement, a company in a short form, and two wrong roles). It reads nothing of the prompt, has no network and no cost. The report and the run record say so: **a fake-provider run measures no model.** It guards the redaction, the schema check, the matching and the metrics, so that CI fails when redaction leaves an address or number behind or the matching gets worse.

**Thresholds.** `thresholds/mail-golden.json` holds the limits for the fake classifier on the invented set, picked from the first measurement (the measured share rounded down to two decimals, minus 0.02): class accuracy at least 0.89, company accuracy at least 0.93, role accuracy at least 0.89, match accuracy at least 0.93, and at most 0 mails that keep an address, a number or a listed string after redaction. The run exits with 1 when a limit is missed. The committed limits are checked only for the fake classifier on the invented set; `--thresholds <file>` checks another file for any run. `npm test` runs the task on the invented set (`test/mail-eval.test.ts`).

**Real provider, locally.** `--provider anthropic|gemini|openai|ollama --model <pinned model id>` lets a real model answer the same mails. The key is read from the environment (`JOB_RADAR_ANTHROPIC_API_KEY`, `JOB_RADAR_GEMINI_API_KEY`, `JOB_RADAR_OPENAI_API_KEY`, `JOB_RADAR_OLLAMA_API_KEY`; a local Ollama needs none) and is never written to a record or a report; the model id must be a fixed version (no `latest`, an Ollama id needs a tag). Only redacted text is sent, and a real run costs money for a hosted provider: it sends one request per mail (24 for the invented set; the cost goes into the run record). It is not part of `npm test` or CI. The report says that a model answered, and that 24 invented mails are a rough guide, not a benchmark. `--dataset` and `--local` work as for the other tasks; mails of a local dataset that are real are redacted like in the app, but check the redaction before you send them to a hosted provider.

**Run record.** `<date>-mail-classification.json` in `.job-radar/eval-runs/` (with the AI calls beside it as `.telemetry.jsonl`) has the shape of the other task records: `schemaVersion`, `task`, `date`, `versions` (this app, Node), the provider, the model, `measuresModel` (false for the fake classifier), the prompt version (`MAIL_CLASSIFICATION_PROMPT_VERSION`), the dataset's counts and SHA-256, the metrics (accuracies with counts, the confusion table, the redaction counts and the ids of mails with a finding) and under `ai` the calls, tokens and estimated cost of the run. It holds counts only, no mail, company, role or address. The results table skips these records. The matching options (`--stage`, the K options, `--query-builder`, `--fusion-constant`, `--search`, `--update-baseline`) and `--profile` are refused with this task; `--provider` and `--model` are refused with the others.

## Options

- `--stage bm25|hard-filters+bm25|dense|hard-filters+dense|fused|hard-filters+fused|reranked|hard-filters+reranked` (default `bm25`): BM25 alone over every posting rated for the variant, or the hard filters first and then BM25 (postings the filters drop are missing from the ranking). The dense stages rank by the cosine similarity of the posting's best chunks to the query instead of by BM25. Unless the environment chooses a real embedding model (see "Real models") they embed with a fake hashing model (`fake-hashing-v1`: hashed word counts, no network, no cost), so the numbers guard the stage's chunking, caching and scoring and say nothing about the quality of a real model. The fused stages rank with Reciprocal Rank Fusion of the BM25 and the dense ranking (a posting scores the sum of 1 / (constant + rank) over the rankings that hold it) and measure BM25, dense and fused on the same run, printed side by side per variant, so the report shows what fusion adds; the fused ranking is the stage's result (headline metrics, thresholds, run record). The reranked stages send the top 100 of the fused ranking to the core's reranking stage in batches of about ten, with a fake reranker (`fake-reranker-v1`, unless the environment chooses a real one) that answers every posting with a score from its rating (3 gives 90, 2 gives 65, 1 gives 35, 0 gives 10, so each label matches its band). The reranked ranking is the stage's result and is printed next to BM25, dense and fused; the numbers guard the stage (prompt, batching, validation, ordering), not what a real model would find. The run reports how many requests failed or needed a repair.
- `--fusion-constant <n>` (default 60): the constant of the fusion, a number of 0 or more. The committed fused thresholds are not checked with a constant of your own; `--search` picks the constant itself and takes no `--fusion-constant`.
- `--recall-k`, `--precision-k`, `--ndcg-k` (defaults 100, 20, 20), `--query-builder` (default `goals-and-facts`).
- `--thresholds <file>`: fail (exit code 1) when a metric of a variant is below its minimum. Without it the committed thresholds are checked for the golden dataset, and only when stage and K are the ones they were picked for.
- `--search`: split the ratings by the fixed rule below, search the parameters on the training part only and report them with the training and the test metrics apart (see "Parameter search"). It takes no `--query-builder` (the search picks it) and no `--thresholds`.
- `--no-record`: write no run record.
- `--update-baseline <file>`: write the metrics of this run (aggregate numbers, models, versions, date) as a baseline, e.g. `apps/eval/baselines/bm25-golden.json`. Commit it only from the invented golden dataset and in a pull request; the privacy guard checks the file. The tolerances (`*.thresholds.json` beside it) say how far a metric may move before `compareToBaseline` (`src/baseline.ts`) reports it: worse beyond the tolerance is a deviation, better is an improvement, a run on another dataset or schema version is not comparable. It takes no `--search` and no `--local`.

Exit codes: 0 success, 1 a threshold is not met, 2 wrong usage or invalid input, 3 the cost ceiling stopped a run with real models.

## Real models

The matching stages can run with real models: the reranker through the provider adapters of the core (`anthropic`, `gemini`, `ollama`) and the embeddings through a provider's embedding endpoint (`gemini`, `ollama`) or the Node embedder of the app's browser model (`browser`: `@huggingface/transformers` with the pinned weights; the first run downloads them from the model host into `.job-radar/models/`). Choice and keys come from the environment only, never from a file or an option:

| Variable | Meaning |
|---|---|
| `JOB_RADAR_EVAL_RERANK_PROVIDER` | `anthropic`, `gemini` or `ollama`: the reranker of the `reranked` stages. Unset: the fake reranker. |
| `JOB_RADAR_EVAL_RERANK_MODEL` | A pinned model id (never `latest`; an Ollama id needs a tag). Default: the task registry's reranking model of the provider. |
| `JOB_RADAR_EVAL_EMBEDDING_PROVIDER` | `browser`, `gemini` or `ollama`: the embedding model of the dense, fused and reranked stages. Unset: the fake hashing model. |
| `JOB_RADAR_EVAL_EMBEDDING_MODEL` | A pinned model id for `gemini` or `ollama` (`browser` always runs the app's pinned model). Default: the task registry's embedding model of the provider. |
| `JOB_RADAR_ANTHROPIC_API_KEY`, `JOB_RADAR_GEMINI_API_KEY`, `JOB_RADAR_OLLAMA_API_KEY` | The key of a hosted provider. A local Ollama and the browser model need none. |

- **Without a key the run is fake.** A stage whose provider is chosen but whose key is missing runs the fake model, and the report says so (`reranking: fake model (JOB_RADAR_ANTHROPIC_API_KEY is not set)`). A run with no choice at all is the fake run of every other section.
- **The report and the record say what is real.** The report names, for every stage that uses a model, whether it is a `REAL model` or a `fake model`, and warns when a fake model is part of the numbers. The run record has `stageModels`: one entry per such stage (`dense`, `reranking`) with `kind` (`real` or `fake`), the provider and the model (the browser model with the first 12 digits of its commit), and `costCeilingUsd` (null for a run with fake models only). `models` and `promptVersion` keep naming the reranker and its prompt version, `embeddingModel` the embedding model, and `ai` adds up the calls, tokens and estimated cost from the telemetry lines beside the record.
- **Keys stay out.** A key is read from the environment and handed to the provider adapter, which sends it in a header only. It is not in the report, the record, the telemetry or any error message; a test feeds servers that echo the key and transports that fail with it, and checks every output.
- **Cost ceiling.** `--cost-ceiling <usd>` (default 1, the task registry's limit for reranking; 0 or more) is a hard limit for the whole run, shared by the reranker and the embeddings. Before each request the runner adds the request's estimate (its text at the core's characters-per-token figure and the price table of the core, with an allowance for the answer) to what the run has cost so far (the tokens the provider reported; the estimate where it reports none) and does not send the request when the sum would pass the ceiling. The run then stops with exit code 3 and prints no metrics, because a ranking with failed batches would say nothing about the model. A model without a price in the table cannot be bounded and is refused, unless it runs locally (Ollama). The ceiling is an estimate of the price, not a bill: check the provider's own usage page. The report ends with the cost counted against the ceiling.
- **Limits.** The committed thresholds are for the fake models and are not checked for a run with a real model (`--thresholds <file>` still checks a file of your own). `--search` and `--update-baseline` refuse a real model: a search runs the stage many times, and a baseline keeps fake numbers only. The fake-model comparison of the browser models (`--compare-models`) does not use these variables.
- **Tests use fakes only.** `npm test` runs these paths with scripted transports and a fake feature extractor (`test/real-models.test.ts`, `test/cost-ceiling.test.ts`), a scripted price table and invented keys; no test reaches the network, and CI has no key.
- **Live runs have not been checked by hand.** The environment this ticket was built in has no provider keys and no access to the provider hosts, so no run against Anthropic, Gemini, a local Ollama or the downloaded browser weights has been made. The adapters have their own tests with scripted responses, and this runner is tested through them, but the first real run is still to do by hand: start with a small ceiling (for example `--cost-ceiling 0.2`) and check the run record's `stageModels` and `ai` before relying on a number.

## Choosing the browser model

The browser embedding model of the app is one of two candidates, both listed in `BROWSER_MODEL_CANDIDATES` of the core: `Xenova/multilingual-e5-small` and `onnx-community/embeddinggemma-300m-ONNX`. `--compare-models` measures both on one dataset with the fixed split and the parameter search of the stage: each model searches its chunk size, overlap, best chunks and query builder on the training part and is measured once on the test part. It prints the models side by side (model, commit, date, mean Recall, Precision, nDCG and MRR of the test labels, then the same per variant and the chosen parameters), names the model with the higher mean nDCG (on equal nDCG the higher MRR; on a tie the default stays), and writes run records: one per model (the record a single `--search` run leaves, with the model's name and the search) and one for the comparison (date, stage, dataset counts and hash, each model's full commit, the decision; no posting content). Records go to `.job-radar/eval-runs/`.

```
npm run eval -- --compare-models --fake-models                      # CI: two fake hashing models, no weights, no network
npm run eval -- --compare-models                                    # by hand: the real models on the invented golden dataset
npm run eval -- --compare-models --local <name>                     # by hand: on your own dataset in datasets/local/<name>
npm run eval -- --compare-models --local <name> --stage fused       # the fusion of BM25 and dense instead of dense alone
npm run eval -- --compare-models --revision <model id>=<commit>     # a commit of your own for a model (repeatable)
```

- **Real weights only by hand.** CI runs `--fake-models` and tests the comparison logic, the report and the record content with fake models and a fake extractor. Without `--fake-models` the models are loaded with `@huggingface/transformers` in Node (quantised `q8`, as in the app) from `huggingface.co` the first time and kept in `.job-radar/models/` (git ignores it): the machine needs access to the model host and a few hundred MB of disk. The first run can take minutes.
- **Revisions.** The model the app runs (`BROWSER_MODEL`) runs at its pinned commit. The other model has no pin until it becomes the default: its latest commit is asked from the model host and written to the record, so the run can be repeated; `--revision <model id>=<commit>` names a commit instead and asks the host for nothing. A commit must be a full hash of 40 digits.
- **Texts.** The embedder interface does not tell a query from a posting, so every text gets the one prefix its model's authors name for comparing texts with texts (E5: `query: `, EmbeddingGemma: `task: sentence similarity | query: `), kept per candidate in the core.
- **One constant.** `BROWSER_EMBEDDING_MODEL_ID` in `packages/core/src/browser-model.ts` is the app's browser model (the embedding task's default, the pinned weights, the model the Settings panel downloads) and the default of this comparison. Changing it is the only edit besides `npm run pin:browser-model`, which writes the new model's commit and file hashes into `browser-model-pin.ts`; a test (`compare-models.test.ts`) fails when the task registry, the app's pin and the comparison do not name the same model.

### Decision

The default stays `Xenova/multilingual-e5-small`. This is not yet a measurement: the weights of both models cannot be downloaded in the environment this ticket was built in, so the comparison ran only with fake models, which says nothing about the real ones. E5 small is what the app already ships (pinned commit, size and hash of each file, a download panel, a Content Security Policy that admits its host), it is the smaller download, and EmbeddingGemma needs its own pin and a check that the file names in `BROWSER_MODEL_FILES` exist in its repository. The decision is therefore provisional until the maintainer runs the comparison by hand with real weights, first on the invented golden dataset and then on the real one; the invented dataset is small (60 test labels in two variants), so a difference there is weak evidence and the run on the real dataset decides. Change the default with the one constant above after that run, and commit the run's aggregate numbers to `RESULTS.md`.

## Outcomes as a reality check

The ratings say what the user thinks fits; the application log says what happened. The runner relates its scores to the outcomes of the applications, as a long-term check on whether a better ranking also meant more invitations. Real application data never enters the repository: the export and the report work in the ignored `datasets/local/` folder, and the tests use an invented history (`packages/core/test/fixtures/application-history.json`).

```
npm run eval -- --export-outcomes <applications file or backup> --local-outcomes <name>   # writes datasets/local/<name>/outcomes.json
npm run eval -- --local-outcomes <name>                                                   # the report (copy the profile.json of the variants beside outcomes.json first)
npm run eval -- --outcomes <folder or file> [--profile <file>]                            # the report for a file elsewhere
```

- **Export** (`--export-outcomes`): reads the applications from the application store's file or from an export of all data (its `stores.applications`) and writes, per finished application, the role variant, the outcome and the frozen posting: no notes, no dates, no events, no CV link, no mail excerpts. The outcome is the furthest step: `offer`, `invited` (an invitation or an interview, also when a rejection followed), `rejected`, or `no-answer` (silence beyond the period, no invitation; the same rule as the application log). Applications that are still pending are left out, and so are those made without a role variant (no ranking can be measured for them); of several applications for one posting and variant the latest is kept. The export says how many it left out. `--today <YYYY-MM-DD>` (default: today) and `--no-answer-days <n>` (default 30) settle which silent applications count as "no answer"; the export only writes into `datasets/local/<name>`.
- **Report** (`--local-outcomes` or `--outcomes`): ranks the postings of each variant's applications with BM25, the dense stage and their fusion (no hard filters, the same defaults as the label evaluation, the dense stage with the fake hashing model) and prints the sample size, the size of each outcome class, the mean place of its postings in the ranking (1.00 = top, 0.00 = bottom) per stage, and how often a posting with an offer or an invitation was placed above one with a rejection or no answer of the same variant. A variant with a single application is not ranked. The reranked stage is not measured (its fake reranker reads ratings). A sample under 30 applications is reported with the warning that it says little. The report writes no run record and takes no dataset, stage or search option.

The numbers describe how scores and outcomes go together for one person's applications; outcomes depend on much that no posting text shows (referrals, timing, the pool of other candidates), so a weak relation is no verdict on a stage.

## Metrics

Per variant, with the ranking as the stage returns it (ties in BM25 score keep the order of the labels):

- **Recall@K**: interesting postings in the top K, divided by all interesting postings of the variant.
- **Precision@K**: interesting postings in the top K, divided by K; a list shorter than K counts the empty places as misses.
- **nDCG@K**: the rating (0 to 3) is the gain, discounted by log2(place + 1), divided by the best possible order of all rated postings.
- **MRR**: the mean over variants of 1 divided by the place of the first interesting posting (0 when there is none).

Recall and nDCG are undefined (shown as `n/a`) for a variant with no posting rated high enough.

**Mapping of the rating scale** (one constant, `RATING_MAPPING` in `src/metrics.ts`): a rating of 2 or 3 is "interesting"; only a rating of 3 is "clearly fitting".

**Success target** per variant: at least half of its top 20 are rated interesting, and no clearly fitting posting is missing from its top 100. The report states whether each variant meets it.

**Coverage** per variant: how many of the top 20 places of the ranking hold a rated posting (`coverage` in the result, `coverageOfTop` in the core). The evaluation ranks only rated postings, so a variant with fewer than 20 rated postings cannot reach 20 of 20; the figure tells how much of the top the measurement covers and so how far to trust the numbers. The web app shows the same figure for the shortlist, with suggestions for what to rate next.

## Parameter search

`--search` makes the numbers honest about parameters that were tuned. The split rule (`SPLIT_RULE` in `src/split.ts`, stored in the run record):

- Labels are grouped by variant and rating. Within a group they are ordered by the SHA-256 of variant id, rating and posting id; the first `round(25% of the group)` labels are the test set, the rest the training set (a group of one label stays in training).
- No random numbers and no dependence on the order of the file: the same dataset always gives the same split. Each set is ranked on its own, so the text of a test posting never enters the training corpus.

The search space is declared per stage (`SEARCH_SPACES` in `src/search.ts`); a later stage adds its own entry. For BM25 (and for hard-filters+BM25) it is the grid `k1` in 0.6, 0.9, 1.2, 1.6, 2, `b` in 0.25, 0.5, 0.75, 0.9 and the three query builders: 60 candidates. For the dense stages it is the chunk size in words (40, 80, 160, 320), the chunk overlap (0, 20), how many best chunks make a posting's score (1, 2, 3) and the three query builders: 72 candidates. For the fused stages it is the fusion constant (1, 10, 30, 60, 100) and the three query builders: 15 candidates; BM25 and dense run with their defaults. The reranked stages use the same space; the fake reranker has nothing to tune. The search receives the training labels only, picks the candidate with the best mean nDCG over the variants (the earlier candidate of the grid on a tie) and measures it once on the test set.

The report prints the split, the chosen parameters, the training metrics and the test metrics as separate tables; only the test table says how the parameters do on ratings the search never read. The run record holds the test metrics as its headline `variants` and `mean`, and under `search` the split rule, the space, the chosen parameters and the training metrics.

## Run record

Each run writes a JSON record to `.job-radar/eval-runs/` (ignored by git) with the date, the versions (this app, Node, label and profile schema), the models, prompt version and embedding model (none for BM25; the dense stages record their embedding model and chunk settings; the fused stages also the fusion constant and the metrics of BM25, dense and fused apart under `rankings`; the reranked stages the reranker's model, the reranking prompt version (`reranking@1`), the counts of its requests under `reranking` and the reranked metrics as a fourth entry of `rankings`), the profile id and version, the stage settings, K, the mapping and the metrics. It holds counts and a hash of the dataset file, never a posting, title, text or company. Under `ai` it adds up the run's AI calls (`calls`, `cacheHits`, `inputTokens`, `outputTokens`, `estimatedUsd`, `unknownCostCalls`, `failedCalls`) from the telemetry records: the same records the app's telemetry sink takes, one JSON line per call, written beside the record as `<record name>.telemetry.jsonl` (also ignored by git; no file when the stage makes no AI call, none with `--no-record`). The records hold names, numbers and versions, never a prompt or an answer. The fake reranker reports deterministic token counts but has no price, so `estimatedUsd` stays 0 and `unknownCostCalls` counts its calls. A real reranker's and a provider embedder's calls are in the totals with the price of the core's table (an embedding call that reports no tokens counts as unknown cost); the fake hashing model and the Node embedder of the browser model are not providers and are not in the totals. See "Real models" for `stageModels` and `costCeilingUsd`.

## Results table

`RESULTS.md` is the table of aggregate numbers of local runs on the real dataset, in a form the maintainer can commit. The numbers in it come from the maintainer's own ratings of real postings and say how a stage ranks for that one profile and its criteria; they are not a public benchmark and may not hold for anyone else. The committed file has the layout and an empty body until the maintainer fills it.

To produce and commit it:

1. Run the stages on the real dataset: `npm run eval -- --local <name> --stage <stage>` (run records go to `.job-radar/eval-runs/`, which git ignores).
2. `npm run results-table -- --out apps/eval/RESULTS.md` builds the table from the records in that folder (`--records <folder>` reads another folder; without `--out` the table is printed). Rows are ordered by run date.
3. Read the file, then commit it. A pull request that fills the table is merged by hand, because real numbers raise a privacy question.

A row holds the stage (a fused or reranked run gives one row per ranking it measured; a `--search` run is marked as test set), a variant label of the profile or `mean`, Recall, Precision, nDCG and MRR with their K, the names of the models behind the ranking (none for BM25), the run date and the size of the dataset (ratings and distinct postings). Nothing else reaches the table: the command reads each field by name from the run record and refuses a record whose variant labels or model names are not short plain names, so no posting, rating of a posting, profile or criteria text can be printed. A test feeds a record with postings and profile text and checks that none of it appears.

## Thresholds

`thresholds/bm25-golden.json` holds the minimum of each metric per variant for BM25 on the golden dataset, picked from the first measurement (the measured value rounded down to two decimals, minus 0.02). `thresholds/dense-golden.json` does the same for the dense stage with the fake hashing model and the default settings (chunks of 120 words overlapping by 20, best 2 chunks). `thresholds/fused-golden.json` does the same for the fused stage (constant 60, both stages with their defaults) and checks the fused metrics. `thresholds/reranked-golden.json` does the same for the reranked stage with the fake reranker (`npm test` checks it in CI, through `golden-thresholds.test.ts` and `eval.test.ts`). A test fails when a metric drops below it.

## Changing a pinned model

Open a pull request first, run the evals against the committed baseline, and commit the new baseline (`apps/eval/baselines/`) or `RESULTS.md` in the same PR. The `pin-guard` job of the `ci` workflow compares the pinned model ids of the base commit with those of the PR and fails when a pin changed without such a file; a line `manual merge: <reason>` in the PR description lets it pass for a change that needs a human decision (editing the description reruns the check). Run it locally with `npm run pin:guard`.
