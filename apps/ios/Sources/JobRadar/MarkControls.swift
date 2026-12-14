#if canImport(SwiftUI)
import JobRadarModel
import SwiftUI

extension MarkKind {
    var label: String {
        switch self {
        case .interesting: return "Interesting"
        case .applied: return "Applied"
        case .hidden: return "Hidden"
        }
    }

    /// What a button that sets this mark says.
    var action: String {
        switch self {
        case .interesting: return "Interesting"
        case .applied: return "Applied"
        case .hidden: return "Hide"
        }
    }

    /// What a button that takes this mark off says.
    var undo: String {
        switch self {
        case .interesting: return "Not interesting"
        case .applied: return "Not applied"
        case .hidden: return "Unhide"
        }
    }

    /// The symbol of the mark; filled while it is set.
    var symbol: String {
        switch self {
        case .interesting: return "star"
        case .applied: return "paperplane"
        case .hidden: return "eye.slash"
        }
    }

    var tint: Color {
        switch self {
        case .interesting: return .yellow
        case .applied: return .green
        case .hidden: return .gray
        }
    }
}

/// One button per mark: it sets the mark, or takes it off when the job carries it already. For a context menu or a
/// row of buttons.
struct MarkButtons: View {
    let model: AppModel
    let posting: Posting

    var body: some View {
        ForEach(MarkKind.allCases, id: \.self) { kind in
            MarkButton(model: model, posting: posting, kind: kind)
        }
    }
}

/// Sets `kind` on the job, or takes the mark off when it carries `kind` already.
struct MarkButton: View {
    let model: AppModel
    let posting: Posting
    let kind: MarkKind

    var body: some View {
        let isSet = model.mark(of: posting) == kind
        Button {
            if isSet {
                model.unmark(posting)
            } else {
                model.mark(posting, as: kind)
            }
        } label: {
            Label(isSet ? kind.undo : kind.action, systemImage: isSet ? "\(kind.symbol).fill" : kind.symbol)
        }
        .tint(kind.tint)
    }
}
#endif
