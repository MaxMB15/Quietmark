// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
@testable import Quietmark
import QuietmarkCore
import QuietmarkCorpus
import UIKit
import XCTest

/// Runs the corpus, the files under `corpus/` at the top of the repository,
/// through the UIKit view, as the web view's runner does through the web
/// editor: the `Only: views` cases too, which need the view's own undo.
/// Each key goes in the way the system hands it to a text view, and the
/// view's text, selection and marks are what the case checks. A case whose
/// prose has a `Pending:` line naming `apple` is skipped. Set
/// `QUIETMARK_CASE` to part of a case's name to run only the cases that
/// match.
///
/// After each line of keys, the delegate must have heard of it as an app
/// would: nothing, or one change, then at most one selection change.
final class ViewCorpusTests: XCTestCase {
    func testCorpus() throws {
        let (count, failures) = Corpus.runCases(skip: { $0.pending }) { item in
            try run(item)
        }
        XCTAssertGreaterThan(count, 0, "no corpus cases ran")
        XCTAssert(
            failures.isEmpty,
            "\(failures.count) of \(count) corpus cases failed\n\n" + failures.joined(separator: "\n\n")
        )
    }

    private func run(_ item: CorpusCase) throws {
        var options = noteOptions()
        var view: TestTextView?
        var checks = 0
        // Whether a step since the text has done anything, after which a
        // `marks` fence says what the marks are rather than setting them.
        var stepped = false
        for step in item.steps {
            do {
                switch step.kind {
                case "options":
                    options = try Corpus.readOptions(step.body)
                    view?.options = options
                case "text":
                    let (text, selection) = try Corpus.carets(step.body)
                    view = TestTextView.make(text, options: options, selection: selection)
                    stepped = false
                default:
                    guard let now = view else {
                        throw CorpusProblem("a `\(step.kind)` fence before the case's `text`")
                    }
                    try check(step, now, stepped: stepped, checks: &checks)
                    stepped = true
                }
            } catch let problem as CorpusProblem {
                throw CorpusFailure(line: step.line, message: problem.message)
            }
        }
        if checks == 0 {
            throw CorpusFailure(line: item.steps.first?.line ?? 0, message: "a case with no `view` or `expect`")
        }
    }

    private func check(_ step: CorpusStep, _ view: TestTextView, stepped: Bool, checks: inout Int) throws {
        let text = view.textStorage.string
        switch step.kind {
        case "marks" where stepped:
            checks += 1
            let got = Corpus.showMarks(text, view.marks)
            if got != step.body { throw CorpusProblem(Corpus.differs("marks", step.body, got)) }
        case "marks":
            view.spy.events.removeAll()
            view.marks = try Corpus.readMarks(text, step.body)
            if !view.spy.events.isEmpty {
                throw CorpusProblem("setting the marks told the delegate \(view.spy.events)")
            }
        case "view":
            checks += 1
            let got = Corpus.textView(text, markers: view.drawnMarkers, selection: view.selectedRange)
            if got != step.body { throw CorpusProblem(Corpus.differs("view", step.body, got)) }
        case "keys":
            for line in step.body.components(separatedBy: "\n") where !line.allSatisfy(\.isWhitespace) {
                try press(view, line)
            }
        case "expect":
            checks += 1
            let got = Corpus.withCarets(text, view.selectedRange)
            if got != step.body { throw CorpusProblem(Corpus.differs("text", step.body, got)) }
        case "directives":
            checks += 1
            let got = Corpus.showDirectives(text, view.model.document.look())
            if got != step.body { throw CorpusProblem(Corpus.differs("directives", step.body, got)) }
        default:
            throw CorpusProblem("a fence it doesn't know: \(step.kind)")
        }
    }

    /// One line of a `keys` fence, pressed as the system presses it on the
    /// view, as one undo step.
    private func press(_ view: TestTextView, _ line: String) throws {
        var trimmed = line
        while trimmed.last?.isWhitespace == true { trimmed.removeLast() }
        switch trimmed {
        case "Undo":
            try event(view, trimmed) { view.undo.undo() }
        case "Redo":
            try event(view, trimmed) { view.undo.redo() }
        default:
            view.undo.beginUndoGrouping()
            defer { view.undo.endUndoGrouping() }
            try pressKey(view, trimmed)
        }
    }

