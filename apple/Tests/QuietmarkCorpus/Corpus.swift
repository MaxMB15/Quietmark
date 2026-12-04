// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
import QuietmarkCore

// Reads the corpus, the files under `corpus/` at the top of the repository,
// and prints what a case checks, for the runners that put it through the
// model and through the view. `corpus/README.md` says how a case is
// written. Every offset is in UTF-16 units; a fence counts in characters.

/// A case that failed, at a line of its file.
public struct CorpusFailure: Error {
    public let line: Int
    public let message: String

    public init(line: Int, message: String) {
        self.line = line
        self.message = message
    }
}

/// What went wrong in a step, which the step gives its line.
public struct CorpusProblem: Error {
    public let message: String
    public init(_ message: String) { self.message = message }
}

public struct CorpusStep {
    public let kind: String
    public let body: String
    public let line: Int
}

public struct CorpusCase {
    public let name: String
    public var steps: [CorpusStep] = []
    /// A `Pending:` line names `apple`.
    public var pending = false
    /// An `Only: views` line: it needs what only a view keeps.
    public var viewsOnly = false
}

/// A mark a `mark` key inserts.
public struct CorpusNewMark {
    public let id: String
    public let kind: String
    public let text: String
}

public enum Corpus {
    static let kinds: Set = ["options", "text", "view", "keys", "expect", "marks", "directives"]
    static let views: Set = ["web", "apple", "android"]
    static let forms: [String: Form] = ["container": .container, "leaf": .leaf, "text": .text]
    static let caret: Character = "‸"

