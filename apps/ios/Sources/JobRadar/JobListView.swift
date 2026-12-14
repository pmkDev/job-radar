#if canImport(SwiftUI)
import JobRadarModel
import SwiftUI

/// The jobs of the last load in a searchable list, with one row per source above them. A job opens its detail view.
struct JobListView: View {
    @Bindable var model: AppModel

    var body: some View {
        NavigationStack {
            List {
                if case .failed(let message) = model.phase {
                    Section("Could not load") {
                        Text(message).foregroundStyle(.red)
                    }
                }
                if model.query.isEmpty {
                    Section("Sources") {
                        ForEach(model.statuses) { status in
                            SourceRow(label: status.label, outcome: status.outcome)
                        }
                    }
                }
                Section("Jobs") {
                    ForEach(model.visiblePostings) { posting in
                        NavigationLink(value: posting) {
                            JobRow(posting: posting)
                        }
                    }
                }
            }
            .overlay {
                if model.phase == .loading && model.postings.isEmpty {
                    ProgressView()
                } else if !model.query.isEmpty && model.visiblePostings.isEmpty {
                    ContentUnavailableView.search(text: model.query)
                }
            }
            .navigationTitle("job-radar")
            .navigationDestination(for: Posting.self) { posting in
                JobDetailView(model: model, posting: posting)
            }
            .searchable(text: $model.query, prompt: "Title or company")
            .task { await model.loadIfNeeded() }
            .refreshable { await model.load() }
        }
    }
}

/// One job in the list: title, company, then locations and date.
private struct JobRow: View {
    let posting: Posting

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(posting.title).font(.headline)
            Text(posting.company).font(.subheadline)
            if !posting.details.isEmpty {
                Text(posting.details)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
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
