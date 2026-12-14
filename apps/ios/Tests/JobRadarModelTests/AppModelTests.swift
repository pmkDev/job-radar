import Testing
@testable import JobRadarModel

/// A bridge that answers with fixed results or errors, in order, and records what it was asked.
actor FakeBridge: JobBridge {
    private var answers: [Result<LoadResult, BridgeError>]
    private var texts: [Result<String, BridgeError>]
    private(set) var requests: [LoadRequest] = []
    private(set) var described: [Posting] = []

    init(_ answers: Result<LoadResult, BridgeError>..., texts: [Result<String, BridgeError>] = []) {
        self.init(answers: answers, texts: texts)
    }

    init(answers: [Result<LoadResult, BridgeError>], texts: [Result<String, BridgeError>] = []) {
        self.answers = answers
        self.texts = texts
    }

    func loadJobs(_ request: LoadRequest) async throws -> LoadResult {
        requests.append(request)
        return try answers.removeFirst().get()
    }

    func loadDescription(of posting: Posting) async throws -> String {
        described.append(posting)
        return try texts.removeFirst().get()
    }
}

let exampleRequest = LoadRequest(sources: ["greenhouse"], companies: [Company(system: "greenhouse", slug: "exampleco", name: "ExampleCo")])
let exampleJob = Posting(id: "greenhouse:1", source: "greenhouse", company: "ExampleCo", title: "Example Engineer", locations: ["Example City"], postedOn: "2026-11-02", url: "https://example.com/jobs/1")
let okStatus = SourceStatus(source: "greenhouse", label: "Greenhouse", state: "ok", jobs: 1)

@MainActor
struct AppModelTests {
    @Test func startsIdleAndEmpty() {
        let model = AppModel(bridge: FakeBridge(), request: exampleRequest)

        #expect(model.phase == .idle)
        #expect(model.postings.isEmpty)
        #expect(model.statuses.isEmpty)
    }

    @Test func showsTheJobsAndSourceStatusesOfALoad() async {
        let bridge = FakeBridge(.success(LoadResult(postings: [exampleJob], statuses: [okStatus])))
        let model = AppModel(bridge: bridge, request: exampleRequest)

        await model.load()

        #expect(await bridge.requests == [exampleRequest])
        #expect(model.phase == .loaded)
        #expect(model.postings == [exampleJob])
        #expect(model.statuses == [okStatus])
    }

    @Test func showsWhyALoadFailedAndKeepsTheLastJobs() async {
        let bridge = FakeBridge(
            .success(LoadResult(postings: [exampleJob], statuses: [okStatus])),
            .failure(BridgeError(code: "UNKNOWN_SOURCE", message: "Unknown source: nowhere"))
        )
        let model = AppModel(bridge: bridge, request: exampleRequest)

        await model.load()
        await model.load()

        #expect(model.phase == .failed("Unknown source: nowhere"))
        #expect(model.postings == [exampleJob])
    }

    @Test func asksForTheCoresDefaultSourcesAndCompaniesByDefault() async {
        let bridge = FakeBridge(.success(LoadResult(postings: [], statuses: [])))
        let model = AppModel(bridge: bridge)

        await model.load()

        #expect(await bridge.requests == [LoadRequest(sources: nil, companies: nil)])
    }

