// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
@testable import Quietmark
import QuietmarkCore
import UIKit
import XCTest

/// What the view gives VoiceOver and Switch Control: its value, the
/// actions for the caret's place, and the rotors. VoiceOver itself runs
/// only on a device, so these ask the view what it would.
final class AccessibilityTests: XCTestCase {
    /// Hears presses, and draws math with a view of its own.
    private final class Host: QuietmarkTextViewDelegate {
        var links: [String] = []
        var blocks: [String] = []

        func quietmarkTextView(_ textView: QuietmarkTextView, didPressLink url: String) { links.append(url) }

        func quietmarkTextView(_ textView: QuietmarkTextView, didPressBlock block: DrawnBlock) -> Bool {
            blocks.append(block.source)
            return true
        }

        func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView? {
            guard case .math = block.kind else { return nil }
            let view = UIView()
            let label = UILabel()
            label.text = "x²"
            view.addSubview(label)
            return view
        }
    }

    private let note = "# Title\n\nSee [the site](https://example.com).\n\n- [ ] milk\n- [x] eggs\n\n![A cat](https://example.com/cat.png)\n"
    private let host = Host()

    private func make(_ text: String, editable: Bool = true) -> QuietmarkTextView {
        let view = QuietmarkTextView(markdown: text)
        view.editorDelegate = host
        view.isEditable = editable
        view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        view.layoutIfNeeded()
        return view
    }

    private func place(_ view: QuietmarkTextView, at text: String) {
        view.selectedRange = NSRange(location: (view.markdown as NSString).range(of: text).location, length: 0)
    }

    private func names(_ view: QuietmarkTextView) -> [String] {
        (view.accessibilityCustomActions ?? []).map(\.name)
    }

    /// Runs the action VoiceOver would list as `name`.
    private func perform(_ name: String, _ view: QuietmarkTextView) -> Bool {
        guard let action = view.accessibilityCustomActions?.first(where: { $0.name == name }) else { return false }
        return action.actionHandler?(action) ?? false
    }

    private func heard(_ view: QuietmarkTextView) -> String {
        String(decoding: (view.accessibilityValue ?? "").utf16.filter { $0 != SpokenText.filler }, as: UTF16.self)
    }

    func testTheValueIsWhatsDrawn() {
        let view = make(note)
        XCTAssertEqual(
            heard(view), "Title\n\nSee the site, link.\n\nto do milk\ndone eggs\n\nA cat, Image\n")
        XCTAssertEqual(view.accessibilityValue?.utf16.count, note.utf16.count)
        XCTAssertEqual(view.markdown, note, "reading it changed the text")
    }

    /// UIKit cuts the characters at the caret from the attributed value.
    func testTheAttributedValueMarksHeadings() {
        let value = make(note).accessibilityAttributedValue
        XCTAssertEqual(value?.string, make(note).accessibilityValue)
        XCTAssertEqual(value?.attribute(.accessibilityTextHeadingLevel, at: 2, effectiveRange: nil) as? Int, 1)
        XCTAssertNil(value?.attribute(.accessibilityTextHeadingLevel, at: 12, effectiveRange: nil))
    }

    func testTheValueFollowsTheText() {
        let view = make("- [ ] milk")
        XCTAssertEqual(heard(view), "to do milk")
        place(view, at: "milk")
        view.insertText("oat ")
        XCTAssertEqual(heard(view), "to do oat milk")
        view.options = messageOptions()
        XCTAssertEqual(view.accessibilityValue?.utf16.count, view.markdown.utf16.count)
        XCTAssertNotEqual(heard(view), "to do oat milk")
        view.markdown = "**new**"
        XCTAssertEqual(heard(view), "new")
    }

    func testAnEmptyEditorSaysItsPlaceholder() {
        let view = make("")
        XCTAssertEqual(view.accessibilityValue, "")
        view.placeholder = "Write a note"
        XCTAssertEqual(view.accessibilityValue, "Write a note")
        XCTAssertEqual(view.accessibilityAttributedValue?.string, "Write a note")
    }

    func testTickingTheTaskAtTheCaret() {
        let view = make(note)
        place(view, at: "milk")
        XCTAssertEqual(names(view), ["Mark milk as done"])
        XCTAssertTrue(perform("Mark milk as done", view))
        XCTAssertEqual(view.markdown, note.replacingOccurrences(of: "[ ]", with: "[x]"))
        XCTAssertEqual(names(view), ["Mark milk as not done"])
        XCTAssertTrue(perform("Mark milk as not done", view))
        XCTAssertEqual(view.markdown, note)

        place(view, at: "Title")
        XCTAssertEqual(names(view), [])
    }

    func testATaskWithNoWordsAndOneAtTheTextsEnd() {
        let view = make("- [ ] ")
        view.selectedRange = NSRange(location: 6, length: 0)
        XCTAssertEqual(view.accessibilityCustomActions?.count, 1)
        XCTAssertEqual(view.accessibilityCustomActions?.first.map { $0.actionHandler?($0) }, true)
        XCTAssertEqual(view.markdown, "- [x] ")
    }

