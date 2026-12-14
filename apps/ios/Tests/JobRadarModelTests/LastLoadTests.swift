import Foundation
import Testing
@testable import JobRadarModel

private let morning = Date(timeIntervalSince1970: 1_796_000_000)
private let noon = morning.addingTimeInterval(3 * 60 * 60)
private let laterJob = Posting(id: "greenhouse:2", source: "greenhouse", company: "ExampleCo", title: "Example Designer")
private let firstLoad = LoadResult(postings: [exampleJob], statuses: [okStatus])
private let secondLoad = LoadResult(postings: [exampleJob, laterJob], statuses: [SourceStatus(source: "greenhouse", label: "Greenhouse", state: "ok", jobs: 2)])
private let offlineStatus = SourceStatus(source: "greenhouse", label: "Greenhouse", state: "error", jobs: 0, errors: [SourceError(target: "exampleco", code: "NETWORK_ERROR", message: "The Internet connection appears to be offline.")])
private let skippedStatus = SourceStatus(source: "adzuna", label: "Adzuna", state: "skipped", jobs: 0, note: "Needs a key")
private let offlineLoad = LoadResult(postings: [], statuses: [offlineStatus, skippedStatus])

/// A clock that tests move on by hand.
@MainActor
private final class Clock {
    var now: Date

    init(_ now: Date) {
        self.now = now
    }
}

/// The jobs of the last load: kept through the store, shown when the app starts, and marked not fresh while a refresh
/// fails.
@MainActor
struct LastLoadTests {
    private func model(_ answers: Result<LoadResult, BridgeError>..., store: InMemoryStore<LastLoad>, clock: Clock = Clock(morning)) -> AppModel {
        AppModel(bridge: FakeBridge(answers: answers), request: exampleRequest, lastLoadStore: store, now: { clock.now })
    }

    @Test func keepsTheJobsAndTheTimeOfALoad() async {
        let store = InMemoryStore<LastLoad>()
        let model = model(.success(firstLoad), store: store)

        await model.load()

        #expect(store.value == LastLoad(loadedAt: morning, postings: [exampleJob], statuses: [okStatus]))
        #expect(model.loadedAt == morning)
        #expect(model.isStale == false)
    }

    @Test func showsTheKeptJobsWhenItStartsAsNotFresh() {
        let store = InMemoryStore(LastLoad(loadedAt: morning, postings: [exampleJob], statuses: [okStatus]))

        let model = model(store: store)

        #expect(model.phase == .idle)
        #expect(model.postings == [exampleJob])
        #expect(model.visiblePostings == [exampleJob])
        #expect(model.statuses == [okStatus])
        #expect(model.loadedAt == morning)
        #expect(model.isStale)
    }

    @Test func startsWithoutJobsOrNoteWhenNothingIsKept() {
        let model = model(store: InMemoryStore())

        #expect(model.postings.isEmpty)
        #expect(model.loadedAt == nil)
        #expect(model.isStale == false)
    }

    @Test func aFreshRefreshReplacesTheKeptJobsAndTakesTheNoteAway() async {
        let clock = Clock(noon)
        let store = InMemoryStore(LastLoad(loadedAt: morning, postings: [exampleJob], statuses: [okStatus]))
        let model = model(.success(secondLoad), store: store, clock: clock)

        await model.load()

        #expect(model.postings == [exampleJob, laterJob])
        #expect(model.loadedAt == noon)
        #expect(model.isStale == false)
        #expect(store.value == LastLoad(loadedAt: noon, postings: secondLoad.postings, statuses: secondLoad.statuses))
    }

    @Test func keepsShowingTheKeptJobsWhenItStartsOfflineWithWhySourcesFailed() async {
        let store = InMemoryStore(LastLoad(loadedAt: morning, postings: [exampleJob], statuses: [okStatus]))
        let model = model(.success(offlineLoad), store: store, clock: Clock(noon))

        await model.loadIfNeeded()

        #expect(model.phase == .loaded)
        #expect(model.postings == [exampleJob])
        #expect(model.statuses == [offlineStatus, skippedStatus])
        #expect(model.loadedAt == morning)
        #expect(model.isStale)
        #expect(store.value == LastLoad(loadedAt: morning, postings: [exampleJob], statuses: [okStatus]))
    }

