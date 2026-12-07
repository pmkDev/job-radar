# Test fixtures

`ashby-board.json` is an invented response of Ashby's public job-board API, trimmed to one listed job
(the structure is the one the real API returns). Company, slug, id, title, location, date, salary and
text are invented. The CLI tests serve it through a fake transport and check the CLI's own output and
exit codes. They do not test the Ashby parsing, which `packages/sources` covers. The file is a copy
kept here on purpose, so that the app test needs nothing from another workspace. It contains no
personal data.

`arbeitnow-page.json` is an invented page of Arbeitnow's job-board API, a copy of the fixture in
`packages/sources`: five entries (one outside DACH and not remote, one without a title) in the real
response structure. Companies, slugs, ids, titles, locations and texts are invented. It contains no
personal data.

`lever-board.json` is a copy of the invented Lever board fixture of `packages/sources` (three postings, the
structure of the real Postings API response), kept here for the same reason. The snapshot test with
Lever serves it through a fake transport. It contains no personal data.

`ba-search.json` is an invented page of the Bundesagentur für Arbeit's Jobsuche API, a copy of the
fixture in `packages/sources`: six entries (one outside DACH, one without a reference number) in the
response structure the plugin's fixture follows (see `packages/sources`). Companies, reference numbers, places and dates are invented. It contains no
personal data and no API key.

`smartrecruiters-list.json` is a copy of the invented SmartRecruiters list fixture of `packages/sources` (three
postings, the structure of the real Posting API response). The snapshot test serves it through a fake transport.
It contains no personal data.

`personio-feed.xml` is a copy of the invented Personio feed fixture of `packages/sources` (three
positions and one without id, in the structure of the real XML feed), kept here for the same reason.
The snapshot test serves it through a fake transport. It contains no personal data.

`jobicy-feed.json` is a copy of the invented Jobicy feed in `packages/sources/test/fixtures/`; see the
README there for what it covers.

`remotive-jobs.json` is a copy of the invented Remotive response in `packages/sources/test/fixtures/`; see the
README there.

`adzuna-search.json` is a copy of the invented Adzuna response in `packages/sources/test/fixtures/`; see the
README there for what it covers. The snapshot test serves it through a fake transport.

`recruitee-offers.json` is a copy of the invented Recruitee offers fixture of `packages/sources` (three offers, the
structure of the real careers API response). The snapshot test serves it through a fake transport. It contains no
personal data.
