// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation

/// What a block's markers do for one selection: which syntax shows, which
/// hides and takes no space, which leaves exactly a glyph's space, which
/// lines fold away and which blocks draw whole.
///
/// It's plain data, so the rules are tested apart from any view, and a view
/// only turns each run into attributes.
public struct HidePlan: Equatable {
    public enum Mode: Equatable {
        /// Syntax that shows, drawn muted.
        case syntax
        /// Syntax that takes no space.
        case hidden
        /// Syntax that takes exactly the glyph's space. The range's last
        /// character keeps the space; the ones before it take none.
        case glyph(Glyph)
    }

    public struct Run: Equatable {
        public var range: NSRange
        public var mode: Mode
    }

    public var runs: [Run] = []
    /// Ranges whose lines fold away with their line breaks.
    public var folds: [NSRange] = []
    /// Blocks that draw whole, with ranges in the text.
    public var cards: [DrawnBlock] = []

    public init() {}

    /// The plan for a block that starts `base` units into the text. With no
    /// selection, every marker that can hide hides.
    public init(look: Look, base: Int, selection: NSRange?) {
        // Markers come outer first, and an outer marker that hides takes
        // the ones inside it along, so they're skipped.
        var hiddenUntil = -1
        for marker in look.markers {
            let range = marker.range.absolute(base)
            if range.location < hiddenUntil, range.end <= hiddenUntil { continue }
            if marker.shows(base: base, selection: selection) {
                switch marker.glyph {
                // A block or a formula being edited reads as its source,
                // not as muted syntax.
                case .block?, .formula?: continue
                default: runs.append(Run(range: range, mode: .syntax))
                }
                continue
            }
            hiddenUntil = max(hiddenUntil, range.end)
            switch marker.glyph {
            case .block(let block)?:
                runs.append(Run(range: range, mode: .hidden))
                cards.append(Self.absolute(block, base: base))
            case let glyph? where range.length > 0:
                runs.append(Run(range: range, mode: .glyph(glyph)))
            default:
                runs.append(Run(range: range, mode: .hidden))
            }
            if marker.fold { folds.append(range) }
        }
    }

    private static func absolute(_ block: DrawnBlock, base: Int) -> DrawnBlock {
        var block = block
        block.range = TextRange(block.range.absolute(base))
        block.caret = UInt32(base) + block.caret
        return block
    }
}
