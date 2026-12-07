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

`arbeitnow-page.json` is an invented page of Arbeitnow's job-board API
(`www.arbeitnow.com/api/job-board-api?page=1`). Companies, slugs, ids, titles, locations, dates and
texts are invented; the structure (`data`, `links`, `meta`, field names and value types, `created_at`
in Unix seconds, `description` as HTML) is the one the real API returns. It covers: a job in Berlin
with tags, job types and a description with headings, a list and a line break; a job with the remote
flag; a job with "Homeoffice" in the location; a job in London (not kept); and an entry without a
title, which the plugin counts as dropped. The contact text in `meta.terms` is a placeholder. The
fixture contains no personal data.

`lever-board.json` is an invented response of Lever's public Postings API
(`api.lever.co/v0/postings/<slug>?mode=json`), a list of postings. Company, slug, ids, titles,
locations, dates, salaries and texts are invented; the structure (field names, nesting and value
types, `createdAt` in milliseconds) is the one the real API returns. It covers:

- a hybrid job with a salary range, several locations and list sections in its text;
- a remote job with a salary note instead of a range and no list sections;
- a job whose work model is `unspecified` and that has no salary information.

The HTML twins of the plain texts (`description`, `opening`, `additional`) are kept short; the plugin
reads the plain texts and the HTML only of `lists[].content`. The fixture contains no personal data.

`greenhouse-board.json` and `greenhouse-job.json` are invented responses of Greenhouse's public Job
Board API (`boards-api.greenhouse.io/v1/boards/<slug>/jobs?pay_transparency=true` and
`.../jobs/<id>`). Company, slug, ids, titles, locations, dates, pay bands and texts are invented;
field names, nesting and value types are the real ones. The board covers an on-site job with pay
band and "Location Type" metadata, a job without metadata whose location text says remote, and a
job with a list-valued "Workplace Type". The job response holds the escaped HTML `content`. The
fixtures contain no personal data.

`ba-search.json` is an invented page of the Bundesagentur für Arbeit's Jobsuche API
(`/pc/v6/jobs?was=…&angebotsart=1&veroeffentlichtseit=30&size=100&page=1`) and `ba-detail.json` an
invented answer of its detail request (`/pc/v4/jobdetails/<base64 reference number>`). Companies,
reference numbers, places, dates and texts are invented; the structure (`ergebnisliste`,
`maxErgebnisse`, field names, nesting and value types) follows the documentation of the bundesAPI project and earlier manual checks of the real API; it has not been re-checked live for this repository. The search
page covers: a job in two German places with home office, a salary band and a changed date; a part-time,
fixed-term job in Austria with an external URL; a job in Switzerland with home office excluded; a job in
France (not kept); a job without places (kept); and an entry without reference number, which the plugin
counts as dropped. The fixtures contain no personal data and no API key.

`smartrecruiters-list.json` and `smartrecruiters-posting.json` are invented responses of SmartRecruiters'
public Posting API (`api.smartrecruiters.com/v1/companies/<CompanyId>/postings?limit=100&offset=0&country=de`
and `.../postings/<id>`). Company, company id, posting ids, titles, locations, dates and texts are invented
(the ids are low-entropy and no real posting is copied); field names, nesting and value types follow the
real API. The list page covers a hybrid job with department, function and employment type, a remote job
whose `fullLocation` has an empty part, and an on-site job without function and employment type. The
posting response holds the HTML `jobAd.sections`, one of them empty. The fixtures contain no personal data.

`personio-feed.xml` is an invented response of Personio's public XML feed
(`<slug>.jobs.personio.de/xml`), root `<workzag-jobs>` with `<position>` elements. Company, slug,
ids, titles, offices, dates, salaries and texts are invented; element names, nesting and the CDATA
HTML values of `jobDescriptions` are the real structure. It covers: a job with two additional
offices (one repeating the main office), a salary band, a subcompany and a two-part description with
a list and a line break; a part-time job whose title says remote; a job without description and
without `applyUrl`; and an entry without `id`, which the plugin counts as dropped. The fixture
contains no personal data.

