// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
@testable import Quietmark
import QuietmarkCore
import SwiftUI
import UIKit
import XCTest

/// `QuietmarkEditor`, the SwiftUI view: its binding and the view's text in
/// step both ways with no echo, and its settings reaching the view only
/// when they change.
final class EditorTests: XCTestCase {
    /// A binding's value, and how often the editor set it.
    private final class Box<Value> {
        var value: Value
        var writes = 0

        init(_ value: Value) {
            self.value = value
        }

        var binding: Binding<Value> {
            Binding(get: { self.value }, set: { self.value = $0; self.writes += 1 })
        }
    }

    /// The editor's view, made as SwiftUI makes it, a phone's size.
    private func make(_ editor: QuietmarkEditor, environment: EnvironmentValues = EnvironmentValues())
        -> (QuietmarkEditor.Coordinator, QuietmarkTextView)
    {
        let coordinator = editor.makeCoordinator()
        let view = coordinator.makeView(environment: environment)
        view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        view.layoutIfNeeded()
        return (coordinator, view)
    }

    /// An update from SwiftUI with `editor` as it now is.
    private func update(
        _ coordinator: QuietmarkEditor.Coordinator, _ view: QuietmarkTextView, with editor: QuietmarkEditor,
        environment: EnvironmentValues = EnvironmentValues()
    ) {
        coordinator.editor = editor
        coordinator.update(view, environment: environment)
    }

    func testTheViewStartsWithTheBindingsText() {
        let text = Box("# Groceries\n\n- [ ] milk\n")
        let (_, view) = make(QuietmarkEditor(text: text.binding))
        XCTAssertEqual(view.markdown, "# Groceries\n\n- [ ] milk\n")
        XCTAssertEqual(text.writes, 0)
    }

    /// Typing sets the binding once a keystroke, and the update SwiftUI
    /// then makes, with the binding holding what the view does, sets
    /// nothing back: the caret stays and the model is the same one.
    func testTypingSetsTheBindingAndTheUpdateLeavesTheViewAlone() {
        let text = Box("Hello")
        let editor = QuietmarkEditor(text: text.binding)
        let (coordinator, view) = make(editor)
        view.selectedRange = NSRange(location: 5, length: 0)
        view.insertText(",")
        view.insertText(" you")
        XCTAssertEqual(text.value, "Hello, you")
        XCTAssertEqual(text.writes, 2)

        let model = view.model
        view.selectedRange = NSRange(location: 2, length: 0)
        update(coordinator, view, with: editor)
        XCTAssertTrue(view.model === model, "the update set the text again")
        XCTAssertEqual(view.selectedRange, NSRange(location: 2, length: 0))
        XCTAssertEqual(text.writes, 2)
    }

    /// A binding the app sets replaces the text and tells the binding
    /// nothing back.
    func testSettingTheBindingReplacesTheText() {
        let text = Box("One")
        let editor = QuietmarkEditor(text: text.binding)
        let (coordinator, view) = make(editor)
        text.value = "**Two**"
        update(coordinator, view, with: editor)
        XCTAssertEqual(view.markdown, "**Two**")
        XCTAssertEqual(text.writes, 0)
        view.selectedRange = NSRange(location: 7, length: 0)
        view.insertText("!")
        XCTAssertEqual(text.value, "**Two**!")
    }

    func testOptionsAndThemeReachTheView() {
        let text = Box("- item")
        var theme = QuietmarkTheme()
        theme.baseFontSize = 15
        let editor = QuietmarkEditor(text: text.binding).options(messageOptions()).theme(theme)
        let (coordinator, view) = make(editor)
        XCTAssertEqual(view.options, messageOptions())
        XCTAssertEqual(view.theme, theme)

        // The same values again set nothing; new ones replace them.
        let model = view.model
        update(coordinator, view, with: editor)
        XCTAssertTrue(view.model === model)
        theme.accent = .systemPink
        update(coordinator, view, with: editor.options(noteOptions()).theme(theme))
        XCTAssertEqual(view.options, noteOptions())
        XCTAssertEqual(view.theme.accent, .systemPink)
        XCTAssertEqual(view.markdown, "- item")
    }

    func testPlaceholderAndEditable() {
        let text = Box("")
        let editor = QuietmarkEditor(text: text.binding).placeholder("Message")
        let (coordinator, view) = make(editor)
        XCTAssertEqual(view.placeholder, "Message")
        XCTAssertTrue(view.isEditable)

        update(coordinator, view, with: editor.placeholder(nil).editable(false))
        XCTAssertNil(view.placeholder)
        XCTAssertFalse(view.isEditable)

        // disabled(true) in SwiftUI makes it read-only too.
        var disabled = EnvironmentValues()
        disabled.isEnabled = false
        update(coordinator, view, with: editor, environment: disabled)
        XCTAssertFalse(view.isEditable)
        update(coordinator, view, with: editor)
        XCTAssertTrue(view.isEditable)
    }

