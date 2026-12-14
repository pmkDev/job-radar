# job-radar iOS app

A native iOS app in SwiftUI that runs the TypeScript core in JavaScriptCore. It is a Swift package built with
[xtool](https://github.com/xtool-org/xtool) (SwiftPM, no Xcode project). It loads the jobs of every source that runs
natively by default for the core's starter company list and shows them in a native list with title, company, locations
and date, with one row per source above them: how many jobs it returned, or why it was skipped or failed. One failing
source does not keep the others from loading. The list can be searched by title and company and pulled to refresh. A job
opens a detail view with the posting's full text, loaded through its source when the view opens, and a button that opens
the original posting in the browser. A job can be marked interesting, applied or hidden, by a swipe or a long press in
the list or with the buttons in the detail view; pressing a mark again takes it off. The marks are kept on the device
(see "Marks" below). Hidden and applied jobs leave the default list, and a menu in the toolbar switches between the lists
Open, Interesting, Applied, Hidden and All, as in the web app. The jobs of the last load are kept on the device too and
shown when the app starts and while it is offline, with a note that they are not fresh and when they were loaded (see
"Offline" below). The plan for the rest is in issue #503.

Which sources run follows the plugin metadata, not a list in the app: every official source that needs no key, as in
the web app and the CLI. Native requests are not bound by CORS, so a source that a browser cannot call is not left out
for that reason. Unofficial sources stay off by default and sources that need a key are skipped, since the app cannot
store keys yet; both show up as skipped with that reason.

## How it fits together

- `bridge/` is the JavaScript side of the bridge. `npm run build` bundles it with the browser entry points of
  `@job-radar/core` and `@job-radar/sources` into one script, `Sources/JobRadar/Resources/job-radar-core.js` (not
  committed). The build fails if any module of the bundle imports a Node-only module. The script defines
  `jobRadar.loadJobs(request, nativeFetch)`: JSON text in (source ids and companies, each optional: without them the
  default sources and the starter list), JSON text out (normalized postings and one status per source). It also
  defines `jobRadar.loadDescription(posting, nativeFetch)`: a posting as `loadJobs` returned it in, its full text out
  (`{ "text": … }`), through the source's own request or its listing. JavaScriptCore has no `fetch`, so the app passes
  in a native HTTP call.
- `Sources/JobRadarModel` holds the bridge protocol (`JobBridge`), the JSON types and the app model (`AppModel`), which
  owns loading, the search, the marks, the jobs kept for offline use and the full texts. It imports no Apple-only framework.
- `Sources/JobRadar` holds the JavaScriptCore implementation of the bridge and the SwiftUI views. Its code only builds
  for Apple platforms. The bridge sends its requests through an ephemeral `URLSession` of its own, without cookies or a
  URL cache, so every request reaches the source. A JavaScript exception fails the call it belongs to: one left from an
  earlier call is cleared before each call, and one thrown while a native answer is handed back fails the call whose
  request it was.
- When loads overlap (a pull to refresh while a load runs), only the latest one counts: an older one that finishes later
  changes neither the list nor the jobs kept for offline use. An open detail view shows the posting as the last load
  returned it.

## Marks

The app model keeps the marks behind a store protocol, `DataStore`, in `Sources/JobRadarModel/DataStore.swift`: one
Codable value, read once when the app starts and replaced on every change. `JSONFileStore` writes it as a JSON file
(atomically), `InMemoryStore` keeps it in memory for tests. The app stores the marks in `marks.json` in its Application
Support folder. The protocol is generic over the value, so that the jobs of the last load are another `JSONFileStore`
(see "Offline" below), and SQLite could replace the files later without the views changing.

- **Open** lists the loaded jobs that are neither applied nor hidden; **Interesting**, **Applied** and **Hidden** list
  the jobs with that mark; **All** lists every loaded job. A marked job that the last load did not return stays in its
  mark list and in All, from the copy of the posting kept with its mark. Every load replaces that copy for each job it
  returns. The search applies within the chosen list.
- Marking a job applied records the day (`YYYY-MM-DD`, in the device's time zone); a new mark replaces the old one.
- A file the app cannot read (not JSON, an unknown version, an unknown mark, a job marked twice, a mark whose id is not
  its posting's, an applied job without a valid day) is never overwritten: the list says that the marks cannot be read
  and that changes are not saved. A failed save keeps the marks for the session and says so.

The file has the shape of the web app's marks, the `marks` section of its backup (`apps/web/src/marks.ts`):

```json
{
  "version": 1,
  "marks": [
    {
      "id": "greenhouse:1",
      "kind": "applied",
      "appliedOn": "2026-11-30",
      "posting": { "id": "greenhouse:1", "source": "greenhouse", "company": "ExampleCo", "title": "Example Engineer", "locations": ["Example City"], "workModel": "on-site", "remote": false }
    }
  ]
}
```

`version`, `id`, `kind` (`interesting`, `applied` or `hidden`) and `appliedOn` (only on an applied job) mean the same in
both. The difference is the posting copy: the app keeps the posting as the bridge returns it, the web app a row of its
job list. So in the app `source` is the source's id (in the web app that is `sourceId`, and `source` is the source's
label); the app adds `board` and `changeStamp` where the source has them; it has no `department`, `team`,
`employmentType`, `compensation` or `sourceUrl`. Neither app reads the other's file yet; an import or export would have
to map the posting copy (not planned yet, syncing marks is out of scope of #503).

## Offline

Every refresh that brings fresh jobs stores them, with the source statuses and the time it finished, through a second
`DataStore`: the app keeps them in `last-load.json` in its Caches folder (iOS may delete that folder when the device runs
out of space; the app then starts empty until the next load). When the app starts, it shows these jobs at once, before
its first load finishes, with a note "Not fresh" and their load time above the list. The note goes when a refresh brings
fresh jobs.

- A refresh fails when the core cannot run at all, or when it brings nothing fresh: no jobs, and every source that ran
  failed (offline, every source fails with a network error; skipped sources do not count). A failed refresh keeps the
  jobs shown, with their load time and the note; when the core answered, the source rows show why each source failed.
  The stored jobs stay as they were.
- A refresh in which some sources failed and others answered counts as fresh, even if the others found no jobs: it
  replaces the jobs and the stored copy, and the rows show which sources failed. The jobs of a source that failed are
  not carried over from the last load.
- A file the app cannot read (not JSON, an unknown version, a load time that is not an ISO 8601 time) is not shown; the
  list says so, and the next fresh refresh replaces it. A failed save keeps the jobs shown and says so.

```json
{
  "version": 1,
  "loadedAt": "2026-12-01T08:00:00Z",
  "postings": [
    { "id": "greenhouse:1", "source": "greenhouse", "company": "ExampleCo", "title": "Example Engineer", "locations": ["Example City"], "workModel": "on-site", "remote": false }
  ],
  "statuses": [{ "source": "greenhouse", "label": "Greenhouse", "state": "ok", "jobs": 1, "errors": [] }]
}
```

## Tests

- `npm test` runs the bridge contract tests: the built bundle in a context without web APIs, fed recorded source
  answers through a fake native `fetch`.
- `swift test` (in this folder) runs the app-model tests against a fake bridge, in-memory stores and a fixed clock, and
  the tests of the marks file and of the file of the last load against a temporary folder. It runs on Linux too, for example with
  `docker run --rm -v "$PWD/../..":/w -w /w/apps/ios swift:6.2-noble swift test`.

## CI

The `ios` workflow (`.github/workflows/ios.yml`) runs on a GitHub-hosted macOS runner when the app, the core, the
sources or the workflow change. It builds the bundle, builds the whole package for iOS with `xcodebuild` (no signing),
which is the only check that the JavaScriptCore bridge and the SwiftUI views compile, and runs `swift test`. It is not
a required check yet: it becomes one once it has run green on several pull requests in a row without flaky failures.

## Build and install on an iPhone

Needs xtool set up for iOS (see its documentation; `xtool setup`) and an iPhone connected over USB.

1. At the repository root: `npm ci` and `npm run build` (writes the bundle into the app's resources).
2. In `xtool.yml`, replace the placeholder `bundleID` with an identifier of your own; keep that change local.
3. In `apps/ios`: `xtool dev`.

CI builds the app for iOS but does not install it; installing it on a device is a manual check.
