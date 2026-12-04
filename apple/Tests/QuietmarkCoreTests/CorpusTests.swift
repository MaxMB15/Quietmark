// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
import QuietmarkCore
import QuietmarkCorpus
import XCTest

/// Runs every case in the corpus, the files under `corpus/` at the top of
/// the repository, through the Swift bindings and the model a view keeps,
/// with every offset in UTF-16 units, as the Android tests do.
/// `corpus/README.md` says how a case is written. Set `QUIETMARK_CASE` to
/// part of a case's name to run only the cases that match.
///
/// The bindings have no whole-text functions, so where the Rust test checks
/// a document against them, this one checks it against a document read
/// fresh from the same text and marks. A case whose prose has a `Pending:`
/// line naming `apple` is skipped, as is one with an `Only: views` line,
/// which needs what only a view keeps; the view's tests run those.
final class CorpusTests: XCTestCase {
    /// The text, its selection, and a model whose document follows both.
    private final class State {
        let text: NSMutableString
        var selection: NSRange
        let model: EditorModel

        init(text: String, selection: NSRange, options: Options) {
            self.text = NSMutableString(string: text)
            self.selection = selection
            model = EditorModel(text: text, options: options)
        }

        var string: String { text as String }
        var document: Document { model.document }

        /// A document read fresh from the text and the marks.
        func fresh(_ options: Options) -> Document {
            Document.withMarks(text: string, options: options, marks: model.marks)
        }
    }

    func testCorpus() throws {
        let (count, failures) = Corpus.runCases(skip: { $0.pending || $0.viewsOnly }) { item in
            try run(item)
        }
        XCTAssertGreaterThan(count, 0, "no corpus cases ran")
        XCTAssert(
            failures.isEmpty,
            "\(failures.count) of \(count) corpus cases failed\n\n" + failures.joined(separator: "\n\n")
        )
    }

    /// The model and the view run every case, so none waits on them.
    func testNoCaseIsPendingForApple() throws {
        var pending: [String] = []
        for file in Corpus.files() {
            for item in try Corpus.parse(String(contentsOf: file, encoding: .utf8)) where item.pending {
                pending.append("\(file.lastPathComponent): \(item.name)")
            }
        }
        XCTAssertEqual(pending, [])
    }

    func testACaseOnlyViewsRunIsMarkedAndAnotherOnlyIsAMistake() throws {
        let cases = try Corpus.parse("## a\n\nOnly: views\n\n```text\nx\n```\n\n## b\n\n```text\ny\n```\n")
        XCTAssertEqual(cases.map(\.name), ["a", "b"])
        XCTAssertEqual(cases.map(\.viewsOnly), [true, false])
        XCTAssertThrowsError(try Corpus.parse("## a\n\nOnly: web\n")) { error in
            XCTAssertEqual((error as? CorpusFailure)?.line, 3)
        }
    }

    func testMarksReadAndShowInCharacters() throws {
        let text = "👋 @main.rs"
        let marks = try Corpus.readMarks(text, "file 2..10 file\n")
        XCTAssertEqual(marks, [Mark(id: "file", range: TextRange(from: 3, to: 11), kind: "file")])
        XCTAssertEqual(Corpus.showMarks(text, marks), "file 2..10 file")
        XCTAssertThrowsError(try Corpus.readMarks(text, "file 2-10 file"))
    }

    func testAMarkKeyReadsItsIdKindAndText() throws {
        let mark = try XCTUnwrap(Corpus.readMarkKey("mark f file \" @a \""))
        XCTAssertEqual([mark.id, mark.kind, mark.text], ["f", "file", " @a "])
        XCTAssertNil(try Corpus.readMarkKey("type mark"))
        XCTAssertThrowsError(try Corpus.readMarkKey("mark f file"))
    }

