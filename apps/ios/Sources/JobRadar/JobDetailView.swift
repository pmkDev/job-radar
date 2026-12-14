#if canImport(SwiftUI)
import JobRadarModel
import SwiftUI

/// One job: what the list shows, its marks, the posting's full text (loaded when the view opens) and a link to the
/// original. After a refresh it shows the posting as the refresh returned it.
struct JobDetailView: View {
    let model: AppModel
    /// The posting as it was when the view opened.
    let opened: Posting

    init(model: AppModel, posting: Posting) {
        self.model = model
        self.opened = posting
    }

    private var posting: Posting { model.current(opened) }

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
                marks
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

    /// A button per mark, and the day of the application on an applied job.
    @ViewBuilder private var marks: some View {
        HStack {
            ForEach(MarkKind.allCases, id: \.self) { kind in
                MarkButton(model: model, posting: posting, kind: kind)
            }
        }
        .buttonStyle(.bordered)
        if let day = model.appliedOn(posting) {
            Text("Applied on \(day)").font(.subheadline).foregroundStyle(.secondary)
        }
        if let problem = model.marksProblem {
            Text(problem).font(.caption).foregroundStyle(.red)
        }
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
