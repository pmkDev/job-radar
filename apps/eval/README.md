# @job-radar/eval

The evaluation runner. It reads a rating dataset (the label format of `@job-radar/core`, with the profile whose variants it rates), ranks the postings rated for each role variant with a matching stage, and reports how well the ranking agrees with the ratings.

```
npm run eval                                   # BM25 on the invented golden dataset, checked against the committed thresholds
npm run eval -- --dataset <folder or file>     # a dataset from a path
npm run eval -- --local <name>                 # datasets/local/<name>, the ignored folder for real datasets
```

A dataset folder holds `labels.json` and `profile.json`; for a single file the profile is `--profile <file>` or the `profile.json` beside it. Real datasets are personal data: keep them in `datasets/local/` (git ignores it) and never commit them or their results.

## Options

- `--stage bm25|hard-filters+bm25` (default `bm25`): BM25 alone over every posting rated for the variant, or the hard filters first and then BM25 (postings the filters drop are missing from the ranking).
- `--recall-k`, `--precision-k`, `--ndcg-k` (defaults 100, 20, 20), `--query-builder` (default `goals-and-facts`).
- `--thresholds <file>`: fail (exit code 1) when a metric of a variant is below its minimum. Without it the committed thresholds are checked for the golden dataset, and only when stage and K are the ones they were picked for.
- `--no-record`: write no run record.

Exit codes: 0 success, 1 a threshold is not met, 2 wrong usage or invalid input.

## Metrics

Per variant, with the ranking as the stage returns it (ties in BM25 score keep the order of the labels):

- **Recall@K**: interesting postings in the top K, divided by all interesting postings of the variant.
- **Precision@K**: interesting postings in the top K, divided by K; a list shorter than K counts the empty places as misses.
- **nDCG@K**: the rating (0 to 3) is the gain, discounted by log2(place + 1), divided by the best possible order of all rated postings.
- **MRR**: the mean over variants of 1 divided by the place of the first interesting posting (0 when there is none).

Recall and nDCG are undefined (shown as `n/a`) for a variant with no posting rated high enough.

**Mapping of the rating scale** (one constant, `RATING_MAPPING` in `src/metrics.ts`): a rating of 2 or 3 is "interesting"; only a rating of 3 is "clearly fitting".

**Success target** per variant: at least half of its top 20 are rated interesting, and no clearly fitting posting is missing from its top 100. The report states whether each variant meets it.

## Run record

Each run writes a JSON record to `.job-radar/eval-runs/` (ignored by git) with the date, the versions (this app, Node, label and profile schema), the models, prompt version and embedding model (none for BM25), the profile id and version, the stage settings, K, the mapping and the metrics. It holds counts and a hash of the dataset file, never a posting, title, text or company.

## Thresholds

`thresholds/bm25-golden.json` holds the minimum of each metric per variant for BM25 on the golden dataset, picked from the first measurement (the measured value rounded down to two decimals, minus 0.02). A test fails when a metric drops below it.
