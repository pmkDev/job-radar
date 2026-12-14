/// How one source did, in the terms the app shows: loaded with a number of jobs, loaded in part, skipped or failed,
/// each with its reasons.
public enum SourceOutcome: Equatable, Sendable {
    case ok(jobs: Int)
    /// Some requests failed or hit a limit; `reasons` says which.
    case partial(jobs: Int, reasons: [String])
    case skipped(reason: String)
    case failed(reasons: [String])

    /// One line for the list of sources.
    public var summary: String {
        switch self {
        case .ok(let jobs): return Self.count(jobs)
        case .partial(let jobs, _): return "\(Self.count(jobs)), some requests failed"
        case .skipped: return "Skipped"
        case .failed: return "Failed"
        }
    }

    /// Why the source was skipped or failed, one line per reason; empty when it loaded fully.
    public var reasons: [String] {
        switch self {
        case .ok: return []
        case .partial(_, let reasons), .failed(let reasons): return reasons
        case .skipped(let reason): return [reason]
        }
    }

    private static func count(_ jobs: Int) -> String {
        jobs == 1 ? "1 job" : "\(jobs) jobs"
    }
}

extension SourceStatus {
    /// The status as the app shows it. A state the app does not know is shown as failed, with the state as reason.
    public var outcome: SourceOutcome {
        let errorReasons = errors.map { "\($0.target): \($0.message)" }
        switch state {
        case "ok": return .ok(jobs: jobs)
        case "partial": return .partial(jobs: jobs, reasons: errorReasons + [note].compactMap { $0 })
        case "skipped": return .skipped(reason: note ?? "No reason given")
        case "error": return .failed(reasons: errorReasons.isEmpty ? [note ?? "No reason given"] : errorReasons)
        default: return .failed(reasons: ["Unknown state: \(state)"])
        }
    }
}
