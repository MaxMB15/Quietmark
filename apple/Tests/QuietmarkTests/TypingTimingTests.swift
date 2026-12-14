// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
@testable import Quietmark
import QuietmarkCore
import UIKit
import XCTest

/// Times keystrokes in the UIKit view on a note of about 100 KB: a fence
/// typed near the top, which takes in all the text after it, and the same
/// fence taken off again, which gives it back. Each keystroke goes through
/// the view's own input path and is laid out before the clock stops. The
/// model's part is timed apart on a model of its own, so the report says
/// how much of a keystroke is the core and how much is the view. The view
/// styles a long change near the caret at once and the rest a piece at a
/// time after; that rest is timed apart too, outside the keystroke. Each
/// time is reported twice: as the time that passed, and as the time the
/// main thread ran, which is the steadier on a machine busy with other
/// work.
///
/// And a keystroke among marks: the model's part in a note of about 10 KB
/// with 50 of them, and one through the view typed right before a mark in
/// the note of 100 KB, beside the same letter typed with no marks.
///
/// UIKit runs on a Mac under Mac Catalyst, so this needs no simulator. It
/// runs only when asked; `apple/build.sh` needs `QUIETMARK_CATALYST=1` for
/// the framework to have a Catalyst slice. A release build needs
/// testability for the tests to see the view's pieces. From the
/// repository's root:
///
///     TEST_RUNNER_QUIETMARK_TIMING=1 xcodebuild test \
///         -scheme Quietmark-Package -destination 'platform=macOS,variant=Mac Catalyst' \
///         -only-testing QuietmarkTests/TypingTimingTests \
///         -configuration Release ENABLE_TESTABILITY=YES
final class TypingTimingTests: XCTestCase {
    private static let rounds = 10
    private static let warmup = 3

    override func setUpWithError() throws {
        try XCTSkipUnless(
            ProcessInfo.processInfo.environment["QUIETMARK_TIMING"] != nil,
            "Set QUIETMARK_TIMING to time keystrokes.")
    }

    /// A view with the note, the size of a phone, styled and laid out,
    /// with the fence's first two marks typed above "Planning". It has no
    /// window: a test without a host app has no application for one.
    private func fenceView() -> (QuietmarkTextView, Int) {
        let threshold = QuietmarkTextView.backgroundReadThreshold
        QuietmarkTextView.backgroundReadThreshold = .max
        defer { QuietmarkTextView.backgroundReadThreshold = threshold }
        let view = QuietmarkTextView(markdown: note)
        view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        view.layoutIfNeeded()
        type("\n\n~~", at: fenceLine, in: view)
        view.restyleStale()
        return (view, fenceLine + 4)
    }

    /// Restyles what the last keystroke left for later, and how long that
    /// took, all of it at once.
    @discardableResult
    private func restyleLater(_ view: QuietmarkTextView) -> Took {
        let clock = Clock()
        view.restyleStale()
        return clock.took
    }

    private func type(_ text: String, at offset: Int, in view: QuietmarkTextView) {
        view.selectedRange = NSRange(location: offset, length: 0)
        view.insertText(text)
        view.layoutIfNeeded()
    }

    private func delete(at offset: Int, in view: QuietmarkTextView) {
        view.selectedRange = NSRange(location: offset, length: 0)
        view.deleteBackward()
        view.layoutIfNeeded()
    }

    func testTypingAFence() {
        let (view, mark) = fenceView()
        for _ in 0..<Self.warmup {
            type("~", at: mark, in: view)
            restyleLater(view)
            delete(at: mark + 1, in: view)
            restyleLater(view)
        }
        var times: [Took] = [], later: [Took] = []
        measure(metrics: [XCTClockMetric()], options: Self.options) {
            let clock = Clock()
            startMeasuring()
            type("~", at: mark, in: view)
            stopMeasuring()
            times.append(clock.took)
            later.append(restyleLater(view))
            delete(at: mark + 1, in: view)
            restyleLater(view)
        }
        report("type a fence near the top", view: times, later: later, model: modelTimes(opening: true))
        delete(at: fenceLine + 4, in: view)
        delete(at: fenceLine + 3, in: view)
        delete(at: fenceLine + 2, in: view)
        delete(at: fenceLine + 1, in: view)
        XCTAssertEqual(view.markdown, note)
    }

