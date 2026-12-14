// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.compose

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import dev.quietmark.MarkStyle
import dev.quietmark.QuietmarkEditText
import dev.quietmark.QuietmarkTheme
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.noteOptions
import kotlin.math.max
import kotlin.math.min

/** The Markdown and the marks in it, for an app that keeps marks. */
data class QuietmarkValue(
    val markdown: String = "",
    /** Spans that edit as one piece. See [QuietmarkEditText.marks]. */
    val marks: List<Mark> = emptyList(),
)

/**
 * An editor that edits Markdown in place: [QuietmarkEditText] in
 * Compose. Its text is always the Markdown that was typed.
 *
 * [value] is the text it shows, and [onValueChange] gets the new text
 * after each change, as with a TextField. A [value] that differs from the
 * editor's text replaces it, which clears undo. The text the editor just
 * reported is its own already, so typing doesn't move the caret. A value
 * the editor reported earlier and has since moved past is ignored, so
 * state that catches up a frame or two late doesn't undo typing.
 *
 * @param options what draws while the caret is away. `noteOptions()` draws
 *   everything, `messageOptions()` only hides markers. Directives the app
 *   draws are named here too. A change restyles the whole text and clears
 *   undo.
 * @param readOnly keeps the text from changing. It can still be selected
 *   and copied, and taps on links and blocks still report.
 * @param placeholder shown while the editor is empty.
 * @param theme sizes and colors for light and dark mode. A change
 *   restyles the whole text and clears undo.
 * @param markStyles how each kind of mark draws.
 * @param baseUrl where relative image addresses resolve from.
 * @param onSelectionChange gets the selection's start and end, in UTF-16
 *   units, when it moves.
 * @param onLinkPress gets a tapped link whose syntax is hidden. Null opens
 *   web and mail links.
 * @param onBlockPress gets a tapped card. Return true to put the caret in
 *   it and show its Markdown, or false to handle the tap.
 * @param onEditorCreated gets the view once it exists, for what these
 *   parameters don't cover, such as `beginEditing()` or `insertMark`.
 *   Leave its `listener` alone, since the editor uses it.
 */
@Composable
fun QuietmarkEditor(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    options: Options = remember { noteOptions() },
    readOnly: Boolean = false,
    placeholder: String? = null,
    theme: QuietmarkTheme = QuietmarkTheme(),
    markStyles: Map<String, MarkStyle> = emptyMap(),
    baseUrl: String? = null,
    onSelectionChange: (start: Int, end: Int) -> Unit = { _, _ -> },
    onLinkPress: ((url: String) -> Unit)? = null,
    onBlockPress: (block: DrawnBlock) -> Boolean = { true },
    onEditorCreated: (editor: QuietmarkEditText) -> Unit = {},
) {
    Editor(
        markdown = value,
        marks = null,
        onChange = { editor -> onValueChange(editor.markdown) },
        modifier = modifier,
        settings = Settings(options, readOnly, placeholder, theme, markStyles, baseUrl),
        onSelectionChange = onSelectionChange,
        onLinkPress = onLinkPress,
        onBlockPress = onBlockPress,
        onEditorCreated = onEditorCreated,
    )
}

/**
 * The editor for an app that keeps marks: [value] holds the text and its
 * marks, and [onValueChange] gets both after each change, the marks moved
 * along with the text. Marks in a [value] whose text is the editor's own
 * replace the editor's marks and keep undo.
 *
 * The other parameters are those of the [QuietmarkEditor] that takes a
 * String.
 */
@Composable
fun QuietmarkEditor(
    value: QuietmarkValue,
    onValueChange: (QuietmarkValue) -> Unit,
    modifier: Modifier = Modifier,
    options: Options = remember { noteOptions() },
    readOnly: Boolean = false,
    placeholder: String? = null,
    theme: QuietmarkTheme = QuietmarkTheme(),
    markStyles: Map<String, MarkStyle> = emptyMap(),
    baseUrl: String? = null,
    onSelectionChange: (start: Int, end: Int) -> Unit = { _, _ -> },
    onLinkPress: ((url: String) -> Unit)? = null,
    onBlockPress: (block: DrawnBlock) -> Boolean = { true },
    onEditorCreated: (editor: QuietmarkEditText) -> Unit = {},
) {
    Editor(
        markdown = value.markdown,
        marks = value.marks,
        onChange = { editor -> onValueChange(QuietmarkValue(editor.markdown, editor.marks)) },
        modifier = modifier,
        settings = Settings(options, readOnly, placeholder, theme, markStyles, baseUrl),
        onSelectionChange = onSelectionChange,
        onLinkPress = onLinkPress,
        onBlockPress = onBlockPress,
        onEditorCreated = onEditorCreated,
    )
}

