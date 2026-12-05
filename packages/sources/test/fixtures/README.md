# Test fixtures

`ashby-board.json` is an invented response of Ashby's public job-board API
(`api.ashbyhq.com/posting-api/job-board/<slug>?includeCompensation=true`). Company, slug, ids,
titles, locations, dates, salaries and texts are invented; the structure (field names, nesting and
value types) is the one the real API returns. It covers:

- a hybrid job with a salary band, a secondary location (plus one that repeats the main location)
  and a description with headings;
- a remote job without salary band and without headings;
- an unlisted job (`isListed: false`), which the plugin leaves out.

`descriptionHtml` and the address details in `secondaryLocations` are kept short; the plugin does not
read them. The fixture contains no personal data.
