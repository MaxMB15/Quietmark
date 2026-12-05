// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
import QuietmarkCore
import XCTest

/// The model's marks: what setting them redraws, and an inserted mark's
/// text and range.
final class MarksTests: XCTestCase {
    private func mark(_ id: String, _ from: Int, _ to: Int, _ kind: String = "file") -> Mark {
        Mark(id: id, range: TextRange(from: UInt32(from), to: UInt32(to)), kind: kind)
    }

    func testAModelStartsWithItsMarks() {
        let model = EditorModel(text: "Ask @a.rs now", options: noteOptions(), marks: [mark("a", 4, 9)])
        XCTAssertEqual(model.marks, [mark("a", 4, 9)])
    }

    func testSettingMarksRedrawsTheBlocksTheyComeOrGoOn() {
        let text = "one\n\n**two** x\n\nthree"
        let model = EditorModel(text: text, options: noteOptions())
        // Read every look first, so a stale one would stay.
        for index in model.blocks.indices { _ = model.look(ofBlock: index) }
        let dirty = model.setMarks([mark("s", 7, 9, "star")])
        XCTAssertTrue(dirty.contains { $0.location <= 5 && $0.end >= 14 }, "\(dirty)")
        let whole = Document.withMarks(text: text, options: noteOptions(), marks: model.marks)
        let markers = model.blocks.indices.flatMap { (index: Int) -> [Marker] in
            let base = model.base(ofBlock: index)
            return model.look(ofBlock: index).markers.map { (marker: Marker) -> Marker in
                var moved = marker
                moved.range = TextRange(marker.range.absolute(base))
                moved.reveal = marker.reveal.map { TextRange($0.absolute(base)) }
                return moved
            }
        }
        XCTAssertEqual(markers, whole.look().markers)
    }

    func testInsertingAMarkTakesTheMarksTheRangeReachesInto() {
        let text = NSMutableString(string: "Ask @a.rs now")
        let model = EditorModel(text: text as String, options: noteOptions(), marks: [mark("a", 4, 9)])
        let range = model.widen(NSRange(location: 6, length: 0))
        XCTAssertEqual(range, NSRange(location: 4, length: 5))
        text.replaceCharacters(in: range, with: "@b.rs")
        model.insertMark(range, id: "b", kind: "file", text: "@b.rs")
        XCTAssertEqual(model.document.text(), text as String)
        XCTAssertEqual(model.marks, [mark("b", 4, 9)])
    }

    func testTheMarksFollowEachEdit() {
        let model = EditorModel(text: "Ask @a.rs now", options: noteOptions(), marks: [mark("a", 4, 9)])
        model.replace(NSRange(location: 0, length: 0), with: "So ")
        XCTAssertEqual(model.marks, [mark("a", 7, 12)])
        model.replace(model.widen(NSRange(location: 8, length: 1)), with: "")
        XCTAssertEqual(model.marks, [])
        model.insertMark(NSRange(location: 7, length: 0), id: "b", kind: "file", text: "@b")
        XCTAssertEqual(model.marks, [mark("b", 7, 9)])
        model.setText("plain")
        XCTAssertEqual(model.marks, [])
    }

    func testWithoutMarksSnapAndWidenChangeNothing() {
        let model = EditorModel(text: "Ask @a.rs now", options: noteOptions())
        XCTAssertEqual(model.snap(NSRange(location: 5, length: 2)), NSRange(location: 5, length: 2))
        XCTAssertEqual(model.widen(NSRange(location: 5, length: 0)), NSRange(location: 5, length: 0))
    }

    func testACaretInsideAMarkSnapsToItsNearerEdge() {
        let model = EditorModel(text: "Ask @main.rs now", options: noteOptions(), marks: [mark("a", 4, 12)])
        XCTAssertEqual(model.snap(NSRange(location: 5, length: 0)), NSRange(location: 4, length: 0))
        XCTAssertEqual(model.snap(NSRange(location: 10, length: 0)), NSRange(location: 12, length: 0))
        XCTAssertEqual(model.snap(NSRange(location: 2, length: 0)), NSRange(location: 2, length: 0))
    }
}
