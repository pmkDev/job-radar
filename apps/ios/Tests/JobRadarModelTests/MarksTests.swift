import Foundation
import Testing
@testable import JobRadarModel

private let firstJob = Posting(id: "greenhouse:1", source: "greenhouse", company: "ExampleCo", title: "Example Engineer", locations: ["Example City"], url: "https://example.com/jobs/1", changeStamp: "a")
private let secondJob = Posting(id: "greenhouse:2", source: "greenhouse", company: "ExampleCo", title: "Example Designer")
private let thirdJob = Posting(id: "lever:3", source: "lever", company: "Sample Inc", title: "Sample Analyst")
private let allJobs = LoadResult(postings: [firstJob, secondJob, thirdJob], statuses: [])

@MainActor
private func loadedModel(_ answers: Result<LoadResult, BridgeError>..., store: InMemoryStore<Marks> = InMemoryStore()) async -> AppModel {
    let bridge = FakeBridge(answers: answers)
    let model = AppModel(bridge: bridge, marksStore: store, today: { "2026-12-01" })
    await model.load()
    return model
}

@MainActor
struct MarksTests {
    @Test func marksAJobAndSavesTheMarks() async {
        let store = InMemoryStore<Marks>()
        let model = await loadedModel(.success(allJobs), store: store)

        model.mark(firstJob, as: .interesting)

        #expect(model.mark(of: firstJob) == .interesting)
        #expect(model.mark(of: secondJob) == nil)
        #expect(store.value == Marks(marks: [Mark(posting: firstJob, kind: .interesting, day: "2026-12-01")]))
    }

    @Test func anAppliedJobGetsTodayAndANewMarkReplacesTheOldOne() async {
        let model = await loadedModel(.success(allJobs))

        model.mark(firstJob, as: .interesting)
        model.mark(firstJob, as: .applied)

        #expect(model.mark(of: firstJob) == .applied)
        #expect(model.appliedOn(firstJob) == "2026-12-01")
        #expect(model.marks.marks.count == 1)
    }

    @Test func unmarkTakesTheMarkOffAndSaves() async {
        let store = InMemoryStore<Marks>()
        let model = await loadedModel(.success(allJobs), store: store)

        model.mark(firstJob, as: .applied)
        model.unmark(firstJob)

        #expect(model.mark(of: firstJob) == nil)
        #expect(model.appliedOn(firstJob) == nil)
        #expect(store.value == Marks())
    }

    @Test func aHiddenJobLeavesTheOpenList() async {
        let model = await loadedModel(.success(allJobs))

        model.mark(secondJob, as: .hidden)

        #expect(model.visiblePostings == [firstJob, thirdJob])
        model.filter = .hidden
        #expect(model.visiblePostings == [secondJob])
    }

    @Test func theOpenListKeepsInterestingJobsAndDropsAppliedOnes() async {
        let model = await loadedModel(.success(allJobs))

        model.mark(firstJob, as: .interesting)
        model.mark(thirdJob, as: .applied)

        #expect(model.visiblePostings == [firstJob, secondJob])
    }

    @Test func filtersByMark() async {
        let model = await loadedModel(.success(allJobs))
        model.mark(firstJob, as: .interesting)
        model.mark(secondJob, as: .applied)
        model.mark(thirdJob, as: .hidden)

        model.filter = .interesting
        #expect(model.visiblePostings == [firstJob])
        model.filter = .applied
        #expect(model.visiblePostings == [secondJob])
        model.filter = .hidden
        #expect(model.visiblePostings == [thirdJob])
        model.filter = .all
        #expect(model.visiblePostings == [firstJob, secondJob, thirdJob])
    }

    @Test func theSearchAppliesWithinAMarkList() async {
        let model = await loadedModel(.success(allJobs))
        model.mark(firstJob, as: .interesting)
        model.mark(thirdJob, as: .interesting)

        model.filter = .interesting
        model.query = "sample"

        #expect(model.visiblePostings == [thirdJob])
    }