/** What the app sets on the view besides its text. */
internal data class Settings(
    val options: Options,
    val readOnly: Boolean,
    val placeholder: String?,
    val theme: QuietmarkTheme,
    val markStyles: Map<String, MarkStyle>,
    val baseUrl: String?,
)

@Composable
private fun Editor(
    markdown: String,
    marks: List<Mark>?,
    onChange: (QuietmarkEditText) -> Unit,
    modifier: Modifier,
    settings: Settings,
    onSelectionChange: (Int, Int) -> Unit,
    onLinkPress: ((String) -> Unit)?,
    onBlockPress: (DrawnBlock) -> Boolean,
    onEditorCreated: (QuietmarkEditText) -> Unit,
) {
    val sync = remember { EditorSync() }
    // The view's listener outlives a composition, so it reads the latest
    // lambdas through these.
    val change by rememberUpdatedState(onChange)
    val selection by rememberUpdatedState(onSelectionChange)
    val linkPress by rememberUpdatedState(onLinkPress)
    val blockPress by rememberUpdatedState(onBlockPress)
    AndroidView(
        factory = { context ->
            QuietmarkEditText(context).also { editor ->
                editor.listener = object : QuietmarkEditText.Listener {
                    override fun onMarkdownChanged(view: QuietmarkEditText) {
                        sync.reported(view.markdown)
                        change(view)
                    }

                    override fun onSelectionChanged(view: QuietmarkEditText) {
                        val start = view.selectionStart
                        val end = view.selectionEnd
                        if (start >= 0) selection(min(start, end), max(start, end))
                    }

                    override fun onLinkPressed(view: QuietmarkEditText, url: String) {
                        linkPress?.invoke(url) ?: QuietmarkEditText.openLink(view.context, url)
                    }

                    override fun onBlockPressed(view: QuietmarkEditText, block: DrawnBlock): Boolean = blockPress(block)
                }
                onEditorCreated(editor)
            }
        },
        modifier = modifier,
        update = { editor ->
            sync.apply(editor, settings)
            sync.apply(editor, markdown, marks)
        },
    )
}

/**
 * Keeps the view and the app's state in step, setting on the view only
 * what changed. The view restyles its whole text for new options or a new
 * theme, and a new text clears undo and moves the caret, so none of these
 * may be set again for nothing.
 */
internal class EditorSync {
    private var settings: Settings? = null

    /** Texts the view reported since the app's value last matched it. */
    private val reported = ArrayDeque<String>()

    fun reported(markdown: String) {
        reported.addLast(markdown)
        if (reported.size > KEPT) reported.removeFirst()
    }

    fun apply(editor: QuietmarkEditText, next: Settings) {
        val last = settings
        if (last == next) return
        // Options' fields are vars. The copy keeps what was set, even if the
        // app changes its own afterward.
        settings = next.copy(options = next.options.copy())
        // The first time, each compares with the view's default.
        if ((last?.options ?: editor.options) != next.options) editor.options = next.options
        if (editor.isEditable == next.readOnly) editor.isEditable = !next.readOnly
        if (last?.placeholder != next.placeholder) editor.placeholder = next.placeholder
        if (editor.theme != next.theme) editor.theme = next.theme
        editor.markStyles = next.markStyles
        if (last?.baseUrl != next.baseUrl) editor.baseUrl = next.baseUrl
    }

    /**
     * Sets [markdown] and [marks] on the view where they differ from its
     * own. Null marks leave the view's alone, and a new text then clears
     * them, as setting `markdown` does.
     */
    fun apply(editor: QuietmarkEditText, markdown: String, marks: List<Mark>?) {
        val ordered = marks?.let(::inTextOrder)
        if (markdown == editor.markdown) {
            reported.clear()
            if (ordered != null && ordered != editor.marks) editor.marks = ordered
            return
        }
        // A text the view reported before its latest: the app's state is
        // behind the typing, and setting it would undo that.
        if (markdown in reported) return
        reported.clear()
        editor.setMarkdown(markdown, ordered.orEmpty())
    }

    private companion object {
        /** How many reported texts to remember, enough for a few frames of typing. */
        const val KEPT = 8

        /** The view keeps marks in text order, so the app's compare equal in that order. */
        fun inTextOrder(marks: List<Mark>): List<Mark> = marks.sortedWith(compareBy({ it.range.from }, { it.range.to }))
    }
}
