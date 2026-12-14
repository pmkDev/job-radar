import Foundation
import Observation

/// What the app shows: the jobs and the state of every source after the last load, the search and the mark filter over
/// them, the marks and the full texts opened so far. Views stay thin and read this.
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
    /// Which list the user looks at; see `visiblePostings`.
    public var filter: MarkFilter = .open
    /// The marks, as stored.
    public private(set) var marks: Marks
    /// Why the marks could not be read or saved, or nil while they are stored as shown.
    public private(set) var marksProblem: String?
    /// The full texts by posting id.
    public private(set) var descriptions: [Posting.ID: DescriptionState] = [:]
    /// When the shown jobs were loaded, or nil before the first load that brought jobs.
    public private(set) var loadedAt: Date?
    /// True while the shown jobs are not fresh: they are the ones kept from an earlier launch, or the last refresh
    /// failed. A refresh that brings fresh jobs makes it false.
    public private(set) var isStale = false
    /// Why the jobs kept for offline use could not be read or saved, or nil while they are kept as shown.
    public private(set) var lastLoadProblem: String?

    private let bridge: any JobBridge
    private let request: LoadRequest
    private let marksStore: any DataStore<Marks>
    /// False when the stored marks could not be read, so that the file is not overwritten with fewer marks.
    private let canSaveMarks: Bool
    private let lastLoadStore: any DataStore<LastLoad>
    private let today: () -> String
    private let now: () -> Date
    /// The latest text request per posting; an older one that finishes later is not stored.
    private var textRequests: [Posting.ID: Int] = [:]
    private var lastTextRequest = 0
    /// The latest load; an older one that finishes later changes nothing.
    private var lastLoadRequest = 0

    /// By default the core's default sources run for its starter company list. The marks are read from `marksStore` at
    /// once; without one they last as long as the model. The jobs of the last load are read from `lastLoadStore` at once
    /// and shown, as not fresh, until a refresh brings fresh ones; every such refresh replaces them there. `today` gives
    /// the date of an application, `YYYY-MM-DD`; `now` the time of a load.
    public init(bridge: any JobBridge, request: LoadRequest = .defaults, marksStore: any DataStore<Marks> = InMemoryStore<Marks>(), lastLoadStore: any DataStore<LastLoad> = InMemoryStore<LastLoad>(), today: @escaping () -> String = AppModel.localDay, now: @escaping () -> Date = Date.init) {
        self.bridge = bridge
        self.request = request
        self.marksStore = marksStore
        self.lastLoadStore = lastLoadStore
        self.today = today
        self.now = now
        do {
            marks = try marksStore.load() ?? Marks()
            canSaveMarks = true
        } catch {
            marks = Marks()
            canSaveMarks = false
            marksProblem = "Marks cannot be read, so changes are not saved: \(Self.message(of: error))"
        }
        do {
            if let lastLoad = try lastLoadStore.load() {
                postings = lastLoad.postings
                statuses = lastLoad.statuses
                loadedAt = lastLoad.loadedAt
                isStale = true
            }
        } catch {
            lastLoadProblem = "The jobs kept for offline use cannot be read; the next load replaces them: \(Self.message(of: error))"
        }
    }

    /// The jobs the list shows: those of the chosen list that fit the search by title and company. A list of marked jobs
    /// shows the loaded ones first, then the copies kept with the marks of jobs the last load did not return.
    public var visiblePostings: [Posting] {
        let loaded = Set(postings.map(\.id))
        let kept = marks.marks.filter { !loaded.contains($0.id) }.map(\.posting)
        let listed: [Posting]
        switch filter {
        case .open:
            listed = postings.filter { posting in
                let kind = mark(of: posting)
                return kind != .applied && kind != .hidden
            }
        case .all:
            listed = postings + kept
        case .interesting, .applied, .hidden:
            listed = (postings + kept).filter { mark(of: $0) == filter.kind }
        }
        return listed.filter { $0.matches(query) }
    }

    /// How the user marked `posting`, if at all.
    public func mark(of posting: Posting) -> MarkKind? {
        marks.mark(of: posting.id)?.kind
    }

    /// The day the user applied for `posting`, if they marked it applied.
    public func appliedOn(_ posting: Posting) -> String? {
        marks.mark(of: posting.id)?.appliedOn
    }

    /// Marks `posting` as `kind`, in place of an earlier mark, and saves the marks. Marking it applied records today.
    /// Marking it hidden takes it out of every list but Hidden and All.
    public func mark(_ posting: Posting, as kind: MarkKind) {
        changeMarks(marks.marking(posting, as: kind, day: today()))
    }

    /// Takes the mark off `posting` and saves the marks.
    public func unmark(_ posting: Posting) {
        guard marks.mark(of: posting.id) != nil else { return }
        changeMarks(marks.unmarking(posting.id))
    }

    /// Today in the device's time zone, `YYYY-MM-DD`.
    public nonisolated static func localDay() -> String {
        let day = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: Date())
        return String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0)
    }

    private func changeMarks(_ changed: Marks) {
        guard changed != marks else { return }
        marks = changed
        guard canSaveMarks else { return }
        do {
            try marksStore.save(changed)
            marksProblem = nil
        } catch {
            marksProblem = "Marks cannot be saved: \(Self.message(of: error))"
        }
    }

    /// Loads the jobs once, when the app opens; a later call does nothing. Pull to refresh calls `load()`.
    public func loadIfNeeded() async {
        guard phase == .idle else { return }
        await load()
    }

    /// Loads the jobs of the configured sources through the bridge, and updates the copy kept with the mark of every job
    /// it returns. A full text loaded before is kept for a job that is still there with the same change stamp; without a
    /// stamp the text counts as changed and is loaded again when the job is opened.
    ///
    /// A refresh fails when the bridge throws or when it brings nothing fresh: no jobs, and every source that ran failed
    /// (offline, every source fails). A failed refresh keeps the shown jobs and their load time and marks them not
    /// fresh; one that the bridge answered still shows the new source statuses, so that the user sees why. A refresh in
    /// which some sources failed and others answered counts as fresh: it replaces the jobs, as every fresh refresh does,
    /// and the jobs kept for offline use.
    ///
    /// Only the latest of overlapping loads counts: an older one that finishes later, with jobs or an error, changes
    /// nothing, neither what is shown nor the jobs kept for offline use.
    public func load() async {
        phase = .loading
        lastLoadRequest += 1
        let token = lastLoadRequest
        do {
            let result = try await bridge.loadJobs(request)
            guard token == lastLoadRequest else { return }
            guard !result.deliveredNothing else {
                statuses = result.statuses
                isStale = loadedAt != nil
                phase = .loaded
                return
            }
            let loadTime = now()
            let stampsBefore = Dictionary(postings.map { ($0.id, $0.changeStamp) }, uniquingKeysWith: { first, _ in first })
            let unchanged = Set(result.postings.filter { $0.changeStamp != nil && stampsBefore[$0.id] == .some($0.changeStamp) }.map(\.id))
            descriptions = descriptions.filter { unchanged.contains($0.key) }
            postings = result.postings
            statuses = result.statuses
            loadedAt = loadTime
            isStale = false
            phase = .loaded
            changeMarks(marks.refreshing(from: result.postings))
            saveLastLoad(LastLoad(loadedAt: loadTime, postings: result.postings, statuses: result.statuses))
        } catch {
            guard token == lastLoadRequest else { return }
            isStale = loadedAt != nil
            phase = .failed(Self.message(of: error))
        }
    }

    /// `posting` as the last load returned it, or as given when the last load did not return it, so that a view opened
    /// before a refresh shows the refreshed posting.
    public func current(_ posting: Posting) -> Posting {
        postings.first { $0.id == posting.id } ?? posting
    }

    private func saveLastLoad(_ lastLoad: LastLoad) {
        do {
            try lastLoadStore.save(lastLoad)
            lastLoadProblem = nil
        } catch {
            lastLoadProblem = "The jobs cannot be kept for offline use: \(Self.message(of: error))"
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
        (error as? BridgeError)?.message ?? (error as? StoreError)?.message ?? String(describing: error)
    }
}