`jobicy-feed.json` is an invented response of Jobicy's remote-jobs API
(`jobicy.com/api/v2/remote-jobs?count=100&geo=germany`). Companies, ids, slugs, titles, dates, salaries
and texts are invented; the structure (`friendlyNotice`, `jobs`, field names and value types, numeric
`id`, `salaryMin` as a string or a number, `jobDescription` as HTML) is the one the real API returns. It
covers: a job with industries, a salary band and a description with headings, a list and a line break;
a job with two job types and only a minimum salary; a job without salary and with an unreadable date;
a job without optional lists; and an entry without a URL, which the plugin counts as dropped. The
fixture contains no personal data.

`remotive-jobs.json` is an invented response of Remotive's remote-jobs API
(`remotive.com/api/remote-jobs?limit=200`). Companies, ids, titles, dates, salaries and texts are
invented; the structure (`0-legal-notice`, `job-count`, `jobs`, field names and value types, numeric
`id`, `job_type` with underscores, `publication_date` without a zone, `description` as HTML) follows the
API documentation; it has not been re-checked live for this repository. It covers: a job with a salary
and a description with a heading, a list and a line break; a job with two required places and an empty
salary; a job with an unreadable date; a job without a description or required place; and an entry
without a URL, which the plugin counts as dropped. The fixture contains no personal data.

`adzuna-search.json` is an invented response of Adzuna's job search API
(`api.adzuna.com/v1/api/jobs/de/search/1?…&what=…`; the credentials are query parameters of the request, never part of a
response or a fixture). Companies, ids, titles, dates, salaries, places, snippets and redirect URLs are invented; the
structure (`__CLASS__`, `count`, `mean`, `results`, field names and nesting, `id` as text or number, `salary_is_predicted`
as `"0"` or `"1"`, `area` as a list of places, title and snippet with `<strong>` tags and entities) follows the API
documentation; it has not been re-checked live for this repository (no key). It covers: a job with a salary band, area,
category and contract; a job with an estimated salary (not shown) and a numeric id; a job with a minimum salary and an
unreadable date; a job without snippet and salary; and an entry without a redirect URL, which the plugin counts as
dropped. The fixture contains no personal data and no key.

`himalayas-search.json` is an invented page of Himalayas' search API
(`himalayas.app/jobs/api/search?q=…&country=Germany&sort=recent&page=1`). Companies, slugs, ids,
titles, dates, salaries and texts are invented; the structure (`totalCount`, `jobs`, field names,
nesting and value types, `pubDate` in Unix seconds, `description` as HTML, `applicationLink` with its
`utm_source` parameter) follows the API documentation and earlier manual checks; it has not been
re-checked live for this repository. It covers: a job restricted to Germany and Austria with a salary
band and a description with a heading and a list; a worldwide job (no restrictions) without salary;
a job with a single salary figure; an expired job (`expiryDate` in the past), which the plugin leaves out; and an entry without a title, which the plugin counts as dropped.
The fixture contains no personal data and no API key.

`recruitee-offers.json` is an invented response of Recruitee's public careers API
(`<slug>.recruitee.com/api/offers/`). Company, slug, ids, titles, places, dates and texts are invented (the ids are
low-entropy and no real posting is copied); field names, nesting and value types follow the real API, where
salary amounts are text. It covers a hybrid job with a salary band and a department, a job flagged remote and
hybrid at once (remote wins) with an empty `locations` list that falls back to `location`, and an on-site
job without a salary, department change stamp or requirements and with a place that has no city. The
fixture contains no personal data.

`workable-widget.json` and `workable-job.json` are invented responses of Workable's unofficial widget
API (`apply.workable.com/api/v1/widget/accounts/<slug>`) and of the job detail request
(`apply.workable.com/api/v2/accounts/<slug>/jobs/<shortcode>`). Company, slug, shortcodes, titles,
places, dates and texts are invented (low-entropy ids, no real posting copied); field names, nesting and
value types follow the responses of one real board, checked live on 2026-12-06. The list covers: a job with three places (one hidden) and a
department; a remote job whose only place is hidden, without department; and a job without
`locations`, `employment_type` and `department`, with an unreadable date. The detail response holds the
HTML `description`, `requirements` and an empty `benefits`. The fixtures contain no personal data.