    @Test func showsHowEachOfSeveralSourcesDid() async {
        let statuses = [
            okStatus,
            SourceStatus(source: "lever", label: "Lever", state: "partial", jobs: 2, errors: [SourceError(target: "exampleco", code: "NETWORK", message: "offline")]),
            SourceStatus(source: "remotive", label: "Remotive", state: "error", jobs: 0, errors: [SourceError(target: "newest jobs", code: "HTTP_ERROR", message: "HTTP 503")]),
            SourceStatus(source: "workable", label: "Workable", state: "skipped", jobs: 0, note: "Unofficial source, off by default"),
        ]
        let model = AppModel(bridge: FakeBridge(.success(LoadResult(postings: [exampleJob], statuses: statuses))))

        await model.load()

        #expect(model.phase == .loaded)
        #expect(model.postings == [exampleJob])
        #expect(model.statuses.map(\.outcome) == [
            .ok(jobs: 1),
            .partial(jobs: 2, reasons: ["exampleco: offline"]),
            .failed(reasons: ["newest jobs: HTTP 503"]),
            .skipped(reason: "Unofficial source, off by default"),
        ])
        #expect(model.statuses.map(\.outcome.summary) == ["1 job", "2 jobs, some requests failed", "Failed", "Skipped"])
    }

    @Test func showsASourceThatFailedWithoutFailingTheLoad() async {
        let failed = SourceStatus(source: "greenhouse", label: "Greenhouse", state: "error", jobs: 0, errors: [SourceError(target: "exampleco", code: "BOARD_NOT_FOUND", message: "No board")])
        let model = AppModel(bridge: FakeBridge(.success(LoadResult(postings: [], statuses: [failed]))), request: exampleRequest)

        await model.load()

        #expect(model.phase == .loaded)
        #expect(model.statuses == [failed])
        #expect(failed.outcome == .failed(reasons: ["exampleco: No board"]))
    }

    @Test func showsAFailedSourceWithoutErrorsAndAnUnknownStateAsFailed() {
        #expect(SourceStatus(source: "a", label: "A", state: "error", jobs: 0, note: "Plugin bug").outcome == .failed(reasons: ["Plugin bug"]))
        #expect(SourceStatus(source: "a", label: "A", state: "later", jobs: 0).outcome == .failed(reasons: ["Unknown state: later"]))
        #expect(SourceStatus(source: "a", label: "A", state: "skipped", jobs: 0, note: "No companies").outcome.reasons == ["No companies"])
    }

    // MARK: Browsing

    @Test func loadsOnceWhenTheAppOpensAndAgainOnEveryRefresh() async {
        let second = Posting(id: "greenhouse:2", source: "greenhouse", company: "ExampleCo", title: "Example Designer")
        let bridge = FakeBridge(
            .success(LoadResult(postings: [exampleJob], statuses: [okStatus])),
            .success(LoadResult(postings: [exampleJob, second], statuses: [okStatus]))
        )
        let model = AppModel(bridge: bridge, request: exampleRequest)

        await model.loadIfNeeded()
        await model.loadIfNeeded()
        #expect(await bridge.requests.count == 1)

        await model.load()

        #expect(await bridge.requests == [exampleRequest, exampleRequest])
        #expect(model.postings == [exampleJob, second])
    }

    @Test func searchFiltersByTitleAndCompany() async {
        let jobs = [
            Posting(id: "a:1", source: "a", company: "ExampleCo", title: "Example Engineer"),
            Posting(id: "a:2", source: "a", company: "Sample Labs", title: "Product Designer"),
            Posting(id: "a:3", source: "a", company: "Café Example", title: "Data Analyst", locations: ["Engineer Street"]),
        ]
        let model = AppModel(bridge: FakeBridge(.success(LoadResult(postings: jobs, statuses: []))))
        await model.load()

        #expect(model.visiblePostings == jobs)

        model.query = "engineer"
        #expect(model.visiblePostings.map(\.id) == ["a:1"])

        model.query = "sample"
        #expect(model.visiblePostings.map(\.id) == ["a:2"])

        model.query = "  cafe  ANALYST "
        #expect(model.visiblePostings.map(\.id) == ["a:3"])

        model.query = "example designer"
        #expect(model.visiblePostings.isEmpty)

        model.query = ""
        #expect(model.visiblePostings == jobs)
    }

    @Test func searchAppliesToTheJobsOfARefresh() async {
        let later = Posting(id: "a:9", source: "a", company: "ExampleCo", title: "Example Engineer II")
        let bridge = FakeBridge(
            .success(LoadResult(postings: [exampleJob], statuses: [])),
            .success(LoadResult(postings: [exampleJob, later], statuses: []))
        )
        let model = AppModel(bridge: bridge)
        await model.load()
        model.query = "engineer ii"
        #expect(model.visiblePostings.isEmpty)

        await model.load()

        #expect(model.visiblePostings == [later])
    }

    @Test func loadsThePostingTextThroughTheBridgeOnce() async {
        let bridge = FakeBridge(.success(LoadResult(postings: [exampleJob], statuses: [])), texts: [.success("Example text about the role.")])
        let model = AppModel(bridge: bridge)
        await model.load()

        await model.loadDescription(of: exampleJob)
        await model.loadDescription(of: exampleJob)

        #expect(await bridge.described == [exampleJob])
        #expect(model.descriptions[exampleJob.id] == .loaded("Example text about the role."))
    }

    @Test func showsWhyThePostingTextFailedAndTriesAgainWhenOpenedAgain() async {
        let bridge = FakeBridge(
            .success(LoadResult(postings: [exampleJob], statuses: [])),
            texts: [.failure(BridgeError(code: "POSTING_NOT_FOUND", message: "Greenhouse has no posting greenhouse:1 (any more)")), .success("Example text.")]
        )
        let model = AppModel(bridge: bridge)
        await model.load()

        await model.loadDescription(of: exampleJob)
        #expect(model.descriptions[exampleJob.id] == .failed("Greenhouse has no posting greenhouse:1 (any more)"))

        await model.loadDescription(of: exampleJob)
        #expect(model.descriptions[exampleJob.id] == .loaded("Example text."))
    }

    @Test func aRefreshKeepsTheTextOfAnUnchangedPostingAndDropsTheTextOfAChangedOne() async {
        var stamped = exampleJob
        stamped.changeStamp = "v1"
        let other = Posting(id: "greenhouse:2", source: "greenhouse", company: "ExampleCo", title: "Example Designer", changeStamp: "v1")
        var otherChanged = other
        otherChanged.changeStamp = "v2"
        let unstamped = Posting(id: "remotive:3", source: "remotive", company: "ExampleCo", title: "Example Writer")
        let bridge = FakeBridge(
            .success(LoadResult(postings: [stamped, other, unstamped], statuses: [])),
            .success(LoadResult(postings: [stamped, otherChanged, unstamped], statuses: [])),
            texts: [.success("Text one."), .success("Text two."), .success("Text three.")]
        )
        let model = AppModel(bridge: bridge)
        await model.load()
        await model.loadDescription(of: stamped)
        await model.loadDescription(of: other)
        await model.loadDescription(of: unstamped)

        await model.load()

        #expect(model.descriptions[stamped.id] == .loaded("Text one."))
        #expect(model.descriptions[other.id] == nil)
        #expect(model.descriptions[unstamped.id] == nil)
    }
}