    /// Does what one event does, and checks the delegate heard of it as an
    /// app would: one change, then at most one selection change, or a
    /// selection change alone, or nothing.
    private func event(_ view: TestTextView, _ what: String, _ body: () throws -> Void) throws {
        let text = view.textStorage.string
        let marks = view.marks
        let selection = view.selectedRange
        view.spy.events.removeAll()
        try body()
        // What waits on the main queue, as the end of an undo step does.
        let drained = XCTestExpectation(description: "the main queue")
        DispatchQueue.main.async { drained.fulfill() }
        if XCTWaiter().wait(for: [drained], timeout: 5) != .completed {
            throw CorpusProblem("after \(what) the main queue never came round")
        }
        let held = view.model.document.text()
        if held != view.textStorage.string {
            throw CorpusProblem("after \(what)\n" + Corpus.differs("document text", view.textStorage.string, held))
        }
        let events = view.spy.events
        let changed = view.textStorage.string != text || view.marks != marks
        let moved = view.selectedRange != selection
        let expected = (changed ? ["change"] : []) + (moved ? ["selection"] : [])
        if events != expected {
            throw CorpusProblem("after \(what) the delegate heard \(events), not \(expected)")
        }
    }

    private func pressKey(_ view: TestTextView, _ key: String) throws {
        if key.hasPrefix("type ") {
            var typed = String(key.dropFirst(5))
            if typed.count >= 2, typed.hasPrefix("\""), typed.hasSuffix("\"") { typed = String(typed.dropFirst().dropLast()) }
            for scalar in typed.unicodeScalars {
                try event(view, "typing \(scalar) of \(key)") { view.insertText(String(scalar)) }
            }
            return
        }
        if let mark = try Corpus.readMarkKey(key) {
            try event(view, key) { view.insertMark(id: mark.id, kind: mark.kind, text: mark.text) }
            return
        }
        try event(view, key) { try pressOne(view, key) }
    }

    private func pressOne(_ view: TestTextView, _ key: String) throws {
        let text = view.textStorage.string as NSString
        let selection = view.selectedRange
        switch key {
        case "Enter": view.insertText("\n")
        case "Tab": view.tabKey()
        case "Shift-Tab": view.shiftTabKey()
        case "Backspace": view.deleteBackward()
        case "Delete":
            // The system deletes the selection, or the character after the
            // caret, through the text input.
            var range = selection
            if range.length == 0 { range.length = Corpus.after(text, range.location) - range.location }
            if range.length > 0, let textRange = view.textRange(for: range) { view.replace(textRange, withText: "") }
        case "Left", "Right":
            // The system moves the caret a character, or to the selection's
            // end, and the view keeps it out of the marks.
            let left = key == "Left"
            let to = selection.length > 0
                ? (left ? selection.location : selection.end)
                : (left ? Corpus.before(text, selection.location) : Corpus.after(text, selection.end))
            view.selectedRange = NSRange(location: to, length: 0)
        case "Toggle":
            if let edit = view.model.document.toggleTask(at: UInt32(selection.location)) { view.apply(edit) }
        default:
            throw CorpusProblem("a key it doesn't know: \(key)")
        }
    }
}

/// What the delegate heard, in order.
final class EventSpy: QuietmarkTextViewDelegate {
    var events: [String] = []
    func quietmarkTextViewDidChange(_ textView: QuietmarkTextView) { events.append("change") }
    func quietmarkTextViewDidChangeSelection(_ textView: QuietmarkTextView) { events.append("selection") }
}

/// A view whose undo steps the test closes, as each event does in an app,
/// and a delegate that notes what it hears.
final class TestTextView: QuietmarkTextView {
    let spy = EventSpy()

    /// The text view's own undo manager, which it has without a window.
    var undo: UndoManager { undoManager! }

    /// A view the size of a phone with `text`, read on the main thread,
    /// and the selection, with nothing yet heard.
    static func make(_ text: String, options: Options = noteOptions(), selection: NSRange? = nil) -> TestTextView {
        let threshold = QuietmarkTextView.backgroundReadThreshold
        QuietmarkTextView.backgroundReadThreshold = .max
        defer { QuietmarkTextView.backgroundReadThreshold = threshold }
        let view = TestTextView(markdown: "", options: options)
        view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        view.setMarkdown(text)
        view.undo.groupsByEvent = false
        if let selection { view.selectedRange = selection }
        view.layoutIfNeeded()
        view.editorDelegate = view.spy
        return view
    }

    /// The markers the view draws from, the model's looks of each block,
    /// counted from the text's start.
    var drawnMarkers: [Marker] {
        model.blocks.indices.flatMap { (index: Int) -> [Marker] in
            let base = model.base(ofBlock: index)
            let line = Int(model.blocks[index].line)
            return model.look(ofBlock: index).markers.map { $0.absolute(base, line: line) }
        }
    }
}
#endif
