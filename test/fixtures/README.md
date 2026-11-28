# Test fixtures

`ashby-board.json` is a recorded response of Ashby's public job-board API
(`api.ashbyhq.com/posting-api/job-board/Ashby?includeCompensation=true`, recorded 2026-11-28),
trimmed for the tests:

- three of the board's postings instead of all of them;
- each description cut to its first two paragraphs (plain text and HTML);
- the third posting's `compensation` removed and `shouldDisplayCompensationOnJobPostings` set to
  `false`, to cover a company that publishes no salary band.

All other fields are as Ashby returned them. The fixture contains no personal data.