/// A bridge whose description call waits until the test lets it answer, so a refresh can happen in between.
actor SlowTextBridge: JobBridge {
    private var results: [LoadResult]
    private var waiting: [CheckedContinuation<String, any Error>] = []

    init(_ results: LoadResult...) {
        self.results = results
    }

    func loadJobs(_ request: LoadRequest) async throws -> LoadResult {
        results.removeFirst()
    }

    func loadDescription(of posting: Posting) async throws -> String {
        try await withCheckedThrowingContinuation { waiting.append($0) }
    }

    var waitingCount: Int { waiting.count }

    /// Answers the oldest waiting request.
    func answer(_ text: String) {
        waiting.removeFirst().resume(returning: text)
    }

    /// Fails the oldest waiting request.
    func fail(_ message: String) {
        waiting.removeFirst().resume(throwing: BridgeError(message: message))
    }
}

/// A bridge whose load call waits until the test lets it answer, so that loads can overlap and finish in any order.
actor SlowLoadBridge: JobBridge {
    private var waiting: [Int: CheckedContinuation<LoadResult, any Error>] = [:]
    private var started = 0

    func loadJobs(_ request: LoadRequest) async throws -> LoadResult {
        started += 1
        let number = started
        return try await withCheckedThrowingContinuation { waiting[number] = $0 }
    }

    func loadDescription(of posting: Posting) async throws -> String {
        throw BridgeError(message: "No text in this test")
    }

    var startedCount: Int { started }

    /// Answers the load that started as `number`, counted from 1.
    func answer(_ number: Int, with result: Result<LoadResult, BridgeError>) {
        waiting.removeValue(forKey: number)?.resume(with: result.mapError { $0 as any Error })
    }
}

/// Starts a load and returns once the bridge got it.
@MainActor
private func startLoad(_ model: AppModel, on bridge: SlowLoadBridge) async -> Task<Void, Never> {
    let before = await bridge.startedCount
    let loading = Task { await model.load() }
    while await bridge.startedCount == before { await Task.yield() }
    return loading
}

@MainActor
struct LoadRaceTests {
    private let olderJob = Posting(id: "greenhouse:1", source: "greenhouse", company: "ExampleCo", title: "Old Title")
    private let newerJob = Posting(id: "greenhouse:1", source: "greenhouse", company: "ExampleCo", title: "New Title")

    @Test func anOlderLoadThatFinishesLastDoesNotReplaceTheNewerJobsNorTheKeptOnes() async {
        let bridge = SlowLoadBridge()
        let store = InMemoryStore<LastLoad>()
        let model = AppModel(bridge: bridge, lastLoadStore: store)

        let older = await startLoad(model, on: bridge)
        let newer = await startLoad(model, on: bridge)
        await bridge.answer(2, with: .success(LoadResult(postings: [newerJob], statuses: [okStatus])))
        await newer.value
        await bridge.answer(1, with: .success(LoadResult(postings: [olderJob], statuses: [])))
        await older.value

        #expect(model.phase == .loaded)
        #expect(model.postings == [newerJob])
        #expect(model.statuses == [okStatus])
        #expect(store.value?.postings == [newerJob])
    }

    @Test func anOlderLoadThatFinishesFirstChangesNothingWhileTheNewerOneRuns() async {
        let bridge = SlowLoadBridge()
        let store = InMemoryStore<LastLoad>()
        let model = AppModel(bridge: bridge, lastLoadStore: store)

        let older = await startLoad(model, on: bridge)
        let newer = await startLoad(model, on: bridge)
        await bridge.answer(1, with: .success(LoadResult(postings: [olderJob], statuses: [])))
        await older.value

        #expect(model.phase == .loading)
        #expect(model.postings.isEmpty)
        #expect(store.value == nil)

        await bridge.answer(2, with: .success(LoadResult(postings: [newerJob], statuses: [okStatus])))
        await newer.value
        #expect(model.postings == [newerJob])
        #expect(store.value?.postings == [newerJob])
    }

