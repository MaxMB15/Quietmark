// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation

/// The ExpoModulesCore releases whose content origin methods were read and
/// found to reach the receiver only through messages, 57.0.14 through
/// 58.2.1. Calling those methods on another class is safe only while that
/// holds: a later release that reads an instance variable directly would
/// corrupt memory rather than fail. Releases outside the range keep the
/// fallback until someone reads them and widens it.
enum CheckedExpoCore {
    static let first = [57, 0, 14]
    static let last = [58, 2, 1]

    /// Whether `version`, as ExpoModulesCore reports it, is a checked
    /// release. A prerelease isn't one.
    static func contains(_ version: String) -> Bool {
        let parts = version.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 3 else { return false }
        var numbers: [Int] = []
        for part in parts {
            guard !part.isEmpty, part.utf8.allSatisfy({ (48...57).contains($0) }), let number = Int(part) else {
                return false
            }
            numbers.append(number)
        }
        return !numbers.lexicographicallyPrecedes(first) && !last.lexicographicallyPrecedes(numbers)
    }
}
