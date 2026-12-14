import Foundation

/// The jobs of the last refresh that brought fresh jobs, with the time it finished, kept so that the app can show them
/// when it starts and while it is offline. Reading checks the version and the time and throws for anything else, so that
/// a damaged or newer file is not taken for jobs.
public struct LastLoad: Codable, Equatable, Sendable {
    public static let currentVersion = 1

    public private(set) var version: Int
    /// When the load finished; stored as an ISO 8601 time in UTC, to the second.
    public var loadedAt: Date
    public var postings: [Posting]
    public var statuses: [SourceStatus]

    public init(loadedAt: Date, postings: [Posting], statuses: [SourceStatus]) {
        version = Self.currentVersion
        self.loadedAt = loadedAt
        self.postings = postings
        self.statuses = statuses
    }

    private enum CodingKeys: String, CodingKey {
        case version, loadedAt, postings, statuses
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        version = try container.decode(Int.self, forKey: .version)
        guard version == Self.currentVersion else {
            throw DecodingError.dataCorruptedError(forKey: .version, in: container, debugDescription: "unknown version \(version)")
        }
        let time = try container.decode(String.self, forKey: .loadedAt)
        guard let loadedAt = try? Date(time, strategy: .iso8601) else {
            throw DecodingError.dataCorruptedError(forKey: .loadedAt, in: container, debugDescription: "loadedAt is not an ISO 8601 time")
        }
        self.loadedAt = loadedAt
        postings = try container.decode([Posting].self, forKey: .postings)
        statuses = try container.decode([SourceStatus].self, forKey: .statuses)
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(version, forKey: .version)
        try container.encode(loadedAt.formatted(.iso8601), forKey: .loadedAt)
        try container.encode(postings, forKey: .postings)
        try container.encode(statuses, forKey: .statuses)
    }
}

extension LoadResult {
    /// Whether this load brought nothing fresh: no jobs, and every source that ran failed (at least one ran). A load
    /// in which one source failed and another delivered, even nothing, counts as fresh.
    var deliveredNothing: Bool {
        let ran = statuses.filter { status in
            if case .skipped = status.outcome { return false }
            return true
        }
        return postings.isEmpty && !ran.isEmpty && ran.allSatisfy { status in
            if case .failed = status.outcome { return true }
            return false
        }
    }
}
