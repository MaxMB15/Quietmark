// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
import QuietmarkCore
import XCTest

/// Runs every case in the corpus, the files under `corpus/` at the top of
/// the repository, through the Swift bindings and the model a view keeps,
/// with every offset in UTF-16 units, as the Android tests do.
/// `corpus/README.md` says how a case is written. Set `QUIETMARK_CASE` to
/// part of a case's name to run only the cases that match.
///
/// The bindings have no whole-text functions, so where the Rust test checks
/// a document against them, this one checks it against a document read
/// fresh from the same text. A case whose prose has a `Pending:` line
/// naming `apple` is skipped, as is one with an `Only: views` line, which
/// needs what only a view keeps. The model holds no marks yet, so every
/// case with marks is skipped too.
final class CorpusTests: XCTestCase {
    private struct Failure: Error {
        let line: Int
        let message: String
    }

    private struct Step {
        let kind: String
        let body: String
        let line: Int
    }

    private struct Case {
        let name: String
        var steps: [Step] = []
        var pending = false
        var viewsOnly = false
    }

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
    }

    private static let kinds: Set = ["options", "text", "view", "keys", "expect", "marks", "directives"]
    private static let views: Set = ["web", "apple", "android"]
    private static let forms: [String: Form] = ["container": .container, "leaf": .leaf, "text": .text]

    func testCorpus() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("corpus")
        let files = (FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)?.allObjects ?? [])
            .compactMap { $0 as? URL }
            .filter { $0.pathExtension == "md" && $0.lastPathComponent != "README.md" }
            .sorted { $0.path < $1.path }
        XCTAssertFalse(files.isEmpty, "no corpus files under \(root.path)")
        let only = ProcessInfo.processInfo.environment["QUIETMARK_CASE"]
        var count = 0
        var failures: [String] = []
        for file in files {
            // Each case file is one folder down.
            let shown = file.pathComponents.suffix(2).joined(separator: "/")
            let cases: [Case]
            do {
                cases = try parse(String(contentsOf: file, encoding: .utf8))
            } catch let failure as Failure {
                failures.append("corpus/\(shown):\(failure.line): \(failure.message)")
                continue
            }
            for item in cases {
                if let only, !item.name.contains(only) { continue }
                if item.pending || item.viewsOnly { continue }
                count += 1
                do {
                    try run(item)
                } catch let failure as Failure {
                    failures.append("corpus/\(shown):\(failure.line) \"\(item.name)\"\n\(failure.message)")
                }
            }
        }
        XCTAssertGreaterThan(count, 0, "no corpus cases ran")
        XCTAssert(
            failures.isEmpty,
            "\(failures.count) of \(count) corpus cases failed\n\n" + failures.joined(separator: "\n\n")
        )
    }

    func testACaseOnlyViewsRunIsMarkedAndAnotherOnlyIsAMistake() throws {
        let cases = try parse("## a\n\nOnly: views\n\n```text\nx\n```\n\n## b\n\n```text\ny\n```\n")
        XCTAssertEqual(cases.map(\.name), ["a", "b"])
        XCTAssertEqual(cases.map(\.viewsOnly), [true, false])
        XCTAssertThrowsError(try parse("## a\n\nOnly: web\n")) { error in
            XCTAssertEqual((error as? Failure)?.line, 3)
        }
    }

    /// Each `## name` starts a case, and the fences after it that name one
    /// of the kinds are its steps. An `Only:` line other than `Only: views`
    /// is a mistake. Any other fence, and all prose but a `Pending:` or
    /// `Only:` line, is left alone.
    private func parse(_ source: String) throws -> [Case] {
        var cases: [Case] = []
        let lines = source.components(separatedBy: "\n")
        var index = 0
        while index < lines.count {
            let line = lines[index]
            let opened = index
            index += 1
            if line.hasPrefix("## ") {
                cases.append(Case(name: line.dropFirst(3).trimmingCharacters(in: .whitespaces)))
                continue
            }
            if line.hasPrefix("Pending:") {
                let named = line.dropFirst(8).split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
                if let unknown = named.first(where: { !Self.views.contains($0) }) {
                    throw Failure(line: opened + 1, message: "a view it doesn't know: \(unknown)")
                }
                if !cases.isEmpty, named.contains("apple") { cases[cases.count - 1].pending = true }
                continue
            }
            if line.hasPrefix("Only:") {
                let only = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                if only != "views" {
                    throw Failure(line: opened + 1, message: "an `Only:` it doesn't know: \(only)")
                }
                if !cases.isEmpty { cases[cases.count - 1].viewsOnly = true }
                continue
            }
            let ticks = line.prefix(while: { $0 == "`" }).count
            if ticks < 3 { continue }
            let kind = line.dropFirst(ticks).trimmingCharacters(in: .whitespaces)
            var body: [String] = []
            var closed = false
            while index < lines.count {
                let inner = lines[index]
                index += 1
                let innerTicks = inner.prefix(while: { $0 == "`" }).count
                if innerTicks >= ticks, inner.dropFirst(innerTicks).allSatisfy(\.isWhitespace) {
                    closed = true
                    break
                }
                body.append(inner)
            }
            if !closed { throw Failure(line: opened + 1, message: "a fence never closes") }
            if !Self.kinds.contains(kind) { continue }
            guard !cases.isEmpty else {
                throw Failure(line: opened + 1, message: "a `\(kind)` fence before any `## ` case")
            }
            cases[cases.count - 1].steps.append(Step(kind: kind, body: body.joined(separator: "\n"), line: opened + 1))
        }
        return cases
    }

    private func run(_ item: Case) throws {
        var options = noteOptions()
        var state: State?
        var checks = 0
        for step in item.steps {
            do {
                switch step.kind {
                case "options":
                    options = try readOptions(step.body)
                    state?.model.setOptions(options)
                case "text":
                    let (text, selection) = try carets(step.body)
                    state = State(text: text, selection: selection, options: options)
                default:
                    guard let now = state else { throw Problem("a `\(step.kind)` fence before the case's `text`") }
                    switch step.kind {
                    case "view":
                        checks += 1
                        let whole = Document(text: now.string, options: options)
                        let got = textView(now.string, markers: whole.look().markers, selection: now.selection)
                        if got != step.body { throw Problem(differs("view", step.body, got)) }
                        try sameLook(now, whole, "as edited")
                    case "keys":
                        for line in step.body.components(separatedBy: "\n") where !line.allSatisfy(\.isWhitespace) {
                            try press(now, line)
                            try sameLook(now, Document(text: now.string, options: options), line)
                        }
                    case "expect":
                        checks += 1
                        let got = withCarets(now.string, now.selection)
                        if got != step.body { throw Problem(differs("text", step.body, got)) }
                    case "directives":
                        checks += 1
                        let got = showDirectives(now.string, now.document.look())
                        if got != step.body { throw Problem(differs("directives", step.body, got)) }
                    default:
                        throw Problem("the model holds no marks yet; mark the case pending for apple")
                    }
                }
            } catch let problem as Problem {
                throw Failure(line: step.line, message: problem.message)
            }
        }
        if checks == 0 { throw Failure(line: item.steps.first?.line ?? 0, message: "a case with no `view` or `expect`") }
    }

    /// Checks that the state's document, and the per-block looks its model
    /// keeps, hold `whole`'s look, saying `how` they got there.
    private func sameLook(_ state: State, _ whole: Document, _ how: String) throws {
        let expected = whole.look()
        let got = state.document.look()
        if got != expected {
            let wanted = textView(state.string, markers: expected.markers, selection: state.selection)
            let shown = textView(state.string, markers: got.markers, selection: state.selection)
            var message = differs("view of a document \(how)", wanted, shown)
            if wanted == shown { message += "  the views match, the looks don't:\n    whole: \(expected)\n    document: \(got)" }
            throw Problem(message)
        }
        // A view draws from the model's looks, block by block, each counted
        // from its block's start.
        let model = state.model
        let markers = model.blocks.indices.flatMap { index in
            let base = model.base(ofBlock: index)
            let line = Int(model.blocks[index].line)
            return model.look(ofBlock: index).markers.map { $0.absolute(base, line: line) }
        }
        if markers != expected.markers {
            throw Problem(
                differs(
                    "view of the model's blocks \(how)",
                    textView(state.string, markers: expected.markers, selection: state.selection),
                    textView(state.string, markers: markers, selection: state.selection)
                ) + "  the markers differ:\n    whole: \(expected.markers)\n    blocks: \(markers)"
            )
        }
    }

    /// One line of a `keys` fence, pressed as a view presses it: the core's
    /// edit when it has one, applied change by change to the text and the
    /// model, or what a plain text view does with the key.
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
            if trimmed.hasPrefix("mark ") {
                throw Problem("the model can't insert a mark yet; mark the case pending for apple")
            }
            throw Problem("a key it doesn't know: \(trimmed)")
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
                range = pressed == .backspace
                    ? NSRange(location: before(text, range.location), length: range.location - before(text, range.location))
                    : NSRange(location: range.location, length: after(text, range.location) - range.location)
            }
            if range.length == 0 { return }
            replace(state, range, "")
        case .left, .right:
            let left = pressed == .left
            let to = selection.length > 0
                ? (left ? selection.location : selection.end)
                : (left ? before(text, selection.location) : after(text, selection.end))
            state.selection = NSRange(location: to, length: 0)
        }
        try inStep(state)
    }

    /// Checks that the document's text kept up with the case's.
    private func inStep(_ state: State) throws {
        let held = state.document.text()
        if held != state.string { throw Problem(differs("document text", state.string, held)) }
    }

    private func replace(_ state: State, _ range: NSRange, _ insert: String) {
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
                throw Problem("an edit with changes out of order or bounds: \(edit)")
            }
            guard !splitsPair(state.text, range.location), !splitsPair(state.text, range.end) else {
                throw Problem("an edit that splits a character: \(edit)")
            }
            at = range.end
        }
        for change in edit.changes.reversed() {
            state.text.replaceCharacters(in: change.range.nsRange, with: change.insert)
            state.model.replace(change.range.nsRange, with: change.insert)
        }
        let selection = edit.selectedRange
        guard selection.end <= state.text.length, !splitsPair(state.text, selection.location),
              !splitsPair(state.text, selection.end)
        else { throw Problem("an edit whose selection is off its text: \(edit)") }
        state.selection = selection
    }

    private func readOptions(_ body: String) throws -> Options {
        var options = noteOptions()
        for raw in body.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            let parts = line.split(separator: " ", maxSplits: 1)
            let word = String(parts[0])
            let rest = parts.count > 1 ? parts[1].trimmingCharacters(in: .whitespaces) : ""
            let on: Bool? = rest == "on" ? true : rest == "off" ? false : nil
            switch (word, on) {
            case ("note", _): options = noteOptions()
            case ("message", _): options = messageOptions()
            case ("no-blocks", _): options.blocks = []
            case ("fence", _) where !rest.isEmpty: options.blocks.append(.fence(info: rest))
            case ("directive", _) where !rest.isEmpty:
                let words = rest.split(whereSeparator: \.isWhitespace).map(String.init)
                let forms = try words.dropFirst().map { word in
                    guard let form = Self.forms[word] else { throw Problem("a directive form it doesn't know: \(word)") }
                    return form
                }
                if forms.isEmpty {
                    options.blocks.append(.directive(name: words[0]))
                } else {
                    options.directives.append(DirectiveRule(name: words[0], forms: forms))
                }
            case ("fold_lines", let on?): options.foldLines = on
            case ("bullets", let on?): options.bullets = on
            case ("tasks", let on?): options.tasks = on
            case ("math", let on?): options.math = on
            case ("images", let on?): options.images = on
            case ("html", let on?): options.html = on
            case ("max_block", _) where UInt64(rest) != nil: options.maxBlock = UInt64(rest) ?? 0
            default: throw Problem("an option it doesn't know: \(line)")
            }
        }
        return options
    }
}

