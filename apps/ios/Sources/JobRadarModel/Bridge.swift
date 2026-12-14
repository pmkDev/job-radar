import Foundation

/// One company to load, as in the web app's company list.
public struct Company: Codable, Equatable, Sendable {
    public var system: String
    public var slug: String
    public var name: String?

    public init(system: String, slug: String, name: String? = nil) {
        self.system = system
        self.slug = slug
        self.name = name
    }
}

/// What the app asks the core for: the ids of the sources to run and the companies of the board sources. Left out, the
/// core picks them: the sources that run natively by default (by their plugin metadata) and its starter company list.
public struct LoadRequest: Codable, Equatable, Sendable {
    public var sources: [String]?
    public var companies: [Company]?

    public init(sources: [String]? = nil, companies: [Company]? = nil) {
        self.sources = sources
        self.companies = companies
    }

    /// The core's default sources for the starter company list.
    public static let defaults = LoadRequest()
}

/// One job, normalized by the core.
public struct Posting: Codable, Hashable, Identifiable, Sendable {
    public var id: String
    public var source: String
    public var company: String
    public var title: String
    public var locations: [String]
    /// `remote`, `hybrid`, `on-site` or `unknown`.
    public var workModel: String
    public var remote: Bool
    /// `YYYY-MM-DD`.
    public var postedOn: String?
    /// The original posting; absent unless it is an http or https URL.
    public var url: String?
    /// The board (company slug or host) the job came from, which some sources need to load the full text.
    public var board: String?
    /// Changes when the source changes the posting.
    public var changeStamp: String?

    public init(id: String, source: String, company: String, title: String, locations: [String] = [], workModel: String = "unknown", remote: Bool = false, postedOn: String? = nil, url: String? = nil, board: String? = nil, changeStamp: String? = nil) {
        self.id = id
        self.source = source
        self.company = company
        self.title = title
        self.locations = locations
        self.workModel = workModel
        self.remote = remote
        self.postedOn = postedOn
        self.url = url
        self.board = board
        self.changeStamp = changeStamp
    }
}

/// Why a request of a source failed.
public struct SourceError: Codable, Equatable, Sendable {
    /// The request's label (for example the company slug), or its URL.
    public var target: String
    public var code: String
    public var message: String

    public init(target: String, code: String, message: String) {
        self.target = target
        self.code = code
        self.message = message
    }
}

/// How one source did.
public struct SourceStatus: Codable, Equatable, Identifiable, Sendable {
    public var source: String
    public var label: String
    /// `ok`, `partial`, `error` or `skipped`.
    public var state: String
    public var jobs: Int
    public var errors: [SourceError]
    public var note: String?

    public var id: String { source }

    public init(source: String, label: String, state: String, jobs: Int, errors: [SourceError] = [], note: String? = nil) {
        self.source = source
        self.label = label
        self.state = state
        self.jobs = jobs
        self.errors = errors
        self.note = note
    }
}

/// What the core returns for a load: the postings and one status per source.
public struct LoadResult: Codable, Equatable, Sendable {
    public var postings: [Posting]
    public var statuses: [SourceStatus]

    public init(postings: [Posting], statuses: [SourceStatus]) {
        self.postings = postings
        self.statuses = statuses
    }
}

/// The full text of one posting, as the core returns it.
public struct Description: Codable, Equatable, Sendable {
    public var text: String

    public init(text: String) {
        self.text = text
    }
}

/// The app's way into the TypeScript core: load the jobs of some sources for some companies, and the full text of one
/// of those jobs. The app runs it in JavaScriptCore; tests use a fake.
public protocol JobBridge: Sendable {
    func loadJobs(_ request: LoadRequest) async throws -> LoadResult
    /// The full text of a posting that `loadJobs` returned, loaded through its source.
    func loadDescription(of posting: Posting) async throws -> String
}

/// A load that the core refused or that could not run, with the core's error code where there is one.
public struct BridgeError: Error, Equatable, Sendable {
    public var code: String?
    public var message: String

    public init(code: String? = nil, message: String) {
        self.code = code
        self.message = message
    }
}

/// The JSON text that crosses the bridge, in both directions: the JavaScript side reads and writes JSON only.
public enum BridgeJSON {
    public static func text(of request: LoadRequest) throws -> String {
        try text(of: request as any Encodable)
    }

    public static func result(from text: String) throws -> LoadResult {
        try JSONDecoder().decode(LoadResult.self, from: Data(text.utf8))
    }

    /// The posting as `loadDescription` reads it: as `loadJobs` returned it.
    public static func text(of posting: Posting) throws -> String {
        try text(of: posting as any Encodable)
    }

    public static func description(from text: String) throws -> String {
        try JSONDecoder().decode(Description.self, from: Data(text.utf8)).text
    }

    static func text(of value: any Encodable) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return String(decoding: try encoder.encode(value), as: UTF8.self)
    }
}
