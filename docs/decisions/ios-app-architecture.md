# Architecture: the iOS app and the shared TypeScript core (#503)

Status: describes the code at the time of writing. Spec: #503. The app's own README is [apps/ios/README.md](../../apps/ios/README.md).

## The idea

The iOS app is written in Swift and SwiftUI, but it contains no job-source logic. The TypeScript core (`@job-radar/core`) and the sources (`@job-radar/sources`) are bundled into one JavaScript file that the app runs in JavaScriptCore, the JavaScript engine that ships with iOS. A fix in a source reaches the web app, the CLI, the MCP server and the iOS app from the same code.

```
SwiftUI views
    |
AppModel  (JobRadarModel: no Apple-only imports)
    |-- JobBridge protocol  ->  JavaScriptCoreBridge  ->  job-radar-core.js (core + sources)
    |                                                          ^ native HTTP call (URLSession)
    '-- DataStore protocol  ->  JSONFileStore (marks.json, last-load.json)
```

- `apps/ios/bridge/` is the JavaScript side. `npm run build` (Vite) bundles it with the browser entry points of the core and the sources into `apps/ios/Sources/JobRadar/Resources/job-radar-core.js`, which is not committed. The build fails if a module of the bundle imports a Node-only module.
- `Sources/JobRadarModel` holds the `JobBridge` and `DataStore` protocols, the JSON types and `AppModel`, which owns loading, search, marks, the jobs kept for offline use and the full texts. It imports no Apple-only framework, so its tests run with `swift test` on Linux too.
- `Sources/JobRadar` holds `JavaScriptCoreBridge` and the SwiftUI views. It only builds for Apple platforms; the views stay thin and are not unit-tested.

## The bridge contract

Everything crosses the bridge as JSON text, so the native side passes strings only. The bundle defines a global `jobRadar` with two calls. Both return a promise of JSON text and take the native HTTP call as their last argument.

**`jobRadar.loadJobs(request, nativeFetch)`**

- `request`: `{ "sources"?: string[], "companies"?: [{ "system", "slug", "name"? }] }`. Without `sources`, the sources that run natively by default run: every official source that needs no key (by the plugin's metadata, not a list in the app). Without `companies`, the core's starter list is used.
- Answer: `{ "postings": [...], "statuses": [...] }`. A posting has `id`, `source`, `company`, `title`, `locations`, `workModel`, `remote` and, where the source has them, `postedOn` (`YYYY-MM-DD`), `url` (only an http or https URL), `board` and `changeStamp`. A status has `source`, `label`, `state`, `jobs`, `errors` and an optional `note`. With the default sources, every source that did not run gets a `skipped` status that says why (needs a key, unofficial).
- A source that fails while loading is not an error of the call: its status says why, and the other sources still answer. An unknown source, a source that needs a key (when asked for by id) or a request that is not valid is an error of the call (`JobRadarError` with a `code`, as everywhere in the core).

**`jobRadar.loadDescription(posting, nativeFetch)`**

- `posting`: a posting exactly as `loadJobs` returned it, as JSON text. Answer: `{ "text": "..." }`, the full text, loaded through the source's own request or from its listing. A posting the source no longer has fails with `POSTING_NOT_FOUND`.

**`nativeFetch(request, done)`**

- JavaScriptCore has no `fetch`, so the native side passes one in. `request` is JSON text, `{ url, method, headers, body?, timeoutMs? }`. The native side calls `done` once: `done(failureMessage)` when the request could not be sent (the core turns it into a `NETWORK` error), or `done(null, answer)` with `answer` as JSON text, `{ status, headers, text, bytes }`, for any HTTP status. Status handling and limits stay in the core's runner, which receives this call as its transport.
- `JavaScriptCoreBridge` sends the requests through an ephemeral `URLSession` of its own, with no cookies and no URL cache, so every request reaches the source and the core's own caching decides what is loaded again.

**Rules of the bridge**

- JavaScript runs on one serial queue that owns the context. Swift types that touch JavaScriptCore are confined to it (the module builds in Swift 5 language mode because JavaScriptCore's types are not `Sendable`).
- A JavaScript exception fails the call it belongs to. An exception left over from an earlier call is cleared before each call, and one thrown while a native answer is handed back fails the call whose request it was.
- The bundle needs only `URL` and `URLSearchParams` from the web APIs; `core-js` adds them where JavaScriptCore lacks them.
- The contract is tested on Linux (`apps/ios/test/bridge-contract.test.ts`): the built bundle runs in a context without web APIs and gets recorded source answers through a fake native `fetch`. A change in the core that breaks the contract fails that test, and so the `ci` check.

## The store protocol

`DataStore<Value>` (`Sources/JobRadarModel/DataStore.swift`) keeps one Codable value: `load()` returns it (or nothing when nothing is stored yet) and `save(_:)` replaces it. A file it cannot read raises a `StoreError` instead of being taken for an empty store, so the app never overwrites data it does not understand. `JSONFileStore` writes a JSON file atomically; `InMemoryStore` serves tests.

The app uses two stores: `marks.json` in Application Support (the marks, in a shape close to the `marks` section of the web app's backup) and `last-load.json` in Caches (the jobs of the last fresh load with their statuses and time, shown when the app starts and while offline). Because the protocol is generic over the value and does not reveal files, SQLite could replace the files later without the model or the views changing. The file formats are documented in the app README.

## The two CI jobs

- **`ci` on Linux** (the repository's workspace job, which includes `@job-radar/ios`): `typecheck`, `npm test` and `npm run build`. This builds the bundle (including the check for Node-only imports) and runs the bridge contract tests. It is a required check.
- **`ios` on a GitHub-hosted macOS runner** (`.github/workflows/ios.yml`): builds the bundle, builds the whole Swift package for iOS with `xcodebuild` and without signing, and runs `swift test`. It is the only check that the JavaScriptCore bridge and the SwiftUI views compile. It runs only when the app, the core, the sources, `package-lock.json` or the workflow change, and is not a required check until it has run stably on several pull requests.

Why a macOS runner: xtool on Linux needs the iOS SDK that it builds from an `Xcode.xip`, which needs an Apple login and cannot be fetched in CI, while the macOS runner has Xcode. CI does not install the app on a device; that stays a manual check.

## Trade-offs

- **One shared TypeScript core instead of a Swift rewrite.** No logic is duplicated and a source fix reaches every app at once. The price is a JavaScript engine in the app, a bundle step before every build, and a bridge to keep in line with the core (which the contract tests guard).
- **No CORS natively.** Native requests are not bound by CORS, so a source that a browser cannot call can still run in the app where its metadata allows it. The app decides nothing by itself: which sources run follows the plugin metadata, as in the web app and the CLI. Sources that need a key stay skipped until the app can store keys (planned, #514).
- **No SwiftData.** SwiftData relies on Apple-proprietary macros, which xtool's SwiftPM build cannot use. Plain Codable JSON files behind the store protocol are enough for the marks and the last load, are easy to inspect and test on Linux, and keep the marks close to the web app's format.
- **Device-only workflow.** xtool has no simulator and no integrated debugger, so every visible change ends with a manual check on an iPhone, and a free Apple account signs the app for seven days only. See the app README for the limits.
- **Model without Apple-only imports.** Keeping `JobRadarModel` free of Apple-only frameworks lets most Swift tests run on Linux, at the price of the thin `JobRadar` target that cannot be tested there.