    /// The corpus's case files, in path order.
    public static func files() -> [URL] {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("corpus")
        let found: [URL] = (FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)?.allObjects ?? [])
            .compactMap { $0 as? URL }
        return found
            .filter { $0.pathExtension == "md" && $0.lastPathComponent != "README.md" }
            .sorted { $0.path < $1.path }
    }

    /// Runs `body` on each case `skip` doesn't skip, and on only those
    /// whose name holds `QUIETMARK_CASE` when it's set. Returns how many
    /// ran and what failed, each failure with its file and line.
    public static func runCases(
        skip: (CorpusCase) -> Bool,
        _ body: (CorpusCase) throws -> Void
    ) -> (count: Int, failures: [String]) {
        let only = ProcessInfo.processInfo.environment["QUIETMARK_CASE"]
        var count = 0
        var failures: [String] = []
        for file in files() {
            // Each case file is one folder down.
            let shown = file.pathComponents.suffix(2).joined(separator: "/")
            let cases: [CorpusCase]
            do {
                cases = try parse(String(contentsOf: file, encoding: .utf8))
            } catch let failure as CorpusFailure {
                failures.append("corpus/\(shown):\(failure.line): \(failure.message)")
                continue
            } catch {
                failures.append("corpus/\(shown): \(error)")
                continue
            }
            for item in cases {
                if let only, !item.name.contains(only) { continue }
                if skip(item) { continue }
                count += 1
                do {
                    try body(item)
                } catch let failure as CorpusFailure {
                    failures.append("corpus/\(shown):\(failure.line) \"\(item.name)\"\n\(failure.message)")
                } catch {
                    failures.append("corpus/\(shown) \"\(item.name)\"\n\(error)")
                }
            }
        }
        return (count, failures)
    }

    /// Each `## name` starts a case, and the fences after it that name one
    /// of the kinds are its steps. An `Only:` line other than `Only: views`
    /// is a mistake. Any other fence, and all prose but a `Pending:` or
    /// `Only:` line, is left alone.
    public static func parse(_ source: String) throws -> [CorpusCase] {
        var cases: [CorpusCase] = []
        let lines = source.components(separatedBy: "\n")
        var index = 0
        while index < lines.count {
            let line = lines[index]
            let opened = index
            index += 1
            if line.hasPrefix("## ") {
                cases.append(CorpusCase(name: line.dropFirst(3).trimmingCharacters(in: .whitespaces)))
                continue
            }
            if line.hasPrefix("Pending:") {
                let named = line.dropFirst(8).split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
                if let unknown = named.first(where: { !views.contains($0) }) {
                    throw CorpusFailure(line: opened + 1, message: "a view it doesn't know: \(unknown)")
                }
                if !cases.isEmpty, named.contains("apple") { cases[cases.count - 1].pending = true }
                continue
            }
            if line.hasPrefix("Only:") {
                let only = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                if only != "views" {
                    throw CorpusFailure(line: opened + 1, message: "an `Only:` it doesn't know: \(only)")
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
            if !closed { throw CorpusFailure(line: opened + 1, message: "a fence never closes") }
            if !kinds.contains(kind) { continue }
            guard !cases.isEmpty else {
                throw CorpusFailure(line: opened + 1, message: "a `\(kind)` fence before any `## ` case")
            }
            let step = CorpusStep(kind: kind, body: body.joined(separator: "\n"), line: opened + 1)
            cases[cases.count - 1].steps.append(step)
        }
        return cases
    }

    public static func readOptions(_ body: String) throws -> Options {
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
                let named = try words.dropFirst().map { (word: String) -> Form in
                    guard let form = forms[word] else { throw CorpusProblem("a directive form it doesn't know: \(word)") }
                    return form
                }
                if named.isEmpty {
                    options.blocks.append(.directive(name: words[0]))
                } else {
                    options.directives.append(DirectiveRule(name: words[0], forms: named))
                }
            case ("fold_lines", let on?): options.foldLines = on
            case ("bullets", let on?): options.bullets = on
            case ("tasks", let on?): options.tasks = on
            case ("math", let on?): options.math = on
            case ("images", let on?): options.images = on
            case ("html", let on?): options.html = on
            case ("max_block", _) where UInt64(rest) != nil: options.maxBlock = UInt64(rest) ?? 0
            default: throw CorpusProblem("an option it doesn't know: \(line)")
            }
        }
        return options
    }

    /// Text with one `‸` for the caret, or two around a selection.
    public static func carets(_ marked: String) throws -> (String, NSRange) {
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
        case 0: throw CorpusProblem("the text needs a ‸ for the caret")
        default: throw CorpusProblem("more than two ‸ in the text")
        }
    }

    public static func withCarets(_ text: String, _ selection: NSRange) -> String {
        let string = text as NSString
        var out = string.substring(to: selection.location) + String(caret)
        if selection.length > 0 { out += string.substring(with: selection) + String(caret) }
        return out + string.substring(from: selection.end)
    }

    public static func differs(_ what: String, _ expected: String, _ got: String) -> String {
        var out = "  expected \(what):\n"
        for line in expected.components(separatedBy: "\n") { out += "    \(line)\n" }
        out += "  got:\n"
        for line in got.components(separatedBy: "\n") { out += "    \(line)\n" }
        return out
    }

    // MARK: Marks

    /// The marks a `marks` fence writes, `id from..to kind` a line, with
    /// the range in characters.
    public static func readMarks(_ text: String, _ body: String) throws -> [Mark] {
        var marks: [Mark] = []
        for raw in body.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { continue }
            let words = line.split(separator: " ").map(String.init)
            let ends = words.count == 3 ? words[1].components(separatedBy: "..") : []
            guard ends.count == 2, let from = Int(ends[0]), let to = Int(ends[1]) else {
                throw CorpusProblem("a mark it can't read: \(line)")
            }
            let range = TextRange(from: UInt32(unit(text, from)), to: UInt32(unit(text, to)))
            marks.append(Mark(id: words[0], range: range, kind: words[2]))
        }
        return marks
    }

    /// The marks as a `marks` fence writes them.
    public static func showMarks(_ text: String, _ marks: [Mark]) -> String {
        let units = Array(text.utf16)
        let lines: [String] = marks.map { (mark: Mark) -> String in
            let from = characters(units, Int(mark.range.from))
            let to = characters(units, Int(mark.range.to))
            return "\(mark.id) \(from)..\(to) \(mark.kind)"
        }
        return lines.joined(separator: "\n")
    }

    /// The mark a `mark id kind text` key inserts, or nil for another key.
    /// Quotes keep spaces at the text's ends.
    public static func readMarkKey(_ line: String) throws -> CorpusNewMark? {
        guard line.hasPrefix("mark ") else { return nil }
        let words = line.dropFirst(5).split(separator: " ", maxSplits: 2, omittingEmptySubsequences: false)
        guard words.count == 3, !words[0].isEmpty, !words[1].isEmpty, !words[2].isEmpty else {
            throw CorpusProblem("a mark to insert it can't read: \(line)")
        }
        var text = String(words[2])
        if text.count >= 2, text.hasPrefix("\""), text.hasSuffix("\"") { text = String(text.dropFirst().dropLast()) }
        return CorpusNewMark(id: String(words[0]), kind: String(words[1]), text: text)
    }

    /// Where `count` characters (Unicode scalars) into `text` falls, in
    /// UTF-16 units.
    static func unit(_ text: String, _ count: Int) -> Int {
        var units = 0
        for scalar in text.unicodeScalars.prefix(count) { units += scalar.utf16.count }
        return units
    }

    /// How many characters the first `at` units of `units` hold.
    static func characters(_ units: [UInt16], _ at: Int) -> Int {
        units[..<min(at, units.count)].filter { !UTF16.isTrailSurrogate($0) }.count
    }

    // MARK: Characters

    /// Whether `at` falls inside a surrogate pair, one character in two
    /// units.
    public static func splitsPair(_ text: NSString, _ at: Int) -> Bool {
        at > 0 && at < text.length && UTF16.isTrailSurrogate(text.character(at: at))
            && UTF16.isLeadSurrogate(text.character(at: at - 1))
    }

    /// Where the character before `at` starts.
    public static func before(_ text: NSString, _ at: Int) -> Int {
        at >= 2 && splitsPair(text, at - 1) ? at - 2 : max(at - 1, 0)
    }

    /// Where the character after `at` ends.
    public static func after(_ text: NSString, _ at: Int) -> Int {
        at + 1 < text.length && splitsPair(text, at + 1) ? at + 2 : min(at + 1, text.length)
    }

    // MARK: Views

    /// The text as a view shows it, in plain text, as the core's own `view`
    /// prints it: each hidden marker gives way to its glyph, a folded line
    /// goes, and `‸` marks the selection's ends. `markers` count from the
    /// start of the text.
    public static func textView(_ string: String, markers: [Marker], selection: NSRange) -> String {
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
    static func withLineBreak(_ text: [UInt16], _ line: NSRange) -> NSRange {
        let newline = UInt16(UInt8(ascii: "\n"))
        if line.end < text.count, text[line.end] == newline {
            return NSRange(location: line.location, length: line.length + 1)
        }
        if line.location > 0, text[line.location - 1] == newline {
            return NSRange(location: line.location - 1, length: line.length + 1)
        }
        return line
    }

    static func glyphText(_ glyph: Glyph) -> String {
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
    public static func showDirectives(_ text: String, _ look: Look) -> String {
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
        let quoted = { (value: String) -> String in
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
            let from = characters(units, Int(directive.range.from))
            let to = characters(units, Int(directive.range.to))
            var line = "\(form) \(directive.name) \(from)..\(to)"
            if let label = directive.label { line += " [\(label.text)]" }
            if let id = directive.attributes.id { line += " #\(id)" }
            for name in directive.attributes.classes { line += " .\(name)" }
            for pair in directive.attributes.pairs { line += " \(pair.key)=\"\(quoted(pair.value))\"" }
            lines.append(line)
        }
        return lines.joined(separator: "\n")
    }
}

public extension Marker {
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