    func testTakingAFenceOff() {
        let (view, mark) = fenceView()
        for _ in 0..<Self.warmup {
            type("~", at: mark, in: view)
            restyleLater(view)
            delete(at: mark + 1, in: view)
            restyleLater(view)
        }
        var times: [Took] = [], later: [Took] = []
        measure(metrics: [XCTClockMetric()], options: Self.options) {
            type("~", at: mark, in: view)
            restyleLater(view)
            let clock = Clock()
            startMeasuring()
            delete(at: mark + 1, in: view)
            stopMeasuring()
            times.append(clock.took)
            later.append(restyleLater(view))
        }
        report("take that fence off again", view: times, later: later, model: modelTimes(opening: false))
        delete(at: fenceLine + 4, in: view)
        delete(at: fenceLine + 3, in: view)
        delete(at: fenceLine + 2, in: view)
        delete(at: fenceLine + 1, in: view)
        XCTAssertEqual(view.markdown, note)
    }

    /// The same fence taken off a note that was opened with it, so nothing
    /// read the text it holds before. Each round opens the note again.
    func testTakingOffAFenceItOpenedWith() {
        let held = (note as NSString).replacingCharacters(
            in: NSRange(location: fenceLine, length: 0), with: "\n\n~~~")
        let mark = fenceLine + 5
        func opened() -> QuietmarkTextView {
            let threshold = QuietmarkTextView.backgroundReadThreshold
            QuietmarkTextView.backgroundReadThreshold = .max
            defer { QuietmarkTextView.backgroundReadThreshold = threshold }
            let view = QuietmarkTextView(markdown: held)
            view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
            view.layoutIfNeeded()
            return view
        }
        for _ in 0..<Self.warmup {
            let view = opened()
            delete(at: mark, in: view)
            restyleLater(view)
        }
        var times: [Took] = [], later: [Took] = [], last: QuietmarkTextView?
        measure(metrics: [XCTClockMetric()], options: Self.options) {
            let view = opened()
            let clock = Clock()
            startMeasuring()
            delete(at: mark, in: view)
            stopMeasuring()
            times.append(clock.took)
            later.append(restyleLater(view))
            last = view
        }
        var change: [Took] = [], read: [Took] = []
        for round in -Self.warmup..<Self.rounds {
            let model = EditorModel(text: held, options: noteOptions())
            let clock = Clock()
            let dirty = model.replace(NSRange(location: mark - 1, length: 1), with: "")
            let changed = clock.took
            let looking = Clock()
            looks(model, dirty, near: mark - 1)
            if round >= 0 {
                change.append(changed)
                read.append(looking.took)
            }
        }
        report("take off one it opened with", view: times, later: later, model: (change, read))
        let fenced = (note as NSString).replacingCharacters(
            in: NSRange(location: fenceLine, length: 0), with: "\n\n~~")
        XCTAssertEqual(last?.markdown, fenced)
    }

    /// A keystroke anywhere else, for scale: a letter typed in a paragraph
    /// in the middle of the note and taken off again.
    func testTypingALetter() {
        // The note is read at once, as the others read theirs; read in the
        // background, it would wait for the main thread the test holds,
        // and the letter would go into an empty view.
        let threshold = QuietmarkTextView.backgroundReadThreshold
        QuietmarkTextView.backgroundReadThreshold = .max
        defer { QuietmarkTextView.backgroundReadThreshold = threshold }
        let view = QuietmarkTextView(markdown: note)
        view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        view.layoutIfNeeded()
        let at = (note as NSString).range(of: "Planning", options: .backwards).location
        for _ in 0..<Self.warmup {
            type("x", at: at, in: view)
            delete(at: at + 1, in: view)
        }
        var times: [Took] = []
        measure(metrics: [XCTClockMetric()], options: Self.options) {
            let clock = Clock()
            startMeasuring()
            type("x", at: at, in: view)
            stopMeasuring()
            times.append(clock.took)
            delete(at: at + 1, in: view)
        }
        let typed = Took.median(times)
        print("type a letter, for scale     " + Self.line(("total", typed.wall), ("cpu", typed.cpu)))
        XCTAssertEqual(view.markdown, note)
    }

