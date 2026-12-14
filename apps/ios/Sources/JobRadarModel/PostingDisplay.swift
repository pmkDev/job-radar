import Foundation

extension Posting {
    /// The line under the title and company in the list: the locations and the date the job was posted, where known.
    public var details: String {
        [locations.joined(separator: ", "), postedOn ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// The original posting to open in the browser, or nil without an http or https URL.
    public var originalURL: URL? {
        guard let url, let parsed = URL(string: url), let scheme = parsed.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return nil }
        return parsed
    }

    /// Whether the job fits a search: every word of the query is part of the title or the company name, regardless of
    /// case and accents. An empty query fits every job.
    public func matches(_ query: String) -> Bool {
        query.split(whereSeparator: \.isWhitespace).allSatisfy { word in
            [title, company].contains { $0.range(of: word, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
        }
    }
}
