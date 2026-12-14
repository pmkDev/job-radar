import Foundation
import Testing
@testable import JobRadarModel

/// The marks file: its JSON shape and what reading it refuses.
struct MarksFileTests {
    private let file = #"""
    {"marks":[{"appliedOn":"2026-11-30","id":"greenhouse:1","kind":"applied","posting":{"company":"ExampleCo","id":"greenhouse:1","locations":["Example City"],"remote":false,"source":"greenhouse","title":"Example Engineer","workModel":"on-site"}},{"id":"lever:3","kind":"hidden","posting":{"company":"Sample Inc","id":"lever:3","locations":[],"remote":true,"source":"lever","title":"Sample Analyst","workModel":"remote"}}],"version":1}
    """#

    @Test func writesAndReadsTheDocumentedShape() throws {
        let url = try temporaryFile()
        try Data(file.utf8).write(to: url)
        let store = JSONFileStore<Marks>(fileURL: url)

        let marks = try #require(try store.load())
        try store.save(marks)

        #expect(marks.marks.map(\.kind) == [.applied, .hidden])
        #expect(marks.mark(of: "greenhouse:1")?.appliedOn == "2026-11-30")
        #expect(String(decoding: try Data(contentsOf: url), as: UTF8.self) == file)
    }

    @Test func holdsNothingWithoutAFile() throws {
        #expect(try JSONFileStore<Marks>(fileURL: try temporaryFile()).load() == nil)
    }

    @Test(arguments: [
        (#"{"version":2,"marks":[]}"#, "unknown version 2"),
        (#"{"version":1}"#, "marks is missing"),
        ("not json", "marks.json cannot be read"),
        (#"{"version":1,"marks":[{"id":"a","kind":"starred","posting":{"id":"a","source":"s","company":"c","title":"t","locations":[],"workModel":"remote","remote":true}}]}"#, "marks.json cannot be read"),
        (#"{"version":1,"marks":[{"id":"b","kind":"hidden","posting":{"id":"a","source":"s","company":"c","title":"t","locations":[],"workModel":"remote","remote":true}}]}"#, "does not belong to its posting"),
        (#"{"version":1,"marks":[{"id":"a","kind":"applied","posting":{"id":"a","source":"s","company":"c","title":"t","locations":[],"workModel":"remote","remote":true}}]}"#, "no valid date"),
        (#"{"version":1,"marks":[{"id":"a","kind":"applied","appliedOn":"30.11.2026","posting":{"id":"a","source":"s","company":"c","title":"t","locations":[],"workModel":"remote","remote":true}}]}"#, "no valid date"),
        (#"{"version":1,"marks":[{"id":"a","kind":"hidden","posting":{"id":"a","source":"s","company":"c","title":"t","locations":[],"workModel":"remote","remote":true}},{"id":"a","kind":"interesting","posting":{"id":"a","source":"s","company":"c","title":"t","locations":[],"workModel":"remote","remote":true}}]}"#, "marked twice"),
    ])
    func refusesAFileItCannotRead(text: String, reason: String) throws {
        let url = try temporaryFile()
        try Data(text.utf8).write(to: url)

        let error = #expect(throws: StoreError.self) { try JSONFileStore<Marks>(fileURL: url).load() }

        #expect(error?.message.contains(reason) == true, "\(error?.message ?? "")")
    }

    @Test func dropsTheDateOfAJobThatIsNotApplied() throws {
        let url = try temporaryFile()
        try Data(#"{"version":1,"marks":[{"id":"a","kind":"interesting","appliedOn":"2026-11-30","posting":{"id":"a","source":"s","company":"c","title":"t","locations":[],"workModel":"remote","remote":true}}]}"#.utf8).write(to: url)

        #expect(try JSONFileStore<Marks>(fileURL: url).load()?.mark(of: "a")?.appliedOn == nil)
    }
}
