// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
import QuietmarkCore
import XCTest

/// The directives a text holds, found from the core's data and followed
/// through edits.
final class DirectiveIndexTests: XCTestCase {
    private var options: Options {
        var options = noteOptions()
        options.directives = [
            DirectiveRule(name: "card", forms: [.container]),
            DirectiveRule(name: "video", forms: [.leaf]),
            DirectiveRule(name: "abbr", forms: [.text]),
        ]
        return options
    }

    private func index(_ model: EditorModel, _ text: String) -> DirectiveIndex {
        let index = DirectiveIndex()
        index.read(model, text: text as NSString)
        return index
    }

    private struct Read: Equatable {
        let location: Int
        let directive: Directive
        let source: String
        let content: String?
    }

    /// What the app reads of each entry, and where it is.
    private func read(_ index: DirectiveIndex) -> [Read] {
        index.entries.map { Read(location: $0.location, directive: $0.directive, source: $0.source, content: $0.content) }
    }

    func testFindsEachFormFromTheCoresData() {
        let text = "😀 :abbr[HT]{k=v} and :note[x]\n\n::video[Intro]{src=a.mp4}\n\n:::card{n=1}\nbody\n:::\n\n:::other\nx\n:::"
        let model = EditorModel(text: text, options: options)
        let index = index(model, text)
        let entries = index.entries
        XCTAssertEqual(entries.map(\.name), ["abbr", "video", "card"])
        XCTAssertEqual(entries.map(\.form), [.text, .leaf, .container])
        let abbr = entries[0]
        XCTAssertEqual(abbr.location, 3)
        // Its own offsets count from its first character.
        XCTAssertEqual(abbr.directive.range, TextRange(from: 0, to: 14))
        XCTAssertEqual(abbr.directive.label?.range, TextRange(from: 6, to: 8))
        XCTAssertEqual(abbr.source, ":abbr[HT]{k=v}")
        XCTAssertNil(abbr.content)
        XCTAssertEqual(abbr.absolute.range, TextRange(from: 3, to: 17))
        let video = entries[1]
        XCTAssertEqual(video.location, (text as NSString).range(of: "::video").location)
        XCTAssertEqual(video.directive.label?.text, "Intro")
        let card = entries[2]
        XCTAssertEqual(card.location, (text as NSString).range(of: ":::card").location)
        XCTAssertEqual(card.source, ":::card{n=1}\nbody\n:::")
        XCTAssertEqual(card.content, "body")
        XCTAssertEqual(card.directive.attributes.pairs.map { "\($0.key)=\($0.value)" }, ["n=1"])
        XCTAssertEqual(index.entry(at: card.location, form: .container), card)
        XCTAssertNil(index.entry(at: card.location, form: .leaf))
    }

    func testANameOrFormNotRegisteredStaysOut() {
        let text = ":::abbr\nx\n:::\n\n::card[x]\n\n:video[y] :other[z]"
        XCTAssertTrue(index(EditorModel(text: text, options: options), text).entries.isEmpty)
    }

    func testFollowingEditsMatchesAFreshRead() {
        // Edits that make, break, move and join directives, checked each
        // time against a read of the whole text.
        let text = NSMutableString(
            string: "é :abbr[a] 😀\n\n::video[v]{x=1}\n\n:::card\nbody :abbr[b]\n:::\n\n- :abbr[c]\n\n```\n:abbr[d]\n```\n\ntail"
        )
        let inserts = [":abbr[x]", "\n\n", "x", "", ":::card\n", ":::\n", "::video[y]\n", "```\n", "😀", "]"]
        let model = EditorModel(text: text as String, options: options)
        let index = index(model, text as String)
        var seed: Int32 = 7
        for round in 0..<400 {
            seed = seed &* 1_103_515_245 &+ 12_345
            let bits = UInt32(bitPattern: seed)
            var from = Int(bits >> 8) % (text.length + 1)
            var to = min(from + Int(bits >> 20) % 6, text.length)
            if from > 0, from < text.length, UTF16.isTrailSurrogate(text.character(at: from)) { from -= 1 }
            if to > 0, to < text.length, UTF16.isTrailSurrogate(text.character(at: to)) { to -= 1 }
            let insert = inserts[round % inserts.count]
            let range = NSRange(location: from, length: to - from)
            text.replaceCharacters(in: range, with: insert)
            model.replace(range, with: insert)
            index.follow(model, text: text)
            let fresh = EditorModel(text: text as String, options: options)
            XCTAssertEqual(read(index), read(self.index(fresh, text as String)), "round \(round): \(text)")
        }
    }

    func testADirectiveKeepsItsIdWhileItsFirstCharacterStays() {
        let text = NSMutableString(string: "intro :abbr[HT]\n\n:::card\nbody\n:::\n\nend")
        let model = EditorModel(text: text as String, options: options)
        let index = index(model, text as String)
        let abbr = index.entries[0].id, card = index.entries[1].id
        func edit(_ from: Int, _ to: Int, _ insert: String) -> Bool {
            let range = NSRange(location: from, length: to - from)
            text.replaceCharacters(in: range, with: insert)
            model.replace(range, with: insert)
            return index.follow(model, text: text)
        }
        // Typing elsewhere changes nothing the app reads.
        XCTAssertFalse(edit(text.length, text.length, " more"))
        // Typing before both moves them along.
        XCTAssertFalse(edit(0, 0, "New "))
        XCTAssertEqual(index.entries.map(\.id), [abbr, card])
        XCTAssertEqual(index.entries[0].location, text.range(of: ":abbr").location)
        // A new label is news, but the same directive.
        let label = text.range(of: "HT").location
        XCTAssertTrue(edit(label, label + 2, "HTML"))
        XCTAssertEqual(index.entries[0].directive.label?.text, "HTML")
        XCTAssertEqual(index.entries[0].id, abbr)
        // So is a new body.
        let body = text.range(of: "body").location
        XCTAssertTrue(edit(body, body + 4, "more body"))
        XCTAssertEqual(index.entries[1].content, "more body")
        XCTAssertEqual(index.entries[1].id, card)
        // Taking its first character away ends it; writing it again makes
        // a new one.
        let start = text.range(of: ":abbr").location
        XCTAssertTrue(edit(start, start + 1, ""))
        XCTAssertEqual(index.entries.map(\.id), [card])
        XCTAssertTrue(edit(start, start, ":"))
        XCTAssertNotEqual(index.entries[0].id, abbr)
        XCTAssertEqual(index.entries[1].id, card)
    }

    func testAWholeNewTextMatchesByContentInOrder() {
        let first = ":abbr[a] :abbr[b]\n\n:::card\nx\n:::"
        let model = EditorModel(text: first, options: options)
        let index = index(model, first)
        let ids = index.entries.map(\.id)
        let second = ":abbr[b] :abbr[c]\n\n:::card\nx\n:::\n\n:abbr[a]"
        model.setText(second)
        XCTAssertTrue(index.follow(model, text: second as NSString))
        let known = Set(ids)
        XCTAssertEqual(index.entries.map { known.contains($0.id) ? $0.id : nil }, [ids[1], nil, ids[2], ids[0]])
        // The same text again changes nothing.
        model.setText(second)
        XCTAssertFalse(index.follow(model, text: second as NSString))
    }
}
