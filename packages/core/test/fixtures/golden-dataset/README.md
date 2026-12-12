# Invented golden dataset

An invented rating dataset for CI and for every later matching test. Nothing here is real: the
companies carry "Example" or "Beispiel" in their name, the postings are short invented texts (English
and German), ids are placeholders (`fakeboard:g001`, `https://fakeboard.invalid/...`), and the profile is
not the example profile of the repository.

- `profile.json`: an invented profile with two role variants, `backend-platform` and `data-platform`.
- `labels.json`: the dataset in the label format (with criteria). 114 postings, each rated 0 to 3 for both
  variants, by hand and by the criteria in the file.
- `manifest.json`: per variant, the clear positives (rating 3) and the hard negatives (rating 0 or 1), and under
  `lexicalCases` the pairs the lexical (BM25) stage must order correctly.

## What the postings cover

- Hard negatives: a similar title with the wrong seniority (junior, intern, working student, head of or
  director) or the wrong domain (firmware, mainframe, Salesforce, frontend only, BI and finance
  analysis, data protection, data center), at least five per variant.
- Unreadable facts: titles without a level, texts too short or mixed to name a language, no salary and no
  hours text.
- A mix of regions (DACH, rest of Europe, United States, Canada, worldwide) and of work models (remote,
  hybrid, on-site, unknown).

`packages/core/test/golden-dataset.test.ts` checks these properties and the invariants of the files. Do not
add real postings, real people or real companies here; real datasets belong in `datasets/local/`.
