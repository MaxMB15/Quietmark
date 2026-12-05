// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
@testable import Quietmark
import QuietmarkCore
import UIKit
import XCTest

/// A view's marks: what the delegate hears as they come and go, how they
/// draw, and the edits the corpus can't press, as composing and an edit
/// that reaches the text some way the view didn't see coming.
final class ViewMarksTests: XCTestCase {
    private let mention = "Ask @main.rs now"

    private func mark(_ id: String, _ from: Int, _ to: Int, _ kind: String = "file") -> Mark {
        Mark(id: id, range: TextRange(from: UInt32(from), to: UInt32(to)), kind: kind)
    }

    private func caret(_ at: Int) -> NSRange { NSRange(location: at, length: 0) }

    /// Lets what waits on the main queue run.
    private func drain() {
        let drained = expectation(description: "the main queue")
        DispatchQueue.main.async { drained.fulfill() }
        wait(for: [drained], timeout: 5)
    }

    private func held(_ view: TestTextView, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(view.model.document.text(), view.textStorage.string, "the document's text", file: file, line: line)
        XCTAssertEqual(view.model.document.marks(), view.marks, "the document's marks", file: file, line: line)
    }

    func testSettingMarksTellsNothingAndTakesTheCaretOutOfThem() {
        let view = TestTextView.make(mention, selection: caret(6))
        view.marks = [mark("a", 4, 12)]
        XCTAssertEqual(view.spy.events, [])
        XCTAssertEqual(view.selectedRange, caret(4))
        XCTAssertEqual(view.marks, [mark("a", 4, 12)])
        held(view)
        view.marks = []
        XCTAssertEqual(view.spy.events, [])
        held(view)
    }

    func testSettingTheTextWithMarksTellsNothingAndClearsUndo() {
        let view = TestTextView.make("one", selection: caret(3))
        view.undo.beginUndoGrouping()
        view.insertText("x")
        view.undo.endUndoGrouping()
        view.spy.events.removeAll()
        view.setMarkdown(mention, marks: [mark("a", 4, 12)])
        XCTAssertEqual(view.spy.events, [])
        XCTAssertFalse(view.undo.canUndo)
        XCTAssertEqual(view.marks, [mark("a", 4, 12)])
        held(view)
    }