    @Test func aMarkedJobTheLoadNoLongerReturnsStaysInItsListAndInAll() async {
        let model = await loadedModel(.success(allJobs), .success(LoadResult(postings: [secondJob], statuses: [])))
        model.mark(firstJob, as: .applied)

        await model.load()

        #expect(model.visiblePostings == [secondJob])
        model.filter = .applied
        #expect(model.visiblePostings == [firstJob])
        model.filter = .all
        #expect(model.visiblePostings == [secondJob, firstJob])
    }

    @Test func aLoadUpdatesTheCopyKeptWithAMark() async {
        var changed = firstJob
        changed.title = "Senior Example Engineer"
        changed.changeStamp = "b"
        let store = InMemoryStore<Marks>()
        let model = await loadedModel(.success(allJobs), .success(LoadResult(postings: [changed], statuses: [])), store: store)
        model.mark(firstJob, as: .applied)

        await model.load()

        #expect(store.value?.mark(of: firstJob.id)?.posting == changed)
        #expect(store.value?.mark(of: firstJob.id)?.appliedOn == "2026-12-01")
    }

    @Test func readsTheStoredMarksWhenItStarts() {
        let store = InMemoryStore(Marks(marks: [Mark(posting: thirdJob, kind: .hidden, day: "2026-11-30")]))

        let model = AppModel(bridge: FakeBridge(), marksStore: store)

        #expect(model.mark(of: thirdJob) == .hidden)
        #expect(model.marksProblem == nil)
    }

    @Test func marksSurviveARestartThroughAJSONFile() async throws {
        let file = try temporaryFile()
        let first = AppModel(bridge: FakeBridge(.success(allJobs)), marksStore: JSONFileStore<Marks>(fileURL: file), today: { "2026-12-01" })
        await first.load()
        first.mark(firstJob, as: .interesting)
        first.mark(secondJob, as: .applied)
        first.mark(thirdJob, as: .hidden)
        first.unmark(firstJob)

        let second = AppModel(bridge: FakeBridge(), marksStore: JSONFileStore<Marks>(fileURL: file))

        #expect(second.marks == first.marks)
        #expect(second.mark(of: firstJob) == nil)
        #expect(second.mark(of: secondJob) == .applied)
        #expect(second.appliedOn(secondJob) == "2026-12-01")
        second.filter = .hidden
        #expect(second.visiblePostings == [thirdJob])
    }

    @Test func doesNotOverwriteMarksItCannotRead() async throws {
        let file = try temporaryFile()
        let unreadable = #"{"version":2,"marks":[]}"#
        try Data(unreadable.utf8).write(to: file)
        let model = AppModel(bridge: FakeBridge(.success(allJobs)), marksStore: JSONFileStore<Marks>(fileURL: file))
        await model.load()

        model.mark(firstJob, as: .interesting)

        #expect(model.marksProblem?.contains("unknown version 2") == true)
        #expect(model.mark(of: firstJob) == .interesting)
        #expect(String(decoding: try Data(contentsOf: file), as: UTF8.self) == unreadable)
    }

    @Test func saysWhenTheMarksCannotBeSaved() async throws {
        let folder = try temporaryFile()
        try Data("not a folder".utf8).write(to: folder)
        let model = AppModel(bridge: FakeBridge(.success(allJobs)), marksStore: JSONFileStore<Marks>(fileURL: folder.appendingPathComponent("marks.json")))
        await model.load()

        model.mark(firstJob, as: .interesting)

        #expect(model.marksProblem?.hasPrefix("Marks cannot be saved: marks.json cannot be saved") == true)
        #expect(model.mark(of: firstJob) == .interesting)
    }
}

/// A path in a new temporary folder; nothing is there yet.
func temporaryFile(named name: String = "marks.json") throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder.appendingPathComponent(name)
}
