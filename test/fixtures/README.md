# Test fixtures

`ashby-board.json` is a recorded response of Ashby's public job-board API
(`api.ashbyhq.com/posting-api/job-board/Ashby?includeCompensation=true`, recorded 2026-11-28),
trimmed to what the tests need:

- two of the board's postings instead of all of them;
- each plain-text description cut to its first two paragraphs;
- fields the plugin does not read removed (`descriptionHtml`, `address`, `secondaryLocations`,
  and the detailed compensation tiers);
- the second posting's `compensation` removed and `shouldDisplayCompensationOnJobPostings` set to
  `false`, to cover a company that publishes no salary band.

The remaining fields are as Ashby returned them. The fixture contains no personal data.

`invented-posting.txt` is an invented posting description (invented company, invented wording). It
copies the structure of real postings, which is what the section splitter is tested against: an
all-caps heading above two plain-text sub-headings, lines with leading emoji, sentence-like lines
that look like sub-headings but must not be split, and no blank lines between paragraphs.

## Real posting texts (local only)

Real postings are not committed. To try the splitter on them, put one description per file as
`test/local/<name>.txt` (the folder is ignored by git; a privacy test checks that it stays that way).

- `npm test` runs `test/local-postings.test.ts` over every file there. It checks only properties
  that hold for any text: at least one section, no empty section, no invented line, no lost line
  except a short heading without text, and headings in the order of the text. Without files the
  test is skipped.
- `npm run split:local` prints heading, kind hint and length of every section per file.
