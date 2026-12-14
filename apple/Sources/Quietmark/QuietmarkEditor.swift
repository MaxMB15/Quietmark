// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
#if canImport(QuietmarkCore)
import QuietmarkCore
#endif
import SwiftUI
import UIKit

/// The editor as a SwiftUI view: a `QuietmarkTextView` whose text is a
/// binding. Typing sets the binding, and setting the binding replaces the
/// text, which clears undo.
///
///     QuietmarkEditor(text: $note)
///         .options(messageOptions())
///         .placeholder("Message")
///
/// Its own settings are methods that return the editor, as `Image`'s
/// `resizable()` is, so they come before modifiers such as `padding()`.
/// It also follows `disabled(_:)`, `scrollDisabled(_:)` and the `openURL`
/// action of its environment.
public struct QuietmarkEditor: UIViewRepresentable {
    var text: Binding<String>
    var marks: Binding<[Mark]>?
    var options = noteOptions()
    var theme = QuietmarkTheme()
    var markStyles: [String: QuietmarkMarkStyle] = [:]
    var placeholder: String?
    var isEditable = true
    var onDirectivesChange: (([DirectiveIndex.Entry]) -> Void)?

    /// An editor of `text`.
    public init(text: Binding<String>) {
        self.text = text
    }

    /// An editor of `text` and its marks: runs of text that stand for
    /// something of the app's and edit whole. Typing sets both.
    public init(text: Binding<String>, marks: Binding<[Mark]>) {
        self.text = text
        self.marks = marks
    }

    /// What the editor draws: `noteOptions()`, the default, or
    /// `messageOptions()`, with any changes. Its `directives` are the
    /// directives the editor reads.
    public func options(_ options: Options) -> Self {
        var copy = self
        copy.options = options
        return copy
    }

    /// The colors and sizes it draws with. A theme that differs from the
    /// last one restyles the whole text, and a color made from a closure
    /// equals only itself, so keep a theme with one out of `body`.
    public func theme(_ theme: QuietmarkTheme) -> Self {
        var copy = self
        copy.theme = theme
        return copy
    }

    /// How each kind of mark draws, by kind.
    public func markStyles(_ styles: [String: QuietmarkMarkStyle]) -> Self {
        var copy = self
        copy.markStyles = styles
        return copy
    }

    /// The text shown while the editor is empty.
    public func placeholder(_ placeholder: String?) -> Self {
        var copy = self
        copy.placeholder = placeholder
        return copy
    }

    /// Whether typing changes the text. A read-only editor still scrolls,
    /// selects and opens links, but a tap doesn't tick a box.
    public func editable(_ editable: Bool) -> Self {
        var copy = self
        copy.isEditable = editable
        return copy
    }

    /// Calls `action` with the directives the text holds, in text order,
    /// once they're first read and again whenever one comes, goes or reads
    /// differently. Only the directives `options` names are read.
    ///
    /// Experimental: its shape may change in a minor version.
    public func onDirectivesChange(_ action: @escaping ([DirectiveIndex.Entry]) -> Void) -> Self {
        var copy = self
        copy.onDirectivesChange = action
        return copy
    }

    public func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    public func makeUIView(context: Context) -> QuietmarkTextView {
        context.coordinator.makeView(environment: context.environment)
    }

    public func updateUIView(_ uiView: QuietmarkTextView, context: Context) {
        context.coordinator.editor = self
        context.coordinator.update(uiView, environment: context.environment)
    }

    public func sizeThatFits(_ proposal: ProposedViewSize, uiView: QuietmarkTextView, context: Context) -> CGSize? {
        Self.fittingSize(of: uiView, for: proposal)
    }