    private func run(_ item: CorpusCase) throws {
        var options = noteOptions()
        var state: State?
        var checks = 0
        // Whether a step since the text has done anything, after which a
        // `marks` fence says what the marks are rather than setting them.
        var stepped = false
        for step in item.steps {
            do {
                switch step.kind {
                case "options":
                    options = try Corpus.readOptions(step.body)
                    state?.model.setOptions(options)
                case "text":
                    let (text, selection) = try Corpus.carets(step.body)
                    state = State(text: text, selection: selection, options: options)
                    stepped = false
                default:
                    guard let now = state else {
                        throw CorpusProblem("a `\(step.kind)` fence before the case's `text`")
                    }
                    try check(step, now, options, stepped: stepped, checks: &checks)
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

    /// One step after the case's text.
    private func check(_ step: CorpusStep, _ now: State, _ options: Options, stepped: Bool, checks: inout Int) throws {
        switch step.kind {
        case "marks" where stepped:
            checks += 1
            let got = Corpus.showMarks(now.string, now.model.marks)
            if got != step.body { throw CorpusProblem(Corpus.differs("marks", step.body, got)) }
        case "marks":
            // As a view's `marks` does: the marks go in, and a caret inside
            // one goes to its nearer edge.
            now.model.setMarks(try Corpus.readMarks(now.string, step.body))
            now.selection = now.model.snap(now.selection)
            try sameLook(now, now.fresh(options), "with its marks set")
        case "view":
            checks += 1
            let whole = now.fresh(options)
            let got = Corpus.textView(now.string, markers: whole.look().markers, selection: now.selection)
            if got != step.body { throw CorpusProblem(Corpus.differs("view", step.body, got)) }
            // Marks set on a document read without them draw the same.
            let set = Document(text: now.string, options: options)
            _ = set.setMarks(marks: now.model.marks)
            if set.look() != whole.look() {
                let shown = Corpus.textView(now.string, markers: set.look().markers, selection: now.selection)
                throw CorpusProblem(Corpus.differs("view with the marks set after", got, shown))
            }
            try sameLook(now, whole, "as edited")
        case "keys":
            for line in step.body.components(separatedBy: "\n") where !line.allSatisfy(\.isWhitespace) {
                try press(now, line)
                try sameLook(now, now.fresh(options), line)
            }
        case "expect":
            checks += 1
            let got = Corpus.withCarets(now.string, now.selection)
            if got != step.body { throw CorpusProblem(Corpus.differs("text", step.body, got)) }
        case "directives":
            checks += 1
            let got = Corpus.showDirectives(now.string, now.document.look())
            if got != step.body { throw CorpusProblem(Corpus.differs("directives", step.body, got)) }
        default:
            throw CorpusProblem("a fence it doesn't know: \(step.kind)")
        }
    }

    /// Checks that the state's document, and the per-block looks its model
    /// keeps, hold `whole`'s look, saying `how` they got there.
    private func sameLook(_ state: State, _ whole: Document, _ how: String) throws {
        let expected = whole.look()
        let got = state.document.look()
        if got != expected {
            let wanted = Corpus.textView(state.string, markers: expected.markers, selection: state.selection)
            let shown = Corpus.textView(state.string, markers: got.markers, selection: state.selection)
            var message = Corpus.differs("view of a document \(how)", wanted, shown)
            if wanted == shown { message += "  the views match, the looks don't:\n    whole: \(expected)\n    document: \(got)" }
            throw CorpusProblem(message)
        }
        // A view draws from the model's looks, block by block, each counted
        // from its block's start.
        let model = state.model
        let markers: [Marker] = model.blocks.indices.flatMap { (index: Int) -> [Marker] in
            let base = model.base(ofBlock: index)
            let line = Int(model.blocks[index].line)
            return model.look(ofBlock: index).markers.map { $0.absolute(base, line: line) }
        }
        if markers != expected.markers {
            throw CorpusProblem(
                Corpus.differs(
                    "view of the model's blocks \(how)",
                    Corpus.textView(state.string, markers: expected.markers, selection: state.selection),
                    Corpus.textView(state.string, markers: markers, selection: state.selection)
                ) + "  the markers differ:\n    whole: \(expected.markers)\n    blocks: \(markers)"
            )
        }
    }

    /// One line of a `keys` fence, pressed as a view presses it: the core's
    /// edit when it has one, applied change by change to the text and the
    /// model, or what a plain text view does with the key. An edit that
    /// reaches into a mark takes all of it.
    private func press(_ state: State, _ line: String) throws {
        var trimmed = line
        while trimmed.last?.isWhitespace == true { trimmed.removeLast() }
        if trimmed.hasPrefix("type ") {
            var typed = String(trimmed.dropFirst(5))
            if typed.count >= 2, typed.hasPrefix("\""), typed.hasSuffix("\"") { typed = String(typed.dropFirst().dropLast()) }
            for scalar in typed.unicodeScalars { replace(state, state.selection, String(scalar)) }
            try inStep(state)
            return
        }
        if let mark = try Corpus.readMarkKey(trimmed) {
            // As a view's `insertMark` does: the text goes over the
            // selection, widened over the marks it reaches into.
            let range = state.model.widen(state.selection)
            state.text.replaceCharacters(in: range, with: mark.text)
            state.model.insertMark(range, id: mark.id, kind: mark.kind, text: mark.text)
            state.selection = NSRange(location: range.location + (mark.text as NSString).length, length: 0)
            try inStep(state)
            return
        }
        let pressed: Key
        switch trimmed {
        case "Enter": pressed = .enter
        case "Tab": pressed = .tab
        case "Shift-Tab": pressed = .shiftTab
        case "Backspace": pressed = .backspace
        case "Delete": pressed = .delete
        case "Left": pressed = .left
        case "Right": pressed = .right
        case "Toggle":
            if let edit = state.document.toggleTask(at: UInt32(state.selection.location)) { try apply(state, edit) }
            try inStep(state)
            return
        default:
            throw CorpusProblem("a key it doesn't know: \(trimmed)")
        }
        if let edit = state.document.key(selection: TextRange(state.selection), key: pressed) {
            try apply(state, edit)
            try inStep(state)
            return
        }
        let selection = state.selection
        let text = state.text
        switch pressed {
        case .enter: replace(state, selection, "\n")
        case .tab: replace(state, selection, "\t")
        case .shiftTab: return
        case .backspace, .delete:
            var range = selection
            if range.length == 0 {
                let from = pressed == .backspace ? Corpus.before(text, range.location) : range.location
                let to = pressed == .backspace ? range.location : Corpus.after(text, range.location)
                range = NSRange(location: from, length: to - from)
            }
            if range.length == 0 { return }
            replace(state, range, "")
        case .left, .right:
            let left = pressed == .left
            let to = selection.length > 0
                ? (left ? selection.location : selection.end)
                : (left ? Corpus.before(text, selection.location) : Corpus.after(text, selection.end))
            state.selection = NSRange(location: to, length: 0)
        }
        try inStep(state)
    }

    /// Checks that the document's text kept up with the case's.
    private func inStep(_ state: State) throws {
        let held = state.document.text()
        if held != state.string { throw CorpusProblem(Corpus.differs("document text", state.string, held)) }
    }

    /// Replaces `range`, widened over each mark it reaches into, as a view
    /// does before it touches its own text, and puts the caret after.
    private func replace(_ state: State, _ range: NSRange, _ insert: String) {
        let range = state.model.widen(range)
        state.text.replaceCharacters(in: range, with: insert)
        state.model.replace(range, with: insert)
        state.selection = NSRange(location: range.location + (insert as NSString).length, length: 0)
    }

    /// Applies an edit, as a view does, after checking it's one a view
    /// could apply.
    private func apply(_ state: State, _ edit: Edit) throws {
        var at = 0
        for change in edit.changes {
            let range = change.range.nsRange
            guard range.location >= at, range.end <= state.text.length else {
                throw CorpusProblem("an edit with changes out of order or bounds: \(edit)")
            }
            guard !Corpus.splitsPair(state.text, range.location), !Corpus.splitsPair(state.text, range.end) else {
                throw CorpusProblem("an edit that splits a character: \(edit)")
            }
            at = range.end
        }
        for change in edit.changes.reversed() {
            state.text.replaceCharacters(in: change.range.nsRange, with: change.insert)
            state.model.replace(change.range.nsRange, with: change.insert)
        }
        let selection = edit.selectedRange
        guard selection.end <= state.text.length, !Corpus.splitsPair(state.text, selection.location),
              !Corpus.splitsPair(state.text, selection.end)
        else { throw CorpusProblem("an edit whose selection is off its text: \(edit)") }
        state.selection = selection
    }
}
