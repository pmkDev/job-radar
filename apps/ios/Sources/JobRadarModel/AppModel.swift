import Observation

/// What the app shows: the jobs and the state of every source after the last load, the search over them and the full
/// texts opened so far. Views stay thin and read this.
@MainActor
@Observable
public final class AppModel {
    public enum Phase: Equatable, Sendable {
        case idle
        case loading
        case loaded
        /// The load could not run at all; the message says why.
        case failed(String)
    }

    /// The full text of one posting, as far as it has been loaded.
    public enum DescriptionState: Equatable, Sendable {
        case loading
        case loaded(String)
        /// The text could not be loaded; the message says why. Opening the posting again tries again.
        case failed(String)
    }

    public private(set) var phase: Phase = .idle
    public private(set) var postings: [Posting] = []
    public private(set) var statuses: [SourceStatus] = []
    /// What the user searches for; see `visiblePostings`.
    public var query = ""
    /// The full texts by posting id.
    public private(set) var descriptions: [Posting.ID: DescriptionState] = [:]

    private let bridge: any JobBridge
    private let request: LoadRequest
    /// The latest text request per posting; an older one that finishes later is not stored.
    private var textRequests: [Posting.ID: Int] = [:]
    private var lastTextRequest = 0

    /// By default the core's default sources run for its starter company list.
    public init(bridge: any JobBridge, request: LoadRequest = .defaults) {
        self.bridge = bridge
        self.request = request
    }

    /// The jobs the list shows: those of the last load that fit the search by title and company.
    public var visiblePostings: [Posting] {
        postings.filter { $0.matches(query) }
    }

    /// Loads the jobs once, when the app opens; a later call does nothing. Pull to refresh calls `load()`.
    public func loadIfNeeded() async {
        guard phase == .idle else { return }
        await load()
    }

    /// Loads the jobs of the configured sources through the bridge. A failed load keeps the jobs of the last one. A full
    /// text loaded before is kept for a job that is still there with the same change stamp; without a stamp the text
    /// counts as changed and is loaded again when the job is opened.
    public func load() async {
        phase = .loading
        do {
            let result = try await bridge.loadJobs(request)
            let stampsBefore = Dictionary(postings.map { ($0.id, $0.changeStamp) }, uniquingKeysWith: { first, _ in first })
            let unchanged = Set(result.postings.filter { $0.changeStamp != nil && stampsBefore[$0.id] == .some($0.changeStamp) }.map(\.id))
            descriptions = descriptions.filter { unchanged.contains($0.key) }
            postings = result.postings
            statuses = result.statuses
            phase = .loaded
        } catch {
            phase = .failed(Self.message(of: error))
        }
    }

    /// Loads the full text of a posting through the bridge, unless it is loaded or loading already. A text that a refresh
    /// dropped while it was loading is not stored, nor one that a later request replaced.
    public func loadDescription(of posting: Posting) async {
        switch descriptions[posting.id] {
        case .loading, .loaded: return
        case .failed, nil: break
        }
        descriptions[posting.id] = .loading
        lastTextRequest += 1
        let token = lastTextRequest
        textRequests[posting.id] = token
        let outcome: DescriptionState
        do {
            outcome = .loaded(try await bridge.loadDescription(of: posting))
        } catch {
            outcome = .failed(Self.message(of: error))
        }
        guard textRequests[posting.id] == token else { return }
        textRequests[posting.id] = nil
        if descriptions[posting.id] == .loading { descriptions[posting.id] = outcome }
    }

    private static func message(of error: any Error) -> String {
        (error as? BridgeError)?.message ?? String(describing: error)
    }
}
