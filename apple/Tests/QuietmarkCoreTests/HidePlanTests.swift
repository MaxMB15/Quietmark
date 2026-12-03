// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation
import QuietmarkCore
import XCTest

final class HidePlanTests: XCTestCase {
    private func plans(_ text: String, _ selection: NSRange?, options: Options = noteOptions()) -> (EditorModel, [HidePlan]) {
        let model = EditorModel(text: text, options: options)
        return (model, plans(model, selection))
    }

    private func plans(_ model: EditorModel, _ selection: NSRange?) -> [HidePlan] {
        (0..<model.blocks.count).map { index in
            HidePlan(
                look: model.look(ofBlock: index), base: model.base(ofBlock: index),
                line: Int(model.blocks[index].line), selection: selection)
        }
    }

    /// The blocks a look draws whole.
    private func drawn(_ look: Look) -> [DrawnBlock] {
        look.markers.compactMap {
            guard case .block(let block)? = $0.glyph else { return nil }
            return block
        }
    }

    private func runs(_ plans: [HidePlan], in text: String) -> [(String, HidePlan.Mode)] {
        plans.flatMap(\.runs).map { ((text as NSString).substring(with: $0.range), $0.mode) }
    }

    func testSyntaxHidesOffTheSelectionAndShowsOnIt() {
        let text = "a **bold** word"
        let (_, away) = plans(text, NSRange(location: 0, length: 0))
        XCTAssertEqual(runs(away, in: text).map(\.1), [.hidden, .hidden])
        let (_, on) = plans(text, NSRange(location: 5, length: 0))
        XCTAssertEqual(runs(on, in: text).map(\.1), [.syntax, .syntax])
        // An end of the reveal counts as on it.
        let (_, edge) = plans(text, NSRange(location: 10, length: 0))
        XCTAssertEqual(runs(edge, in: text).map(\.1), [.syntax, .syntax])
    }

    func testAViewNotBeingEditedHidesEverything() {
        let text = "a **bold** word"
        let (_, none) = plans(text, nil)
        XCTAssertEqual(runs(none, in: text).map(\.1), [.hidden, .hidden])
    }

    func testABulletKeepsItsGlyphsSpace() {
        let text = "intro\n\n- item"
        let (_, away) = plans(text, NSRange(location: 0, length: 0))
        let bullet = runs(away, in: text).first { $0.0 == "-" }
        XCTAssertEqual(bullet?.1, .glyph(.bullet))
        // It shows with the caret on it, not on the item's words.
        let (_, words) = plans(text, NSRange(location: 11, length: 0))
        XCTAssertEqual(runs(words, in: text).first { $0.0 == "-" }?.1, .glyph(.bullet))
        let (_, on) = plans(text, NSRange(location: 7, length: 0))
        XCTAssertEqual(runs(on, in: text).first { $0.0 == "-" }?.1, .syntax)
    }

    func testAQuoteMarkerShowsWithTheCaretOnIt() {
        let text = "intro\n\n> a quote\n> more\n\n> > deep"
        let modes = { (caret: Int) in
            self.runs(self.plans(text, NSRange(location: caret, length: 0)).1, in: text).map(\.1)
        }
        XCTAssertEqual(modes(0), [.hidden, .hidden, .hidden, .hidden])
        // Before the marker, on it and just after it, where a writer who
        // deletes it puts the caret, it shows; on the quote's words it
        // doesn't. Only the line the caret is on reveals its marker.
        for caret in [7, 8, 9] {
            XCTAssertEqual(modes(caret), [.syntax, .hidden, .hidden, .hidden], "caret \(caret)")
        }
        XCTAssertEqual(modes(12), [.hidden, .hidden, .hidden, .hidden])
        XCTAssertEqual(modes(19), [.hidden, .syntax, .hidden, .hidden])
        // A nested quote's markers show together.
        XCTAssertEqual(modes(28), [.hidden, .hidden, .syntax, .syntax])

        let model = EditorModel(text: text, options: noteOptions())
        let flips = model.flips(from: NSRange(location: 12, length: 0), to: NSRange(location: 9, length: 0))
        XCTAssertEqual(flips.map { (text as NSString).substring(with: $0.range) }, ["> "])
    }

