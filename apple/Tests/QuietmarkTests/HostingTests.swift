// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
@testable import Quietmark
import QuietmarkCore
import UIKit
import XCTest

/// A delegate's views laid in the text, for formulas and math blocks, kept
/// right while a long restyle runs a piece at a time.
final class HostingTests: XCTestCase {
    /// A view that fits at one size, as an app's view with constraints does.
    private final class Fixed: UIView {
        var size: CGSize

        init(_ size: CGSize) {
            self.size = size
            super.init(frame: .zero)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { nil }

        override func systemLayoutSizeFitting(_ targetSize: CGSize) -> CGSize { size }

        override func systemLayoutSizeFitting(
            _ targetSize: CGSize, withHorizontalFittingPriority horizontal: UILayoutPriority,
            verticalFittingPriority vertical: UILayoutPriority
        ) -> CGSize {
            CGSize(width: targetSize.width, height: size.height)
        }
    }

    /// Draws every formula and math block with a view of its own.
    private final class Host: QuietmarkTextViewDelegate {
        func quietmarkTextView(_ textView: QuietmarkTextView, viewFor atom: InlineAtom) -> UIView? {
            Fixed(CGSize(width: 37, height: 14))
        }

        func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView? {
            guard case .math = block.kind else { return nil }
            return Fixed(CGSize(width: 0, height: 52))
        }
    }

    /// A fence opened near the top of a long note turns the formulas and
    /// math blocks far below it into code, and closing it brings them back,
    /// both a piece at a time. Between pieces no view shows over text that
    /// still has its old look; once done, the views are where a fresh
    /// view puts them.
    func testAFenceFarAboveHostedItems() {
        var edits = Edits(String(repeating: mixedNote, count: 4))
        edits.type("\n\n~~~", after: "Intro paragraph")
        edits.delete(after: "Intro paragraph\n\n~~~")
        edits.type("~", after: "Intro paragraph\n\n~~")
        check(edits, smallPieces: false)
        check(edits, smallPieces: true)
    }

    /// Typing through a note, with pieces small enough that most edits
    /// leave some.
    func testTypingThroughANoteInSmallPieces() {
        var edits = Edits(mixedNote)
        for anchor in ["# Title", "Inline math $a", "x^2", "**bold**", "graph TD"] {
            edits.type("z", after: anchor)
        }
        edits.type("\n\n~~~", after: "Intro paragraph")
        edits.delete(after: "Intro paragraph\n\n~~~")
        check(edits, smallPieces: true)
    }

