// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
// A separate module in the Swift package; the same module when a pod
// compiles the core and the view together.
#if canImport(QuietmarkCore)
import QuietmarkCore
#endif

/// The text as a screen reader says it: what's drawn, without the syntax
/// that hides, and with a word where a glyph or a card draws.
///
/// It's exactly as long as the Markdown, in UTF-16 units. A screen reader
/// asks a text view for the characters at the caret by their offsets in
/// the text, and UIKit cuts them from this value, so one unit too few
/// would have it read the wrong characters. Hidden syntax becomes a
/// character that isn't spoken, and a word goes in the room of the syntax
/// it stands for, or stays out if it doesn't fit.
///
/// It needs no view, so `swift test` covers it on a Mac.
struct SpokenText {
    /// Something to move to or act on.
    struct Item {
        enum Kind {
            case heading(level: Int)
            case task(checked: Bool)
            case link(target: LinkTarget)
            case block(DrawnBlock)
        }

        var kind: Kind
        var range: NSRange
    }

    /// Takes a hidden character's place. It has no width and breaks no
    /// word, so `un**believ**able` is still one.
    static let filler: UInt16 = 0x2060

    private(set) var string = ""
    /// In text order.
    private(set) var items: [Item] = []

    private var units: [UInt16]
    /// Where a word says a link is one, which no title repeats.
    private var linkWords = IndexSet()
    private let model: EditorModel
    private let selection: NSRange?
    /// What an app's view for an item says, if it draws it.
    private let hosted: (_ location: Int, _ inline: Bool) -> String?

    /// The text of `model` for a selection; `nil` is a view that isn't
    /// being edited, whose syntax all hides. `text` is the model's text.
    init(
        _ text: String, model: EditorModel, selection: NSRange?,
        hosted: @escaping (_ location: Int, _ inline: Bool) -> String? = { _, _ in nil }
    ) {
        units = Array(text.utf16)
        self.model = model
        self.selection = selection
        self.hosted = hosted
        guard units.count == model.length else {
            string = text
            return
        }
        for index in model.blocks.indices { say(block: index) }
        emptyFilledLines()
        string = String(decoding: units, as: UTF16.self)
        items.sort { $0.range.location < $1.range.location }
    }

    private mutating func say(block index: Int) {
        let look = model.look(ofBlock: index)
        let base = model.base(ofBlock: index)
        let plan = HidePlan(look: look, base: base, line: Int(model.blocks[index].line), selection: selection)
        // The syntax that hides just before a box, such as a task's bullet,
        // is room for the box's word too.
        var before = NSRange(location: NSNotFound, length: 0)
        for run in plan.runs {
            switch run.mode {
            case .syntax:
                continue
            case .hidden:
                blank(run.range)
            case .glyph(.taskBox(let checked)):
                let room = before.length > 0 && before.end == run.range.location ? before.covering(run.range) : run.range
                write([Words.text(checked ? "done" : "to do")], in: room, else: run.range)
            case .glyph(let glyph):
                say(glyph, in: run.range)
            }
            before = run.range
        }
        for card in plan.cards {
            let said = hosted(card.range.location, false).map { [$0] } ?? []
            write(said + Self.phrases(for: card), in: card.range.nsRange, else: nil)
            items.append(Item(kind: .block(card), range: card.range.nsRange))
        }
        // Tasks are the boxes the core reads, shown or not.
        for marker in look.markers {
            guard case .taskBox(let checked)? = marker.glyph else { continue }
            let box = marker.range.absolute(base)
            items.append(Item(kind: .task(checked: checked), range: rest(ofLineFrom: box.end)))
        }
        for line in look.lines {
            guard let level = line.heading else { continue }
            let range = line.range.absolute(base)
            guard range.length > 0 else { continue }
            items.append(Item(kind: .heading(level: Int(level)), range: range))
        }
        for link in look.links {
            let range = link.range.absolute(base)
            // A card that took in the link says it its own way.
            guard !plan.cards.contains(where: { $0.range.nsRange.covering(range) == $0.range.nsRange }) else { continue }
            items.append(Item(kind: .link(target: link.target), range: range))
            sayLink(range)
        }
    }

