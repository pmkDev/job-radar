# Test fixtures

`invented-posting.txt` is an invented posting description (invented company, invented wording). It
copies the structure of real postings, which is what the section splitter is tested against: an
all-caps heading above two plain-text sub-headings, lines with leading emoji, sentence-like lines
that look like sub-headings but must not be split, and no blank lines between paragraphs.

## Real posting texts (local only)

Real postings are not committed. To try the splitter on them, put one description per file as
`test/local/<name>.txt` at the repository root (the folder is ignored by git; a privacy test checks
that it stays that way).

- `npm test` runs `test/local-postings.test.ts` (repository root) over every file there. It checks
  only properties that hold for any text: at least one section, no empty section, no invented line,
  no lost line except a short heading without text, and headings in the order of the text. Without
  files the test is skipped.
- `npm run split:local` prints heading, kind hint and length of every section per file.

## Invented rating datasets

`label-dataset.json` is a tiny invented rating dataset for the format tests. `golden-dataset/` is the
larger invented golden dataset (profile with two role variants, more than 100 rated postings, hard
negatives); its own `README.md` says what it covers. Both are made up; real datasets stay in
`datasets/local/`.
