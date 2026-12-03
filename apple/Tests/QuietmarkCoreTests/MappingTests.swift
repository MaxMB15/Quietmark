// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
import QuietmarkCore
import XCTest

/// Offsets reach Swift in UTF-16 code units, which is what NSString and
/// UIKit count, so they index the text without converting.
final class MappingTests: XCTestCase {
    func testMarkersCountInUTF16() {
        // The emoji is two units and the é one, but four and two bytes.
        let text = "😀 **bé**"
        let model = EditorModel(text: text, options: noteOptions())
        XCTAssertEqual(model.length, (text as NSString).length)
        let markers = (0..<model.blocks.count).flatMap { index in
            model.look(ofBlock: index).markers.map { $0.range.absolute(model.base(ofBlock: index)) }
        }
        let string = text as NSString
        XCTAssertEqual(markers.map { string.substring(with: $0) }, ["**", "**"])
        XCTAssertEqual(markers.map(\.location), [3, 7])
    }

    func testBlocksStartWhereTheirLinesDo() {
        let text = "# 😀 One\n\nSecond paragraph\n\n- é\n- two"
        let model = EditorModel(text: text, options: noteOptions())
        let string = text as NSString
        for block in model.blocks {
            let range = block.range.nsRange
            XCTAssertLessThanOrEqual(range.end, string.length)
            if range.location > 0 {
                XCTAssertEqual(string.character(at: range.location - 1), 0x0A, "a block starts a line")
            }
        }
    }

    func testReplaceMirrorsTheView() {
        let text = NSMutableString(string: "😀 a")
        let model = EditorModel(text: text as String, options: noteOptions())
        let range = NSRange(location: 3, length: 1)
        text.replaceCharacters(in: range, with: "**é**")
        let dirty = model.replace(range, with: "**é**")
        XCTAssertEqual(model.document.text(), text as String)
        XCTAssertEqual(model.length, text.length)
        XCTAssertFalse(dirty.isEmpty)
        XCTAssertTrue(dirty.contains { $0.location <= 3 && $0.end >= 8 })
    }

    func testBlocksFollowEditsAsAFreshReadGivesThem() {
        // Edits that add, join and split blocks, with wide characters on
        // both sides, checked each time against the document's own list.
        let text = NSMutableString(string: "é 😀\n\n- [ ] ü **b**\n\n> 😀 x\n\n```\ncode\n```\n\nplain [a]\n\n[a]: https://example.com")
        let model = EditorModel(text: text as String, options: noteOptions())
        let inserts = ["x", "é", "😀\n", "\n\n", "", "**ü**", "```\n", "> "]
        var seed: UInt32 = 11
        for round in 0..<300 {
            seed = seed &* 1_103_515_245 &+ 12_345
            var from = Int(seed >> 8) % (text.length + 1)
            var to = min(from + Int(seed >> 20) % 5, text.length)
            // A view never splits a surrogate pair.
            if from > 0, from < text.length, UTF16.isTrailSurrogate(text.character(at: from)) { from -= 1 }
            if to > 0, to < text.length, UTF16.isTrailSurrogate(text.character(at: to)) { to -= 1 }
            let range = NSRange(location: from, length: to - from)
            let insert = inserts[round % inserts.count]
            text.replaceCharacters(in: range, with: insert)
            model.replace(range, with: insert)
            XCTAssertEqual(model.document.text(), text as String, "round \(round)")
            XCTAssertEqual(model.length, text.length, "round \(round)")
            XCTAssertEqual(model.blocks, model.document.blocks(), "round \(round)")
            let fresh = EditorModel(text: text as String, options: noteOptions())
            for index in model.blocks.indices {
                XCTAssertEqual(model.look(ofBlock: index), fresh.look(ofBlock: index), "round \(round) block \(index)")
            }
        }
    }

    func testFocusFlipsOnlyTheMarkersAtTheCaret() {
        let text = "**a** and **b**\n\n*c* and *d*"
        let model = EditorModel(text: text, options: noteOptions())
        let caret = NSRange(location: 2, length: 0)
        let flips = model.flips(from: nil, to: caret)
        XCTAssertEqual(flips.map(\.range), [NSRange(location: 0, length: 2), NSRange(location: 3, length: 2)])
        XCTAssertEqual(model.flips(from: caret, to: nil).map(\.range), flips.map(\.range))
        XCTAssertTrue(model.flips(from: nil, to: NSRange(location: 8, length: 0)).isEmpty)
    }

    func testARangeOffTheTextChangesNothing() {
        let model = EditorModel(text: "😀", options: noteOptions())
        model.replace(NSRange(location: 2, length: 1), with: "x")
        XCTAssertEqual(model.document.text(), "😀")
    }

    func testTextRangeConversions() {
        let range = TextRange(NSRange(location: 4, length: 3))
        XCTAssertEqual(range.from, 4)
        XCTAssertEqual(range.to, 7)
        XCTAssertEqual(range.absolute(10), NSRange(location: 14, length: 3))
        XCTAssertTrue(NSRange(location: 4, length: 3).touches(NSRange(location: 7, length: 0)))
        XCTAssertFalse(NSRange(location: 4, length: 3).touches(NSRange(location: 8, length: 0)))
        XCTAssertEqual(NSRange(location: 2, length: 10).clamped(to: 5), NSRange(location: 2, length: 3))
    }
}
