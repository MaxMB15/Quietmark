// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
@testable import Quietmark
import QuietmarkCore
import UIKit
import XCTest

/// Edits restyle only part of the text, and the rest keeps the attributes
/// it had; a long restyle styles near the caret first and the rest a piece
/// at a time. These check that a view edited that way styles its text as a
/// view given the edited text from the start does.
final class RestyleTests: XCTestCase {
    /// How each set of edits runs: restyling at once, then a little at a
    /// time in small pieces, after each edit and with edits made while
    /// pieces are left.
    private enum Pace: CaseIterable {
        case atOnce, inPieces, editingBetweenPieces
    }

    /// Typing in a block restyles up to the start of the next one, whose
    /// line keeps its own fonts and colours, with its syntax hidden.
    func testTypingBeforeAHeadingAQuoteOrCode() {
        for next in ["## Heading\n", "> A quote\n", "```\ncode\n```\n", "| a | b |\n| - | - |\n| c | d |\n"] {
            let note = "Some **bold** words\n\nA line\n\n" + next + "\nEnd\n"
            var edits = Edits(note)
            edits.type("x", after: "A line")
            edits.delete(after: "A linex")
            edits.type("x", after: "A line")
            check(edits)
        }
    }

    /// Typing in the block after a table restyles the table's last row,
    /// and the table lays out its other rows again too.
    func testTypingAfterATable() {
        var edits = Edits("| Left | Right |\n| :--- | ---: |\n| a | bb |\n| ccc | d |\n\nA line\n")
        edits.type("x", after: "A line")
        edits.type("x", after: "A linex")
        check(edits)
    }

    /// A fence in a long note, at the view's own sizes.
    func testAFenceInALongNote() {
        var edits = Edits(String(repeating: mixedNote, count: 10))
        edits.type("\n\n~~", after: "Intro paragraph")
        edits.type("~", after: "Intro paragraph\n\n~~")
        edits.delete(after: "Intro paragraph\n\n~~~")
        check(edits, paces: [.atOnce])
    }

    /// A fence opened near the top takes in the rest, and closing it gives
    /// it back.
    func testOpeningAndClosingAFence() {
        var edits = Edits(mixedNote)
        edits.type("\n\n~~", after: "Intro paragraph")
        edits.type("~", after: "Intro paragraph\n\n~~")
        edits.delete(after: "Intro paragraph\n\n~~~")
        edits.type("~", after: "Intro paragraph\n\n~~")
        edits.type("x", after: "| a ")
        edits.delete(after: "Intro paragraph\n\n~~~")
        check(edits)
    }

    func testTypingThroughANote() {
        var edits = Edits(mixedNote)
        for anchor in ["# Title", "**bold**", "- [ ] a task", "| a ", "let x", "x^2", "Inline math $a", "graph TD",
                       "nested quote", "A callout", "<kbd>Cmd", "[ref]:", "Para before code", "plain code"]
        {
            edits.type("z", after: anchor)
        }
        edits.type("\n", after: "# Title")
        edits.type("`", after: "Para before code\n")
        edits.delete(after: "Para before code\n`")
        check(edits)
    }

    /// Typing into an empty note, a letter and back, then a heading and the
    /// empty lines after it, with the caret at the end of the text.
    func testTypingIntoAnEmptyNote() {
        var edits = Edits("")
        edits.type("x", after: "")
        edits.delete(after: "x")
        edits.type("#", after: "")
        edits.type(" A heading", after: "#")
        edits.type("\n", after: "# A heading")
        edits.type("\n", after: "# A heading\n")
        edits.type("x", after: "# A heading\n\n")
        edits.delete(after: "# A heading\n\nx")
        check(edits)
    }

