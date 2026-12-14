import Foundation
import Testing
@testable import JobRadarModel

/// The JSON the JavaScript side reads and writes (see `apps/ios/test/bridge-contract.test.ts` for its side).
struct BridgeJSONTests {
    @Test func writesTheRequestTheBridgeReads() throws {
        #expect(try BridgeJSON.text(of: exampleRequest) == #"{"companies":[{"name":"ExampleCo","slug":"exampleco","system":"greenhouse"}],"sources":["greenhouse"]}"#)
    }

    @Test func leavesOutWhatTheCoreShouldPick() throws {
        #expect(try BridgeJSON.text(of: LoadRequest.defaults) == "{}")
    }

    @Test func readsTheBridgesAnswer() throws {
        let text = """
        {"postings":[{"id":"greenhouse:1000000002","source":"greenhouse","company":"ExampleCo","title":"Example Support Specialist","locations":["Remote, Example Country"],"workModel":"remote","remote":true,"postedOn":"2026-08-03","url":"https://job-boards.greenhouse.io/exampleco/jobs/1000000002","board":"exampleco","changeStamp":"2026-10-01T09:00:00-04:00"}],
         "statuses":[{"source":"greenhouse","label":"Greenhouse","state":"partial","jobs":1,"errors":[{"target":"exampleco","code":"NETWORK","message":"offline"}],"note":"Page limit"}]}
        """

        let result = try BridgeJSON.result(from: text)

        #expect(result.postings == [Posting(id: "greenhouse:1000000002", source: "greenhouse", company: "ExampleCo", title: "Example Support Specialist", locations: ["Remote, Example Country"], workModel: "remote", remote: true, postedOn: "2026-08-03", url: "https://job-boards.greenhouse.io/exampleco/jobs/1000000002", board: "exampleco", changeStamp: "2026-10-01T09:00:00-04:00")])
        #expect(result.statuses == [SourceStatus(source: "greenhouse", label: "Greenhouse", state: "partial", jobs: 1, errors: [SourceError(target: "exampleco", code: "NETWORK", message: "offline")], note: "Page limit")])
    }

    @Test func sendsAPostingBackAsLoadJobsReturnedItAndReadsItsText() throws {
        let posting = Posting(id: "greenhouse:1000000001", source: "greenhouse", company: "ExampleCo", title: "Example Engineer", locations: ["Example City"], workModel: "on-site", postedOn: "2026-11-02", url: "https://job-boards.greenhouse.io/exampleco/jobs/1000000001", board: "exampleco", changeStamp: "2026-11-20T10:15:30-05:00")

        #expect(try BridgeJSON.text(of: posting) == #"{"board":"exampleco","changeStamp":"2026-11-20T10:15:30-05:00","company":"ExampleCo","id":"greenhouse:1000000001","locations":["Example City"],"postedOn":"2026-11-02","remote":false,"source":"greenhouse","title":"Example Engineer","url":"https://job-boards.greenhouse.io/exampleco/jobs/1000000001","workModel":"on-site"}"#)
        #expect(try BridgeJSON.text(of: Posting(id: "a:1", source: "a", company: "C", title: "T")) == #"{"company":"C","id":"a:1","locations":[],"remote":false,"source":"a","title":"T","workModel":"unknown"}"#)
        #expect(try BridgeJSON.description(from: #"{"text":"About the role\n\nExample text."}"#) == "About the role\n\nExample text.")
    }

    @Test func readsANativeRequestAndWritesItsAnswer() throws {
        let request = try NativeRequest.from(#"{"url":"https://example.com/board","method":"GET","headers":{"Accept":"application/json"},"timeoutMs":15000}"#)
        #expect(request == NativeRequest(url: "https://example.com/board", headers: ["Accept": "application/json"], timeoutMs: 15000))

        let response = NativeResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"jobs":[]}"#.utf8))
        #expect(try response.jsonText() == #"{"bytes":11,"headers":{"content-type":"application/json"},"status":200,"text":"{\"jobs\":[]}"}"#)
    }
}
