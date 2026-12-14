#if canImport(SwiftUI) && canImport(JavaScriptCore)
import JobRadarModel
import SwiftUI

/// The tracer version of the app: the jobs of one keyless source for one company of the starter list.
let tracerRequest = LoadRequest(sources: ["greenhouse"], companies: [Company(system: "greenhouse", slug: "greenhouse", name: "Greenhouse")])

@main
struct JobRadarApp: App {
    @State private var model = AppModel(bridge: JavaScriptCoreBridge(), request: tracerRequest)

    var body: some Scene {
        WindowGroup {
            JobListView(model: model)
        }
    }
}
#endif