    @Test func aFailedRefreshMarksTheJobsOfThisSessionNotFresh() async {
        let clock = Clock(morning)
        let store = InMemoryStore<LastLoad>()
        let model = model(.success(firstLoad), .success(offlineLoad), store: store, clock: clock)

        await model.load()
        clock.now = noon
        await model.load()

        #expect(model.postings == [exampleJob])
        #expect(model.loadedAt == morning)
        #expect(model.isStale)
        #expect(store.value?.loadedAt == morning)
    }

    @Test func aBridgeErrorKeepsTheKeptJobsNotFresh() async {
        let store = InMemoryStore(LastLoad(loadedAt: morning, postings: [exampleJob], statuses: [okStatus]))
        let model = model(.failure(BridgeError(message: "The core did not answer")), store: store, clock: Clock(noon))

        await model.load()

        #expect(model.phase == .failed("The core did not answer"))
        #expect(model.postings == [exampleJob])
        #expect(model.statuses == [okStatus])
        #expect(model.loadedAt == morning)
        #expect(model.isStale)
    }

    @Test func theNoteGoesWhenARefreshAfterAFailedOneBringsFreshJobs() async {
        let clock = Clock(morning)
        let store = InMemoryStore(LastLoad(loadedAt: morning, postings: [exampleJob], statuses: [okStatus]))
        let model = model(.success(offlineLoad), .success(secondLoad), store: store, clock: clock)

        await model.load()
        clock.now = noon
        await model.load()

        #expect(model.postings == [exampleJob, laterJob])
        #expect(model.statuses == secondLoad.statuses)
        #expect(model.loadedAt == noon)
        #expect(model.isStale == false)
    }

    @Test func aRefreshInWhichOnlySomeSourcesFailedCountsAsFresh() async {
        let partial = LoadResult(postings: [laterJob], statuses: [okStatus, SourceStatus(source: "lever", label: "Lever", state: "error", jobs: 0, errors: [SourceError(target: "sampleinc", code: "NETWORK_ERROR", message: "offline")])])
        let store = InMemoryStore(LastLoad(loadedAt: morning, postings: [exampleJob], statuses: [okStatus]))
        let model = model(.success(partial), store: store, clock: Clock(noon))

        await model.load()

        #expect(model.postings == [laterJob])
        #expect(model.isStale == false)
        #expect(store.value?.loadedAt == noon)
    }

    @Test func aRefreshInWhichEverySourceAnsweredWithoutJobsCountsAsFresh() async {
        let empty = LoadResult(postings: [], statuses: [SourceStatus(source: "greenhouse", label: "Greenhouse", state: "ok", jobs: 0), skippedStatus])
        let store = InMemoryStore(LastLoad(loadedAt: morning, postings: [exampleJob], statuses: [okStatus]))
        let model = model(.success(empty), store: store, clock: Clock(noon))

        await model.load()

        #expect(model.postings.isEmpty)
        #expect(model.isStale == false)
        #expect(store.value == LastLoad(loadedAt: noon, postings: [], statuses: empty.statuses))
    }

    @Test func aFailedRefreshWithoutKeptJobsShowsNoNote() async {
        let model = model(.success(offlineLoad), store: InMemoryStore())

        await model.load()

        #expect(model.postings.isEmpty)
        #expect(model.statuses == offlineLoad.statuses)
        #expect(model.isStale == false)
    }

    // MARK: The file