    private mutating func say(_ glyph: Glyph, in range: NSRange) {
        switch glyph {
        case .bullet:
            write(["•"], in: range, else: nil)
        case .rule:
            write(["—"], in: range, else: nil)
        case .lineBreak:
            write([" "], in: range, else: nil)
        case .cellBorder:
            // A border between two cells is the pause between them.
            write([isBetweenCells(range) ? "," : ""], in: range, else: nil)
        case .footnote(_, let number):
            write(["[\(number)]"], in: range, else: nil)
        case .formula(let source):
            write([hosted(range.location, true) ?? source, source], in: range, else: nil)
        case .directive(let directive):
            let label = directive.label?.text ?? ""
            let names = [hosted(range.location, true) ?? "", label, directive.name].filter { !$0.isEmpty }
            write(names, in: range, else: nil)
        case .taskBox, .block:
            break
        }
    }

    /// Says a link is one, after its words, in the room its address leaves.
    private mutating func sayLink(_ range: NSRange) {
        var start = range.end
        while start > range.location, units[start - 1] == Self.filler { start -= 1 }
        guard start > range.location, start < range.end else { return }
        write([", " + Words.text("link"), ""], in: NSRange(location: start, length: range.end - start), else: nil)
        linkWords.insert(integersIn: start..<range.end)
    }

    private func isBetweenCells(_ range: NSRange) -> Bool {
        func anything(_ range: some Sequence<Int>) -> Bool {
            for at in range {
                switch units[at] {
                case 0x0A, 0x0D: return false
                case 0x20, 0x09, Self.filler: continue
                default: return true
                }
            }
            return false
        }
        return anything((0..<range.location).reversed()) && anything(range.end..<units.count)
    }

    // MARK: Words for cards

    /// What a block drawn whole says, the fullest first: what kind of
    /// block it is and what its card shows.
    private static func phrases(for block: DrawnBlock) -> [String] {
        let label = CardText.label(block)
        switch block.kind {
        case .image(_, let alt):
            return alt.isEmpty ? [label] : ["\(alt), \(Words.text("Image"))", alt]
        case .html:
            let text = withoutTags(block.source)
            return text.isEmpty ? [label] : ["\(label): \(text)", text]
        case .math, .callout, .fence, .directive:
            let body = CardText.body(block).joined(separator: "\n")
            return body.isEmpty ? [label] : ["\(label): \(body)", body, label]
        }
    }

    /// An HTML block's text. Its tags and comments say nothing.
    static func withoutTags(_ html: String) -> String {
        html.replacingOccurrences(of: "<!--[\\s\\S]*?-->|<[^>]*>", with: " ", options: .regularExpression)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    // MARK: Writing

    /// Leaves nothing to say in `range`. Line breaks stay.
    private mutating func blank(_ range: NSRange) {
        for at in range.location..<min(range.end, units.count) where units[at] != 0x0A && units[at] != 0x0D {
            units[at] = Self.filler
        }
    }

    /// Speech stumbles on a line of nothing but filler, such as a fence's
    /// own line, and passes over one of spaces.
    private mutating func emptyFilledLines() {
        var start = 0
        while start < units.count {
            var end = start, filled = false, words = false
            while end < units.count, units[end] != 0x0A, units[end] != 0x0D {
                if units[end] == Self.filler { filled = true } else if units[end] != 0x20 { words = true }
                end += 1
            }
            if filled, !words {
                for at in start..<end { units[at] = 0x20 }
            }
            start = end + 1
        }
    }

    /// Writes the first of `phrases` that fits in `room` over it, and
    /// fills what's left. With none that fits, `fallback` keeps its syntax
    /// and the rest of the room says nothing.
    private mutating func write(_ phrases: [String], in room: NSRange, else fallback: NSRange?) {
        guard let phrase = phrases.lazy.map({ Array($0.utf16) }).first(where: { $0.count <= room.length }) else {
            guard let fallback else { return }
            blank(NSRange(location: room.location, length: fallback.location - room.location))
            return
        }
        for offset in 0..<room.length {
            units[room.location + offset] = offset < phrase.count ? phrase[offset] : Self.filler
        }
    }

    // MARK: Titles

    private func rest(ofLineFrom start: Int) -> NSRange {
        var end = start
        while end < units.count, units[end] != 0x0A, units[end] != 0x0D { end += 1 }
        return NSRange(location: start, length: end - start)
    }

    /// What an item says, short enough to name an action after: a block's
    /// kind, and otherwise its own words.
    func title(of item: Item) -> String {
        if case .block(let block) = item.kind { return CardText.label(block) }
        let words = (item.range.location..<item.range.end).filter { !linkWords.contains($0) && units[$0] != Self.filler }
        let said = String(decoding: words.map { units[$0] }, as: UTF16.self)
        let title = said.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return title.count > 60 ? title.prefix(60) + "…" : title
    }
}
