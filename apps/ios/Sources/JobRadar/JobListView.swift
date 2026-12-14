#if canImport(SwiftUI)
import JobRadarModel
import SwiftUI

/// The jobs of the last load in a plain list, with one row per source above them.
struct JobListView: View {
    let model: AppModel

    var body: some View {
        NavigationStack {
            List {
                if case .failed(let message) = model.phase {
                    Section("Could not load") {
                        Text(message).foregroundStyle(.red)
                    }
                }
                Section("Sources") {
                    ForEach(model.statuses) { status in
                        SourceRow(label: status.label, outcome: status.outcome)
                    }
                }
                Section("Jobs") {
                    ForEach(model.postings) { posting in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(posting.title).font(.headline)
                            Text(posting.company).font(.subheadline)
                            Text(([posting.locations.joined(separator: ", ")] + [posting.postedOn].compactMap { $0 }).filter { !$0.isEmpty }.joined(separator: " · "))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .overlay {
                if model.phase == .loading && model.postings.isEmpty { ProgressView() }
            }
            .navigationTitle("job-radar")
            .task { await model.load() }
            .refreshable { await model.load() }
        }
    }
}

/// One source: its name and outcome on one line, the reasons it was skipped or failed below.
private struct SourceRow: View {
    let label: String
    let outcome: SourceOutcome

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Image(systemName: symbol).foregroundStyle(color)
                Text(label)
                Spacer()
                Text(outcome.summary).foregroundStyle(.secondary)
            }
            ForEach(Array(outcome.reasons.enumerated()), id: \.offset) { _, reason in
                Text(reason).font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var symbol: String {
        switch outcome {
        case .ok: return "checkmark.circle"
        case .partial: return "exclamationmark.circle"
        case .skipped: return "minus.circle"
        case .failed: return "xmark.circle"
        }
    }

    private var color: Color {
        switch outcome {
        case .ok: return .green
        case .partial: return .orange
        case .skipped: return .secondary
        case .failed: return .red
        }
    }
}
#endif
