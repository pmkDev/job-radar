# job-radar iOS app

A native iOS app in SwiftUI that runs the TypeScript core in JavaScriptCore. It is a Swift package built with
[xtool](https://github.com/xtool-org/xtool) (SwiftPM, no Xcode project). It loads the jobs of every source that runs
natively by default for the core's starter company list and shows them in a native list with title, company, locations
and date, with one row per source above them: how many jobs it returned, or why it was skipped or failed. One failing
source does not keep the others from loading. The list can be searched by title and company and pulled to refresh. A job
opens a detail view with the posting's full text, loaded through its source when the view opens, and a button that opens
the original posting in the browser. The plan for the rest is in issue #503.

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
  owns loading, the search and the full texts. It imports no Apple-only framework.
- `Sources/JobRadar` holds the JavaScriptCore implementation of the bridge (HTTP through `URLSession`) and the SwiftUI
  views. Its code only builds for Apple platforms.

## Tests

- `npm test` runs the bridge contract tests: the built bundle in a context without web APIs, fed recorded source
  answers through a fake native `fetch`.
- `swift test` (in this folder) runs the app-model tests against a fake bridge. It runs on Linux too, for example with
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