    func testOpeningALinkAndEditingACard() {
        let view = make(note)
        place(view, at: "the site")
        XCTAssertEqual(names(view), ["Open the site"])
        XCTAssertTrue(perform("Open the site", view))
        XCTAssertEqual(host.links, ["https://example.com"])

        place(view, at: "![A cat]")
        XCTAssertEqual(names(view), ["Edit A cat"])
        XCTAssertTrue(perform("Edit A cat", view))
        XCTAssertEqual(host.blocks, ["![A cat](https://example.com/cat.png)"])
    }

    /// A read-only editor opens links and changes nothing.
    func testReadOnly() {
        let view = make(note, editable: false)
        for text in ["milk", "![A cat]"] {
            place(view, at: text)
            XCTAssertEqual(names(view), [], "an edit is offered at \(text)")
        }
        place(view, at: "the site")
        XCTAssertEqual(names(view), ["Open the site"])
    }

    /// The app's own actions stay, after the editor's.
    func testTheAppsActionsStay() {
        let view = make("- [ ] milk")
        view.accessibilityCustomActions = [UIAccessibilityCustomAction(name: "Share") { _ in true }]
        XCTAssertEqual(names(view), ["Mark milk as done", "Share"])
        XCTAssertEqual(names(view), ["Mark milk as done", "Share"])
    }

    /// Steps a rotor as swiping does, and returns the texts it stops at.
    private func steps(
        _ rotor: UIAccessibilityCustomRotor, _ view: QuietmarkTextView,
        _ direction: UIAccessibilityCustomRotor.Direction = .next
    ) -> [String] {
        let predicate = UIAccessibilityCustomRotorSearchPredicate()
        predicate.searchDirection = direction
        predicate.currentItem = UIAccessibilityCustomRotorItemResult(targetElement: view, targetRange: nil)
        var found: [String] = []
        while found.count < 20, let result = rotor.itemSearchBlock(predicate), let range = result.targetRange {
            found.append(view.text(in: range) ?? "")
            predicate.currentItem = result
        }
        return found
    }

    func testRotors() {
        let view = make(note + "\n## More\n")
        view.selectedRange = NSRange(location: 0, length: 0)
        let rotors = view.accessibilityCustomRotors ?? []
        XCTAssertEqual(rotors.map(\.systemRotorType), [.heading, .link, .none, .none])
        XCTAssertEqual(rotors.suffix(2).map(\.name), ["Tasks", "Blocks"])
        guard rotors.count == 4 else { return }
        XCTAssertEqual(steps(rotors[0], view), ["# Title", "## More"])
        view.selectedRange = NSRange(location: view.markdown.utf16.count, length: 0)
        XCTAssertEqual(steps(rotors[2], view, .previous), [" eggs", " milk"])
        // Another rotor goes on from where the last one stopped.
        XCTAssertEqual(steps(rotors[3], view), ["![A cat](https://example.com/cat.png)"])
        XCTAssertEqual(make("Plain").accessibilityCustomRotors?.count, 0)
    }

    /// The actions follow the item a rotor moved to, until the caret does.
    func testActionsFollowARotor() {
        let view = make(note)
        view.selectedRange = NSRange(location: 0, length: 0)
        let rotors = view.accessibilityCustomRotors ?? []
        let predicate = UIAccessibilityCustomRotorSearchPredicate()
        predicate.searchDirection = .next
        _ = rotors.first { $0.name == "Tasks" }?.itemSearchBlock(predicate)
        XCTAssertEqual(names(view), ["Mark milk as done"])
        XCTAssertEqual(view.selectedRange.location, 0, "the rotor moved the caret")
        place(view, at: "the site")
        XCTAssertEqual(names(view), ["Open the site"])
    }

    func testActivatingARotorsLinkInAReadOnlyEditor() {
        let view = make(note, editable: false)
        view.selectedRange = NSRange(location: 0, length: 0)
        let predicate = UIAccessibilityCustomRotorSearchPredicate()
        predicate.searchDirection = .next
        _ = view.accessibilityCustomRotors?.first { $0.systemRotorType == .link }?.itemSearchBlock(predicate)
        XCTAssertTrue(view.accessibilityActivate())
        XCTAssertEqual(host.links, ["https://example.com"])
    }

    /// A card an app's view draws says what the view does.
    func testAnAppsViewSaysItsLabel() {
        let view = make("Hi\n\n$$\nx^2\n$$\n")
        XCTAssertEqual(heard(view), "Hi\n\nx²\n")
    }

    /// Typing builds nothing for assistive technologies.
    func testTypingReadsNothing() {
        let view = make(note)
        place(view, at: "milk")
        view.insertText("oat ")
        XCTAssertNil(view.spokenCache)
    }
}
#endif
