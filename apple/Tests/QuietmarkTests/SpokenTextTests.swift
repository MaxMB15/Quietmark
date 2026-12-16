// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

@testable import Quietmark
import QuietmarkCore
import QuietmarkCorpus
import XCTest

/// What a screen reader is given to say. It needs no view, so it runs on
/// macOS too.
final class SpokenTextTests: XCTestCase {
    /// What's said, as it's heard: without the filler in hidden syntax's
    /// place, the spaces a hidden line leaves, or the lines with neither.
    private func heard(_ text: String, options: Options = noteOptions(), caret: Int? = nil) -> String {
        let spoken = SpokenText(
            text, model: EditorModel(text: text, options: options), selection: caret.map { NSRange(location: $0, length: 0) })
        XCTAssertEqual(spoken.string.utf16.count, text.utf16.count, "offsets moved in \(text.debugDescription)")
        return String(decoding: spoken.string.utf16.filter { $0 != SpokenText.filler }, as: UTF16.self)
            .components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            .joined(separator: "\n")
    }

    func testHiddenSyntaxIsSilent() {
        XCTAssertEqual(heard("# Title\n\nSome **bold**, *soft*, ~~gone~~ and `code`."), "Title\nSome bold, soft, gone and code.")
        XCTAssertEqual(heard("un**believ**able \\* star"), "unbelievable * star")
        XCTAssertEqual(heard("> quoted"), "quoted")
        XCTAssertEqual(heard("Press <kbd>Esc</kbd>"), "Press Esc")
    }

    /// The caret's token shows its syntax, and is said with it.
    func testSyntaxAtTheCaretIsSaid() {
        XCTAssertEqual(heard("**one** and **two**", caret: 3), "**one** and two")
        XCTAssertEqual(heard("- [ ] milk\n- [ ] eggs", caret: 3), "- [ ] milk\nto do eggs")
    }

    func testTasksSayWhetherTheyreDone() {
        XCTAssertEqual(heard("- [ ] milk\n- [x] eggs\n- plain"), "to do milk\ndone eggs\n• plain")
        XCTAssertEqual(heard("- one\n  - [x] two"), "• one\ndone two")
    }

    /// An ordered task's box has room for three letters, so it keeps its
    /// syntax rather than say nothing.
    func testAWordThatDoesntFitLeavesTheSyntax() {
        XCTAssertEqual(heard("1. [ ] milk\n2. [x] eggs"), "1. [ ] milk\n2. [x] eggs")
    }

    func testLinks() {
        XCTAssertEqual(heard("See [the site](https://example.com) now"), "See the site, link now")
        XCTAssertEqual(heard("See [it](u) now"), "See it now")
        XCTAssertEqual(heard("See https://example.com now"), "See https://example.com now")
    }

    func testTables() {
        XCTAssertEqual(heard("| a | b |\n|---|---|\n| 1 | 2 |"), "a , b\n1 , 2")
    }

    func testCards() {
        XCTAssertEqual(heard("Hi\n\n![A cat](https://example.com/cat.png)"), "Hi\nA cat, Image")
        XCTAssertEqual(heard("Hi\n\n$$\nx^2\n$$"), "Hi\nMath: x^2")
        XCTAssertEqual(heard("Hi\n\n$$x$$"), "Hi\nx")
        XCTAssertEqual(heard("Hi\n\n```mermaid\ngraph TD\n```"), "Hi\nmermaid: graph TD")
        XCTAssertEqual(heard("Hi\n\n> [!NOTE]\n> Read this"), "Hi\nNote: Read this")
        XCTAssertEqual(
            heard("Hi\n\n<details><summary>More</summary>\nText\n</details>"), "Hi\nHTML: More Text")
    }

    func testInlineItems() {
        XCTAssertEqual(heard("Then $x^2$ too"), "Then x^2 too")
        var options = noteOptions()
        options.directives = [DirectiveRule(name: "abbr", forms: [.text])]
        let text = "The :abbr[HTML]{title=x} spec"
        XCTAssertEqual(heard(text, options: options), "The HTML spec")
        // An app's view says its own label.
        let spoken = SpokenText(text, model: EditorModel(text: text, options: options), selection: nil) { location, inline in
            location == 4 && inline ? "H T M L" : nil
        }
        XCTAssertTrue(spoken.string.hasPrefix("The H T M L"))
        XCTAssertEqual(spoken.string.utf16.count, text.utf16.count)
    }

    func testItemsAreNamedAfterWhatTheySay() {
        let text = "# The **plan**\n\n- [ ] buy [milk](https://example.com/milk)\n- [x] eggs\n\n$$\nx\n$$\n"
        let spoken = SpokenText(text, model: EditorModel(text: text, options: noteOptions()), selection: nil)
        XCTAssertEqual(spoken.items.map(spoken.title(of:)), ["The plan", "buy milk", "milk", "eggs", "Math"])
    }

    /// Every text in the corpus keeps its length, whether it's being read
    /// or edited, wherever the caret is.
    func testTheCorpusKeepsItsOffsets() throws {
        let (count, failures) = Corpus.runCases(skip: { $0.pending }) { item in
            var options = noteOptions()
            for step in item.steps {
                if step.kind == "options" { options = try Corpus.readOptions(step.body) }
                guard step.kind == "text" else { continue }
                let (text, selection) = try Corpus.carets(step.body)
                let model = EditorModel(text: text, options: options)
                for selection in [nil, selection] {
                    let spoken = SpokenText(text, model: model, selection: selection)
                    guard spoken.string.utf16.count == text.utf16.count else {
                        throw CorpusProblem("\(text.debugDescription) is said as \(spoken.string.debugDescription)")
                    }
                }
            }
        }
        XCTAssertGreaterThan(count, 0, "no corpus cases ran")
        XCTAssert(failures.isEmpty, failures.joined(separator: "\n\n"))
    }

    /// A long note is read again after each change while a screen reader
    /// runs, so that has to stay quick.
    func testALongNoteIsQuick() {
        let part = "# Title\n\nSome **bold** words and [a link](https://example.com).\n\n- [ ] milk\n- [x] eggs\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n"
        let text = String(repeating: part, count: 100_000 / part.utf16.count)
        let model = EditorModel(text: text, options: noteOptions())
        var took = Double.infinity
        for _ in 0..<10 {
            let start = DispatchTime.now().uptimeNanoseconds
            XCTAssertGreaterThan(SpokenText(text, model: model, selection: nil).items.count, 1_000)
            took = min(took, Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000)
        }
        print("spoken text of a 100 KB note: \(took) ms")
        XCTAssertLessThan(took, 1_000)
    }
}
