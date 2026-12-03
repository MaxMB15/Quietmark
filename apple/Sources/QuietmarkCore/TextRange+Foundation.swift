// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation

// The bindings count in UTF-16 code units, as NSString and UIKit do, so a
// TextRange and an NSRange convert without looking at the text.
public extension TextRange {
    init(_ range: NSRange) {
        self.init(from: UInt32(range.location), to: UInt32(range.location + range.length))
    }

    init(caret: Int) {
        self.init(from: UInt32(caret), to: UInt32(caret))
    }

    var location: Int { Int(from) }
    var end: Int { Int(to) }
    var length: Int { Int(to) - Int(from) }

    /// The range in a text whose block starts `base` units in.
    func absolute(_ base: Int) -> NSRange {
        NSRange(location: base + Int(from), length: length)
    }

    var nsRange: NSRange { absolute(0) }
}

public extension NSRange {
    var end: Int { location + length }

    /// Whether a selection is on this range, its ends included, which is
    /// when syntax shows.
    func touches(_ selection: NSRange) -> Bool {
        selection.location <= end && selection.end >= location
    }

    /// The smallest range holding both.
    func covering(_ other: NSRange) -> NSRange {
        let from = Swift.min(location, other.location)
        return NSRange(location: from, length: Swift.max(end, other.end) - from)
    }

    func clamped(to length: Int) -> NSRange {
        let from = Swift.min(Swift.max(location, 0), length)
        return NSRange(location: from, length: Swift.min(end, length) - from)
    }
}

public extension Marker {
    /// Whether the marker shows for a selection in a block that starts
    /// `base` units into the text. With no selection, as in a view that
    /// isn't being edited, only markers without a reveal show.
    func shows(base: Int, selection: NSRange?) -> Bool {
        guard let reveal else { return true }
        guard let selection else { return false }
        return reveal.absolute(base).touches(selection)
    }
}

public extension Look {
    static let empty = Look(
        spans: [], lines: [], markers: [], fences: [], code: [], tables: [], links: [],
        linkDefinitions: [], noteDefinitions: []
    )
}