private let caret: Character = "‸"

/// Text with one `‸` for the caret, or two around a selection.
private func carets(_ marked: String) throws -> (String, NSRange) {
    var text = ""
    var at: [Int] = []
    var units = 0
    for character in marked {
        if character == caret {
            at.append(units)
        } else {
            text.append(character)
            units += character.utf16.count
        }
    }
    switch at.count {
    case 1: return (text, NSRange(location: at[0], length: 0))
    case 2: return (text, NSRange(location: at[0], length: at[1] - at[0]))
    case 0: throw Problem("the text needs a ‸ for the caret")
    default: throw Problem("more than two ‸ in the text")
    }
}

/// What went wrong in a step, which the step gives its line.
private struct Problem: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

private func withCarets(_ text: String, _ selection: NSRange) -> String {
    let string = text as NSString
    var out = string.substring(to: selection.location) + String(caret)
    if selection.length > 0 { out += string.substring(with: selection) + String(caret) }
    return out + string.substring(from: selection.end)
}

private func differs(_ what: String, _ expected: String, _ got: String) -> String {
    var out = "  expected \(what):\n"
    for line in expected.components(separatedBy: "\n") { out += "    \(line)\n" }
    out += "  got:\n"
    for line in got.components(separatedBy: "\n") { out += "    \(line)\n" }
    return out
}