    @Test func anOlderLoadThatFailsLastDoesNotFailTheNewerOne() async {
        let bridge = SlowLoadBridge()
        let model = AppModel(bridge: bridge)

        let older = await startLoad(model, on: bridge)
        let newer = await startLoad(model, on: bridge)
        await bridge.answer(2, with: .success(LoadResult(postings: [newerJob], statuses: [okStatus])))
        await newer.value
        await bridge.answer(1, with: .failure(BridgeError(message: "offline")))
        await older.value

        #expect(model.phase == .loaded)
        #expect(model.isStale == false)
        #expect(model.postings == [newerJob])
    }

    @Test func givesTheOpenedPostingAsTheLastLoadReturnedIt() async {
        let bridge = SlowLoadBridge()
        let model = AppModel(bridge: bridge)
        let gone = Posting(id: "greenhouse:9", source: "greenhouse", company: "ExampleCo", title: "Gone")

        let loading = await startLoad(model, on: bridge)
        await bridge.answer(1, with: .success(LoadResult(postings: [newerJob], statuses: [])))
        await loading.value

        #expect(model.current(olderJob) == newerJob)
        #expect(model.current(gone) == gone)
    }
}

@MainActor
struct DescriptionRaceTests {
    @Test func doesNotStoreTheTextOfAPostingThatChangedWhileItLoaded() async {
        var before = exampleJob
        before.changeStamp = "v1"
        var after = exampleJob
        after.changeStamp = "v2"
        let bridge = SlowTextBridge(LoadResult(postings: [before], statuses: []), LoadResult(postings: [after], statuses: []))
        let model = AppModel(bridge: bridge)
        await model.load()

        let opening = Task { await model.loadDescription(of: before) }
        while await bridge.waitingCount < 1 { await Task.yield() }
        await model.load()
        await bridge.answer("Old text.")
        await opening.value

        #expect(model.descriptions[after.id] == nil)
    }

    @Test func keepsTheTextOfTheRequestStartedAfterARefreshNotTheOlderOne() async {
        var before = exampleJob
        before.changeStamp = "v1"
        var after = exampleJob
        after.changeStamp = "v2"
        let bridge = SlowTextBridge(LoadResult(postings: [before], statuses: []), LoadResult(postings: [after], statuses: []))
        let model = AppModel(bridge: bridge)
        await model.load()

        let first = Task { await model.loadDescription(of: before) }
        while await bridge.waitingCount < 1 { await Task.yield() }
        await model.load()
        let second = Task { await model.loadDescription(of: after) }
        while await bridge.waitingCount < 2 { await Task.yield() }
        await bridge.answer("Old text.")
        await first.value
        #expect(model.descriptions[after.id] == .loading)

        await bridge.answer("New text.")
        await second.value
        #expect(model.descriptions[after.id] == .loaded("New text."))
    }

    @Test func doesNotStoreTheFailureOfATextRequestThatARefreshDropped() async {
        var before = exampleJob
        before.changeStamp = "v1"
        var after = exampleJob
        after.changeStamp = "v2"
        let bridge = SlowTextBridge(LoadResult(postings: [before], statuses: []), LoadResult(postings: [after], statuses: []))
        let model = AppModel(bridge: bridge)
        await model.load()

        let opening = Task { await model.loadDescription(of: before) }
        while await bridge.waitingCount < 1 { await Task.yield() }
        await model.load()
        await bridge.fail("offline")
        await opening.value

        #expect(model.descriptions[after.id] == nil)
    }
}

struct PostingDisplayTests {
    @Test func showsTheLocationsAndTheDateUnderTheTitle() {
        #expect(exampleJob.details == "Example City · 2026-11-02")
        #expect(Posting(id: "a:1", source: "a", company: "C", title: "T", locations: ["Example City", "Example Town"]).details == "Example City, Example Town")
        #expect(Posting(id: "a:1", source: "a", company: "C", title: "T", postedOn: "2026-11-02").details == "2026-11-02")
        #expect(Posting(id: "a:1", source: "a", company: "C", title: "T").details == "")
    }

    @Test func opensTheOriginalOnlyForAWebURL() {
        #expect(exampleJob.originalURL?.absoluteString == "https://example.com/jobs/1")
        #expect(Posting(id: "a:1", source: "a", company: "C", title: "T").originalURL == nil)
        #expect(Posting(id: "a:1", source: "a", company: "C", title: "T", url: "mailto:jobs@example.com").originalURL == nil)
        #expect(Posting(id: "a:1", source: "a", company: "C", title: "T", url: "not a url").originalURL == nil)
    }
}
