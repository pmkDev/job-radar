#if canImport(SwiftUI) && canImport(JavaScriptCore)
import JobRadarModel
import SwiftUI

/// The app: the jobs of every source that runs natively by default, for the starter company list, with the marks kept
/// in `marks.json` in the app's Application Support folder.
@main
struct JobRadarApp: App {
    @State private var model = AppModel(
        bridge: JavaScriptCoreBridge(),
        marksStore: JSONFileStore<Marks>(fileURL: URL.applicationSupportDirectory.appending(path: "marks.json"))
    )

    var body: some Scene {
        WindowGroup {
            JobListView(model: model)
        }
    }
}
#endif