// A surrogate pair is one character, two units.
private func splitsPair(_ text: NSString, _ at: Int) -> Bool {
    at > 0 && at < text.length && UTF16.isTrailSurrogate(text.character(at: at))
        && UTF16.isLeadSurrogate(text.character(at: at - 1))
}

private func before(_ text: NSString, _ at: Int) -> Int {
    at >= 2 && splitsPair(text, at - 1) ? at - 2 : max(at - 1, 0)
}

private func after(_ text: NSString, _ at: Int) -> Int {
    at + 1 < text.length && splitsPair(text, at + 1) ? at + 2 : min(at + 1, text.length)
}

/// The text as a view shows it, in plain text, as the core's own `view`
/// prints it: each hidden marker gives way to its glyph, a folded line
/// goes, and `‸` marks the selection's ends. `markers` count from the start
/// of the text.
private func textView(_ string: String, markers: [Marker], selection: NSRange) -> String {
    let text = Array(string.utf16)
    // Typed in steps: as one chain, older Swift compilers give up on it.
    let hiddenMarkers: [Marker] = markers.filter { marker in
        !marker.shows(base: 0, selection: selection) && marker.range.length > 0
    }
    var hidden: [(range: NSRange, glyph: String)] = hiddenMarkers.map { marker -> (range: NSRange, glyph: String) in
        let range: NSRange = marker.fold ? withLineBreak(text, marker.range.nsRange) : marker.range.nsRange
        let glyph: String = marker.glyph.map(glyphText) ?? ""
        return (range: range, glyph: glyph)
    }
    hidden.sort { a, b in
        if a.range.location != b.range.location { return a.range.location < b.range.location }
        return a.range.end > b.range.end
    }
    var carets = selection.length == 0 ? [selection.location] : [selection.location, selection.end]
    let mark = Array(String(caret).utf16)
    var out: [UInt16] = []
    func push(_ from: Int, _ to: Int) {
        var at = from
        while let first = carets.first, first < to {
            carets.removeFirst()
            let caret = max(first, at)
            out += text[at..<caret] + mark
            at = caret
        }
        out += text[at..<to]
    }
    var at = 0
    for (range, glyph) in hidden {
        // A marker inside one already hidden goes with it.
        if range.end <= at { continue }
        let from = max(range.location, at)
        push(at, from)
        while carets.first == from {
            carets.removeFirst()
            out += mark
        }
        out += glyph.utf16
        while let first = carets.first, first < range.end {
            carets.removeFirst()
            out += mark
        }
        at = range.end
    }
    push(at, text.count)
    for _ in carets { out += mark }
    return String(decoding: out, as: UTF16.self)
}

