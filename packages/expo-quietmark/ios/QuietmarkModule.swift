// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import ExpoModulesCore
import UIKit

public final class QuietmarkModule: Module {
    public func definition() -> ModuleDefinition {
        Name("ExpoQuietmark")

        View(QuietmarkEditorView.self) {
            Events(
                "onNativeChange", "onNativeSelection", "onNativeBlockPress", "onNativeLinkPress", "onNativeFocus",
                "onNativeBlur", "onNativeContentSize", "onNativeDirectives")

            // Props only record what they're given. The view applies them
            // together once a batch has arrived, in an order that doesn't
            // restyle the text more than once.
            Prop("defaultValue") { (view: QuietmarkEditorView, text: String?) in
                view.props.defaultValue = text
            }
            Prop("defaultMarks") { (view: QuietmarkEditorView, marks: [MarkRecord]?) in
                view.props.defaultMarks = marks
            }
            Prop("value") { (view: QuietmarkEditorView, value: ValueRecord?) in
                view.props.value = value
                view.props.valueChanged = true
            }
            Prop("markStyles") { (view: QuietmarkEditorView, styles: [String: MarkStyleRecord]?) in
                view.props.markStyles = styles
                view.props.markStylesChanged = true
            }
            Prop("options") { (view: QuietmarkEditorView, options: OptionsRecord?) in
                view.props.options = options
                view.props.optionsChanged = true
            }
            Prop("theme") { (view: QuietmarkEditorView, theme: ThemeRecord?) in
                view.props.theme = theme
                view.props.themeChanged = true
            }
            Prop("editable", true) { (view: QuietmarkEditorView, editable: Bool) in
                view.editor.isEditable = editable
            }
            Prop("placeholder") { (view: QuietmarkEditorView, text: String?) in
                view.editor.placeholder = text
            }
            Prop("autoFocus", false) { (view: QuietmarkEditorView, autoFocus: Bool) in
                view.autoFocus = autoFocus
            }
            Prop("scrollEnabled", true) { (view: QuietmarkEditorView, enabled: Bool) in
                view.setScrollEnabled(enabled)
            }
            Prop("contentInset") { (view: QuietmarkEditorView, inset: InsetRecord?) in
                view.setContentInset(inset)
            }
            Prop("openLinks", true) { (view: QuietmarkEditorView, open: Bool) in
                view.openLinks = open
            }
            Prop("editBlockOnPress", true) { (view: QuietmarkEditorView, edit: Bool) in
                view.editBlockOnPress = edit
            }
            Prop("imageBaseUrl") { (view: QuietmarkEditorView, address: String?) in
                view.editor.baseURL = address.flatMap(URL.init(string:))
            }
            Prop("allowedImageDirectories") { (view: QuietmarkEditorView, paths: [String]?) in
                view.setAllowedImageDirectories(paths ?? [])
            }
            // The directives the app draws with its own React views.
            Prop("directives") { (view: QuietmarkEditorView, specs: [DirectiveSpecRecord]?) in
                view.setDirectives(specs ?? [])
            }

            OnViewDidUpdateProps { (view: QuietmarkEditorView) in
                view.applyProps()
            }

            AsyncFunction("focus") { (view: QuietmarkEditorView) in
                MainActor.assumeIsolated { view.focus() }
            }.runOnQueue(.main)
            AsyncFunction("blur") { (view: QuietmarkEditorView) in
                MainActor.assumeIsolated { view.blur() }
            }.runOnQueue(.main)
            // It answers through the promise: a closure that returns a value
            // picks the concurrent overload, which can't take the view's
            // main-actor conformance.
            AsyncFunction("getText") { (view: QuietmarkEditorView, promise: Promise) in
                MainActor.assumeIsolated { promise.resolve(view.editor.markdown) }
            }.runOnQueue(.main)
            AsyncFunction("setText") { (view: QuietmarkEditorView, text: String) in
                MainActor.assumeIsolated { view.setText(text) }
            }.runOnQueue(.main)
            AsyncFunction("insertText") { (view: QuietmarkEditorView, text: String) in
                MainActor.assumeIsolated { view.insertText(text) }
            }.runOnQueue(.main)
            AsyncFunction("insertMark") { (view: QuietmarkEditorView, id: String, kind: String, text: String) in
                MainActor.assumeIsolated { view.insertMark(id: id, kind: kind, text: text) }
            }.runOnQueue(.main)
            AsyncFunction("setMarks") { (view: QuietmarkEditorView, marks: [MarkRecord]) in
                MainActor.assumeIsolated { view.setMarks(marks) }
            }.runOnQueue(.main)
            AsyncFunction("setSelection") { (view: QuietmarkEditorView, start: Int, end: Int) in
                MainActor.assumeIsolated { view.setSelection(start: start, end: end) }
            }.runOnQueue(.main)
            AsyncFunction("editDirectiveSource") { (view: QuietmarkEditorView, id: Int) in
                MainActor.assumeIsolated { view.editSource(of: id) }
            }.runOnQueue(.main)
            // Experimental: frame times while the text scrolls or takes
            // typing, for measuring.
            AsyncFunction("unstable_benchmark") { (view: QuietmarkEditorView, kind: String, seconds: Double, promise: Promise) in
                MainActor.assumeIsolated {
                    view.benchmark(kind: kind, seconds: seconds) { report in promise.resolve(report) }
                }
            }.runOnQueue(.main)
        }

        // The app's React view for one directive. The editor renders these
        // as its children and moves each into its place in the text.
        View(QuietmarkDirectiveView.self) {
            Prop("directiveId") { (view: QuietmarkDirectiveView, id: Int) in
                view.directiveId = id
            }
        }
    }
}

