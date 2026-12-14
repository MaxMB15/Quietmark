// swift-tools-version: 5.9
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// The Expo module's Swift that needs only the editor, built beside the
// editor's package: Sources links to the module's own files. Its tests
// need UIKit, so run.sh runs them on Mac Catalyst.

import PackageDescription

let package = Package(
    name: "ExpoQuietmarkSync",
    platforms: [.iOS(.v16), .macOS(.v13)],
    // The editor's package is the repository's root. A local package goes
    // by its folder's name unless it's given one, and a clone or worktree
    // may be called anything.
    dependencies: [.package(name: "Quietmark", path: "../../../..")],
    targets: [
        .target(
            name: "ExpoSync",
            dependencies: [
                .product(name: "Quietmark", package: "Quietmark"),
                .product(name: "QuietmarkCore", package: "Quietmark"),
            ]
        ),
        .testTarget(name: "ExpoSyncTests", dependencies: ["ExpoSync"]),
    ]
)