/// A folded line's range, with the line break that goes with it.
private func withLineBreak(_ text: [UInt16], _ line: NSRange) -> NSRange {
    let newline = UInt16(UInt8(ascii: "\n"))
    if line.end < text.count, text[line.end] == newline { return NSRange(location: line.location, length: line.length + 1) }
    if line.location > 0, text[line.location - 1] == newline {
        return NSRange(location: line.location - 1, length: line.length + 1)
    }
    return line
}

private func glyphText(_ glyph: Glyph) -> String {
    switch glyph {
    case .bullet: return "•"
    case .taskBox(let checked): return checked ? "☑" : "☐"
    case .rule: return "───"
    case .cellBorder: return "│"
    case .lineBreak: return "↵"
    case .footnote(_, let number): return "⟦^\(number)⟧"
    case .formula: return "⟦formula⟧"
    case .block(let block):
        switch block.kind {
        case .math: return "⟦math⟧"
        case .image: return "⟦image⟧"
        case .callout(let kind): return "⟦\(kind)⟧"
        case .html: return "⟦html⟧"
        case .fence(let info): return "⟦\(info)⟧"
        case .directive(let name, _, let directive): return directive.form == .leaf ? "⟦::\(name)⟧" : "⟦:::\(name)⟧"
        }
    case .directive(let directive): return "⟦:\(directive.name)⟧"
    }
}