    /// The same letter typed right before a mark, with 49 more across the
    /// note: the view widens the edit over any mark it reaches, the core
    /// moves the marks, and the caret settles. Set beside the letter
    /// above, the difference is what the marks cost a keystroke.
    func testTypingBesideAMark() {
        let at = (note as NSString).range(of: "Planning", options: .backwards).location
        let beside = Mark(id: "beside", range: TextRange(from: UInt32(at), to: UInt32(at + 8)), kind: "file")
        let marks = (spread(note, 49, avoiding: at) + [beside]).sorted { $0.range.from < $1.range.from }
        let threshold = QuietmarkTextView.backgroundReadThreshold
        QuietmarkTextView.backgroundReadThreshold = .max
        defer { QuietmarkTextView.backgroundReadThreshold = threshold }
        let view = QuietmarkTextView(markdown: "")
        view.markStyles = ["file": QuietmarkMarkStyle(background: .systemBlue.withAlphaComponent(0.2), cornerRadius: 4)]
        view.setMarkdown(note, marks: marks)
        view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        view.layoutIfNeeded()
        XCTAssertEqual(view.marks, marks)
        for _ in 0..<Self.warmup {
            type("x", at: at, in: view)
            delete(at: at + 1, in: view)
        }
        var times: [Took] = []
        measure(metrics: [XCTClockMetric()], options: Self.options) {
            let clock = Clock()
            startMeasuring()
            type("x", at: at, in: view)
            stopMeasuring()
            times.append(clock.took)
            XCTAssertEqual(view.marks.first { $0.id == "beside" }?.range.from, UInt32(at + 1))
            delete(at: at + 1, in: view)
        }
        let typed = Took.median(times)
        print("type beside a mark, 50 marks " + Self.line(("total", typed.wall), ("cpu", typed.cpu)))
        XCTAssertEqual(view.markdown, note)
        XCTAssertEqual(view.marks, marks)
    }

    /// The model's part of a keystroke in a note of about 10 KB, with no
    /// marks and with 50 across it: the change, which moves the marks
    /// after it, and the looks of the blocks it names.
    func testTypingAmongMarks() {
        let at = (shortNote as NSString).range(
            of: "Planning", range: NSRange(location: shortNote.utf16.count / 2, length: shortNote.utf16.count / 2)
        ).location
        let plain = modelKeystrokes(shortNote, at: at, marks: [])
        let marked = modelKeystrokes(shortNote, at: at, marks: spread(shortNote, 50, avoiding: at))
        let none = Took.median(plain), fifty = Took.median(marked)
        print("model keystroke, \(shortNote.utf16.count) units")
        print("  no marks                   " + Self.line(("total", none.wall), ("cpu", none.cpu)))
        print("  50 marks                   " + Self.line(("total", fifty.wall), ("cpu", fifty.cpu)))
    }

    private func modelKeystrokes(_ text: String, at caret: Int, marks: [Mark]) -> [Took] {
        let model = EditorModel(text: text, options: noteOptions(), marks: marks)
        XCTAssertEqual(model.marks, marks)
        for index in model.blocks.indices { _ = model.look(ofBlock: index) }
        var at = caret, times: [Took] = []
        for round in -50..<300 {
            let clock = Clock()
            let dirty = model.replace(NSRange(location: at, length: 0), with: "x")
            for range in dirty {
                for index in model.blocks(touching: range) { _ = model.look(ofBlock: index) }
            }
            let took = clock.took
            if round >= 0 { times.append(took) }
            at += 1
        }
        return times
    }

    /// `count` marks on plain words spread evenly across `text`, none
    /// touching `avoiding`.
    private func spread(_ text: String, _ count: Int, avoiding: Int) -> [Mark] {
        let words = try! NSRegularExpression(pattern: "(?<= )[a-z]{4,}(?=[ ,.])")
            .matches(in: text, range: NSRange(location: 0, length: text.utf16.count))
            .map(\.range)
            .filter { avoiding < $0.location || avoiding > $0.location + $0.length }
        precondition(words.count >= count, "only \(words.count) words to mark")
        return (0..<count).map { index in
            let word = words[index * words.count / count]
            let range = TextRange(from: UInt32(word.location), to: UInt32(word.location + word.length))
            return Mark(id: "m\(index)", range: range, kind: "file")
        }
    }

    private static var options: XCTMeasureOptions {
        let options = XCTMeasureOptions()
        options.invocationOptions = [.manuallyStart, .manuallyStop]
        options.iterationCount = rounds
        return options
    }

    /// The model's part of the same keystrokes: the change, then the look
    /// of each block it names that the view styles at once, near the caret,
    /// and of a long block only the part around what it styles.
    private func modelTimes(opening: Bool) -> (change: [Took], looks: [Took]) {
        let model = EditorModel(text: note, options: noteOptions())
        for index in model.blocks.indices { _ = model.look(ofBlock: index) }
        model.replace(NSRange(location: fenceLine, length: 0), with: "\n\n~~")
        let mark = fenceLine + 4
        var change: [Took] = [], read: [Took] = []
        for round in -Self.warmup..<Self.rounds * 2 {
            for (range, insert) in [(NSRange(location: mark, length: 0), "~"), (NSRange(location: mark, length: 1), "")] {
                let clock = Clock()
                let dirty = model.replace(range, with: insert)
                let changed = clock.took
                let looking = Clock()
                looks(model, dirty, near: mark)
                if round >= 0, opening == !insert.isEmpty {
                    change.append(changed)
                    read.append(looking.took)
                }
            }
        }
        return (change, read)
    }