/// A directive the app draws: its name, the forms it draws in, what a
/// press on it does, and the height a block keeps before its view is sized.
struct DirectiveSpecRecord: Record {
    @Field var name: String = ""
    /// `container`, `leaf` or `text`.
    @Field var forms: [String] = []
    /// `edit-source` or `widget`.
    @Field var press: String = "edit-source"
    @Field var estimatedHeight: Double?
}

/// The text and marks the app controls, with the number of changes it had
/// seen when it set them, so a value that lags behind the typing doesn't
/// undo it. A part left out is the editor's own.
struct ValueRecord: Record {
    @Field var text: String?
    @Field var marks: [MarkRecord]?
    @Field var eventCount: Int = 0
}

/// A run of text that stands for something of the app's. Offsets count
/// UTF-16 units, as JavaScript does.
struct MarkRecord: Record {
    @Field var id: String = ""
    @Field var kind: String = ""
    @Field var range: MarkRangeRecord = MarkRangeRecord()
}

struct MarkRangeRecord: Record {
    @Field var from: Int = 0
    @Field var to: Int = 0
}

/// How one kind of mark draws.
struct MarkStyleRecord: Record {
    @Field var background: UIColor?
    @Field var foreground: UIColor?
    /// In points.
    @Field var radius: Double?
}

struct OptionsRecord: Record {
    /// `note` or `message`.
    @Field var preset: String = "note"
    @Field var foldLines: Bool?
    @Field var bullets: Bool?
    @Field var tasks: Bool?
    @Field var math: Bool?
    @Field var images: Bool?
    @Field var html: Bool?
    /// Blocks the app draws itself, each `{ fence }` or `{ directive }`.
    /// When given, they replace the preset's.
    @Field var blocks: [BlockRuleRecord]?
}

struct BlockRuleRecord: Record {
    @Field var fence: String?
    @Field var directive: String?
}

struct ThemeRecord: Record {
    @Field var baseFontSize: Double?
    @Field var lineHeightMultiple: Double?
    @Field var text: UIColor?
    @Field var syntax: UIColor?
    @Field var secondaryText: UIColor?
    @Field var placeholder: UIColor?
    @Field var link: UIColor?
    @Field var accent: UIColor?
    @Field var codeBackground: UIColor?
    @Field var inlineCodeBackground: UIColor?
    @Field var quoteBar: UIColor?
    @Field var rule: UIColor?
    @Field var tableGrid: UIColor?
    @Field var tableHeaderBackground: UIColor?
    @Field var cardBackground: UIColor?
    @Field var cardBorder: UIColor?
    @Field var highlight: UIColor?
    /// Callout tints by kind. Kinds left out keep their default.
    @Field var calloutTints: [String: UIColor]?
}

struct InsetRecord: Record {
    @Field var top: Double = 0
    @Field var left: Double = 0
    @Field var bottom: Double = 0
    @Field var right: Double = 0
}
