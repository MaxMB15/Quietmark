// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

import android.view.View
import com.facebook.react.uimanager.PointerEvents
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class QuietmarkModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("ExpoQuietmark")

        View(QuietmarkEditorView::class) {
            Events(
                "onNativeChange", "onNativeSelection", "onNativeBlockPress", "onNativeLinkPress", "onNativeFocus",
                "onNativeBlur", "onNativeContentSize", "onNativeDirectives",
            )

            // Props only record what they're given. The view applies them
            // together once a batch has arrived, in an order that doesn't
            // restyle the text more than once.
            Prop("defaultValue") { view: QuietmarkEditorView, text: String? ->
                view.props.defaultValue = text
            }
            Prop("defaultMarks") { view: QuietmarkEditorView, marks: List<MarkRecord>? ->
                view.props.defaultMarks = marks
            }
            Prop("value") { view: QuietmarkEditorView, value: ValueRecord? ->
                view.props.value = value
                view.props.valueChanged = true
            }
            Prop("markStyles") { view: QuietmarkEditorView, styles: Map<String, MarkStyleRecord>? ->
                view.props.markStyles = styles
                view.props.markStylesChanged = true
            }
            Prop("options") { view: QuietmarkEditorView, options: OptionsRecord? ->
                view.props.options = options
                view.props.optionsChanged = true
            }
            Prop("theme") { view: QuietmarkEditorView, theme: ThemeRecord? ->
                view.props.theme = theme
                view.props.themeChanged = true
            }
            Prop("editable", true) { view: QuietmarkEditorView, editable: Boolean ->
                view.editor.isEditable = editable
            }
            Prop("placeholder") { view: QuietmarkEditorView, text: String? ->
                view.editor.placeholder = text
            }
            Prop("autoFocus", false) { view: QuietmarkEditorView, autoFocus: Boolean ->
                view.autoFocus = autoFocus
            }
            Prop("scrollEnabled", true) { view: QuietmarkEditorView, enabled: Boolean ->
                view.setScrollEnabled(enabled)
            }
            Prop("contentInset") { view: QuietmarkEditorView, inset: InsetRecord? ->
                view.setContentInset(inset)
            }
            Prop("openLinks", true) { view: QuietmarkEditorView, open: Boolean ->
                view.openLinks = open
            }
            Prop("editBlockOnPress", true) { view: QuietmarkEditorView, edit: Boolean ->
                view.editBlockOnPress = edit
            }
            Prop("imageBaseUrl") { view: QuietmarkEditorView, address: String? ->
                view.editor.baseUrl = address
            }
            Prop("allowedImageDirectories") { view: QuietmarkEditorView, paths: List<String>? ->
                view.setAllowedImageDirectories(paths.orEmpty())
            }
            // The directives the app draws with its own views.
            Prop("directives") { view: QuietmarkEditorView, specs: List<DirectiveSpecRecord>? ->
                view.props.directives = specs.orEmpty()
                view.props.directivesChanged = true
            }

            // The directives' views React Native mounts here live in the
            // text, in hosts the editor places; the view keeps React
            // Native's order of its children apart from its own.
            GroupView<QuietmarkEditorView> {
                AddChildView { parent, child: View, index -> parent.addReactChild(child, index) }
                GetChildCount { parent -> parent.reactChildCount }
                GetChildViewAt { parent, index -> parent.reactChild(index) }
                RemoveChildViewAt { parent, index -> parent.removeReactChildAt(index) }
                RemoveChildView { parent, child: View -> parent.removeReactChild(child) }
            }

            OnViewDidUpdateProps { view: QuietmarkEditorView ->
                view.applyProps()
            }

            AsyncFunction("focus") { view: QuietmarkEditorView ->
                view.editor.beginEditing()
            }.runOnQueue(Queues.MAIN)
            AsyncFunction("blur") { view: QuietmarkEditorView ->
                view.editor.endEditing()
            }.runOnQueue(Queues.MAIN)
            AsyncFunction("getText") { view: QuietmarkEditorView ->
                view.editor.markdown
            }.runOnQueue(Queues.MAIN)
            AsyncFunction("setText") { view: QuietmarkEditorView, text: String ->
                view.setText(text)
            }.runOnQueue(Queues.MAIN)
            AsyncFunction("insertText") { view: QuietmarkEditorView, text: String ->
                view.insertText(text)
            }.runOnQueue(Queues.MAIN)
            AsyncFunction("insertMark") { view: QuietmarkEditorView, id: String, kind: String, text: String ->
                view.insertMark(id, kind, text)
            }.runOnQueue(Queues.MAIN)
            AsyncFunction("setMarks") { view: QuietmarkEditorView, marks: List<MarkRecord> ->
                view.setMarks(marks)
            }.runOnQueue(Queues.MAIN)
            AsyncFunction("setSelection") { view: QuietmarkEditorView, start: Int, end: Int ->
                view.setSelection(start, end)
            }.runOnQueue(Queues.MAIN)
            AsyncFunction("editDirectiveSource") { view: QuietmarkEditorView, id: Long ->
                view.editSource(id)
            }.runOnQueue(Queues.MAIN)
            AsyncFunction("unstable_benchmark") { view: QuietmarkEditorView, kind: String, seconds: Double, promise: Promise ->
                view.benchmark(kind, seconds) { report -> promise.resolve(report) }
            }.runOnQueue(Queues.MAIN)
        }

        // The React view the app draws for one directive.
        View(QuietmarkDirectiveView::class) {
            Prop("directiveId") { view: QuietmarkDirectiveView, id: Long ->
                view.directiveId = id
            }
            Prop("pointerEvents") { view: QuietmarkDirectiveView, value: String? ->
                view.pointerEvents = PointerEvents.parsePointerEvents(value)
            }
        }
    }
}