/// The directives a look draws, in the notation of the corpus's
/// `directives` fences, with ranges in characters.
private func showDirectives(_ text: String, _ look: Look) -> String {
    var found: [Directive] = []
    for marker in look.markers {
        switch marker.glyph {
        case .directive(let directive)?: found.append(directive)
        case .block(let block)?:
            if case .directive(_, _, let directive) = block.kind { found.append(directive) }
        default: break
        }
    }
    let units = Array(text.utf16)
    let chars = { (at: UInt32) in units[..<Int(at)].filter { !UTF16.isTrailSurrogate($0) }.count }
    let quoted = { (value: String) in
        value.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: "\\n")
    }
    var lines: [String] = []
    var last: QuietmarkCore.TextRange?
    for directive in found.sorted(by: { $0.range.from < $1.range.from }) where directive.range != last {
        last = directive.range
        let form = switch directive.form {
        case .container: "container"
        case .leaf: "leaf"
        case .text: "text"
        }
        var line = "\(form) \(directive.name) \(chars(directive.range.from))..\(chars(directive.range.to))"
        if let label = directive.label { line += " [\(label.text)]" }
        if let id = directive.attributes.id { line += " #\(id)" }
        for name in directive.attributes.classes { line += " .\(name)" }
        for pair in directive.attributes.pairs { line += " \(pair.key)=\"\(quoted(pair.value))\"" }
        lines.append(line)
    }
    return lines.joined(separator: "\n")
}

private extension Marker {
    /// The marker from a block's look, counted from the text's start: the
    /// block starts `base` units in, on line `line`.
    func absolute(_ base: Int, line: Int) -> Marker {
        var marker = self
        marker.range = TextRange(range.absolute(base))
        marker.reveal = reveal.map { TextRange($0.absolute(base)) }
        switch glyph {
        case .block(let block)?: marker.glyph = .block(block: block.absolute(base: base, line: line))
        case .directive(let directive)?: marker.glyph = .directive(directive: directive.moved(by: base))
        default: break
        }
        return marker
    }
}
