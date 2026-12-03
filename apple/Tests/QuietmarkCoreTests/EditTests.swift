// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
import QuietmarkCore
import XCTest

/// A key's edit or a task toggle, applied as a view applies it: change by
/// change to its own string, each mirrored into the model. The string, the
/// model and the core's own result have to stay the same, byte for byte.
final class EditTests: XCTestCase {
    private struct Mirror {
        let text: NSMutableString
        let model: EditorModel

        init(_ string: String) {
            text = NSMutableString(string: string)
            model = EditorModel(text: string, options: noteOptions())
        }

        func apply(_ edit: Edit) {
            for change in edit.changes.reversed() {
                text.replaceCharacters(in: change.range.nsRange, with: change.insert)
                model.replace(change.range.nsRange, with: change.insert)
            }
        }

        /// Applies the edit and checks it against the core applying it to
        /// a copy of the text before.
        func check(_ edit: Edit, file: StaticString = #filePath, line: UInt = #line) {
            let reference = Document(text: text as String, options: noteOptions())
            _ = reference.apply(edit: edit)
            apply(edit)
            XCTAssertEqual(text as String, reference.text(), file: file, line: line)
            XCTAssertEqual(model.document.text(), text as String, file: file, line: line)
            XCTAssertEqual(model.document.text().utf8.count, (text as String).utf8.count, file: file, line: line)
            XCTAssertLessThanOrEqual(edit.selectedRange.end, text.length, file: file, line: line)
        }

        func key(_ key: Key, at caret: Int) -> Edit? {
            model.document.key(selection: TextRange(caret: caret), key: key)
        }
    }

    func testEnterContinuesAList() throws {
        let mirror = Mirror("- 😀 one")
        let edit = try XCTUnwrap(mirror.key(.enter, at: mirror.text.length))
        mirror.check(edit)
        XCTAssertEqual(mirror.text as String, "- 😀 one\n- ")
        XCTAssertEqual(edit.selectedRange, NSRange(location: mirror.text.length, length: 0))
    }

    func testEnterOnAnEmptyItemEndsTheList() throws {
        let mirror = Mirror("- one\n- ")
        let edit = try XCTUnwrap(mirror.key(.enter, at: mirror.text.length))
        mirror.check(edit)
        XCTAssertFalse((mirror.text as String).hasSuffix("- "))
    }

    func testTabAndShiftTabRoundTrip() throws {
        let start = "- one\n- twé"
        let mirror = Mirror(start)
        let tab = try XCTUnwrap(mirror.key(.tab, at: mirror.text.length))
        mirror.check(tab)
        XCTAssertNotEqual(mirror.text as String, start)
        let back = try XCTUnwrap(mirror.key(.shiftTab, at: mirror.text.length))
        mirror.check(back)
        XCTAssertEqual(mirror.text as String, start)
    }

    func testBackspaceAfterABulletKeepsTheTextExact() {
        let mirror = Mirror("- é\n- ")
        if let edit = mirror.key(.backspace, at: mirror.text.length) {
            mirror.check(edit)
        }
        XCTAssertEqual(mirror.model.document.text(), mirror.text as String)
    }

    func testKeysOutsideListsLeaveTheViewToIt() {
        let mirror = Mirror("plain 😀 text")
        XCTAssertNil(mirror.key(.tab, at: 5))
        XCTAssertNil(mirror.key(.shiftTab, at: 5))
    }

    func testToggleTaskTicksAndClears() throws {
        let mirror = Mirror("# Tasks\n\n- [ ] 😀 buy\n- [x] sell")
        let tick = try XCTUnwrap(mirror.model.document.toggleTask(at: 12))
        mirror.check(tick)
        XCTAssertEqual(mirror.text as String, "# Tasks\n\n- [x] 😀 buy\n- [x] sell")
        let clear = try XCTUnwrap(mirror.model.document.toggleTask(at: UInt32(mirror.text.length - 1)))
        mirror.check(clear)
        XCTAssertEqual(mirror.text as String, "# Tasks\n\n- [x] 😀 buy\n- [ ] sell")
        XCTAssertNil(mirror.model.document.toggleTask(at: 2))
    }

    func testEditApplyMatchesTheMirror() throws {
        let mirror = Mirror("1. one\n2. two")
        let edit = try XCTUnwrap(mirror.key(.enter, at: 6))
        let copy = NSMutableString(string: mirror.text)
        edit.apply(to: copy)
        mirror.check(edit)
        XCTAssertEqual(copy, mirror.text)
    }
}