    /// With scrolling off, as `scrollDisabled(true)` asks, the editor is as
    /// tall as its text.
    func testScrollDisabledFitsTheText() {
        let text = Box("One line")
        var environment = EnvironmentValues()
        environment.isScrollEnabled = false
        let editor = QuietmarkEditor(text: text.binding)
        let (coordinator, view) = make(editor, environment: environment)
        XCTAssertFalse(view.isScrollEnabled)
        let proposal = ProposedViewSize(width: 300, height: nil)
        let one = QuietmarkEditor.fittingSize(of: view, for: proposal)
        text.value = "One line\n\nTwo\n\nThree\n\nFour"
        update(coordinator, view, with: editor, environment: environment)
        let four = QuietmarkEditor.fittingSize(of: view, for: proposal)
        XCTAssertEqual(one?.width, 300)
        XCTAssertGreaterThan(four?.height ?? 0, (one?.height ?? 0) * 3)

        update(coordinator, view, with: editor)
        XCTAssertTrue(view.isScrollEnabled)
        XCTAssertNil(QuietmarkEditor.fittingSize(of: view, for: proposal))
    }

    /// Marks travel with the text both ways: typing before one moves it in
    /// the binding, and marks the app sets reach the view, in any order.
    func testMarksBinding() {
        func mark(_ id: String, _ from: Int, _ to: Int) -> Mark {
            Mark(id: id, range: TextRange(from: UInt32(from), to: UInt32(to)), kind: "person")
        }
        let text = Box("Ask @Ada and @Bo")
        let marks = Box([mark("b", 13, 16), mark("a", 4, 8)])
        let editor = QuietmarkEditor(text: text.binding, marks: marks.binding)
        let (coordinator, view) = make(editor)
        XCTAssertEqual(view.marks, [mark("a", 4, 8), mark("b", 13, 16)])

        view.selectedRange = NSRange(location: 0, length: 0)
        view.insertText("Hi. ")
        XCTAssertEqual(text.value, "Hi. Ask @Ada and @Bo")
        XCTAssertEqual(marks.value, [mark("a", 8, 12), mark("b", 17, 20)])

        let model = view.model
        marks.value = [mark("b", 17, 20)]
        update(coordinator, view, with: editor)
        XCTAssertEqual(view.marks, [mark("b", 17, 20)])
        XCTAssertTrue(view.model === model, "new marks alone set the text again")
    }

    /// The directives `options` names reach the app once read, after the
    /// update that read them, and again as typing changes them.
    func testDirectivesChange() {
        let text = Box("See :abbr[HTML] here")
        var options = noteOptions()
        options.directives = [DirectiveRule(name: "abbr", forms: [.text])]
        var heard: [[String]] = []
        let editor = QuietmarkEditor(text: text.binding)
            .options(options)
            .onDirectivesChange { entries in heard.append(entries.map(\.source)) }
        let (coordinator, view) = make(editor)
        defer { withExtendedLifetime(coordinator) {} }
        XCTAssertEqual(heard, [], "the app heard during SwiftUI's update")
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        XCTAssertEqual(heard, [[":abbr[HTML]"]])

        view.selectedRange = NSRange(location: 20, length: 0)
        view.insertText(" and :abbr[CSS]")
        XCTAssertEqual(heard, [[":abbr[HTML]"], [":abbr[HTML]", ":abbr[CSS]"]])
    }

    /// Hosted by SwiftUI: the text view is made and updated through
    /// `UIViewRepresentable`, typing reaches the app's state, and the
    /// app's state reaches the view. SwiftUI makes the view only in a
    /// window, so this runs on a simulator.
    func testHostedBySwiftUI() throws {
        #if targetEnvironment(macCatalyst)
        throw XCTSkip("A Catalyst test without an app can't open a window. Run it on a simulator.")
        #endif
        final class Note: ObservableObject {
            @Published var text = "Start" {
                didSet { writes += 1 }
            }
            var writes = 0
        }
        struct Screen: View {
            @ObservedObject var note: Note

            var body: some View {
                QuietmarkEditor(text: $note.text).placeholder("Write something")
            }
        }
        let note = Note()
        let host = UIHostingController(rootView: Screen(note: note))
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        host.view.layoutIfNeeded()
        let view = try XCTUnwrap(Self.find(in: host.view))
        XCTAssertEqual(view.markdown, "Start")
        XCTAssertEqual(view.placeholder, "Write something")

        view.selectedRange = NSRange(location: 5, length: 0)
        view.insertText("e")
        settle(host)
        view.insertText("d")
        XCTAssertEqual(note.text, "Started")
        let model = view.model
        settle(host)
        XCTAssertTrue(view.model === model, "SwiftUI's update set the text again")
        XCTAssertEqual(view.selectedRange, NSRange(location: 7, length: 0))
        XCTAssertEqual(note.writes, 2)

        note.text = "# Replaced"
        settle(host)
        XCTAssertEqual(view.markdown, "# Replaced")
    }

    /// Lets SwiftUI apply what changed.
    private func settle(_ host: UIViewController) {
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        host.view.layoutIfNeeded()
    }

    private static func find(in view: UIView) -> QuietmarkTextView? {
        if let found = view as? QuietmarkTextView { return found }
        for subview in view.subviews {
            if let found = find(in: subview) { return found }
        }
        return nil
    }
}
#endif
