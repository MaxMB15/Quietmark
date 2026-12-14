// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Checks the ExpoModulesCore releases the content origin gate lets
// through. Run it with test/ios/run.sh; it needs no app or Simulator.

import Foundation

var failures = 0

func expect(_ version: String, _ checked: Bool) {
    guard CheckedExpoCore.contains(version) != checked else { return }
    failures += 1
    print("fail: \(version) should \(checked ? "" : "not ")be a checked release")
}

// The first and last checked releases, and ones between them.
for version in ["57.0.14", "57.0.20", "58.0.0", "58.0.28", "58.1.5", "58.2.0", "58.2.1"] {
    expect(version, true)
}

// Releases before 57.0.14 lack the methods; later ones aren't checked yet.
for version in ["56.0.27", "57.0.0", "57.0.13", "58.2.2", "58.3.0", "59.0.0", "100.0.0"] {
    expect(version, false)
}

// A prerelease isn't a checked release, even inside the range.
for version in ["58.0.0-beta.1", "58.1.0-rc.0", "59.0.0-canary-20261120-4a2b9c1"] {
    expect(version, false)
}

// Anything that isn't a plain three-part version.
for version in ["", "58", "58.0", "58.0.1.2", "58.x.1", "+58.0.1", " 58.0.1", "58.0.1 ", "58..1", "058.0.1x"] {
    expect(version, false)
}

if failures > 0 {
    print("\(failures) failed")
    exit(1)
}
print("checked Expo core releases: all passed")