/** A directive the app draws with its own view. */
class DirectiveSpecRecord : Record {
    @Field val name: String = ""

    /** `container`, `leaf` or `text`. */
    @Field val forms: List<String> = emptyList()

    /** `edit-source` or `widget`. */
    @Field val press: String = "edit-source"

    /** In dp; a block keeps a line's height without it. */
    @Field val estimatedHeight: Double? = null
}

/**
 * The text and marks the app controls, with the number of changes it had
 * seen when it set them, so a value that lags behind the typing doesn't
 * undo it. A part left out is the editor's own.
 */
class ValueRecord : Record {
    @Field val text: String? = null

    @Field val marks: List<MarkRecord>? = null

    @Field val eventCount: Int = 0
}

/**
 * A run of text that stands for something of the app's. Offsets count
 * UTF-16 units, as JavaScript does.
 */
class MarkRecord : Record {
    @Field val id: String = ""

    @Field val kind: String = ""

    @Field val range: MarkRangeRecord = MarkRangeRecord()
}

class MarkRangeRecord : Record {
    @Field val from: Int = 0

    @Field val to: Int = 0
}

/** How one kind of mark draws. Colors resolve as the theme's do. */
class MarkStyleRecord : Record {
    @Field val background: Any? = null

    @Field val foreground: Any? = null

    /** In dp. */
    @Field val radius: Double? = null
}

class OptionsRecord : Record {
    /** `note` or `message`. */
    @Field val preset: String = "note"

    @Field val foldLines: Boolean? = null

    @Field val bullets: Boolean? = null

    @Field val tasks: Boolean? = null

    @Field val math: Boolean? = null

    @Field val images: Boolean? = null

    @Field val html: Boolean? = null

    /**
     * Blocks the app draws itself, each `{ fence }` or `{ directive }`.
     * When given, they replace the preset's.
     */
    @Field val blocks: List<BlockRuleRecord>? = null
}

class BlockRuleRecord : Record {
    @Field val fence: String? = null

    @Field val directive: String? = null
}

/**
 * Colors arrive as React Native sends them: a string, a number, or a
 * `PlatformColor` map. [QuietmarkEditorView] resolves them.
 */
class ThemeRecord : Record {
    @Field val baseFontSize: Double? = null

    @Field val lineHeightMultiple: Double? = null

    @Field val text: Any? = null

    @Field val syntax: Any? = null

    @Field val secondaryText: Any? = null

    @Field val placeholder: Any? = null

    @Field val link: Any? = null

    @Field val accent: Any? = null

    @Field val codeBackground: Any? = null

    @Field val inlineCodeBackground: Any? = null

    @Field val quoteBar: Any? = null

    @Field val rule: Any? = null

    @Field val tableGrid: Any? = null

    @Field val tableHeaderBackground: Any? = null

    @Field val cardBackground: Any? = null

    @Field val cardBorder: Any? = null

    @Field val highlight: Any? = null

    /** Callout tints by kind. Kinds left out keep their default. */
    @Field val calloutTints: Map<String, Any>? = null
}

class InsetRecord : Record {
    @Field val top: Double = 0.0

    @Field val left: Double = 0.0

    @Field val bottom: Double = 0.0

    @Field val right: Double = 0.0
}
