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