    func testATaskDrawsItsBox() {
        let text = "intro\n\n- [x] done"
        let (_, away) = plans(text, NSRange(location: 0, length: 0))
        let modes = runs(away, in: text).map(\.1)
        XCTAssertTrue(modes.contains(.glyph(.taskBox(checked: true))), "\(modes)")
    }

    func testAFenceLineFoldsWhileHidden() {
        let text = "intro\n\n```\ncode\n```"
        let (_, away) = plans(text, NSRange(location: 0, length: 0))
        let folds = away.flatMap(\.folds).map { (text as NSString).substring(with: $0) }
        XCTAssertEqual(folds, ["```", "```"])
        let (_, inside) = plans(text, NSRange(location: 13, length: 0))
        XCTAssertTrue(inside.flatMap(\.folds).isEmpty)
    }

    func testAFormulaBlockDrawsAsACard() {
        let text = "intro\n\n$$\nx^2\n$$"
        let (_, away) = plans(text, NSRange(location: 0, length: 0))
        let cards = away.flatMap(\.cards)
        XCTAssertEqual(cards.count, 1)
        XCTAssertEqual(cards.first?.kind, .math)
        XCTAssertEqual(cards.first?.range.location, 7)
        XCTAssertEqual(cards.first?.range.end, (text as NSString).length)
        // Being edited, it reads as its source: no card and no muted runs.
        let (_, on) = plans(text, NSRange(location: 11, length: 0))
        XCTAssertTrue(on.flatMap(\.cards).isEmpty)
        XCTAssertFalse(runs(on, in: text).contains { $0.1 == .syntax && $0.0.contains("x^2") })
    }

    func testCardsCountFromTheTextsStart() {
        // Each block's look counts from the block's start; a card's offsets
        // and lines come out as the whole text read at once gives them.
        let text = "😀 intro\n\n- a\n- b\n\n$$\nx^2\n$$\n\n```mermaid\ngraph\n```"
        let (model, plans) = plans(text, nil)
        let cards = plans.flatMap(\.cards)
        XCTAssertEqual(cards.count, 2)
        XCTAssertEqual(cards, drawn(model.document.look()))
        XCTAssertEqual(cards.map(\.firstLine), [5, 9])
    }

    func testACardTypedAboveIsFoundWhereAFreshReadPutsIt() throws {
        // A view restyles only the blocks an edit touches, so a card keeps
        // the block it was styled with while text typed above moves it. A
        // press asks the model for the block on the card's line instead.
        let text = NSMutableString(string: "intro\n\n$$\nx^2\n$$\n\nafter")
        let model = EditorModel(text: text as String, options: noteOptions())
        let styled = try XCTUnwrap(plans(model, nil).flatMap(\.cards).first)
        for (at, insert) in [(0, "more "), (0, "new\n\n"), (3, "é😀")] {
            let range = NSRange(location: at, length: 0)
            text.replaceCharacters(in: range, with: insert)
            let dirty = model.replace(range, with: insert)
            let fresh = try XCTUnwrap(drawn(Document(text: text as String, options: noteOptions()).look()).first)
            XCTAssertFalse(dirty.contains { NSIntersectionRange($0, fresh.range.nsRange).length > 0 }, insert)
            XCTAssertNotEqual(styled.range, fresh.range, insert)
            XCTAssertEqual(model.drawnBlock(startingAt: fresh.range.location), fresh, insert)
            XCTAssertNil(model.drawnBlock(startingAt: fresh.range.location + 1), insert)
            // The card's line tells how far the stored block moved.
            let moved = styled.moved(by: fresh.range.location - styled.range.location)
            XCTAssertEqual(moved.range, fresh.range, insert)
            XCTAssertEqual(moved.caret, fresh.caret, insert)
        }
    }

    func testFlipsNameOnlyTheMarkersThatChange() {
        let text = "a **bold** and *it*"
        let model = EditorModel(text: text, options: noteOptions())
        let caret = { NSRange(location: $0, length: 0) }
        XCTAssertTrue(model.flips(from: caret(0), to: caret(1)).isEmpty)
        let into = model.flips(from: caret(0), to: caret(5))
        XCTAssertEqual(into.map { (text as NSString).substring(with: $0.range) }, ["**", "**"])
        XCTAssertTrue(model.flips(from: caret(5), to: caret(6)).isEmpty)
        let across = model.flips(from: caret(5), to: caret(17))
        XCTAssertEqual(across.count, 4)
    }
}