    func testALongTextReadOffTheMainThreadKeepsTheMarksSetLast() {
        let threshold = QuietmarkTextView.backgroundReadThreshold
        QuietmarkTextView.backgroundReadThreshold = 10
        defer { QuietmarkTextView.backgroundReadThreshold = threshold }
        let view = TestTextView(markdown: "", options: noteOptions())
        view.editorDelegate = view.spy
        view.setMarkdown(mention, marks: [mark("a", 4, 12)])
        XCTAssertEqual(view.marks, [mark("a", 4, 12)])
        view.marks = [mark("b", 0, 3, "word")]
        XCTAssertEqual(view.marks, [mark("b", 0, 3, "word")])
        let deadline = Date(timeIntervalSinceNow: 5)
        while view.textStorage.string != mention, Date() < deadline {
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.01))
        }
        XCTAssertEqual(view.textStorage.string, mention)
        XCTAssertEqual(view.marks, [mark("b", 0, 3, "word")])
        XCTAssertEqual(view.spy.events, [])
        held(view)
    }

    func testInsertingAMarkTellsOfTheChangeThenTheSelectionAndUndoesWhole() {
        let view = TestTextView.make("Ask  now", selection: caret(4))
        view.insertMark(id: "f", kind: "file", text: "@main.rs")
        XCTAssertEqual(view.spy.events, ["change", "selection"])
        XCTAssertEqual(view.textStorage.string, mention)
        XCTAssertEqual(view.marks, [mark("f", 4, 12)])
        XCTAssertEqual(view.selectedRange, caret(12))
        held(view)

        view.undo.undo()
        drain()
        XCTAssertEqual(view.textStorage.string, "Ask  now")
        XCTAssertEqual(view.marks, [])
        held(view)

        view.undo.redo()
        drain()
        XCTAssertEqual(view.textStorage.string, mention)
        XCTAssertEqual(view.marks, [mark("f", 4, 12)])
        held(view)
    }

    func testInsertingAMarkWithNoTextDoesNothing() {
        let view = TestTextView.make("Ask  now", selection: caret(4))
        view.insertMark(id: "f", kind: "file", text: "")
        XCTAssertEqual(view.spy.events, [])
        XCTAssertEqual(view.textStorage.string, "Ask  now")
        XCTAssertFalse(view.undo.canUndo)
    }

    /// An arrow key's step in from one edge goes on to the other, a
    /// selection's end too, and a touch goes to the nearer edge.
    func testAStepIntoAMarkGoesOverItAndATouchToItsNearerEdge() {
        let model = EditorModel(text: mention, options: noteOptions(), marks: [mark("a", 4, 12)])
        func settle(_ selection: NSRange, from last: NSRange, byTouch: Bool) -> NSRange {
            QuietmarkTextView.settle(selection, from: last, byTouch: byTouch, model: model)
        }
        XCTAssertEqual(settle(caret(5), from: caret(4), byTouch: false), caret(12))
        XCTAssertEqual(settle(caret(11), from: caret(12), byTouch: false), caret(4))
        XCTAssertEqual(settle(NSRange(location: 0, length: 11), from: NSRange(location: 0, length: 12), byTouch: false),
                       NSRange(location: 0, length: 4))
        XCTAssertEqual(settle(caret(5), from: caret(12), byTouch: true), caret(4))
        XCTAssertEqual(settle(caret(10), from: caret(4), byTouch: true), caret(12))
        XCTAssertEqual(settle(caret(10), from: caret(0), byTouch: false), caret(12))
        XCTAssertEqual(settle(caret(2), from: caret(4), byTouch: false), caret(2))
    }

    func testAMarkDrawsInItsKindsColoursAtTheTextsOwnSize() throws {
        let view = TestTextView.make(mention, selection: caret(0))
        let font = view.textStorage.attribute(.font, at: 6, effectiveRange: nil) as? UIFont
        view.markStyles = ["file": QuietmarkMarkStyle(background: .red, foreground: .blue, cornerRadius: 4)]
        view.marks = [mark("a", 4, 12), mark("w", 13, 16, "word")]
        var run = NSRange()
        let look = view.textStorage.attribute(.quietmarkMark, at: 6, effectiveRange: &run) as? MarkLook
        XCTAssertEqual(run, NSRange(location: 4, length: 8))
        XCTAssertEqual(look?.cornerRadius, 4)
        XCTAssertEqual(view.textStorage.attribute(.foregroundColor, at: 6, effectiveRange: nil) as? UIColor, .blue)
        XCTAssertEqual(view.textStorage.attribute(.font, at: 6, effectiveRange: nil) as? UIFont, font)
        // A kind with no style draws as plain text.
        XCTAssertNil(view.textStorage.attribute(.quietmarkMark, at: 14, effectiveRange: nil))

        view.markStyles = [:]
        XCTAssertNil(view.textStorage.attribute(.quietmarkMark, at: 6, effectiveRange: nil))
        XCTAssertNotEqual(view.textStorage.attribute(.foregroundColor, at: 6, effectiveRange: nil) as? UIColor, .blue)
        XCTAssertEqual(view.spy.events, [])
    }

    func testAMarkFillsItsBackground() throws {
        let view = TestTextView.make(mention, selection: caret(0))
        let red = UIColor(red: 1, green: 0, blue: 0, alpha: 1)
        view.markStyles = ["file": QuietmarkMarkStyle(background: red)]
        view.marks = [mark("a", 4, 12)]
        view.layoutIfNeeded()
        let range = try XCTUnwrap(view.textRange(for: NSRange(location: 4, length: 8)))
        let rect = view.firstRect(for: range)
        // The fragments draw as they do on screen, placed as the view
        // places them.
        let layout = try XCTUnwrap(view.textLayoutManager)
        let inset = view.textContainerInset
        let image = UIGraphicsImageRenderer(bounds: view.bounds).image { context in
            UIColor.white.setFill()
            context.fill(view.bounds)
            layout.enumerateTextLayoutFragments(from: layout.documentRange.location, options: .ensuresLayout) {
                let origin = $0.layoutFragmentFrame.origin
                $0.draw(at: CGPoint(x: origin.x + inset.left, y: origin.y + inset.top), in: context.cgContext)
                return true
            }
        }
        // Just before the mark's first character, where its fill reaches
        // past the text, and well before it.
        XCTAssertEqual(try pixel(image, at: CGPoint(x: rect.minX - 1, y: rect.midY)), red)
        XCTAssertNotEqual(try pixel(image, at: CGPoint(x: rect.minX - 8, y: rect.midY)), red)
    }

    /// A mark's fill goes where the mark goes, in what the view shows. A
    /// letter typed before it moves the fill by that letter's width; a new
    /// paragraph above another moves that one's fill a line down; a mark
    /// inserted shows its fill, its undo takes it, and redo brings it back.
    func testAMarksFillFollowsItAsTheTextMoves() throws {
        let view = TestTextView.make("Ask @main.rs now\n\nSee @lib.rs too", selection: caret(0))
        view.markStyles = ["file": QuietmarkMarkStyle(background: red)]
        view.marks = [mark("a", 4, 12), mark("b", 22, 29)]
        let row = try rect(view, 4).midY
        let before = try XCTUnwrap(try Pixels(shown(view)).firstFill(row: row), "the fill before")

        type(view, "x")
        XCTAssertEqual(view.marks, [mark("a", 5, 13), mark("b", 23, 30)])
        let width = try rect(view, 0).width
        let after = try XCTUnwrap(try Pixels(shown(view)).firstFill(row: row), "the fill after")
        XCTAssertGreaterThan(width, 4)
        XCTAssertEqual(after - before, width, accuracy: 1)

        // The second's paragraph isn't read again; it only moves down.
        let old = try rect(view, 23)
        view.selectedRange = caret(17)
        type(view, "\n")
        let moved = try XCTUnwrap(view.marks.first { $0.id == "b" }).range.from
        XCTAssertGreaterThan(moved, 23)
        let new = try rect(view, Int(moved))
        XCTAssertGreaterThan(new.midY, old.maxY)
        var pixels = try Pixels(shown(view))
        XCTAssertNotNil(pixels.firstFill(row: new.midY), "the fill where it moved")
        XCTAssertNil(pixels.firstFill(row: old.midY), "the fill where it was")

        // One inserted after a space, so no letter's ink is where its fill
        // shows past it.
        view.selectedRange = caret(view.textStorage.length)
        type(view, " ")
        let end = view.textStorage.length
        view.insertMark(id: "c", kind: "file", text: "@x.rs")
        XCTAssertEqual(view.marks.last, mark("c", end, end + 5))
        let spot = try rect(view, end)
        pixels = try Pixels(shown(view))
        XCTAssertTrue(pixels.filled(at: CGPoint(x: spot.minX - 1, y: spot.midY)), "the inserted mark's fill")
        view.undo.undo()
        drain()
        XCTAssertEqual(view.marks.count, 2)
        pixels = try Pixels(shown(view))
        XCTAssertFalse(pixels.filled(at: CGPoint(x: spot.minX - 1, y: spot.midY)), "the fill its undo took")
        view.undo.redo()
        drain()
        XCTAssertEqual(view.marks.count, 3)
        pixels = try Pixels(shown(view))
        XCTAssertTrue(pixels.filled(at: CGPoint(x: spot.minX - 1, y: spot.midY)), "the fill redo brought back")
    }

    private let red = UIColor(red: 1, green: 0, blue: 0, alpha: 1)

    /// Types `text` as one undo step, as a key press in an app is.
    private func type(_ view: TestTextView, _ text: String) {
        view.undo.beginUndoGrouping()
        view.insertText(text)
        view.undo.endUndoGrouping()
    }

    /// Where the character at `offset` shows, in the view.
    private func rect(_ view: QuietmarkTextView, _ offset: Int) throws -> CGRect {
        view.layoutIfNeeded()
        return view.firstRect(for: try XCTUnwrap(view.textRange(for: NSRange(location: offset, length: 1))))
    }

    /// What the view shows: its layers as they draw once the view lays out
    /// and draws what it has to, as a screen update would.
    private func shown(_ view: UIView) -> UIImage {
        view.layoutIfNeeded()
        func display(_ layer: CALayer) {
            layer.layoutIfNeeded()
            layer.displayIfNeeded()
            layer.sublayers?.forEach(display)
        }
        display(view.layer)
        return UIGraphicsImageRenderer(bounds: view.bounds).image { context in
            UIColor.white.setFill()
            context.fill(view.bounds)
            view.layer.render(in: context.cgContext)
        }
    }

    /// An image's pixels, to find a fill's red in, in the view's points.
    private struct Pixels {
        let width: Int
        let height: Int
        let scale: CGFloat
        let bytes: [UInt8]

        init(_ image: UIImage) throws {
            let cgImage = try XCTUnwrap(image.cgImage)
            width = cgImage.width
            height = cgImage.height
            scale = image.scale
            var bytes = [UInt8](repeating: 0, count: width * height * 4)
            let (width, height) = (width, height)
            try bytes.withUnsafeMutableBytes { buffer in
                let context = try XCTUnwrap(
                    CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
                              bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
                context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
            }
            self.bytes = bytes
        }

        private func red(_ x: Int, _ y: Int) -> Bool {
            guard x >= 0, x < width, y >= 0, y < height else { return false }
            let at = (y * width + x) * 4
            return bytes[at] > 240 && bytes[at + 1] < 16 && bytes[at + 2] < 16
        }

        func filled(at point: CGPoint) -> Bool {
            red(Int(point.x * scale), Int(point.y * scale))
        }

        /// Where the first red from the left is on the row at `y`, in points.
        func firstFill(row y: CGFloat) -> CGFloat? {
            let row = Int(y * scale)
            return (0..<width).first { red($0, row) }.map { CGFloat($0) / scale }
        }
    }

    private func pixel(_ image: UIImage, at point: CGPoint) throws -> UIColor {
        let cgImage = try XCTUnwrap(image.cgImage)
        var bytes = [UInt8](repeating: 0, count: 4)
        let space = CGColorSpaceCreateDeviceRGB()
        let info = CGImageAlphaInfo.premultipliedLast.rawValue
        try bytes.withUnsafeMutableBytes { buffer in
            let context = try XCTUnwrap(
                CGContext(data: buffer.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                          space: space, bitmapInfo: info))
            let scale = image.scale
            context.translateBy(x: -point.x * scale, y: -(image.size.height - point.y) * scale)
            context.draw(cgImage, in: CGRect(x: 0, y: 0, width: image.size.width * scale, height: image.size.height * scale))
        }
        // Near enough, as a colour space may move a channel by a step.
        func channel(_ byte: UInt8) -> CGFloat { (CGFloat(byte) / 255 * 20).rounded() / 20 }
        return UIColor(red: channel(bytes[0]), green: channel(bytes[1]), blue: channel(bytes[2]), alpha: channel(bytes[3]))
    }

    /// Composing at a mark's edge leaves the mark whole and puts the text
    /// outside it.
    func testComposingAtAMarksEdgeLeavesTheMark() {
        for (at, text, moved) in [(12, "Ask @main.rsk now", 4), (4, "Ask k@main.rs now", 5)] {
            let view = TestTextView.make(mention, selection: caret(at))
            view.marks = [mark("a", 4, 12)]
            view.undo.beginUndoGrouping()
            view.setMarkedText("k", selectedRange: NSRange(location: 1, length: 0))
            view.unmarkText()
            view.undo.endUndoGrouping()
            XCTAssertEqual(view.textStorage.string, text)
            XCTAssertEqual(view.marks, [mark("a", moved, moved + 8)])
            held(view)
        }
    }

    /// Text that reaches the storage some way the view didn't widen still
    /// takes the whole mark, in the same undo step, and the delegate hears
    /// of it once.
    func testAnEditThatReachesIntoAMarkUnseenStillTakesAllOfIt() {
        // The caret before the mark stays, and one after it moves back by
        // all the mark had.
        for (at, after) in [(0, 0), (14, 6)] {
            let view = TestTextView.make(mention, selection: caret(at))
            view.marks = [mark("a", 4, 12)]
            view.undo.beginUndoGrouping()
            // As the system edits: the characters, then the selection,
            // then word of the change.
            view.textStorage.replaceCharacters(in: NSRange(location: 6, length: 2), with: "")
            if at > 6 { view.selectedRange = caret(at - 2) }
            view.delegate?.textViewDidChange?(view)
            view.undo.endUndoGrouping()
            XCTAssertEqual(view.textStorage.string, "Ask  now")
            XCTAssertEqual(view.marks, [])
            XCTAssertEqual(view.selectedRange, caret(after))
            XCTAssertEqual(view.spy.events, at == after ? ["change"] : ["change", "selection"])
            held(view)
        }
    }
}
#endif
