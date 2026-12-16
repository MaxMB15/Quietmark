// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
// A separate module in the Swift package; the same module when a pod
// compiles the core and the view together.
#if canImport(QuietmarkCore)
import QuietmarkCore
#endif

/// What a block's card says: its kind, and the text it shows the start of.
enum CardText {
    static func label(_ block: DrawnBlock) -> String {
        switch block.kind {
        case .math: return Words.text("Math")
        case .image(_, let alt): return alt.isEmpty ? Words.text("Image") : alt
        case .callout(let kind): return Words.text(kind.prefix(1).uppercased() + kind.dropFirst())
        case .html: return "HTML"
        case .fence(let info): return info.isEmpty ? Words.text("Code") : info
        case .directive(let name, _, _): return name
        }
    }

    /// The lines a card shows the start of.
    static func body(_ block: DrawnBlock) -> [String] {
        var lines = block.source.components(separatedBy: "\n")
        if case .callout = block.kind { lines = calloutBody(lines) }
        while let last = lines.last, last.trimmingCharacters(in: .whitespaces).isEmpty { lines.removeLast() }
        while let first = lines.first, first.trimmingCharacters(in: .whitespaces).isEmpty { lines.removeFirst() }
        return lines
    }

    /// A callout's lines without their `>` and its `[!kind]` mark, which
    /// the card's label already says. A title after the mark stays.
    private static func calloutBody(_ lines: [String]) -> [String] {
        var body = lines.map { line -> String in
            var rest = Substring(line).drop { $0 == " " || $0 == "\t" }
            guard rest.first == ">" else { return String(rest) }
            rest = rest.dropFirst()
            if rest.first == " " { rest = rest.dropFirst() }
            return String(rest)
        }
        if let first = body.first, first.hasPrefix("[!"), let close = first.firstIndex(of: "]") {
            let title = first[first.index(after: close)...].drop { $0 == "+" || $0 == "-" }
            let trimmed = title.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty { body.removeFirst() } else { body[0] = trimmed }
        }
        return body
    }
}

/// The words the editor says and draws itself, which an app translates by
/// adding a `Quietmark` strings table with the English as its keys.
enum Words {
    /// A table the app doesn't have is looked for on disk each time, and a
    /// long note says the same few words over and over.
    private static var known: [String: String] = [:]

    static func text(_ english: String) -> String {
        if let word = known[english] { return word }
        let word = Bundle.main.localizedString(forKey: english, value: english, table: "Quietmark")
        if known.count >= 256 { known.removeAll() }
        known[english] = word
        return word
    }

    static func text(_ english: String, _ name: String) -> String {
        String(format: text(english), name)
    }
}
