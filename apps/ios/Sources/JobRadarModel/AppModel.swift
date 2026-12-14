import Observation

/// What the app shows: the jobs and the state of every source after the last load. Views stay thin and read this.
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

    public private(set) var phase: Phase = .idle
    public private(set) var postings: [Posting] = []
    public private(set) var statuses: [SourceStatus] = []

    private let bridge: any JobBridge
    private let request: LoadRequest

    /// By default the core's default sources run for its starter company list.
    public init(bridge: any JobBridge, request: LoadRequest = .defaults) {
        self.bridge = bridge
        self.request = request
    }

    /// Loads the jobs of the configured sources. A failed load keeps the jobs of the last one.
    public func load() async {
        phase = .loading
        do {
            let result = try await bridge.loadJobs(request)
            postings = result.postings
            statuses = result.statuses
            phase = .loaded
        } catch let error as BridgeError {
            phase = .failed(error.message)
        } catch {
            phase = .failed(String(describing: error))
        }
    }
}