    private func check(_ edits: Edits, smallPieces: Bool, file: StaticString = #filePath, line: UInt = #line) {
        let (threshold, step) = (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep)
        defer { (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (threshold, step) }
        if smallPieces {
            (QuietmarkTextView.restyleLaterThreshold, QuietmarkTextView.restyleStep) = (64, 96)
        }
        let pace = smallPieces ? "small pieces" : "pieces"
        let host = Host()
        let view = Self.view(edits.start, host: host)
        XCTAssertFalse(view.hostedViews().isEmpty, "no views to host", file: file, line: line)
        var deferred = false
        for (index, edit) in edits.steps.enumerated() {
            view.selectedRange = NSRange(location: edit.at, length: 0)
            if edit.insert.isEmpty { view.deleteBackward() } else { view.insertText(edit.insert) }
            view.layoutIfNeeded()
            deferred = deferred || !view.stale.isEmpty
            var piece = 0
            while true {
                if let shown = Self.shownOverStale(view) {
                    XCTFail("\(pace), edit \(index) (\(edit)), piece \(piece): \(shown)", file: file, line: line)
                    return
                }
                guard !view.stale.isEmpty else { break }
                view.restyleStale(pieces: 1)
                view.layoutIfNeeded()
                piece += 1
            }
            let text = view.textStorage.string
            let fresh = Self.view(text, host: host)
            Self.layOutAll(view)
            if let difference = RestyleTests.difference(
                RestyleTests.snapshot(view), RestyleTests.snapshot(fresh), in: text as NSString)
            {
                XCTFail("\(pace), after edit \(index) (\(edit)): \(difference)", file: file, line: line)
                return
            }
            let (got, want) = (Self.places(view), Self.places(fresh))
            if got != want {
                let gone = want.filter { !got.contains($0) }, extra = got.filter { !want.contains($0) }
                XCTFail("\(pace), after edit \(index) (\(edit)): views differ, missing \(gone), extra \(extra)",
                        file: file, line: line)
                return
            }
        }
        XCTAssertTrue(deferred, "\(pace) left nothing to restyle later", file: file, line: line)
    }

    /// A view hosting every formula and math block, laid out whole so that
    /// every view has its place.
    private static func view(_ text: String, host: Host) -> QuietmarkTextView {
        let view = RestyleTests.view(text)
        view.editorDelegate = host
        view.reloadAllHostedViews()
        layOutAll(view)
        return view
    }

    private static func layOutAll(_ view: QuietmarkTextView) {
        guard let layout = view.textLayoutManager else { return }
        layout.ensureLayout(for: layout.documentRange)
        view.setNeedsLayout()
        view.layoutIfNeeded()
    }

    /// A view in sight over text still styled as it was before an edit.
    private static func shownOverStale(_ view: QuietmarkTextView) -> String? {
        for item in view.hostedViews() where item.view.superview === view && !item.view.isHidden {
            if let range = view.stale.first(where: { $0.location <= item.location && item.location < $0.end }) {
                return "a view at \(item.location) shows over stale text \(range)"
            }
        }
        return nil
    }

    private struct Place: Equatable, CustomStringConvertible {
        var location: Int
        var inline: Bool
        var frame: CGRect
        var shown: Bool

        var description: String { "\(inline ? "atom" : "card") at \(location) \(shown ? "\(frame)" : "hidden")" }
    }

    /// Where each view sits, in text order.
    private static func places(_ view: QuietmarkTextView) -> [Place] {
        view.hostedViews()
            .map { item in
                let shown = item.view.superview === view && !item.view.isHidden
                return Place(
                    location: item.location, inline: item.inline, frame: shown ? item.view.frame.integral : .zero,
                    shown: shown)
            }
            .sorted { ($0.location, $0.inline ? 1 : 0) < ($1.location, $1.inline ? 1 : 0) }
    }

    // MARK: Directives

    /// Draws what the test says, and counts what the editor tells it.
    private final class Directives: QuietmarkTextViewDelegate {
        var block: (DrawnBlock) -> UIView? = { _ in nil }
        var atom: (InlineAtom) -> UIView? = { _ in nil }
        var allows: (URL) -> Bool = { _ in false }
        var blocks: [DrawnBlock] = []
        var atoms: [InlineAtom] = []
        var changes = 0

        func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView? {
            blocks.append(block)
            return self.block(block)
        }

        func quietmarkTextView(_ textView: QuietmarkTextView, viewFor atom: InlineAtom) -> UIView? {
            atoms.append(atom)
            return self.atom(atom)
        }

        func quietmarkTextView(_ textView: QuietmarkTextView, allowsFileURL url: URL) -> Bool { allows(url) }

        func quietmarkTextViewDidChangeDirectives(_ textView: QuietmarkTextView) { changes += 1 }
    }

    private static var directiveOptions: Options {
        var options = noteOptions()
        options.directives = [
            DirectiveRule(name: "card", forms: [.container]),
            DirectiveRule(name: "video", forms: [.leaf]),
            DirectiveRule(name: "abbr", forms: [.text]),
        ]
        return options
    }

    /// A view of `text` drawing the directives `host` gives views for,
    /// laid out whole.
    private static func view(_ text: String, directives host: Directives, inset: UIEdgeInsets? = nil) -> QuietmarkTextView {
        let view = QuietmarkTextView(options: directiveOptions)
        view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        if let inset { view.textContainerInset = inset }
        view.editorDelegate = host
        view.markdown = text
        layOutAll(view)
        return view
    }

    private static func name(_ block: DrawnBlock) -> String? {
        guard case .directive(let name, _, _) = block.kind else { return nil }
        return name
    }

    /// The mark on the character that keeps the hosted item's space.
    private static func hostedMark(_ view: QuietmarkTextView) -> (index: Int, mark: GlyphMark)? {
        var found: (Int, GlyphMark)?
        view.textStorage.enumerateAttribute(.quietmarkGlyph, in: NSRange(location: 0, length: view.textStorage.length)) {
            value, range, stop in
            if let mark = value as? GlyphMark, mark.hosted {
                found = (range.location, mark)
                stop.pointee = true
            }
        }
        return found
    }

    /// The card drawn on the line at `location`.
    private static func card(_ view: QuietmarkTextView, at location: Int) -> CardMark? {
        (view.textStorage.attribute(.quietmarkLine, at: location, effectiveRange: nil) as? LineMark)?.card
    }

    /// The laid-out line holding the character at `index`, and where its
    /// layout fragment is in the text container.
    private static func line(_ view: QuietmarkTextView, at index: Int) -> (line: NSTextLineFragment, origin: CGPoint, start: Int)? {
        guard let layout = view.textLayoutManager,
              let location = layout.location(layout.documentRange.location, offsetBy: index),
              let fragment = layout.textLayoutFragment(for: location)
        else { return nil }
        let start = layout.offset(from: layout.documentRange.location, to: fragment.rangeInElement.location)
        guard let line = fragment.textLineFragments.first(where: { $0.characterRange.contains(index - start) }) else { return nil }
        return (line, fragment.layoutFragmentFrame.origin, start)
    }

    /// Where the character at `index` starts across its line, in the
    /// text container.
    private static func x(_ view: QuietmarkTextView, at index: Int) -> CGFloat? {
        guard let (line, origin, start) = line(view, at: index) else { return nil }
        let local = index - start
        return origin.x + line.typographicBounds.minX + (line.glyphStarts([local])[local] ?? 0)
    }

    /// The height of the line holding the character at `index`.
    private static func lineHeight(_ view: QuietmarkTextView, at index: Int) -> CGFloat? {
        line(view, at: index)?.line.typographicBounds.height
    }

    /// Each form the app registered asks for a view from the core's own
    /// data, and the editor lists the directive under an id.
    func testDirectivesAskForViewsInEachForm() throws {
        let pill = Fixed(CGSize(width: 90, height: 14))
        let video = Fixed(CGSize(width: 0, height: 80))
        let card = Fixed(CGSize(width: 0, height: 150))
        let host = Directives()
        host.atom = { _ in pill }
        host.block = { block in
            switch Self.name(block) {
            case "video": return video
            case "card": return card
            default: return nil
            }
        }
        let text = "Say :abbr[HT]{k=v} here\n\n::video[Intro]{src=a.mp4}\n\n:::card{n=1}\nbody\n:::\n\nend"
        let view = Self.view(text, directives: host)
        let atom = try XCTUnwrap(host.atoms.last)
        guard case .directive(let directive) = atom.kind else { return XCTFail("not a directive: \(atom)") }
        XCTAssertEqual(directive.name, "abbr")
        XCTAssertEqual(directive.form, .text)
        XCTAssertEqual(atom.range, NSRange(location: 4, length: 14))
        // Counted from the text's start, as the item is.
        XCTAssertEqual(directive.range, TextRange(from: 4, to: 18))
        XCTAssertEqual(directive.label?.text, "HT")
        XCTAssertEqual(Self.hostedMark(view)?.mark.width, 90)
        XCTAssertTrue(pill.superview === view)
        XCTAssertFalse(pill.isHidden)
        XCTAssertEqual(pill.frame.width, 90)

        XCTAssertEqual(Set(host.blocks.compactMap(Self.name)), ["video", "card"])
        XCTAssertEqual(video.frame.height, 80)
        XCTAssertEqual(card.frame.height, 150)

        XCTAssertEqual(view.directives.map(\.name), ["abbr", "video", "card"])
        XCTAssertEqual(host.changes, 1)
        XCTAssertEqual(view.directive(at: 4, form: .text)?.directive.range, TextRange(from: 0, to: 14))
        let videoAt = (text as NSString).range(of: "::video").location
        XCTAssertEqual(view.directive(at: videoAt, form: .leaf)?.name, "video")
        XCTAssertNil(view.directive(at: videoAt, form: .container))
        let cardAt = (text as NSString).range(of: ":::card").location
        XCTAssertEqual(view.directive(at: cardAt, form: .container)?.content, "body")
    }

    /// A name or a form the app didn't register stays source, and asks for
    /// no view.
    func testAnUnregisteredDirectiveStaysSource() {
        let host = Directives()
        host.atom = { _ in Fixed(CGSize(width: 40, height: 14)) }
        host.block = { _ in Fixed(CGSize(width: 0, height: 100)) }
        let view = Self.view("Say :other[HT] and ::abbr[x]\n\n:::video\nbody\n:::\n\nend", directives: host)
        XCTAssertTrue(host.atoms.isEmpty)
        XCTAssertTrue(host.blocks.isEmpty)
        XCTAssertTrue(view.directives.isEmpty)
        XCTAssertNil(Self.hostedMark(view))
        XCTAssertEqual(host.changes, 0)
    }

    /// Before the app sizes its view, an inline directive keeps its
    /// label's width and a block a line's height, so the text moves less
    /// when the view shows.
    func testAnUnsizedViewKeepsRoomForItsItem() throws {
        let pill = Fixed(.zero)
        let card = Fixed(.zero)
        let host = Directives()
        host.atom = { _ in pill }
        host.block = { _ in card }
        let text = "Say :abbr[HT] here\n\n:::card\nbody\n:::\n\nend"
        let view = Self.view(text, directives: host)
        let plain = RestyleTests.view("Say HT here")
        Self.layOutAll(plain)
        let here = (text as NSString).range(of: " here").location
        let want = try XCTUnwrap(Self.x(plain, at: 6))
        XCTAssertEqual(try XCTUnwrap(Self.x(view, at: here)), want, accuracy: 1)
        let cardAt = (text as NSString).range(of: ":::card").location
        let lineHeight = view.styleContextLineHeight
        XCTAssertEqual(Self.card(view, at: cardAt)?.height, lineHeight + Cards.margin * 2)

        pill.size = CGSize(width: 50, height: 14)
        card.size = CGSize(width: 0, height: 120)
        view.reloadHostedViews { _ in true }
        Self.layOutAll(view)
        XCTAssertEqual(Self.hostedMark(view)?.mark.width, 50)
        XCTAssertEqual(Self.card(view, at: cardAt)?.height, 120 + Cards.margin * 2)
        XCTAssertEqual(pill.frame.width, 50)
        XCTAssertEqual(card.frame.height, 120)
    }

    /// An inline view taller than its line grows that line, and only that
    /// one, and shows whole, on the text's middle.
    func testATallInlineViewGrowsItsLine() throws {
        let pill = Fixed(CGSize(width: 60, height: 120))
        let host = Directives()
        host.atom = { _ in pill }
        let words = Array(repeating: "words", count: 40).joined(separator: " ")
        let text = "Before\n\n\(words) :abbr[HT] \(words)\n\nAfter"
        let view = Self.view(text, directives: host)
        let plainHeight = try XCTUnwrap(Self.lineHeight(view, at: 0))
        XCTAssertLessThan(plainHeight, 120)
        let (index, mark) = try XCTUnwrap(Self.hostedMark(view))
        let grown = try XCTUnwrap(Self.lineHeight(view, at: index))
        XCTAssertGreaterThanOrEqual(grown, 120, "the line is \(grown) points")
        // The paragraph's other lines and the next paragraph keep theirs.
        XCTAssertEqual(try XCTUnwrap(Self.lineHeight(view, at: 10)), plainHeight)
        let last = (text as NSString).range(of: "words\n\nAfter").location
        XCTAssertEqual(try XCTUnwrap(Self.lineHeight(view, at: last)), plainHeight)
        XCTAssertEqual(try XCTUnwrap(Self.lineHeight(view, at: text.utf16.count - 1)), plainHeight)
        // Whole, inside its line, on the text's middle.
        let (line, origin, _) = try XCTUnwrap(Self.line(view, at: index))
        let top = view.textContainerInset.top + origin.y + line.typographicBounds.minY
        XCTAssertEqual(pill.frame.height, 120)
        XCTAssertGreaterThanOrEqual(pill.frame.minY, top - 1)
        XCTAssertLessThanOrEqual(pill.frame.maxY, top + grown + 1)
        let middle = view.textContainerInset.top + origin.y + mark.baseline(on: line) - mark.font.xHeight / 2
        XCTAssertEqual(pill.frame.midY, middle, accuracy: 1)
        // The words around it sit on the same baseline.
        XCTAssertEqual(mark.baseline(on: line), line.typographicBounds.minY + line.glyphOrigin.y - (mark.rise ?? 0))

        // Shrunk back, the line is as before.
        pill.size = CGSize(width: 60, height: 14)
        view.reloadHostedViews { _ in true }
        Self.layOutAll(view)
        XCTAssertEqual(try XCTUnwrap(Self.lineHeight(view, at: index)), plainHeight)
    }

    /// Where the line holding `index` is on screen, from the view's top.
    private static func onScreen(_ view: QuietmarkTextView, at index: Int) -> CGFloat? {
        guard let (line, origin, _) = line(view, at: index) else { return nil }
        return view.textContainerInset.top + origin.y + line.typographicBounds.minY - view.contentOffset.y
    }

    /// A view above the first line in sight that grows, as a card or a
    /// line's own view, leaves the text in sight where it was.
    func testAViewGrowingAboveTheScreenKeepsTheTextInSightStill() throws {
        let card = Fixed(CGSize(width: 0, height: 120))
        let pill = Fixed(CGSize(width: 40, height: 14))
        let host = Directives()
        host.atom = { _ in pill }
        host.block = { _ in card }
        let after = (1...80).map { "Line \($0)" }.joined(separator: "\n\n")
        let text = ":::card\nbody\n:::\n\nSay :abbr[HT] here\n\n\(after)"
        let view = Self.view(text, directives: host)
        let first = (text as NSString).range(of: "Line 5\n").location
        let (line, origin, _) = try XCTUnwrap(Self.line(view, at: first))
        view.contentOffset.y = view.textContainerInset.top + origin.y + line.typographicBounds.minY - 3
        view.layoutIfNeeded()
        let shown = try XCTUnwrap(Self.onScreen(view, at: first))
        let scrolled = view.contentOffset.y

        card.size.height = 300
        view.reloadHostedViews { _ in true }
        view.layoutIfNeeded()
        XCTAssertEqual(try XCTUnwrap(Self.onScreen(view, at: first)), shown, accuracy: 0.5)
        XCTAssertEqual(view.contentOffset.y, scrolled + 180, accuracy: 0.5)

        pill.size.height = 200
        view.reloadHostedViews { _ in true }
        view.layoutIfNeeded()
        XCTAssertEqual(try XCTUnwrap(Self.onScreen(view, at: first)), shown, accuracy: 0.5)
        XCTAssertGreaterThan(view.contentOffset.y, scrolled + 180)
    }

    /// A view that grows in sight moves the text below it, and not the
    /// text above it.
    func testAViewGrowingInSightKeepsTheTextAboveStill() throws {
        let card = Fixed(CGSize(width: 0, height: 120))
        let host = Directives()
        host.block = { _ in card }
        let before = (1...6).map { "Line \($0)" }.joined(separator: "\n\n")
        let after = (7...80).map { "Line \($0)" }.joined(separator: "\n\n")
        let text = "\(before)\n\n:::card\nbody\n:::\n\n\(after)"
        let view = Self.view(text, directives: host)
        let top = (text as NSString).range(of: "Line 1").location
        let shown = try XCTUnwrap(Self.onScreen(view, at: top))
        card.size.height = 300
        view.reloadHostedViews { _ in true }
        view.layoutIfNeeded()
        XCTAssertEqual(try XCTUnwrap(Self.onScreen(view, at: top)), shown, accuracy: 0.5)
        XCTAssertEqual(view.contentOffset.y, -view.adjustedContentInset.top, accuracy: 0.5)
    }

    /// Every view sits inside the text's area, clear of the inset around
    /// it, which scrolls with the text.
    func testViewsStayInsideTheTextsArea() {
        let inset = UIEdgeInsets(top: 20, left: 16, bottom: 30, right: 24)
        let host = Directives()
        var views: [UIView] = []
        host.atom = { _ in
            let view = Fixed(CGSize(width: 2_000, height: 14))
            views.append(view)
            return view
        }
        host.block = { _ in
            let view = Fixed(CGSize(width: 0, height: 200))
            views.append(view)
            return view
        }
        let words = Array(repeating: "words", count: 30).joined(separator: " ")
        let view = Self.view(":::card\nbody\n:::\n\n\(words) :abbr[HT]\n\n:::card\nend\n:::", directives: host, inset: inset)
        XCTAssertEqual(views.count, 3)
        let area = CGRect(
            x: inset.left, y: inset.top, width: view.bounds.width - inset.left - inset.right,
            height: view.contentSize.height - inset.top - inset.bottom)
        for shown in views where !shown.isHidden {
            XCTAssertTrue(area.contains(shown.frame), "\(shown.frame) is out of \(area)")
        }
    }

    /// The delegate hears when a directive comes, goes or reads
    /// differently, and not when text typed elsewhere only moves it.
    func testTheDelegateHearsWhenADirectiveReadsDifferently() {
        let host = Directives()
        host.atom = { _ in Fixed(CGSize(width: 40, height: 14)) }
        host.block = { _ in Fixed(CGSize(width: 0, height: 100)) }
        let view = Self.view("Say :abbr[HT] here\n\n:::card\nbody\n:::\n\nend", directives: host)
        XCTAssertEqual(host.changes, 1)
        let ids = view.directives.map(\.id)
        func type(_ text: String, at location: Int, replacing length: Int = 0) {
            view.selectedRange = NSRange(location: location, length: length)
            view.insertText(text)
        }
        type(" more", at: view.textStorage.length)
        type("Now ", at: 0)
        XCTAssertEqual(host.changes, 1)
        XCTAssertEqual(view.directives.map(\.id), ids)
        let label = (view.textStorage.string as NSString).range(of: "HT")
        type("HTML", at: label.location, replacing: label.length)
        XCTAssertEqual(host.changes, 2)
        XCTAssertEqual(view.directives.first?.directive.label?.text, "HTML")
        XCTAssertEqual(view.directives.first?.id, ids[0])
        // Taking its first character away ends it.
        let start = (view.textStorage.string as NSString).range(of: ":abbr").location
        view.selectedRange = NSRange(location: start, length: 1)
        view.deleteBackward()
        XCTAssertEqual(host.changes, 3)
        XCTAssertEqual(view.directives.map(\.id), [ids[1]])
        // A whole new text matches by what each reads. Only moving the
        // card is no news; a new directive is.
        view.markdown = "Top\n\n:::card\nbody\n:::"
        XCTAssertEqual(host.changes, 3)
        XCTAssertEqual(view.directives.map(\.id), [ids[1]])
        view.markdown = "Top :abbr[New]\n\n:::card\nbody\n:::"
        XCTAssertEqual(host.changes, 4)
        XCTAssertEqual(view.directives.last?.id, ids[1])
        XCTAssertFalse(ids.contains(view.directives[0].id))
        // Registering none forgets them.
        view.options = noteOptions()
        XCTAssertEqual(host.changes, 5)
        XCTAssertTrue(view.directives.isEmpty)
    }

    /// A mark over a directive's text keeps it from reading as one, as it
    /// does any Markdown there, and the delegate hears it go and come back.
    func testAMarkOverADirectiveTakesItAway() {
        let host = Directives()
        host.atom = { _ in Fixed(CGSize(width: 40, height: 14)) }
        host.block = { _ in Fixed(CGSize(width: 0, height: 100)) }
        let view = Self.view("Say :abbr[HT] here\n\n:::card\nbody\n:::\n\nend", directives: host)
        XCTAssertEqual(host.changes, 1)
        let card = view.directives[1].id
        let abbr = (view.textStorage.string as NSString).range(of: ":abbr[HT]")
        view.marks = [Mark(id: "pill", range: TextRange(abbr), kind: "file")]
        XCTAssertEqual(host.changes, 2)
        XCTAssertEqual(view.directives.map(\.id), [card])
        view.marks = []
        XCTAssertEqual(host.changes, 3)
        XCTAssertEqual(view.directives.map(\.name), ["abbr", "card"])
        XCTAssertEqual(view.directives[1].id, card)
    }

    /// Text that reaches into a mark some way the view didn't widen takes
    /// all of it, and a directive after it still reads its own source.
    func testAnEditIntoAMarkKeepsTheDirectivesAfterItRight() {
        let host = Directives()
        host.atom = { _ in Fixed(CGSize(width: 40, height: 14)) }
        let view = Self.view("A pill then :abbr[HT] end", directives: host)
        let pill = (view.textStorage.string as NSString).range(of: "pill")
        view.marks = [Mark(id: "pill", range: TextRange(pill), kind: "file")]
        let id = view.directives.first?.id
        // As the system edits: the characters, then word of the change.
        view.textStorage.replaceCharacters(in: NSRange(location: 0, length: pill.location + 1), with: "B")
        view.delegate?.textViewDidChange?(view)
        XCTAssertEqual(view.markdown, "B then :abbr[HT] end")
        XCTAssertEqual(view.directives.map(\.source), [":abbr[HT]"])
        XCTAssertEqual(view.directives.first?.id, id)
    }

    /// Undo and redo take a mark and put it back with its text, which
    /// spells no directive.
    func testRedoingAMarkKeepsTheDirectiveItSpellsAway() throws {
        let host = Directives()
        host.atom = { _ in Fixed(CGSize(width: 40, height: 14)) }
        let view = Self.view("Say  here", directives: host)
        let undo = try XCTUnwrap(view.undoManager)
        undo.groupsByEvent = false
        view.selectedRange = NSRange(location: 4, length: 0)
        view.insertMark(id: "f", kind: "file", text: ":abbr[HT]")
        XCTAssertEqual(view.directives.map(\.name), [])
        undo.undo()
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        XCTAssertEqual(view.markdown, "Say  here")
        undo.redo()
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        XCTAssertEqual(view.markdown, "Say :abbr[HT] here")
        XCTAssertEqual(view.marks.count, 1)
        XCTAssertEqual(view.directives.map(\.name), [])
    }

    /// Editing a directive's source puts the caret where it says, which
    /// shows the source.
    func testEditingADirectivesSourceShowsIt() throws {
        let host = Directives()
        host.block = { _ in Fixed(CGSize(width: 0, height: 100)) }
        let text = "Top\n\n:::card{n=1}\nbody\n:::\n\nend"
        let view = Self.view(text, directives: host)
        let entry = try XCTUnwrap(view.directives.first)
        XCTAssertNotNil(Self.card(view, at: entry.location))
        XCTAssertTrue(view.editDirectiveSource(id: entry.id))
        XCTAssertEqual(view.selectedRange, NSRange(location: entry.location + Int(entry.directive.caret), length: 0))
        // A view out of a window can't take the keyboard, so the source
        // shows only where it can.
        if view.isFirstResponder {
            XCTAssertNil(Self.card(view, at: entry.location))
        }
        XCTAssertFalse(view.editDirectiveSource(id: -1))
        view.isEditable = false
        XCTAssertFalse(view.editDirectiveSource(id: entry.id))
    }

    /// A picture refused as a file loads once the delegate allows it and
    /// the editor tries again.
    func testReloadingImagesTriesARefusedPictureAgain() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let picture = folder.appendingPathComponent("allowed.png")
        let image = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 40)).image { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 40, height: 40))
        }
        try XCTUnwrap(image.pngData()).write(to: picture)
        var allowed = false
        let host = Directives()
        host.allows = { _ in allowed }
        let view = Self.view("![A picture](\(picture.absoluteString))\n\nend", directives: host)
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        XCTAssertNil(Self.card(view, at: 0)?.image)
        allowed = true
        view.reloadImages()
        let deadline = Date().addingTimeInterval(10)
        while Self.card(view, at: 0)?.image == nil, Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        XCTAssertNotNil(Self.card(view, at: 0)?.image)
    }
}

extension QuietmarkTextView {
    /// A line of body text's height.
    var styleContextLineHeight: CGFloat {
        StyleContext(theme: theme, traits: traitCollection).lineHeight
    }
}
#endif
