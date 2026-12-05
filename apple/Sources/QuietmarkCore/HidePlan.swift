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
    /// Blocks that draw whole, with ranges and lines in the text.
    public var cards: [DrawnBlock] = []

    public init() {}

    /// The plan for a block that starts `base` units into the text, on its
    /// line `line`. With no selection, every marker that can hide hides.
    public init(look: Look, base: Int, line: Int = 0, selection: NSRange?) {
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
                cards.append(block.absolute(base: base, line: line))
            case let glyph? where range.length > 0:
                runs.append(Run(range: range, mode: .glyph(glyph)))
            default:
                runs.append(Run(range: range, mode: .hidden))
            }
            if marker.fold { folds.append(range) }
        }
    }

}

public extension DrawnBlock {
    /// The block from a block's look, which counts from the block's start,
    /// counted from the text's: the block starts `base` units in, on line
    /// `line`.
    func absolute(base: Int, line: Int) -> DrawnBlock {
        var block = moved(by: base)
        block.firstLine += UInt32(line)
        block.lastLine += UInt32(line)
        return block
    }

    /// The block `delta` units further on, as text typed above it moves
    /// it. Its line numbers stay as they were.
    func moved(by delta: Int) -> DrawnBlock {
        guard delta != 0 else { return self }
        var block = self
        if case .directive(let name, let attributes, let directive) = block.kind {
            block.kind = .directive(name: name, attributes: attributes, directive: directive.moved(by: delta))
        }
        block.range = TextRange(block.range.absolute(delta))
        block.caret = UInt32(Int(block.caret) + delta)
        return block
    }
}

public extension Directive {
    /// The directive `delta` units further on, its label and body with it.
    func moved(by delta: Int) -> Directive {
        guard delta != 0 else { return self }
        var directive = self
        directive.range = TextRange(range.absolute(delta))
        if let label {
            directive.label = Labelled(text: label.text, range: TextRange(label.range.absolute(delta)))
        }
        directive.body = body.map { TextRange($0.absolute(delta)) }
        directive.caret = UInt32(Int(caret) + delta)
        return directive
    }
}
