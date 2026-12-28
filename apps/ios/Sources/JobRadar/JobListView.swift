#if canImport(SwiftUI)
import JobRadarModel
import SwiftUI

/// The jobs of the last load in a plain list, with one line per source above them.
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
                        VStack(alignment: .leading) {
                            Text("\(status.label): \(status.state), \(status.jobs) jobs")
                            ForEach(Array(status.errors.enumerated()), id: \.offset) { _, error in
                                Text("\(error.target): \(error.message)").font(.caption).foregroundStyle(.secondary)
                            }
                        }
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
#endif
