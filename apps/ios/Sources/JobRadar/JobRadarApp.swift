#if canImport(SwiftUI) && canImport(JavaScriptCore)
import JobRadarModel
import SwiftUI

/// The app: the jobs of every source that runs natively by default, for the starter company list.
@main
struct JobRadarApp: App {
    @State private var model = AppModel(bridge: JavaScriptCoreBridge())

    var body: some Scene {
        WindowGroup {
            JobListView(model: model)
        }
    }
}
#endif
