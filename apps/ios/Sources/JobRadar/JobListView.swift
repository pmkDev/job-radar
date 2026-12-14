#if canImport(SwiftUI)
import JobRadarModel
import SwiftUI

/// The jobs of the last load in a searchable list, with one row per source above them and a filter by mark. A job opens
/// its detail view; a swipe or a long press marks it. Jobs that are not fresh carry a note with their load time.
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
                if model.isStale, let loadedAt = model.loadedAt {
                    Section("Not fresh") {
                        Label("These jobs were loaded \(loadedAt.formatted(date: .abbreviated, time: .shortened)). Pull to refresh.", systemImage: "clock.arrow.circlepath")
                            .foregroundStyle(.orange)
                    }
                }
                if let problem = model.lastLoadProblem {
                    Section("Offline copy") {
                        Text(problem).foregroundStyle(.red)
                    }
                }
                if let problem = model.marksProblem {
                    Section("Marks") {
                        Text(problem).foregroundStyle(.red)
                    }
                }
                if model.query.isEmpty && model.filter == .open {
                    Section("Sources") {
                        ForEach(model.statuses) { status in
                            SourceRow(label: status.label, outcome: status.outcome)
                        }
                    }
                }
                Section(model.filter == .open ? "Jobs" : model.filter.title) {
                    ForEach(model.visiblePostings) { posting in
                        NavigationLink(value: posting) {
                            JobRow(posting: posting, mark: model.mark(of: posting))
                        }
                        .swipeActions(edge: .leading) {
                            MarkButton(model: model, posting: posting, kind: .interesting)
                            MarkButton(model: model, posting: posting, kind: .applied)
                        }
                        .swipeActions(edge: .trailing) {
                            MarkButton(model: model, posting: posting, kind: .hidden)
                        }
                        .contextMenu {
                            MarkButtons(model: model, posting: posting)
                        }
                    }
                }
            }
            .overlay {
                if model.phase == .loading && model.postings.isEmpty {
                    ProgressView()
                } else if !model.query.isEmpty && model.visiblePostings.isEmpty {
                    ContentUnavailableView.search(text: model.query)
                } else if model.filter.kind != nil && model.visiblePostings.isEmpty {
                    ContentUnavailableView("No jobs marked \(model.filter.title.lowercased())", systemImage: "tray")
                }
            }
            .toolbar {
                ToolbarItem {
                    Picker("List", selection: $model.filter) {
                        ForEach(MarkFilter.allCases, id: \.self) { filter in
                            Text(filter.title).tag(filter)
                        }
                    }
                    .pickerStyle(.menu)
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

/// One job in the list: title with its mark, company, then locations and date.
private struct JobRow: View {
    let posting: Posting
    let mark: MarkKind?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline) {
                Text(posting.title).font(.headline)
                if let mark {
                    Spacer()
                    Image(systemName: "\(mark.symbol).fill")
                        .foregroundStyle(mark.tint)
                        .accessibilityLabel(mark.label)
                }
            }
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