    @Test func theFileKeepsTheJobsBetweenLaunches() async throws {
        let file = try temporaryFile(named: "last-load.json")
        let first = AppModel(bridge: FakeBridge(.success(firstLoad)), lastLoadStore: JSONFileStore<LastLoad>(fileURL: file), now: { morning })
        await first.load()

        let second = AppModel(bridge: FakeBridge(), lastLoadStore: JSONFileStore<LastLoad>(fileURL: file))

        #expect(second.postings == [exampleJob])
        #expect(second.statuses == [okStatus])
        #expect(second.loadedAt == morning)
        #expect(second.isStale)
    }

    @Test func writesTheLoadTimeAsAnISO8601TimeInUTC() throws {
        let file = try temporaryFile(named: "last-load.json")
        try JSONFileStore<LastLoad>(fileURL: file).save(LastLoad(loadedAt: Date(timeIntervalSince1970: 0), postings: [], statuses: []))

        #expect(String(decoding: try Data(contentsOf: file), as: UTF8.self) == #"{"loadedAt":"1970-01-01T00:00:00Z","postings":[],"statuses":[],"version":1}"#)
    }

    @Test func readsTheDocumentedShape() throws {
        let file = try temporaryFile(named: "last-load.json")
        try Data(#"""
        {"version":1,"loadedAt":"2026-12-01T08:00:00Z","postings":[{"id":"greenhouse:1","source":"greenhouse","company":"ExampleCo","title":"Example Engineer","locations":["Example City"],"workModel":"on-site","remote":false}],"statuses":[{"source":"greenhouse","label":"Greenhouse","state":"ok","jobs":1,"errors":[]}]}
        """#.utf8).write(to: file)

        let lastLoad = try #require(try JSONFileStore<LastLoad>(fileURL: file).load())

        #expect(lastLoad.loadedAt == Date(timeIntervalSince1970: 1_796_112_000))
        #expect(lastLoad.postings.map(\.title) == ["Example Engineer"])
        #expect(lastLoad.statuses.map(\.outcome) == [.ok(jobs: 1)])
    }

    @Test(arguments: [
        (#"{"version":2,"loadedAt":"2026-12-01T08:00:00Z","postings":[],"statuses":[]}"#, "unknown version 2"),
        (#"{"version":1,"loadedAt":"yesterday","postings":[],"statuses":[]}"#, "not an ISO 8601 time"),
        (#"{"version":1,"loadedAt":"2026-12-01T08:00:00Z","statuses":[]}"#, "postings is missing"),
    ])
    func refusesAFileItCannotRead(text: String, reason: String) throws {
        let file = try temporaryFile(named: "last-load.json")
        try Data(text.utf8).write(to: file)

        let error = #expect(throws: StoreError.self) { try JSONFileStore<LastLoad>(fileURL: file).load() }

        #expect(error?.message.contains(reason) == true, "\(error?.message ?? "")")
    }

    @Test func startsEmptyAndSaysWhyWhenTheKeptJobsCannotBeReadThenReplacesThem() async throws {
        let file = try temporaryFile(named: "last-load.json")
        try Data("not json".utf8).write(to: file)
        let model = AppModel(bridge: FakeBridge(.success(firstLoad)), lastLoadStore: JSONFileStore<LastLoad>(fileURL: file), now: { morning })

        #expect(model.postings.isEmpty)
        #expect(model.isStale == false)
        #expect(model.lastLoadProblem?.hasPrefix("The jobs kept for offline use cannot be read") == true)

        await model.load()

        #expect(model.lastLoadProblem == nil)
        #expect(try JSONFileStore<LastLoad>(fileURL: file).load()?.postings == [exampleJob])
    }

    @Test func saysWhenTheJobsCannotBeKept() async throws {
        let folder = try temporaryFile(named: "last-load.json")
        try Data("not a folder".utf8).write(to: folder)
        let model = AppModel(bridge: FakeBridge(.success(firstLoad)), lastLoadStore: JSONFileStore<LastLoad>(fileURL: folder.appendingPathComponent("last-load.json")))

        await model.load()

        #expect(model.postings == [exampleJob])
        #expect(model.lastLoadProblem?.hasPrefix("The jobs cannot be kept for offline use: last-load.json cannot be saved") == true)
    }
}
