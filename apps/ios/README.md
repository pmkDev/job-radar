# job-radar iOS app

A native iOS app in SwiftUI that runs the TypeScript core of job-radar in JavaScriptCore. It is a Swift package built
with [xtool](https://github.com/xtool-org/xtool) (SwiftPM, no Xcode project), so it can be built on Linux or Windows
(WSL) without a Mac. It is not distributed: you build it yourself and install it on your own iPhone over USB. How the
Swift app and the core fit together is in [the architecture note](../../docs/decisions/ios-app-architecture.md).

## What the app can do today

- Loads the jobs of every source that runs natively by default for the core's starter company list and shows them in a
  native list with title, company, locations and date, with one row per source above them: how many jobs it returned,
  or why it was skipped or failed. One failing source does not keep the others from loading.
- Searches the list by title and company and refreshes it with a pull.
- Opens a job in a detail view with the posting's full text, loaded through its source when the view opens, and a button
  that opens the original posting in the browser.
- Marks a job interesting, applied or hidden, by a swipe or a long press in the list or with the buttons in the detail
  view; pressing a mark again takes it off. A menu in the toolbar switches between the lists Open, Interesting, Applied,
  Hidden and All, as in the web app. The marks are kept on the device (see "Marks" below).
- Keeps the jobs of the last load on the device and shows them when the app starts and while it is offline, with a note
  that they are not fresh and when they were loaded (see "Offline" below).

Which sources run follows the plugin metadata, not a list in the app: every official source that needs no key, as in
the web app and the CLI. Native requests are not bound by CORS, so a source that a browser cannot call is not left out
for that reason.

## What it cannot do (yet)

- It has no key storage, so sources that need a key (for example Bundesagentur and Adzuna) show up as skipped with that
  reason. Unofficial sources stay off by default and cannot be switched on in the app; they show up as skipped too.
- It always loads the core's starter company list: it cannot import or edit a company list, and it cannot switch
  sources on and off.
- It has none of the web app's AI features (profile, matching, explanations, tailored CV) and does not sync marks with
  the web app or another device.
- It does not refresh in the background, sends no notifications and cannot share a posting.

Planned, in this order of the plan in issue #503: switching sources on and off (#512), importing `companies.json` from
the web app (#513), keys in the Keychain for Bundesagentur and Adzuna (#514), background refresh and local
notifications for new jobs (#515), sharing a posting (#516), and a move to the Apple Developer Program and TestFlight
(#517). None of these is built yet.

## Limits of building with xtool

- **SwiftPM only.** There is no Xcode project; `Package.swift` and `xtool.yml` describe the app.
- **A real device is needed.** There is no simulator on Linux or Windows, and no integrated LLDB debugger. Every visible
  change is checked by installing the app on an iPhone.
- **Not available with xtool for this app:** asset catalogs and storyboards (images and the icon would be plain
  resources), app extensions (the app has none), and Apple-proprietary macros, so no SwiftData. Standard macros such as
  `@Observable` work.
- **No App Store Connect upload.** xtool signs and installs the app on a device; it does not upload to TestFlight or the
  App Store.
- **A free Apple account is enough, with a 7-day signature.** An app signed with a free account stops launching after
  seven days; install it again with `xtool dev` to renew it. The Apple Developer Program lifts that limit, and is
  planned (#517), not needed to run the app.
- The iOS SDK for the build comes from an `Xcode.xip` that you download with your Apple login; it cannot be fetched in
  CI, which is why CI builds on a macOS runner instead (see "CI").

## Build and install with xtool (Linux, Windows with WSL)

This guide follows [xtool's installation guide](https://xtool.sh/documentation/xtooldocs/installation-linux), which has
the current versions and commands; check it when a step differs. You need an iPhone with a USB cable and an Apple ID
(a free one works).

1. **Windows only: WSL and USB passthrough.** Install [WSL](https://learn.microsoft.com/en-us/windows/wsl/install) and
   follow Microsoft's guide to [connect USB devices](https://learn.microsoft.com/en-us/windows/wsl/connect-usb)
   (`usbipd`): bind the iPhone on the Windows side and attach it to WSL, then work in the WSL shell for every step
   below. If xtool reports `AFCClient.Error.muxError`, xtool's guide links a workaround that relays the connection from
   iTunes instead of `usbipd`.
2. **Swift toolchain.** Install the Swift toolchain that xtool's installation guide names for your distribution from
   <https://swift.org/install/linux>, and check `swift --version`.
3. **usbmuxd.** xtool talks to the iPhone through it. Check `usbmuxd --help`; if it is missing, install the package, for
   example `sudo apt-get install usbmuxd` on Debian or Ubuntu.
4. **Xcode.xip.** Download the Xcode release that xtool's guide names from
   <https://developer.apple.com/download/all/?q=Xcode> in a browser (it needs an Apple login and accepting the licence,
   so `curl` does not work) and note where `Xcode.xip` is saved. xtool builds the iOS Swift SDK from it.
5. **xtool.** Download the `xtool` AppImage for your architecture from
   [xtool's releases](https://github.com/xtool-org/xtool/releases/latest), rename it to `xtool`, make it executable and
   put it on your `PATH`. Check `xtool --help`.
6. **Set up xtool.** Run `xtool setup`. Choose the login mode that fits your account: password login works with any
   Apple ID (xtool's guide notes that it uses private Apple APIs, so you may prefer a separate Apple ID for it); an API
   key needs the paid program. Then give it the path to `Xcode.xip`. Afterwards `swift sdk list` shows `darwin`.
7. **Developer Mode on the iPhone.** Connect the iPhone by USB and unlock it. In Settings, under Privacy & Security,
   turn on Developer Mode (iOS asks for a restart). Trust the computer when the iPhone asks.
8. **Build the JavaScript bundle.** At the repository root, with Node.js 22 or newer: `npm ci && npm run build`. This
   writes `Sources/JobRadar/Resources/job-radar-core.js` into the app; the app does not build without it.
9. **Choose your own bundle ID, locally.** In `apps/ios/xtool.yml`, replace the placeholder `bundleID` with an
   identifier of your own (for example one under a domain you control). Keep that change local and never commit it:
   `git update-index --skip-worktree apps/ios/xtool.yml` keeps git from offering it. xtool adds a prefix to the bundle
   ID when it signs for a free account.
10. **Build and install.** In `apps/ios`, run `xtool dev`. It builds the package, signs it with your account, installs
    it on the connected iPhone and starts it. The first time, iOS may ask you to trust the developer profile under
    Settings, General, VPN & Device Management.
11. **After 7 days.** The signature of a free account expires and the app stops launching. Connect the iPhone and run
    `xtool dev` again from `apps/ios` to install it anew.

CI builds the app for iOS but does not install it; installing it on a device is a manual check.

## How it fits together

- `bridge/` is the JavaScript side of the bridge: `npm run build` bundles it with the browser entry points of
  `@job-radar/core` and `@job-radar/sources` into `Sources/JobRadar/Resources/job-radar-core.js` (not committed). It
  defines `jobRadar.loadJobs` and `jobRadar.loadDescription`, which take JSON text and a native HTTP call and answer
  with JSON text. The contract is in [the architecture note](../../docs/decisions/ios-app-architecture.md#the-bridge-contract).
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

Two jobs cover the app (see [the architecture note](../../docs/decisions/ios-app-architecture.md#the-two-ci-jobs)). On
Linux, the repository's `ci` check runs `typecheck`, `npm test` (the bridge contract tests) and `npm run build` for this
workspace. The `ios` workflow (`.github/workflows/ios.yml`) runs on a GitHub-hosted macOS runner when the app, the core,
the sources or the workflow change. It builds the bundle, builds the whole package for iOS with `xcodebuild` (no
signing), which is the only check that the JavaScriptCore bridge and the SwiftUI views compile, and runs `swift test`.
The `ios` check is not a required check yet: it becomes one once it has run green on several pull requests in a row
without flaky failures.
