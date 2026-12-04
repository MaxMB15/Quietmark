// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
import Quietmark
import QuietmarkCore
import UIKit
import XCTest

/// Times keystrokes in the UIKit view on a note of about 100 KB: a fence
/// typed near the top, which takes in all the text after it, and the same
/// fence taken off again, which gives it back. Each keystroke goes through
/// the view's own input path and is laid out before the clock stops. The
/// model's part is timed apart on a model of its own, so the report says
/// how much of a keystroke is the core and how much is the view.
///
/// UIKit runs on a Mac under Mac Catalyst, so this needs no simulator. It
/// runs only when asked; `apple/build.sh` needs `QUIETMARK_CATALYST=1` for
/// the framework to have a Catalyst slice:
///
///     cd apple && TEST_RUNNER_QUIETMARK_TIMING=1 xcodebuild test \
///         -scheme Quietmark-Package -destination 'platform=macOS,variant=Mac Catalyst' \
///         -only-testing QuietmarkTests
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
        return (view, fenceLine + 4)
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
            delete(at: mark + 1, in: view)
        }
        var times: [Double] = []
        let options = XCTMeasureOptions()
        options.invocationOptions = [.manuallyStart, .manuallyStop]
        options.iterationCount = Self.rounds
        measure(metrics: [XCTClockMetric()], options: options) {
            let start = DispatchTime.now()
            startMeasuring()
            type("~", at: mark, in: view)
            stopMeasuring()
            times.append(Self.since(start))
            delete(at: mark + 1, in: view)
        }
        report("type a fence near the top", view: times, model: modelTimes(opening: true))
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
            delete(at: mark + 1, in: view)
        }
        var times: [Double] = []
        let options = XCTMeasureOptions()
        options.invocationOptions = [.manuallyStart, .manuallyStop]
        options.iterationCount = Self.rounds
        measure(metrics: [XCTClockMetric()], options: options) {
            type("~", at: mark, in: view)
            let start = DispatchTime.now()
            startMeasuring()
            delete(at: mark + 1, in: view)
            stopMeasuring()
            times.append(Self.since(start))
        }
        report("take that fence off again", view: times, model: modelTimes(opening: false))
        delete(at: fenceLine + 4, in: view)
        delete(at: fenceLine + 3, in: view)
        delete(at: fenceLine + 2, in: view)
        delete(at: fenceLine + 1, in: view)
        XCTAssertEqual(view.markdown, note)
    }

    /// The model's part of the same keystrokes: the change, then the look
    /// of every block it names, which is what the view styles from.
    private func modelTimes(opening: Bool) -> [Double] {
        let model = EditorModel(text: note, options: noteOptions())
        for index in model.blocks.indices { _ = model.look(ofBlock: index) }
        model.replace(NSRange(location: fenceLine, length: 0), with: "\n\n~~")
        let mark = fenceLine + 4
        var times: [Double] = []
        for round in -Self.warmup..<Self.rounds * 2 {
            var start = DispatchTime.now()
            looks(model, model.replace(NSRange(location: mark, length: 0), with: "~"))
            if opening, round >= 0 { times.append(Self.since(start)) }
            start = DispatchTime.now()
            looks(model, model.replace(NSRange(location: mark, length: 1), with: ""))
            if !opening, round >= 0 { times.append(Self.since(start)) }
        }
        return times
    }

    private func looks(_ model: EditorModel, _ dirty: [NSRange]) {
        for range in dirty {
            for index in model.blocks(touching: range) { _ = model.look(ofBlock: index) }
        }
    }

    private static func since(_ start: DispatchTime) -> Double {
        Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000
    }

    private func report(_ what: String, view: [Double], model: [Double]) {
        func median(_ times: [Double]) -> Double { times.sorted()[times.count / 2] }
        func ms(_ value: Double) -> String { String(format: "%8.2f ms", value) }
        let total = median(view), core = median(model)
        print(
            "\(what.padding(toLength: 28, withPad: " ", startingAt: 0)) total \(ms(total))"
                + "  model \(ms(core))  view \(ms(max(total - core, 0)))")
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

/// Where the fence goes: the start of the first section's paragraph.
private let fenceLine = (note as NSString).range(of: "Planning").location - 1
#endif