    private func looks(_ model: EditorModel, _ dirty: [NSRange], near caret: Int) {
        let step = QuietmarkTextView.restyleStep
        let long = dirty.reduce(0) { $0 + $1.length } > QuietmarkTextView.restyleLaterThreshold
        let near = NSRange(location: max(caret - step / 2, 0), length: step)
        for range in dirty {
            let styled = long ? NSIntersectionRange(range, near) : range
            guard !long || styled.length > 0 else { continue }
            for index in model.blocks(touching: styled) { _ = model.look(ofBlock: index, in: styled) }
        }
    }

    /// Prints the medians, as the time that passed and the time the thread
    /// ran, which on a busy machine leaves out the time it waited its turn:
    /// the keystroke through the view; the model's part of it, as the
    /// change and the looks it asks for; the rest, which is the view's;
    /// and what the view restyled later, in pieces.
    private func report(_ what: String, view: [Took], later: [Took], model: (change: [Took], looks: [Took])) {
        let total = Took.median(view)
        let change = Took.median(model.change), looks = Took.median(model.looks)
        let core = Took.median(zip(model.change, model.looks).map { $0 + $1 })
        let label = what.padding(toLength: 28, withPad: " ", startingAt: 0)
        for (name, part) in [("wall", \Took.wall), ("cpu", \Took.cpu)] {
            print(
                "\(label) \(name.padding(toLength: 4, withPad: " ", startingAt: 0)) "
                    + Self.line(
                        ("total", total[keyPath: part]), ("model", core[keyPath: part]),
                        ("change", change[keyPath: part]), ("looks", looks[keyPath: part]),
                        ("view", max(total[keyPath: part] - core[keyPath: part], 0)),
                        ("later", Took.median(later)[keyPath: part])))
        }
    }

    private static func line(_ parts: (String, Double)...) -> String {
        parts.map { "\($0.0) \(String(format: "%8.2f ms", $0.1))" }.joined(separator: "  ")
    }
}

/// How long something took, as the time that passed and the time this
/// thread ran, in milliseconds.
private struct Took {
    var wall: Double
    var cpu: Double

    static func + (a: Took, b: Took) -> Took { Took(wall: a.wall + b.wall, cpu: a.cpu + b.cpu) }

    /// The median of each on its own.
    static func median(_ times: [Took]) -> Took {
        func middle(_ values: [Double]) -> Double { values.sorted()[values.count / 2] }
        return Took(wall: middle(times.map(\.wall)), cpu: middle(times.map(\.cpu)))
    }
}

private struct Clock {
    private let wall = DispatchTime.now().uptimeNanoseconds
    private let cpu = Clock.threadTime()

    var took: Took {
        Took(wall: Double(DispatchTime.now().uptimeNanoseconds - wall) / 1_000_000, cpu: Clock.threadTime() - cpu)
    }

    private static func threadTime() -> Double {
        var time = timespec()
        clock_gettime(CLOCK_THREAD_CPUTIME_ID, &time)
        return Double(time.tv_sec) * 1_000 + Double(time.tv_nsec) / 1_000_000
    }
}

/// One section of a note, as the core's bench repeats it.
private let section = """
    ## Week notes

    Planning went well. We agreed on the **next steps** and wrote them down in
    the [tracker][t], with a few open questions for later.[^q]

    - [ ] Write the summary
    - [x] Send the invites
    - [ ] Book a room for *Thursday*
      - with a screen

    1. Read the draft
    2. Leave comments

    > A quote someone said in the meeting,
    > over two lines.

    ```rust
    fn main() {
        println!("hello");
    }
    ```

    | Name | Role |
    | --- | --- |
    | Ana | Lead |
    | Ben | Design |

    Some `inline code`, a link to <https://example.com>, and ~~old~~ text.

    [t]: https://example.com/tracker
    [^q]: Open questions go here.


    """

private let note: String = {
    var text = ""
    while (text as NSString).length < 100 * 1024 { text += section }
    return text
}()

/// The same sections, to about 10 KB.
private let shortNote: String = {
    var text = ""
    while (text as NSString).length < 10 * 1024 { text += section }
    return text
}()

/// Where the fence goes: the start of the first section's paragraph.
private let fenceLine = (note as NSString).range(of: "Planning").location - 1
#endif
