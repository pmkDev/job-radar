import Foundation

/// How the user marked a job. A job carries at most one mark.
public enum MarkKind: String, Codable, CaseIterable, Sendable {
    case interesting
    case applied
    case hidden
}

/// One marked job, with the copy of the posting the user saw, so that it stays in its list when its source stops
/// advertising it.
public struct Mark: Codable, Equatable, Sendable {
    /// The id of the posting.
    public var id: String
    public var kind: MarkKind
    /// `YYYY-MM-DD`; only on an applied job.
    public var appliedOn: String?
    /// The posting as it was last loaded.
    public var posting: Posting

    /// A mark of `kind` on `posting`; an applied job gets `day` as its date.
    public init(posting: Posting, kind: MarkKind, day: String) {
        id = posting.id
        self.kind = kind
        appliedOn = kind == .applied ? day : nil
        self.posting = posting
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        kind = try container.decode(MarkKind.self, forKey: .kind)
        posting = try container.decode(Posting.self, forKey: .posting)
        guard id == posting.id else {
            throw DecodingError.dataCorruptedError(forKey: .id, in: container, debugDescription: "a mark does not belong to its posting")
        }
        if kind == .applied {
            let day = try container.decodeIfPresent(String.self, forKey: .appliedOn)
            guard let day, Self.isDay(day) else {
                throw DecodingError.dataCorruptedError(forKey: .appliedOn, in: container, debugDescription: "an applied job has no valid date")
            }
            appliedOn = day
        } else {
            appliedOn = nil
        }
    }

    /// Whether `text` has the form `YYYY-MM-DD`.
    static func isDay(_ text: String) -> Bool {
        let parts = text.split(separator: "-", omittingEmptySubsequences: false)
        return parts.map(\.count) == [4, 2, 2] && parts.allSatisfy { $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }
    }
}

/// Every mark, in the shape of the web app's marks (`version` 1 and the list), so that a later import or export can map
/// one to the other. Reading checks the version and that no job is marked twice and throws for anything else, so that a
/// newer or damaged file is not overwritten.
public struct Marks: Codable, Equatable, Sendable {
    public static let currentVersion = 1

    public private(set) var version: Int
    public private(set) var marks: [Mark]

    public init(marks: [Mark] = []) {
        version = Self.currentVersion
        self.marks = marks
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        version = try container.decode(Int.self, forKey: .version)
        guard version == Self.currentVersion else {
            throw DecodingError.dataCorruptedError(forKey: .version, in: container, debugDescription: "unknown version \(version)")
        }
        marks = try container.decode([Mark].self, forKey: .marks)
        guard Set(marks.map(\.id)).count == marks.count else {
            throw DecodingError.dataCorruptedError(forKey: .marks, in: container, debugDescription: "a job is marked twice")
        }
    }

    /// The mark on the job `id`, if any.
    public func mark(of id: Posting.ID) -> Mark? {
        marks.first { $0.id == id }
    }

    /// These marks with `posting` marked as `kind`, replacing an earlier mark. An applied job gets `day` as its date.
    func marking(_ posting: Posting, as kind: MarkKind, day: String) -> Marks {
        Marks(marks: marks.filter { $0.id != posting.id } + [Mark(posting: posting, kind: kind, day: day)])
    }

    /// These marks without the mark on the job `id`.
    func unmarking(_ id: Posting.ID) -> Marks {
        Marks(marks: marks.filter { $0.id != id })
    }

    /// These marks with the kept copy of every marked job that `postings` holds replaced by the loaded one.
    func refreshing(from postings: [Posting]) -> Marks {
        let loaded = Dictionary(postings.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        return Marks(marks: marks.map { mark in
            var refreshed = mark
            refreshed.posting = loaded[mark.id] ?? mark.posting
            return refreshed
        })
    }
}

/// The lists the user switches between, as in the web app.
public enum MarkFilter: String, CaseIterable, Sendable {
    /// Loaded jobs that are neither applied nor hidden.
    case open
    case interesting
    case applied
    case hidden
    /// Loaded jobs and every marked one.
    case all

    /// The mark the list shows, or nil for Open and All.
    public var kind: MarkKind? {
        MarkKind(rawValue: rawValue)
    }

    public var title: String {
        rawValue.prefix(1).uppercased() + rawValue.dropFirst()
    }
}
