// swift-tools-version: 6.0
import PackageDescription

// The job-radar iOS app, built with xtool (SwiftPM only, no Xcode project). xtool builds the one library product as
// the app. `JobRadarModel` holds the app model and the bridge protocol and imports no Apple-only framework, so its
// tests run with `swift test` on Linux too; `JobRadar` holds the JavaScriptCore bridge and the SwiftUI views, which
// only build for Apple platforms (on Linux the target compiles empty).
let package = Package(
    name: "JobRadar",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "JobRadar", targets: ["JobRadar"]),
    ],
    targets: [
        .target(name: "JobRadarModel"),
        .target(
            name: "JobRadar",
            dependencies: ["JobRadarModel"],
            // The bundle of the TypeScript core; `npm run build` writes it (see vite.config.ts).
            resources: [.copy("Resources")],
            // JavaScriptCore's types are not Sendable; the bridge confines them to one serial queue instead.
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .testTarget(name: "JobRadarModelTests", dependencies: ["JobRadarModel"]),
    ]
)
