# Test fixtures

`ashby-board.json` is an invented response of Ashby's public job-board API, trimmed to two listed jobs
(the structure is the one the real API returns): one whose text has headings and one without. Company,
slug, ids, titles, locations, dates, salaries and texts are invented. The MCP tests serve it through a
fake transport and check the tool results. They do not test the Ashby parsing, which `packages/sources`
covers. The file is a copy kept here on purpose, so that the app test needs nothing from another
workspace. It contains no personal data.
