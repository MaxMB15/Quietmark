// swift-tools-version: 5.9
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The iOS editor. Its Swift lives in apple/, and apple/README.md says how
// to use it and how to work on it.

import Foundation
import PackageDescription

// The Rust core, built into a framework and attached to the GitHub release
// of each version. apple/package.sh writes these two lines when it builds
// a release.
let releasedCore = "https://github.com/MaxMB15/Quietmark/releases/download/v0.4.0/QuietmarkFFI.xcframework.zip"
let releasedChecksum = "8a4b44621118611954054b9ff21d0eac1183d82989346c4b1f52d2b102352e34"

// A checkout that has run apple/build.sh uses the framework it built, so a
// change under crates/ needs no release. An app's copy of this package has
// no apple/build/, so it downloads the released one. QUIETMARK_REMOTE_CORE=1
// downloads it here too.
let localCore = "apple/build/QuietmarkFFI.xcframework"
let usesLocalCore = Context.environment["QUIETMARK_REMOTE_CORE"] == nil
    && FileManager.default.fileExists(atPath: Context.packageDirectory + "/" + localCore)

let package = Package(
    name: "Quietmark",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [
        .library(name: "Quietmark", targets: ["Quietmark"]),
        .library(name: "QuietmarkCore", targets: ["QuietmarkCore"]),
    ],
    targets: [
        usesLocalCore
            ? .binaryTarget(name: "QuietmarkFFI", path: localCore)
            : .binaryTarget(name: "QuietmarkFFI", url: releasedCore, checksum: releasedChecksum),
        // The bindings and the view-independent model: block mirroring,
        // which markers hide, and applying edits. Tests run it on macOS.
        .target(name: "QuietmarkCore", dependencies: ["QuietmarkFFI"], path: "apple/Sources/QuietmarkCore"),
        // The UIKit editor view and QuietmarkEditor, a SwiftUI view of it.
        .target(name: "Quietmark", dependencies: ["QuietmarkCore"], path: "apple/Sources/Quietmark"),
        // Reads the corpus for the tests that run it, through the model
        // and through the view. No product ships it.
        .target(name: "QuietmarkCorpus", dependencies: ["QuietmarkCore"], path: "apple/Tests/QuietmarkCorpus"),
        .testTarget(
            name: "QuietmarkCoreTests",
            dependencies: ["QuietmarkCore", "QuietmarkCorpus"],
            path: "apple/Tests/QuietmarkCoreTests"
        ),
        // The view's own tests, which run where UIKit does: under Mac
        // Catalyst or on a simulator.
        .testTarget(
            name: "QuietmarkTests",
            dependencies: ["Quietmark", "QuietmarkCorpus"],
            path: "apple/Tests/QuietmarkTests"
        ),
    ]
)