    /// Text left to restyle later that an edit deletes whole goes with it,
    /// and restyling what's left comes to an end.
    func testDeletingTextLeftToRestyle() {
        let (threshold, step) = (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep)
        defer { (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (threshold, step) }
        (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (64, 96)
        let view = Self.view(mixedNote)
        view.selectedRange = NSRange(location: (mixedNote as NSString).range(of: "Intro paragraph").end, length: 0)
        view.insertText("\n\n~~~")
        view.layoutIfNeeded()
        view.restyleStale(pieces: 2)
        guard let gone = view.stale.last else { return XCTFail("nothing left to restyle") }
        view.selectedRange = gone
        view.deleteBackward()
        view.layoutIfNeeded()
        XCTAssertFalse(view.stale.contains { $0.length == 0 })
        view.restyleStale(pieces: 10_000)
        XCTAssertEqual(view.stale, [])
        let text = view.textStorage.string
        if let difference = Self.difference(Self.snapshot(view), Self.snapshot(Self.view(text)), in: text as NSString) {
            XCTFail(difference)
        }
    }

    /// Pieces that restyle the text above the screen to another height
    /// keep the first line on screen where it is, as an edit does, so the
    /// text in sight and the caret stay put.
    func testPiecesAboveTheScreenHoldTheTextStill() {
        let (threshold, step) = (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep)
        defer { (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (threshold, step) }
        (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (64, 96)
        let note = String(repeating: mixedNote, count: 3)
        let view = Self.view(note)
        view.selectedRange = NSRange(location: (note as NSString).range(of: "Intro paragraph").end, length: 0)
        view.insertText("\n\n~~~")
        view.layoutIfNeeded()
        let text = view.textStorage.string as NSString
        let middle = text.range(of: "\n", range: NSRange(location: text.length / 2, length: text.length - text.length / 2))
        view.selectedRange = NSRange(location: middle.end, length: 0)
        // Showing stale text restyles it, which moves the caret, so this
        // scrolls until it stays mid-screen.
        func caretShown() -> CGFloat? {
            guard let caret = view.selectedTextRange?.start else { return nil }
            return view.caretRect(for: caret).midY - view.contentOffset.y
        }
        for _ in 0..<8 {
            guard let at = caretShown() else { return XCTFail("no caret") }
            let by = at - view.bounds.height / 2
            if abs(by) < 1 { break }
            view.contentOffset.y = max(view.contentOffset.y + by, 0)
            view.layoutIfNeeded()
        }
        guard let caretWas = caretShown() else { return XCTFail("no caret") }
        XCTAssertEqual(caretWas, view.bounds.height / 2, accuracy: 1, "the caret isn't mid-screen")
        XCTAssertGreaterThan(view.contentOffset.y, view.bounds.height, "the caret isn't well below the fence")
        var moving = 0
        var pieces = 0
        while !view.stale.isEmpty, pieces < 1_000 {
            guard let (first, above) = Self.firstLineShown(in: view) else { return XCTFail("no line on screen") }
            let shown = above - view.contentOffset.y
            view.restyleStale(pieces: 1)
            view.layoutIfNeeded()
            pieces += 1
            guard let now = Self.top(of: first, in: view) else { return XCTFail("the first line on screen is gone") }
            if abs(now - above) > 0.5 { moving += 1 }
            XCTAssertEqual(now - view.contentOffset.y, shown, accuracy: 0.5, "the first line on screen moved, piece \(pieces)")
        }
        XCTAssertEqual(view.stale, [])
        XCTAssertGreaterThan(moving, 0, "no piece changed the height above the screen")
        XCTAssertEqual(caretShown() ?? -1, caretWas, accuracy: 0.5, "the caret moved on screen")
        if let difference = Self.difference(Self.snapshot(view), Self.snapshot(Self.view(text as String)), in: text) {
            XCTFail(difference)
        }
    }

    /// Stale text that scrolls on screen restyles before it shows, and the
    /// text that was on screen moves only as far as the scroll does, in
    /// steps a fling makes, slow and fast.
    func testShowingStaleTextHoldsTheTextStill() {
        let (threshold, step) = (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep)
        defer { (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (threshold, step) }
        (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (64, 96)
        let note = String(repeating: mixedNote, count: 3)
        for step: CGFloat in [30, 120] {
            let view = Self.view(note)
            view.selectedRange = NSRange(location: (note as NSString).range(of: "Intro paragraph").end, length: 0)
            view.insertText("\n\n~~~")
            view.layoutIfNeeded()
            view.restyleStale()
            // Closing the fence leaves all the text below it to restyle.
            view.deleteBackward()
            view.layoutIfNeeded()
            XCTAssertFalse(view.stale.isEmpty)
            view.contentOffset.y = max(view.contentSize.height - view.bounds.height, 0)
            view.layoutIfNeeded()
            var steps = 0
            var restyled = 0
            while !view.stale.isEmpty, view.contentOffset.y > 0, steps < 5_000 {
                guard let (first, above) = Self.firstLineShown(in: view) else { return XCTFail("no line on screen") }
                let shown = above - view.contentOffset.y
                let from = view.contentOffset.y
                let stale = view.stale
                view.contentOffset.y = max(from - step, 0)
                let by = from - view.contentOffset.y
                view.layoutIfNeeded()
                steps += 1
                if view.stale != stale { restyled += 1 }
                guard let now = Self.top(of: first, in: view) else { return XCTFail("the line on screen is gone") }
                XCTAssertEqual(
                    now - view.contentOffset.y, shown + by, accuracy: 0.5, "steps of \(step): the text on screen moved, step \(steps)")
            }
            XCTAssertGreaterThan(restyled, 0, "steps of \(step): no stale text came on screen")
            view.restyleStale()
            let text = view.textStorage.string
            if let difference = Self.difference(Self.snapshot(view), Self.snapshot(Self.view(text)), in: text as NSString) {
                XCTFail(difference)
            }
        }
    }

    /// The offset of the first line at the top of the screen, and its top
    /// in the view's content.
    static func firstLineShown(in view: QuietmarkTextView) -> (offset: Int, top: CGFloat)? {
        guard let layout = view.textLayoutManager else { return nil }
        let y = view.contentOffset.y - view.textContainerInset.top
        guard let fragment = layout.textLayoutFragment(for: CGPoint(x: 0, y: max(y, 0))) else { return nil }
        let start = layout.offset(from: layout.documentRange.location, to: fragment.rangeInElement.location)
        let frame = fragment.layoutFragmentFrame
        let line = fragment.textLineFragments.first { frame.minY + $0.typographicBounds.maxY > y }
            ?? fragment.textLineFragments.last
        guard let line else { return nil }
        return (start + line.characterRange.location, frame.minY + line.typographicBounds.minY + view.textContainerInset.top)
    }

    /// The top of the line holding `offset` in the view's content.
    static func top(of offset: Int, in view: QuietmarkTextView) -> CGFloat? {
        guard let layout = view.textLayoutManager,
            let location = layout.location(layout.documentRange.location, offsetBy: offset),
            let fragment = layout.textLayoutFragment(for: location)
        else { return nil }
        let start = layout.offset(from: layout.documentRange.location, to: fragment.rangeInElement.location)
        let within = offset - start
        let line = fragment.textLineFragments.first { NSLocationInRange(within, $0.characterRange) }
            ?? fragment.textLineFragments.last
        guard let line else { return nil }
        return fragment.layoutFragmentFrame.minY + line.typographicBounds.minY + view.textContainerInset.top
    }

    /// Applies each edit to a view through its input methods, and after
    /// each one compares its styling with a fresh view of the same text.
    /// Small paces restyle in pieces of a hundred units or so, which cut
    /// through most kinds of block, and read only the part of a block's
    /// look around what they style for any block past 64 units; one leaves
    /// pieces for the next edit, and compares only once the edits are
    /// done.
    private func check(_ edits: Edits, paces: [Pace] = Pace.allCases, file: StaticString = #filePath, line: UInt = #line) {
        for pace in paces {
            let (threshold, step) = (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep)
            let part = EditorModel.partLookThreshold
            defer {
                (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (threshold, step)
                EditorModel.partLookThreshold = part
            }
            if pace != .atOnce {
                (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (64, 96)
                EditorModel.partLookThreshold = 64
            }
            let view = Self.view(edits.start)
            var deferred = false
            for (index, edit) in edits.steps.enumerated() {
                view.selectedRange = NSRange(location: edit.at, length: 0)
                if edit.insert.isEmpty { view.deleteBackward() } else { view.insertText(edit.insert) }
                view.layoutIfNeeded()
                deferred = deferred || !view.stale.isEmpty
                if let visible = view.viewportRange {
                    let shown = view.stale.filter { NSIntersectionRange($0, visible).length > 0 }
                    XCTAssertEqual(shown, [], "\(pace), after edit \(index): stale on screen", file: file, line: line)
                }
                if pace == .editingBetweenPieces, index + 1 < edits.steps.count {
                    view.restyleStale(pieces: 2)
                    continue
                }
                view.restyleStale()
                XCTAssertEqual(view.stale, [], file: file, line: line)
                let text = view.textStorage.string
                let fresh = Self.view(text)
                if let difference = Self.difference(Self.snapshot(view), Self.snapshot(fresh), in: text as NSString) {
                    XCTFail("\(pace), after edit \(index) (\(edit)): \(difference)", file: file, line: line)
                    break
                }
            }
            if edits.start.utf16.count > max(200, QuietmarkTextView.restyleLaterThreshold * 2) {
                XCTAssertTrue(deferred, "\(pace) left nothing to restyle later", file: file, line: line)
            }
        }
    }

    /// A view of `text`, styled from whole looks, as a view just opened is.
    static func view(_ text: String) -> QuietmarkTextView {
        let (threshold, part) = (QuietmarkTextView.backgroundReadThreshold, EditorModel.partLookThreshold)
        (QuietmarkTextView.backgroundReadThreshold, EditorModel.partLookThreshold) = (.max, .max)
        defer { (QuietmarkTextView.backgroundReadThreshold, EditorModel.partLookThreshold) = (threshold, part) }
        let view = QuietmarkTextView(markdown: text)
        view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        view.layoutIfNeeded()
        return view
    }

    // MARK: Comparing

    /// The text's attributes as runs of one description each.
    static func snapshot(_ view: QuietmarkTextView) -> [(range: NSRange, attributes: String)] {
        let storage = view.textStorage
        var runs: [(range: NSRange, attributes: String)] = []
        storage.enumerateAttributes(in: NSRange(location: 0, length: storage.length)) { attributes, range, _ in
            let text = attributes.map { "\($0.key.rawValue)=\(describe($0.value))" }.sorted().joined(separator: ", ")
            if let last = runs.last, last.attributes == text, last.range.end == range.location {
                runs[runs.count - 1].range.length += range.length
            } else {
                runs.append((range, text))
            }
        }
        return runs
    }

    static func difference(
        _ got: [(range: NSRange, attributes: String)], _ want: [(range: NSRange, attributes: String)], in text: NSString
    ) -> String? {
        for index in 0..<max(got.count, want.count) {
            let a = index < got.count ? got[index] : nil
            let b = index < want.count ? want[index] : nil
            guard a?.range != b?.range || a?.attributes != b?.attributes else { continue }
            let at = min(a?.range.location ?? .max, b?.range.location ?? .max, text.length)
            let line = text.lineRange(for: NSRange(location: min(at, max(text.length - 1, 0)), length: 0))
            return """
                styled differently at \(at), on the line \(text.substring(with: line).debugDescription)
                    edited: \(a.map { "\($0.range) \($0.attributes)" } ?? "nothing")
                    fresh:  \(b.map { "\($0.range) \($0.attributes)" } ?? "nothing")
                """
        }
        return nil
    }

    private static let light = UITraitCollection(userInterfaceStyle: .light)

    /// A value's description. A card keeps its block as it was when it was
    /// styled, and the view moves it to the line it's on when it reads it,
    /// so where the block was is left out.
    static func describe(_ value: Any) -> String {
        switch value {
        case let font as UIFont:
            return "\(font.fontName) \(font.pointSize)"
        case let color as UIColor:
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            color.resolvedColor(with: light).getRed(&r, green: &g, blue: &b, alpha: &a)
            return String(format: "rgba(%.3f %.3f %.3f %.3f)", r, g, b, a)
        case let style as NSParagraphStyle:
            return "paragraph(\(style.minimumLineHeight)-\(style.maximumLineHeight) first \(style.firstLineHeadIndent)"
                + " head \(style.headIndent) tail \(style.tailIndent) before \(style.paragraphSpacingBefore))"
        case let mark as GlyphMark:
            return "glyph(\(mark.glyph) \(mark.width) \(describe(mark.font)))"
        case let mark as InlineMark:
            return "inline(\(mark.kind))"
        case let mark as LinkMark:
            return "link(\(mark.target) \(mark.tappable))"
        case let mark as LineMark:
            var parts = ["quote \(mark.quote)", "indent \(mark.indent)"]
            if let code = mark.code { parts.append("code \(code) top \(mark.roundTop) bottom \(mark.roundBottom)") }
            if let callout = mark.callout { parts.append("callout \(callout)") }
            if let table = mark.table { parts.append("table \(table)") }
            if let card = mark.card {
                let block = card.block
                let start = block.range.location
                parts.append(
                    "card \(block.kind) \(block.source.debugDescription) length \(block.range.length)"
                        + " lines \(block.lastLine - block.firstLine) caret \(Int(block.caret) - start)"
                        + " \(card.height) \(card.hosted) \(card.image != nil)")
            }
            return "line(\(parts.joined(separator: " ")))"
        default:
            return "\(value)"
        }
    }
}

/// Edits made one after another, each at a place found in the text as it
/// is by then.
struct Edits {
    struct Step: CustomStringConvertible {
        var at: Int
        var insert: String
        var description: String { insert.isEmpty ? "delete before \(at)" : "type \(insert.debugDescription) at \(at)" }
    }

    let start: String
    private(set) var text: String
    private(set) var steps: [Step] = []

    init(_ text: String) {
        start = text
        self.text = text
    }

    /// Types `insert` just after the first `anchor`.
    mutating func type(_ insert: String, after anchor: String) {
        let at = place(after: anchor)
        steps.append(Step(at: at, insert: insert))
        text = (text as NSString).replacingCharacters(in: NSRange(location: at, length: 0), with: insert)
    }

    /// Deletes the character before the end of the first `anchor`.
    mutating func delete(after anchor: String) {
        let at = place(after: anchor)
        steps.append(Step(at: at, insert: ""))
        text = (text as NSString).replacingCharacters(in: NSRange(location: at - 1, length: 1), with: "")
    }

    /// Just after the first `anchor`, or the text's start for an empty one.
    private func place(after anchor: String) -> Int {
        if anchor.isEmpty { return 0 }
        let found = (text as NSString).range(of: anchor)
        precondition(found.location != NSNotFound, "no \(anchor.debugDescription) in the text")
        return found.end
    }
}

/// A note with most of what styles: headings, inline styles, lists and
/// tasks, quotes and callouts, a table, code, formulas, a picture, a
/// diagram, line breaks, a rule, HTML tags and definitions.
let mixedNote: String = {
    let section = """
        # Title

        Intro paragraph with **bold**, *emphasis*, `code`, a [link](https://example.com), a [reference][ref] \
        and a footnote.[^n]
        A line right before a heading
        ## Second heading

        - [ ] a task
        - [x] done task
          - nested item
            1. numbered

        > A quote
        > > nested quote

        > [!NOTE]
        > A callout line

        | Left | Center | Right |
        | :--- | :---: | ---: |
        | a | bb | ccc |
        | dddd | e | f |

        ```swift
        let x = 1
        print(x)
        ```

        $$
        x^2 + y^2
        $$

        Inline math $a+b$ here.

        ![picture](images/pic.png)

        ```mermaid
        graph TD
        A-->B
        ```

        Line with a break\\
        next line

        ---

        <kbd>Cmd</kbd> and <mark>marked</mark>

        [ref]: https://example.com/ref
        [^n]: The note.

        Para before code
        ```
        plain code
        ```

        """
    return String(repeating: section + "\n", count: 4)
}()
#endif
