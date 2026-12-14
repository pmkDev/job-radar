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
        {"postings":[{"id":"greenhouse:1000000002","source":"greenhouse","company":"ExampleCo","title":"Example Support Specialist","locations":["Remote, Example Country"],"workModel":"remote","remote":true,"postedOn":"2026-08-03","url":"https://job-boards.greenhouse.io/exampleco/jobs/1000000002"}],
         "statuses":[{"source":"greenhouse","label":"Greenhouse","state":"partial","jobs":1,"errors":[{"target":"exampleco","code":"NETWORK","message":"offline"}],"note":"Page limit"}]}
        """

        let result = try BridgeJSON.result(from: text)

        #expect(result.postings == [Posting(id: "greenhouse:1000000002", source: "greenhouse", company: "ExampleCo", title: "Example Support Specialist", locations: ["Remote, Example Country"], workModel: "remote", remote: true, postedOn: "2026-08-03", url: "https://job-boards.greenhouse.io/exampleco/jobs/1000000002")])
        #expect(result.statuses == [SourceStatus(source: "greenhouse", label: "Greenhouse", state: "partial", jobs: 1, errors: [SourceError(target: "exampleco", code: "NETWORK", message: "offline")], note: "Page limit")])
    }

    @Test func readsANativeRequestAndWritesItsAnswer() throws {
        let request = try NativeRequest.from(#"{"url":"https://example.com/board","method":"GET","headers":{"Accept":"application/json"},"timeoutMs":15000}"#)
        #expect(request == NativeRequest(url: "https://example.com/board", headers: ["Accept": "application/json"], timeoutMs: 15000))

        let response = NativeResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"jobs":[]}"#.utf8))
        #expect(try response.jsonText() == #"{"bytes":11,"headers":{"content-type":"application/json"},"status":200,"text":"{\"jobs\":[]}"}"#)
    }
}
