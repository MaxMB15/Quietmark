// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
@testable import ExpoSync
import Quietmark
import QuietmarkCore
import UIKit
import XCTest

/// An editor with a sync that notes what the app would hear, each event
/// as one line: its name and its payload as JSON.
@MainActor
private final class Rig: @preconcurrency QuietmarkTextViewDelegate {
    let editor = QuietmarkTextView(markdown: "", options: noteOptions())
    var heard: [String] = []
    private(set) var sync: TextSync!

    init() {
        editor.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        // The tests close each undo step, as each event does in an app.
        editor.undoManager!.groupsByEvent = false
        sync = TextSync(
            editor: editor,
            onChange: { [unowned self] in self.heard.append(Self.line("change", $0)) },
            onSelection: { [unowned self] in self.heard.append(Self.line("selection", $0)) }
        )
        editor.editorDelegate = self
    }

    var undo: UndoManager { editor.undoManager! }

    func quietmarkTextViewDidChange(_ textView: QuietmarkTextView) { sync.textChanged() }

    func quietmarkTextViewDidChangeSelection(_ textView: QuietmarkTextView) { sync.selectionChanged() }

    static func line(_ name: String, _ payload: [String: Any]) -> String {
        let data = try! JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        return name + " " + String(decoding: data, as: UTF8.self)
    }
}

/// What the app hears from an editor as its text and marks change, and
/// what the text and marks it gives do. The view sends these as events.
@MainActor
final class TextSyncTests: XCTestCase {
    private let mention = "Ask @main.rs now"
    private lazy var file = mark("f", 4, 12)
    private lazy var rig = Rig()
    private var editor: QuietmarkTextView { rig.editor }
    private var sync: TextSync { rig.sync }

    private func mark(_ id: String, _ from: Int, _ to: Int, _ kind: String = "file") -> Mark {
        Mark(id: id, range: TextRange(from: UInt32(from), to: UInt32(to)), kind: kind)
    }

    private func change(_ text: String, _ marks: [Mark], _ count: Int) -> String {
        Rig.line("change", ["text": text, "marks": marks.map(TextSync.payload), "eventCount": count])
    }

    private func selection(_ start: Int, _ end: Int? = nil) -> String {
        Rig.line("selection", ["start": start, "end": end ?? start])
    }

    /// Lets what waits on the main queue run.
    private func drain() {
        let drained = expectation(description: "the main queue")
        DispatchQueue.main.async { drained.fulfill() }
        wait(for: [drained], timeout: 5)
    }

    /// Starts the editor as the first batch of props would.
    private func start(_ text: String, _ marks: [Mark] = [], caret: Int? = nil) {
        sync.apply(nil, defaultText: text, defaultMarks: marks)
        if let caret { editor.selectedRange = NSRange(location: caret, length: 0) }
        drain()
        rig.heard.removeAll()
    }

    private func type(_ text: String) {
        rig.undo.beginUndoGrouping()
        editor.insertText(text)
        rig.undo.endUndoGrouping()
        drain()
    }

    private func undo() {
        rig.undo.undo()
        drain()
    }

    private func redo() {
        rig.undo.redo()
        drain()
    }

    func testAnEditTellsOfTheTextAndMarksThenTheSelection() {
        start(mention, [file], caret: 16)
        type("!")
        XCTAssertEqual(rig.heard, [change("\(mention)!", [file], 1), selection(17)])
    }

    func testTheFirstPropsStartWithTheDefaultsAndTellNothing() {
        sync.apply(nil, defaultText: mention, defaultMarks: [file])
        drain()
        XCTAssertEqual(editor.markdown, mention)
        XCTAssertEqual(editor.marks, [file])
        XCTAssertEqual(rig.heard, [])
    }

    func testMarksTheAppControlsJoinTheTextTheEditorKeeps() {
        sync.apply(AppValue(text: nil, marks: [file], eventCount: 0), defaultText: mention, defaultMarks: [])
        drain()
        XCTAssertEqual(editor.markdown, mention)
        XCTAssertEqual(editor.marks, [file])
        XCTAssertEqual(rig.heard, [])
    }

