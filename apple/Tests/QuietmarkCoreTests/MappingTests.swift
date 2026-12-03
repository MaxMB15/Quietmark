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
