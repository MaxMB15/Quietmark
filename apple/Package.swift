// swift-tools-version: 5.9
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Run apple/build.sh first: it builds the framework and the Swift bindings
// this package points at, which git doesn't keep.

import PackageDescription

let package = Package(
    name: "Quietmark",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [
        .library(name: "Quietmark", targets: ["Quietmark"]),
        .library(name: "QuietmarkCore", targets: ["QuietmarkCore"]),
    ],
    targets: [
        .binaryTarget(name: "QuietmarkFFI", path: "build/QuietmarkFFI.xcframework"),
        // The bindings and the view-independent model: block mirroring,
        // which markers hide, and applying edits. Tests run it on macOS.
        .target(name: "QuietmarkCore", dependencies: ["QuietmarkFFI"]),
        // The UIKit editor view.
        .target(name: "Quietmark", dependencies: ["QuietmarkCore"]),
        // Reads the corpus for the tests that run it, through the model
        // and through the view. No product ships it.
        .target(name: "QuietmarkCorpus", dependencies: ["QuietmarkCore"], path: "Tests/QuietmarkCorpus"),
        .testTarget(name: "QuietmarkCoreTests", dependencies: ["QuietmarkCore", "QuietmarkCorpus"]),
        // The view's own tests, which run where UIKit does: under Mac
        // Catalyst or on a simulator.
        .testTarget(name: "QuietmarkTests", dependencies: ["Quietmark", "QuietmarkCorpus"]),
    ]
)
