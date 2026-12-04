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
        let size: CGSize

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
}
#endif