    func testMarksFromPropsReplaceTheEditorsAndTellNothing() {
        start(mention, caret: 6)
        sync.apply(AppValue(text: mention, marks: [file], eventCount: 0), defaultText: nil, defaultMarks: [])
        drain()
        XCTAssertEqual(editor.marks, [file])
        // The caret left the mark for its nearer edge, unheard.
        XCTAssertEqual(editor.selectedRange, NSRange(location: 4, length: 0))
        sync.apply(AppValue(text: nil, marks: [], eventCount: 0), defaultText: nil, defaultMarks: [])
        drain()
        XCTAssertEqual(editor.marks, [])
        XCTAssertEqual(rig.heard, [])
    }

    func testMarksInAnyOrderReadAsTheEditorHoldsThem() {
        let word = mark("w", 0, 3, "word")
        sync.apply(AppValue(text: mention, marks: [file, word], eventCount: 0), defaultText: nil, defaultMarks: [])
        drain()
        XCTAssertEqual(editor.marks, [word, file])
        sync.setMarks([file])
        sync.setMarks([file, word])
        drain()
        XCTAssertEqual(editor.marks, [word, file])
        XCTAssertEqual(rig.heard.filter { $0.hasPrefix("change") }, [])
    }

    func testMarksOlderThanTheLatestChangeAreDropped() {
        start(mention, [file], caret: 16)
        type("!")
        rig.heard.removeAll()
        // The app hadn't heard of the typing when it sent these.
        sync.apply(AppValue(text: nil, marks: [], eventCount: 0), defaultText: nil, defaultMarks: [])
        drain()
        XCTAssertEqual(editor.marks, [file])
        sync.apply(AppValue(text: nil, marks: [], eventCount: 1), defaultText: nil, defaultMarks: [])
        drain()
        XCTAssertEqual(editor.marks, [])
        XCTAssertEqual(rig.heard, [])
    }

    func testAValueWithMarksSetsBothAndTellsOnlyOfTheSelection() {
        start("one", caret: 3)
        sync.apply(AppValue(text: mention, marks: [file], eventCount: 0), defaultText: nil, defaultMarks: [])
        drain()
        XCTAssertEqual(editor.markdown, mention)
        XCTAssertEqual(editor.marks, [file])
        XCTAssertEqual(rig.heard.filter { $0.hasPrefix("change") }, [])
    }

    func testAValueAloneTakesTheMarks() {
        start(mention, [file])
        sync.apply(AppValue(text: "Ask @main.rs", marks: nil, eventCount: 0), defaultText: nil, defaultMarks: [])
        drain()
        XCTAssertEqual(editor.marks, [])
    }

    func testSettingMarksThroughTheRefTellsNothing() {
        start(mention, caret: 16)
        sync.setMarks([file])
        drain()
        XCTAssertEqual(editor.marks, [file])
        XCTAssertEqual(rig.heard, [])
    }

    func testSettingTheTextTakesTheMarksAndTellsOfIt() {
        start(mention, [file], caret: 16)
        sync.setText("plain")
        drain()
        XCTAssertEqual(rig.heard.first, change("plain", [], 1))
    }

    func testInsertingAMarkTellsOfTheChangeThenTheSelectionAndUndoesWhole() {
        start("Ask  now", caret: 4)
        sync.insertMark(id: "f", kind: "file", text: "@main.rs")
        drain()
        XCTAssertEqual(rig.heard, [change(mention, [file], 1), selection(12)])

        rig.heard.removeAll()
        undo()
        XCTAssertEqual(rig.heard, [change("Ask  now", [], 2), selection(4)])

        rig.heard.removeAll()
        redo()
        XCTAssertEqual(rig.heard, [change(mention, [file], 3), selection(12)])
    }

    func testUndoingTypingAfterAMarkLeavesTheMark() {
        start("Ask  now", caret: 4)
        sync.insertMark(id: "f", kind: "file", text: "@main.rs")
        drain()
        type("x")
        rig.heard.removeAll()
        undo()
        XCTAssertEqual(rig.heard, [change(mention, [file], 3), selection(12)])
    }
}
#endif
