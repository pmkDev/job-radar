#if canImport(SwiftUI)
import JobRadarModel
import SwiftUI

/// One job: what the list shows, the posting's full text (loaded when the view opens) and a link to the original.
struct JobDetailView: View {
    let model: AppModel
    let posting: Posting

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(posting.title).font(.title2.bold())
                    Text(posting.company).font(.headline)
                    if !posting.details.isEmpty {
                        Text(posting.details).font(.subheadline).foregroundStyle(.secondary)
                    }
                }
                if let url = posting.originalURL {
                    Link(destination: url) {
                        Label("Open original", systemImage: "safari")
                    }
                    .buttonStyle(.borderedProminent)
                }
                Divider()
                description
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
        }
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        // Runs again when a refresh drops the text while the view is open.
        .task(id: model.descriptions[posting.id] == nil) { await model.loadDescription(of: posting) }
    }

    @ViewBuilder private var description: some View {
        switch model.descriptions[posting.id] {
        case .loaded(let text):
            Text(text).textSelection(.enabled)
        case .failed(let message):
            VStack(alignment: .leading, spacing: 8) {
                Text("Could not load the posting text").font(.headline)
                Text(message).foregroundStyle(.secondary)
                Button("Try again") {
                    Task { await model.loadDescription(of: posting) }
                }
            }
        case .loading, nil:
            ProgressView().frame(maxWidth: .infinity)
        }
    }
}
#endif
