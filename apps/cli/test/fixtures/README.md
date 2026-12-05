# Test fixtures

`ashby-board.json` is an invented response of Ashby's public job-board API, trimmed to one listed job
(the structure is the one the real API returns). Company, slug, id, title, location, date, salary and
text are invented. The CLI tests serve it through a fake transport and check the CLI's own output and
exit codes. They do not test the Ashby parsing, which `packages/sources` covers. The file is a copy
kept here on purpose, so that the app test needs nothing from another workspace. It contains no
personal data.
