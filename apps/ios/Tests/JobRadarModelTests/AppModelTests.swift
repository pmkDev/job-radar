import Testing
@testable import JobRadarModel

/// A bridge that answers with a fixed result or error and records what it was asked.
actor FakeBridge: JobBridge {
    private var answers: [Result<LoadResult, BridgeError>]
    private(set) var requests: [LoadRequest] = []

    init(_ answers: Result<LoadResult, BridgeError>...) {
        self.answers = answers
    }

    func loadJobs(_ request: LoadRequest) async throws -> LoadResult {
        requests.append(request)
        return try answers.removeFirst().get()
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

    @Test func showsASourceThatFailedWithoutFailingTheLoad() async {
        let failed = SourceStatus(source: "greenhouse", label: "Greenhouse", state: "error", jobs: 0, errors: [SourceError(target: "exampleco", code: "BOARD_NOT_FOUND", message: "No board")])
        let model = AppModel(bridge: FakeBridge(.success(LoadResult(postings: [], statuses: [failed]))), request: exampleRequest)

        await model.load()

        #expect(model.phase == .loaded)
        #expect(model.statuses == [failed])
    }
}