    /// With scrolling off, the editor is as tall as its text at the width
    /// it's offered. Otherwise it takes the space it's offered, which nil
    /// leaves to SwiftUI.
    static func fittingSize(of view: QuietmarkTextView, for proposal: ProposedViewSize) -> CGSize? {
        guard !view.isScrollEnabled else { return nil }
        let width = proposal.width ?? view.bounds.width
        guard width > 0, width.isFinite else { return nil }
        let fitted = view.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: fitted.height)
    }

    /// Keeps the view and the editor's values in step, and is the view's
    /// delegate.
    public final class Coordinator: NSObject, QuietmarkTextViewDelegate {
        var editor: QuietmarkEditor
        private var openURL: OpenURLAction?
        /// What the view was last given, so an update sets only what
        /// changed: setting options or a theme restyles the whole text.
        private var appliedOptions: Options?
        private var appliedTheme: QuietmarkTheme?
        /// The marks the binding last held or was given. The view leaves
        /// out a mark past the text's end, so its own may differ.
        private var knownMarks: [Mark]?
        private var sentDirectives: [DirectiveIndex.Entry]?
        /// While SwiftUI updates the view. The app's state can't change
        /// then, so the directives are sent once the update is over.
        private var updating = false

        init(_ editor: QuietmarkEditor) {
            self.editor = editor
        }

        func makeView(environment: EnvironmentValues) -> QuietmarkTextView {
            let view = QuietmarkTextView(options: editor.options, theme: editor.theme)
            appliedOptions = editor.options
            appliedTheme = editor.theme
            view.editorDelegate = self
            // A long line wraps rather than widening the view.
            view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            update(view, environment: environment)
            return view
        }

        /// Sets on `view` what differs from the editor's values: options
        /// and theme first, since both restyle the text, then the text,
        /// which then styles once. The text is set only when it differs
        /// from the view's, so typing, which sets the binding to what the
        /// view holds, leaves the caret and undo alone.
        func update(_ view: QuietmarkTextView, environment: EnvironmentValues) {
            updating = true
            defer { updating = false }
            openURL = environment.openURL
            if appliedOptions != editor.options {
                appliedOptions = editor.options
                view.options = editor.options
            }
            if appliedTheme != editor.theme {
                appliedTheme = editor.theme
                view.theme = editor.theme
            }
            view.markStyles = editor.markStyles
            let text = editor.text.wrappedValue
            let marks = editor.marks.map { Self.inTextOrder($0.wrappedValue) }
            if text != view.markdown {
                knownMarks = marks
                view.setMarkdown(text, marks: marks ?? [])
            } else if let marks, marks != knownMarks {
                knownMarks = marks
                if marks != view.marks { view.marks = marks }
            }
            if view.placeholder != editor.placeholder { view.placeholder = editor.placeholder }
            let editable = editor.isEditable && environment.isEnabled
            if view.isEditable != editable { view.isEditable = editable }
            if view.isScrollEnabled != environment.isScrollEnabled {
                view.isScrollEnabled = environment.isScrollEnabled
            }
            sendDirectives(of: view)
        }

        public func quietmarkTextViewDidChange(_ textView: QuietmarkTextView) {
            let text = textView.markdown
            if editor.text.wrappedValue != text { editor.text.wrappedValue = text }
            if let marks = editor.marks {
                knownMarks = textView.marks
                if Self.inTextOrder(marks.wrappedValue) != textView.marks { marks.wrappedValue = textView.marks }
            }
        }

        public func quietmarkTextViewDidChangeDirectives(_ textView: QuietmarkTextView) {
            sendDirectives(of: textView)
        }

        /// Opens web and mail links through the environment's `openURL`,
        /// so an app can handle them with its own action.
        public func quietmarkTextView(_ textView: QuietmarkTextView, didPressLink url: String) {
            guard let address = URL(string: url),
                  ["http", "https", "mailto"].contains(address.scheme?.lowercased() ?? "")
            else { return }
            if let openURL {
                openURL(address)
            } else {
                UIApplication.shared.open(address)
            }
        }

        private func sendDirectives(of view: QuietmarkTextView) {
            guard editor.onDirectivesChange != nil else { return }
            if updating {
                DispatchQueue.main.async { [weak self, weak view] in
                    guard let self, let view else { return }
                    self.sendDirectives(of: view)
                }
                return
            }
            let entries = view.directives
            guard entries != sentDirectives else { return }
            sentDirectives = entries
            editor.onDirectivesChange?(entries)
        }

        /// The view keeps marks in text order, so the app's, read in that
        /// order, compare equal to the same marks the view holds.
        static func inTextOrder(_ marks: [Mark]) -> [Mark] {
            marks.sorted { ($0.range.from, $0.range.to) < ($1.range.from, $1.range.to) }
        }
    }
}
#endif
