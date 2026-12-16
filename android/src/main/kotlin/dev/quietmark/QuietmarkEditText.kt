// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Path
import android.graphics.PointF
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.Layout
import android.text.SpannableString
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextUtils
import android.text.TextWatcher
import android.util.AttributeSet
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputConnectionWrapper
import android.widget.EditText
import android.widget.Scroller
import android.widget.TextView
import dev.quietmark.ffi.Edit
import dev.quietmark.core.DirectiveIndex
import dev.quietmark.core.EditorModel
import dev.quietmark.core.Utf16Range
import dev.quietmark.core.absolute
import dev.quietmark.core.at
import dev.quietmark.core.applyBackToFront
import dev.quietmark.core.moved
import dev.quietmark.core.selectedRange
import dev.quietmark.core.utf16
import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.BlockRule
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Form
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.Key
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.noteOptions
import java.net.URI
import java.net.URLEncoder
import java.util.Collections
import java.util.IdentityHashMap
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * An editor that edits Markdown in place. The text is always the Markdown,
 * byte for byte: syntax hides while the caret is away from it and shows as
 * the caret reaches it, and blocks draw as they will read.
 *
 * Set [listener] to hear about changes, links and blocks. Read and write
 * the text through [markdown]; `getText()` is the same Markdown.
 */
open class QuietmarkEditText @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = android.R.attr.editTextStyle,
) : EditText(context, attrs, defStyleAttr) {

    /** What the view tells its app. Every method has a default. */
    interface Listener {
        fun onMarkdownChanged(view: QuietmarkEditText) {}

        fun onSelectionChanged(view: QuietmarkEditText) {}

        fun onEditingChanged(view: QuietmarkEditText, editing: Boolean) {}

        /**
         * A tap on a link whose syntax is hidden. The default opens it when
         * it's a web or mail address.
         */
        fun onLinkPressed(view: QuietmarkEditText, url: String) {
            openLink(view.context, url)
        }

        /**
         * A tap on a block drawn whole. Return true to put the caret in it
         * and edit its source, which is the default.
         */
        fun onBlockPressed(view: QuietmarkEditText, block: DrawnBlock): Boolean = true

        /**
         * Whether an image card may read a picture from this file. Only
         * https pictures load otherwise; the default allows none.
         */
        fun allowsFileUrl(view: QuietmarkEditText, url: String): Boolean = false

        /** The laid-out text's height changed, padding included, in pixels. */
        fun onContentHeightChanged(view: QuietmarkEditText, height: Int) {}

        /**
         * A view of the app's own to draw a block with, laid over its card
         * in [hostLayer]. The card is as tall as the view's measured height
         * at the text's width. The editor lays the view out and places it.
         *
         * Experimental: its shape may change in a minor version.
         */
        fun viewForBlock(view: QuietmarkEditText, block: DrawnBlock): View? = null

        /**
         * A view of the app's own to draw an inline item with, laid over its
         * place in the line. The line keeps the view's measured width for it.
         *
         * Experimental: its shape may change in a minor version.
         */
        fun viewForAtom(view: QuietmarkEditText, atom: InlineAtom): View? = null

        /**
         * A directive the app registered came, went, or reads differently:
         * its label, attributes or body changed. [directives] lists them.
         * Text typed elsewhere, which only moves them, doesn't call this.
         *
         * Experimental: its shape may change in a minor version.
         */
        fun onDirectivesChanged(view: QuietmarkEditText) {}
    }

    var listener: Listener? = null

    /**
     * Where the listener's views go, usually the editor's parent. The layer
     * lays out the editor and leaves the hosted views to it: the editor
     * measures them, lays them out and places them over their lines as the
     * text scrolls and changes. With no layer, nothing is hosted.
     *
     * Experimental: its shape may change in a minor version.
     */
    var hostLayer: ViewGroup? = null
        set(value) {
            if (field === value) return
            val old = field
            field = value
            if (old != null) for (view in hostedSet) if (view.parent === old) old.removeView(view)
            hostedSet.clear()
            if (ready) reloadAllHostedViews()
        }

    // The listener's views live in the spans that draw their items, so an
    // edit moves them with the text. A restyle takes them out of the spans
    // it replaces into a pool, where the new spans for the same items find
    // them again.
    private class HostKey(val location: Int, val inline: Boolean, val kind: Any, val source: String) {
        override fun equals(other: Any?): Boolean = other is HostKey && other.location == location &&
            other.inline == inline && other.kind == kind && other.source == source

        override fun hashCode(): Int = ((location * 31 + inline.hashCode()) * 31 + kind.hashCode()) * 31 + source.hashCode()
    }

    private class HostedEntry(val span: Any, val view: View, val inline: Boolean, val natural: Int) {
        /** Where the view goes, in the layout's coordinates. */
        val rect = RectF()
        var located = false
    }

    private val hostPool = HashMap<HostKey, View>()

    private val directiveIndex = DirectiveIndex()
    private var drawsDirectives = false
    private var directivesChanged = false
    private val hostedEntries = ArrayList<HostedEntry>()
    private val addedHosted = ArrayList<HostedEntry>()
    private val hostedSet: MutableSet<View> = Collections.newSetFromMap(IdentityHashMap())
    private var hostRectsDirty = true
    private val hostOrigin = PointF()

    /** How far the text had scrolled when the hosted views were last placed. */
    private var placedScrollX = 0
    private var placedScrollY = 0

    /**
     * Set when cards lay out again with the caret where it was, as when a
     * listener's view grows or a picture loads, until the text draws laid
     * out. The caret didn't move, so the text doesn't scroll to it.
     */
    private var keepScroll = false

    /**
     * Set when a drag or a fling leaves the caret out of sight, until the
     * caret moves or the text changes. The text keeps its scroll, as on
     * iOS, rather than scroll back to the caret as it lays out.
     */
    private var caretAway = false

    // The platform's constructor calls overridden methods before this
    // class's fields exist; they wait for this.
    private var ready = false

    /** The document the view edits. It changes when [markdown] is set. */
    var model: EditorModel = EditorModel("", noteOptions())
        private set

    private var styleContext: StyleContext
    private val imageLoader = ImageLoader()
    private val main = Handler(Looper.getMainLooper())

    /** The selection the text was last styled for. */
    private var styledSelection: Utf16Range? = null

    /** While the view sets its own text, the model already holds it. */
    private var installing = false

    /** While an edit applies, its pieces restyle once at the end. */
    private var applying = false

    /** Between a change's start and its span watchers, which a restyle mustn't run inside. */
    private var changing = false
    private var editEnd = 0

    /** What changed and waits to restyle: where it starts and how far from the end it stops. */
    private var pendingStart = -1
    private var pendingTail = 0
    private var pendingText: String? = null
    private var generation = 0
    private var placeholderText: CharSequence? = null
    private var lastContentHeight = -1

    /** What stands in for the text layout's own watcher, and the layout it was put there for. */
    private var layoutWatcher: LayoutWatcher? = null
    private var watchedLayout: Layout? = null

    /**
     * Text styled for what it was before an edit, still to restyle: in
     * order, apart, and moved along by edits as the text is.
     */
    internal var stale: List<Utf16Range> = emptyList()
        private set
    private var restyleScheduled = false
    private val restyleLater = Runnable {
        restyleScheduled = false
        restyleSomeStale()
    }

    // One event, such as a key, a touch, or a keyboard's batch of edits,
    // tells the listener once at its end: of the change, then of the
    // selection if it moved. A selection end it left inside a mark moves
    // out first.
    private var depth = 0
    private var batchDepth = 0
    private var changePending = false
    private var reportedSelection = Utf16Range(0, 0)

    /** The selection as the last event left it, which an arrow key's step starts from. */
    private var lastSelection = Utf16Range(0, 0)

    /** Whether the selection last moved by touch rather than a key or the keyboard. */
    private var touched = false
    private var pendingMarks: List<Mark> = emptyList()
    private var insertingMark: Pair<String, String>? = null
    private var insertedMark = false
    private var replaying = false
    private var removedText = ""
    private val history = EditHistory()

    /**
     * The Markdown. Setting it replaces the text, clears undo and leaves
     * no marks. A long text is read off the main thread, and the view
     * shows it once it's ready; this returns it meanwhile.
     */
    var markdown: String
        get() = pendingText ?: text?.toString().orEmpty()
        set(value) = load(value, emptyList())

    /**
     * Spans of the text that edit as one piece, each with an app's id and
     * kind: the caret steps over a mark whole, and an edit that reaches
     * into one takes all of it. They're in text order, and move with the
     * text. A mark's text reads as plain, so a directive under one isn't
     * one. Setting them doesn't tell the listener the text changed, only
     * that the directives did if a mark covers or uncovers one, and moves
     * a selection end inside one to its nearer edge.
     */
    var marks: List<Mark>
        get() = if (pendingText != null) pendingMarks else model.marks
        set(value) {
            if (pendingText != null) {
                pendingMarks = value
                return
            }
            if (!ready || (value.isEmpty() && model.marks.isEmpty())) return
            history.seal()
            styleSoon(model.setMarks(value), currentSelection, around = max(selectionStart, 0))
            followDirectives()
            snapSelection()
            // An event under way tells the listener as it ends.
            if (depth == 0) reportDirectives()
        }

    /** How each kind of mark draws. A kind with no style draws as the text around it. */
    var markStyles: Map<String, MarkStyle> = emptyMap()
        set(value) {
            if (field == value) return
            field = value
            if (ready && pendingText == null && model.marks.isNotEmpty()) {
                restyle(model.marks.map { it.range.utf16 }, currentSelection)
            }
        }

    var options: Options
        get() = model.options
        set(value) {
            model.setOptions(value)
            restyleAll()
        }

    var theme: QuietmarkTheme = QuietmarkTheme()
        set(value) {
            field = value
            refreshContext()
        }

    /** Text shown while the editor is empty. */
    var placeholder: CharSequence?
        get() = placeholderText
        set(value) {
            placeholderText = value
            updatePlaceholder(again = true)
        }

    /** Where relative image addresses resolve from. */
    var baseUrl: String? = null
        set(value) {
            field = value
            reloadImages()
        }

    /**
     * Tries every picture again, one that failed or was refused included,
     * as when what [Listener.allowsFileUrl] allows changed.
     */
    fun reloadImages() {
        imageLoader.forgetFailures()
        restyleCards { it.kind is BlockKind.Image }
    }

    /**
     * Whether the person can change the text. A read-only editor still
     * selects and copies, and taps on links and blocks still report.
     */
    var isEditable: Boolean = true
        set(value) {
            field = value
            showSoftInputOnFocus = value
            isCursorVisible = value
        }

    private val readOnly = InputFilter { _, _, _, dest, dstart, dend ->
        // Plain text, so the kept text's spans aren't set a second time.
        if (!isEditable && !installing && !applying) dest.subSequence(dstart, dend).toString() else null
    }

    private val watcher = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
            if (!ready || installing) return
            changing = true
            removedText = s.subSequence(start, start + count).toString()
            if (!replaying) history.begin(lastSelection, model.marks)
        }

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
            if (!ready || installing) return
            val inserted = s.subSequence(start, start + count).toString()
            stopFling()
            caretAway = false
            val range = Utf16Range(start, start + before)
            val mark = insertingMark
            remember(
                if (mark != null) model.insertMark(range, mark.first, mark.second, inserted) else model.replace(range, inserted),
            )
            if (drawsDirectives && directiveIndex.follow(model, s)) directivesChanged = true
            moveStale(range, count)
            editEnd = start + count
            if (inserted != removedText) {
                changePending = true
                if (!replaying) history.record(start, removedText, inserted)
            }
            removedText = ""
        }

        override fun afterTextChanged(s: Editable) {
            if (!ready || installing) return
            // The span watchers run after this, and a selection that moved
            // with the change restyles once they're done.
            main.post(spansSettled)
            if (applying) return
            flush(if (isFocused) Utf16Range.caret(editEnd) else null, around = editEnd)
            updatePlaceholder()
            // A change outside any event, as an app's own, tells at once.
            if (depth == 0) {
                closeStep()
                report()
            }
        }
    }

    private val spansSettled = Runnable {
        changing = false
        layoutWatcher?.settled()
        selectionMoved()
    }

    /**
     * The view's text. Each replacement in it that reaches into a mark
     * takes the whole mark, as the document's does, wherever it comes
     * from: a key, the keyboard, a paste, or an app.
     */
    private inner class MarkedText(source: CharSequence) : SpannableStringBuilder(source) {
        override fun replace(start: Int, end: Int, tb: CharSequence, tbstart: Int, tbend: Int): SpannableStringBuilder {
            if (!ready || installing || model.marks.isEmpty() || (start == end && tbstart == tbend)) {
                return super.replace(start, end, tb, tbstart, tbend)
            }
            val wide = model.widen(Utf16Range(min(start, end), max(start, end)).clamped(length))
            return super.replace(wide.start, wide.end, tb, tbstart, tbend)
        }
    }

    // A text view scrolls while the finger drags but stops when it lifts.
    // These carry a quick drag on, as a scroll view would.
    private val flinger = Scroller(context)
    // A fling can carry the caret out of sight, and each time the text
    // lays out, as a piece restyled to another height makes it, the view
    // would stop the fling to scroll back to the caret. Until the fling
    // stops, the caret stays where it is; then it moves into sight, as
    // after a drag.
    private var flinging = false
    private var velocity: VelocityTracker? = null
    private var downScrollY = 0
    private val minFling = ViewConfiguration.get(context).scaledMinimumFlingVelocity
    private val maxFling = ViewConfiguration.get(context).scaledMaximumFlingVelocity

    // A fling, or the text view's own animated scroll, sets the scroll
    // each frame from where it started, which would undo holding the text
    // on screen still. What holding moved the scroll by while one ran, and
    // where that one started, to tell it from the next.
    private var heldShift = 0
    private var heldFrom = 0

    init {
        styleContext = makeContext()
        gravity = Gravity.TOP or Gravity.START
        includeFontPadding = false
        background = null
        val horizontal = styleContext.dp(5f).roundToInt()
        val vertical = styleContext.dp(8f).roundToInt()
        setPadding(horizontal, vertical, horizontal, vertical)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
            InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        setHorizontallyScrolling(false)
        setScroller(flinger)
        filters = filters + readOnly
        imageLoader.onLoad = ::imageLoaded
        addTextChangedListener(watcher)
        setEditableFactory(object : Editable.Factory() {
            override fun newEditable(source: CharSequence): Editable = MarkedText(source)
        })
        applyContext()
        ready = true
        val initial = text?.toString().orEmpty()
        if (initial.isNotEmpty()) load(initial, emptyList()) else install(model, "")
    }

    // MARK: Text

    /**
     * Replaces the text with [text] and its [marks] at once, clearing undo
     * and telling the listener nothing. A long text is read off the main
     * thread, as setting [markdown] does, and marks set meanwhile replace
     * these.
     */
    fun setMarkdown(text: String, marks: List<Mark>) = load(text, marks)

    private fun load(text: String, marks: List<Mark>) {
        generation += 1
        val options = model.options
        if (text.length < backgroundReadThreshold) {
            pendingText = null
            pendingMarks = emptyList()
            install(EditorModel(text, options, marks), text)
            return
        }
        pendingText = text
        pendingMarks = marks
        updatePlaceholder()
        val current = generation
        reader.execute {
            val model = EditorModel(text, options, marks)
            for (index in model.blocks.indices) model.look(index)
            main.post {
                if (generation != current) {
                    model.close()
                    return@post
                }
                val newer = pendingMarks
                pendingText = null
                pendingMarks = emptyList()
                if (newer != marks) model.setMarks(newer)
                install(model, text)
            }
        }
    }

    /** Inserts Markdown at the selection, as typing it would. */
    fun insertMarkdown(text: String) {
        val editable = this.text ?: return
        oneEvent {
            val start = max(0, min(selectionStart, selectionEnd))
            val end = max(0, max(selectionStart, selectionEnd))
            watchLayout()
            applying = true
            try {
                editable.replace(start, end, text)
                setSelection(min(start + text.length, editable.length))
            } finally {
                applying = false
            }
            flush(currentSelection)
            selectionMoved()
            updatePlaceholder()
        }
    }

    /**
     * Puts [text] in place of the selection as one mark of [id] and
     * [kind], and the caret after it, as one undo step. A mark the
     * selection reaches into goes whole. The listener hears of the change,
     * then of the selection.
     */
    fun insertMark(id: String, kind: String, text: String) {
        if (!ready || text.isEmpty() || pendingText != null) return
        val editable = this.text ?: return
        oneEvent {
            BaseInputConnection.removeComposingSpans(editable)
            val start = max(0, min(selectionStart, selectionEnd))
            val end = max(0, max(selectionStart, selectionEnd))
            val wide = model.widen(Utf16Range(start, end))
            watchLayout()
            applying = true
            insertingMark = id to kind
            try {
                editable.replace(wide.start, wide.end, text)
                setSelection(min(wide.start + text.length, editable.length))
            } finally {
                insertingMark = null
                applying = false
            }
            insertedMark = true
            flush(currentSelection)
            selectionMoved()
            updatePlaceholder()
        }
    }

    private fun install(model: EditorModel, text: String) {
        if (model !== this.model) {
            val old = this.model
            this.model = model
            old.close()
        }
        val caret = model.snap(Utf16Range.caret(min(max(selectionStart, 0), text.length))).start
        val selection = if (isFocused) Utf16Range.caret(caret) else null
        this.text?.let { current -> for (entry in hostedEntries) poolHosted(current, entry.span) }
        readDirectives(text)
        val styled = StyledText(text)
        styleWhole(styled, text, selection)
        stale = emptyList()
        installing = true
        try {
            setText(styled)
            setSelection(caret)
        } finally {
            installing = false
        }
        pendingStart = -1
        styledSelection = selection
        history.clear()
        changePending = false
        insertedMark = false
        reportedSelection = Utf16Range.caret(caret)
        lastSelection = reportedSelection
        refreshHostedViews()
        updatePlaceholder()
        checkContentHeight()
        reportDirectives()
    }

    // MARK: Directives

    /**
     * The directives the app registered in [options] that the text holds,
     * in text order. Each keeps its id while its first character stays,
     * and its offsets count from that character.
     *
     * Experimental: its shape may change in a minor version.
     */
    val directives: List<DirectiveIndex.Entry> get() = directiveIndex.entries

    /**
     * The directive in [form] whose first character is at [location], as
     * a block or an inline item the listener draws starts.
     *
     * Experimental: its shape may change in a minor version.
     */
    fun directive(location: Int, form: Form): DirectiveIndex.Entry? = directiveIndex.at(location, form)

    /**
     * Puts the caret where the directive [id] says its source is edited
     * from, which shows its source, as a tap that lets through does.
     * Returns false if no directive has that id or the text can't change.
     *
     * Experimental: its shape may change in a minor version.
     */
    fun editDirectiveSource(id: Long): Boolean {
        val entry = directiveIndex.entries.firstOrNull { it.id == id } ?: return false
        if (!isEditable) return false
        if (!isFocused) requestFocus()
        setSelection(min(entry.location + entry.directive.caret.toInt(), text?.length ?: 0))
        showKeyboard()
        return true
    }

    /** Reads the directives of the whole text again, which the model holds as [text]. */
    private fun readDirectives(text: String) {
        val options = model.options
        drawsDirectives = options.directives.isNotEmpty() || options.blocks.any { it is BlockRule.Directive }
        val changed = if (drawsDirectives) directiveIndex.read(model, text) else directiveIndex.clear()
        if (changed) directivesChanged = true
    }

    /** Follows the model's last change, which left the text alone, in the directives. */
    private fun followDirectives() {
        val text = text ?: return
        if (drawsDirectives && directiveIndex.follow(model, text)) directivesChanged = true
    }

    private fun reportDirectives() {
        if (!directivesChanged) return
        directivesChanged = false
        listener?.onDirectivesChanged(this)
    }

    /**
     * Styles all of [text] into [target], a piece at a time. A piece ends
     * where no block crosses, so what one line shows of the next never
     * spans two pieces.
     */
    private fun styleWhole(target: Spanned, text: String, selection: Utf16Range?) {
        val styled = target as StyledText
        val lines = HashMap<Int, LineMark>()
        var start = 0
        while (start < text.length) {
            var end = Paragraphs.end(text, min(start + CHUNK, text.length) - 1)
            while (end < text.length) {
                val crossing = model.blocksTouching(Utf16Range.caret(end))
                    .map { model.blocks[it].range.utf16 }
                    .filter { it.start < end && it.end > end }
                    .maxOfOrNull { it.end } ?: break
                end = Paragraphs.end(text, crossing - 1)
            }
            Styler(
                styleContext, model, text, Utf16Range(start, end), selection, card = ::cardMark,
                lineAt = { lines[Paragraphs.start(text, it)] }, atom = ::hostedAtom, markStyles = markStyles,
            ).style { span, from, to ->
                styled.setSpan(span, from, to, StyledText.FLAGS)
                if (span is LineSpan) lines[from] = span.mark
                noteHosted(span)
            }
            start = end
        }
    }

    /**
     * Styles the whole text again. It's set anew, which clears undo and
     * restarts the keyboard, as a change of theme or options does.
     */
    fun restyleAll() {
        if (!ready) return
        install(model, text?.toString().orEmpty())
    }

    // MARK: Restyling

    private val currentSelection: Utf16Range?
        get() {
            if (!isFocused) return null
            val start = selectionStart
            val end = selectionEnd
            if (start < 0 || end < 0) return null
            return Utf16Range(min(start, end), max(start, end))
        }

    private fun remember(ranges: List<Utf16Range>) {
        val length = text?.length ?: 0
        for (range in ranges) {
            val tail = length - min(range.end, length)
            if (pendingStart < 0) {
                pendingStart = range.start
                pendingTail = tail
            } else {
                pendingStart = min(pendingStart, range.start)
                pendingTail = min(pendingTail, tail)
            }
        }
    }

    /**
     * Restyles what changed while restyling waited: at once if it's
     * short, and otherwise what's near [around] now and the rest later.
     */
    private fun flush(selection: Utf16Range?, around: Int = max(selectionStart, 0)) {
        if (pendingStart < 0) return
        val length = text?.length ?: 0
        val start = min(pendingStart, length)
        val range = Utf16Range(start, max(length - pendingTail, start))
        pendingStart = -1
        styleSoon(listOf(range), selection, around)
    }

    private fun restyle(ranges: List<Utf16Range>, selection: Utf16Range?, wholeLines: Boolean = false) {
        val editable = text ?: return
        for (range in paragraphs(ranges, editable, wholeLines)) {
            val whole = coverSpans(editable, range)
            for (span in editable.getSpans(whole.start, whole.end, QuietmarkSpan::class.java)) {
                if (editable.getSpanStart(span) >= whole.start && editable.getSpanEnd(span) <= whole.end) {
                    poolHosted(editable, span)
                    editable.removeSpan(span)
                }
            }
            Styler(
                styleContext, model, editable, whole, selection, card = ::cardMark, lineAt = ::lineAt,
                atom = ::hostedAtom, markStyles = markStyles,
            ).style { span, from, to ->
                editable.setSpan(span, from, to, StyledText.FLAGS)
                noteHosted(span)
            }
            reflow(editable, whole)
            markFresh(whole)
        }
        styledSelection = selection
        refreshHostedViews()
        invalidate()
        checkContentHeight()
    }

    // MARK: Restyling a piece at a time

    /**
     * Restyles [ranges] at once if they're short. Otherwise only the part
     * within half a step of [around] restyles now, and the rest is left
     * stale, to restyle a piece at a time, or at once as it comes into
     * view.
     */
    private fun styleSoon(ranges: List<Utf16Range>, selection: Utf16Range?, around: Int) {
        val editable = text ?: return
        val whole = paragraphs(ranges, editable, neighbors = false)
        if (whole.sumOf { it.length } <= restyleLaterThreshold) {
            restyle(whole, selection)
            return
        }
        val nearStart = max(around - restyleStep / 2, 0)
        val near = Utf16Range(nearStart, nearStart + restyleStep)
        val now = ArrayList<Utf16Range>()
        for (range in whole) {
            markStale(range)
            val inside = range.clip(near)
            if (inside.isEmpty) continue
            val start = cut(inside.start, forward = false, within = range, text = editable)
            val end = cut(inside.end, forward = true, within = range, text = editable)
            if (start < end) now.add(Utf16Range(start, end))
        }
        // Drawing restyles what's left on screen first.
        restyle(now, selection)
        scheduleRestyle()
    }

    /**
     * A place at or next to [at], within [within], where styling can start
     * or stop: the start of a line no syntax runs across, other than a
     * block drawn whole, which hides whole and folds its lines either way,
     * and no table, which lays out all its rows together. It goes back
     * from [at], or on with [forward].
     */
    private fun cut(at: Int, forward: Boolean, within: Utf16Range, text: CharSequence): Int {
        var place = at
        while (place > within.start && place < within.end) {
            val line = Paragraphs.at(text, place)
            if (line.start == place && canCut(place)) return place
            place = when {
                forward -> line.end
                line.start == place -> Paragraphs.start(text, place - 1)
                else -> line.start
            }
        }
        return place.coerceIn(within.start, within.end)
    }

    private fun canCut(at: Int): Boolean {
        for (index in model.blocksTouching(Utf16Range.caret(at))) {
            val base = model.base(index)
            if (base >= at || at >= model.blocks[index].range.to.toInt()) continue
            val look = model.look(index, Utf16Range.caret(at))
            fun across(range: Utf16Range) = range.start < at && at < range.end
            if (look.markers.any { it.glyph !is Glyph.Block && across(it.range.absolute(base)) } ||
                look.tables.any { across(it.range.absolute(base)) }
            ) {
                return false
            }
        }
        return true
    }

    private fun markStale(range: Utf16Range) {
        if (range.isEmpty) return
        var merged = range
        val kept = ArrayList<Utf16Range>()
        for (other in stale) {
            if (other.end < merged.start || other.start > merged.end) kept.add(other) else merged = merged.covering(other)
        }
        kept.add(merged)
        kept.sortBy { it.start }
        stale = kept
    }

    private fun markFresh(range: Utf16Range) {
        if (stale.isEmpty()) return
        val length = text?.length ?: 0
        stale = stale.flatMap { other ->
            if (other.clip(range).isEmpty) return@flatMap listOf(other)
            val left = ArrayList<Utf16Range>(2)
            if (other.start < range.start) left.add(Utf16Range(other.start, range.start))
            if (other.end > range.end) left.add(Utf16Range(range.end, other.end))
            left
        }.mapNotNull { if (it.start < length) it.clamped(length) else null }.filter { !it.isEmpty }
    }

    private fun isStale(index: Int): Boolean = stale.any { index in it }

    /**
     * Moves what's stale along with an edit that replaced [old] with
     * [added] units. A stale range the edit touches takes in what it
     * added; one it deleted whole goes, and ranges that come to meet
     * merge.
     */
    private fun moveStale(old: Utf16Range, added: Int) {
        if (stale.isEmpty()) return
        val delta = added - old.length
        val moved = ArrayList<Utf16Range>(stale.size)
        for (range in stale) {
            val next = when {
                range.end <= old.start -> range
                range.start >= old.end -> Utf16Range(range.start + delta, range.end + delta)
                else -> {
                    val start = min(range.start, old.start)
                    Utf16Range(start, max(max(range.end, old.end) + delta, start))
                }
            }
            if (next.isEmpty) continue
            val last = moved.lastOrNull()
            if (last != null && next.start <= last.end) moved[moved.size - 1] = last.covering(next) else moved.add(next)
        }
        stale = moved
    }

    private fun scheduleRestyle(delay: Long = RESTYLE_DELAY) {
        if (restyleScheduled || stale.isEmpty()) return
        restyleScheduled = true
        main.postDelayed(restyleLater, delay)
    }

    /**
     * Restyles stale pieces for a few milliseconds, nearest the caret
     * first, and comes back for the rest after the main thread's other
     * work.
     */
    private fun restyleSomeStale() {
        if (stale.isEmpty()) return
        if (!ready || applying || installing || changing) {
            scheduleRestyle(BUSY_DELAY)
            return
        }
        val start = System.nanoTime()
        while (restyleStalePiece() && System.nanoTime() - start < RESTYLE_BUDGET) Unit
        scheduleRestyle()
    }

    /**
     * Restyles up to [pieces] of the stale text at once, as the view does
     * a few at a time while the main thread has nothing else to do.
     */
    internal fun restyleStale(pieces: Int = Int.MAX_VALUE) {
        var left = pieces
        while (left > 0 && restyleStalePiece()) left -= 1
    }

    /**
     * Restyles about a step of the stale text nearest the caret, from the
     * side nearest it, and the lines either side of it, whose look follows
     * from it. Returns whether it restyled any.
     */
    private fun restyleStalePiece(): Boolean {
        val editable = text ?: return false
        if (stale.isEmpty()) return false
        val caret = max(selectionStart, 0).coerceAtMost(editable.length)
        fun distance(range: Utf16Range) = if (range.end <= caret) caret - range.end else max(range.start - caret, 0)
        val range = stale.minBy(::distance)
        val step = max(restyleStep, 1)
        val piece = when {
            range.start >= caret -> Utf16Range(range.start, cut(range.start + step, forward = true, within = range, text = editable))
            range.end <= caret -> Utf16Range(cut(range.end - step, forward = false, within = range, text = editable), range.end)
            else -> Utf16Range(
                cut(caret - step / 2, forward = false, within = range, text = editable),
                cut(caret + step / 2, forward = true, within = range, text = editable),
            )
        }
        val before = stale
        holdingShown {
            restyleFreshening(piece, editable)
            // A piece always freshens some of the range; if it didn't, the
            // range restyles whole rather than come up again.
            if (stale == before) restyle(listOf(range), styledSelection)
        }
        if (stale == before) markFresh(range)
        return true
    }

    /**
     * Runs [restyle] with the first line on screen kept where it is. Lines
     * above it that restyle to another height would otherwise move the
     * text in sight, as an edit doesn't, and could take the caret off
     * screen, which the view would then scroll back to. Only a view that
     * scrolls its own text holds it: one a scroll view holds whole is
     * scrolled by that.
     */
    private inline fun holdingShown(restyle: () -> Unit) {
        val layout = layout
        val top = scrollY - totalPaddingTop
        if (layout == null || top <= 0) return restyle()
        val line = layout.getLineForVertical(top)
        val first = layout.getLineStart(line)
        val was = layout.getLineTop(line)
        restyle()
        val now = this.layout ?: return
        val moved = now.getLineTop(now.getLineForOffset(first)) - was
        if (moved != 0) scrollHeld(moved)
    }

    /** Scrolls by [by] to hold the text on screen still, and moves a running fling along. */
    private fun scrollHeld(by: Int) {
        val to = (scrollY + by).coerceIn(0, mostScroll())
        if (to == scrollY) return
        if (!flinger.isFinished) {
            if (heldShift != 0 && heldFrom != flinger.startY) heldShift = 0
            heldFrom = flinger.startY
            heldShift += to - scrollY
        }
        scrollTo(scrollX, to)
    }

    private fun mostScroll(): Int {
        val layout = layout ?: return 0
        return max(layout.height + totalPaddingTop + totalPaddingBottom - height, 0)
    }

    override fun computeScroll() {
        val running = !flinger.isFinished
        if (heldShift != 0 && (!running || heldFrom != flinger.startY)) heldShift = 0
        super.computeScroll()
        if (running && heldShift != 0) scrollTo(scrollX, (scrollY + heldShift).coerceIn(0, mostScroll()))
        if (flinging && flinger.isFinished) {
            flinging = false
            moveCursorToVisibleOffset()
        }
        // A fling moves the text here, as the view draws, and doesn't call
        // onScrollChanged. The layer draws the hosted views after the
        // editor, so they move in the same frame, to where holding the
        // text still left it.
        if (ready && (scrollX != placedScrollX || scrollY != placedScrollY)) placeHostedViews()
    }

    /**
     * Restyles [piece] with the line before it and the line after it if
     * they're fresh: a code line's corners follow from whether the line
     * next to it folds, which they read before [piece] was restyled.
     */
    private fun restyleFreshening(piece: Utf16Range, text: CharSequence) {
        val whole = paragraphs(listOf(piece), text, neighbors = false)
        val first = whole.firstOrNull() ?: return
        val last = whole.last()
        val ranges = ArrayList(whole)
        if (first.start > 0 && !isStale(first.start - 1)) {
            val line = Paragraphs.at(text, first.start - 1)
            ranges.add(Utf16Range(cut(line.start, forward = false, within = Utf16Range(0, first.start), text = text), first.start))
        }
        if (last.end < text.length && !isStale(last.end)) {
            val line = Paragraphs.at(text, last.end)
            ranges.add(Utf16Range(last.end, cut(line.end, forward = true, within = Utf16Range(last.end, text.length), text = text)))
        }
        restyle(ranges, styledSelection)
    }

    /**
     * The text on screen: the lines the view shows within its own edges
     * and those of the views it's in, as a scroll view that holds it whole
     * shows only part of it. Null if none of it is on screen.
     */
    internal val shownRange: Utf16Range?
        get() {
            val layout = layout ?: return null
            val editable = text ?: return null
            // The rect counts from the view's own scroll, as its text does.
            if (!getLocalVisibleRect(shown)) return null
            val top = max(shown.top - totalPaddingTop, 0)
            val bottom = max(shown.bottom - totalPaddingTop, top)
            val from = layout.getLineStart(layout.getLineForVertical(top))
            val to = layout.getLineEnd(layout.getLineForVertical(bottom))
            return Utf16Range(from, to).clamped(editable.length)
        }
    private val shown = Rect()

    /**
     * Restyles the stale text the view shows, before it draws, and again
     * for what comes on screen if restyled lines take less room.
     */
    internal fun restyleShownStale() {
        val editable = text ?: return
        repeat(8) {
            if (stale.isEmpty() || !ready || applying || installing) return
            val shown = shownRange ?: return
            val pieces = stale.mapNotNull { range ->
                val inside = range.clip(shown)
                if (inside.isEmpty) return@mapNotNull null
                Utf16Range(
                    cut(inside.start, forward = false, within = range, text = editable),
                    cut(inside.end, forward = true, within = range, text = editable),
                )
            }
            if (pieces.isEmpty()) return
            holdingShown { for (piece in pieces) restyleFreshening(piece, editable) }
        }
    }

    /** A range grown until none of the view's spans crosses its ends. */
    private fun coverSpans(text: Spanned, range: Utf16Range): Utf16Range {
        var start = range.start
        var end = range.end
        while (true) {
            var grown = false
            // A point's spans include those that end or start there, as a
            // paragraph's line span meets the next one's. Only a span with
            // text on both sides crosses, or every paragraph would pull in
            // the one beside it and each restyle would take the whole text.
            for (span in text.getSpans(start, start, QuietmarkSpan::class.java)) {
                val from = text.getSpanStart(span)
                if (from in 0 until start && text.getSpanEnd(span) > start) {
                    start = Paragraphs.start(text, from)
                    grown = true
                }
            }
            for (span in text.getSpans(end, end, QuietmarkSpan::class.java)) {
                val to = text.getSpanEnd(span)
                if (to > end && text.getSpanStart(span) < end) {
                    end = Paragraphs.end(text, to - 1)
                    grown = true
                }
            }
            if (!grown) return Utf16Range(start, end)
        }
    }

    /** The line styled for the paragraph holding [index]. */
    private fun lineAt(index: Int): LineMark? {
        val editable = text ?: return null
        if (index !in 0 until editable.length) return null
        return editable.getSpans(index, index + 1, LineSpan::class.java).firstOrNull()?.mark
    }

    /** Lays out a styled range again, once for all the spans just set. */
    private fun reflow(editable: Editable, range: Utf16Range) {
        val layout = layout ?: return
        val height = layout.height
        val watcher = watchLayout()
        if (watcher != null) {
            watcher.onSpanAdded(editable, ReflowMark, range.start, range.end)
        } else {
            // A layout this view doesn't know: setting a span it watches
            // does the same, with a second pass as the span goes.
            editable.setSpan(ReflowMark, range.start, range.end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            editable.removeSpan(ReflowMark)
        }
        if (layout.height != height) requestLayout()
    }

    /**
     * Puts a [LayoutWatcher] on the text in place of the text layout's own
     * watcher, once for each layout the view makes, and returns it: before
     * an edit, and wherever a new layout may have come since one. Where it
     * can't, the layout keeps its own, and this returns null.
     */
    private fun watchLayout(): LayoutWatcher? {
        val layout = layout ?: return null
        val editable = text ?: return null
        if (layout === watchedLayout) return layoutWatcher?.takeIf { editable.getSpanStart(it) >= 0 }
        watchedLayout = layout
        layoutWatcher = LayoutWatcher.wrap(editable)
        return layoutWatcher
    }

    /**
     * The ranges grown to whole paragraphs and merged, and with
     * [neighbors] one paragraph more on each side, whose look can follow
     * from a line that folds or unfolds.
     */
    private fun paragraphs(ranges: List<Utf16Range>, text: CharSequence, neighbors: Boolean): List<Utf16Range> {
        val length = text.length
        val grown = ranges.map { range ->
            var whole = Paragraphs.covering(text, range)
            if (neighbors) {
                if (whole.start > 0) whole = whole.covering(Paragraphs.at(text, whole.start - 1))
                if (whole.end < length) whole = whole.covering(Paragraphs.at(text, whole.end))
            }
            whole
        }.sortedBy { it.start }
        val merged = ArrayList<Utf16Range>()
        for (range in grown) {
            val last = merged.lastOrNull()
            if (last != null && range.start <= last.end) merged[merged.size - 1] = last.covering(range) else merged.add(range)
        }
        return merged.filter { !it.isEmpty }
    }

    /** Restyles the markers that show or hide as the selection moves. */
    private fun selectionMoved() {
        if (!ready || applying || installing || changing) return
        val selection = currentSelection
        if (selection == styledSelection) return
        if (pendingStart >= 0) flush(selection)
        val flips = model.flips(styledSelection, selection)
        val spans = flips.filter { !it.wholeLines }.map { it.range }
        val lines = flips.filter { it.wholeLines }.map { it.range }
        if (spans.isNotEmpty()) restyle(spans, selection)
        if (lines.isNotEmpty()) restyle(lines, selection, wholeLines = true)
        styledSelection = selection
    }

    override fun onSelectionChanged(selStart: Int, selEnd: Int) {
        super.onSelectionChanged(selStart, selEnd)
        if (!ready || installing) return
        readTo = -1
        keepScroll = false
        caretAway = false
        stopFling()
        selectionMoved()
        // A selection set outside any event, as an app's or a handle's,
        // is one by itself.
        if (depth == 0) endEvent()
    }

    // MARK: Events

    /** The selection, its ends in order. */
    private val orderedSelection: Utf16Range
        get() {
            val start = max(selectionStart, 0)
            val end = max(selectionEnd, 0)
            return Utf16Range(min(start, end), max(start, end))
        }

    /** Runs [body] as one event, or as part of the one under way. */
    private inline fun <T> oneEvent(body: () -> T): T {
        depth += 1
        try {
            return body()
        } finally {
            depth -= 1
            if (depth == 0) endEvent()
        }
    }

    override fun onBeginBatchEdit() {
        super.onBeginBatchEdit()
        watchLayout()
        if (!ready) return
        batchDepth += 1
        depth += 1
    }

    override fun onEndBatchEdit() {
        super.onEndBatchEdit()
        if (!ready || batchDepth == 0) return
        batchDepth -= 1
        depth -= 1
        if (depth == 0) endEvent()
    }

    /**
     * Ends an event: a selection end left inside a mark moves out, the
     * edit becomes an undo step, and the listener hears of the change,
     * then of the selection.
     */
    private fun endEvent() {
        if (!ready || installing) return
        depth += 1
        try {
            settleSelection()
        } finally {
            depth -= 1
        }
        closeStep()
        report()
    }

    private fun settleSelection() {
        val now = orderedSelection
        val composing = text?.let { BaseInputConnection.getComposingSpanStart(it) >= 0 } ?: false
        if (applying || replaying || composing || model.marks.isEmpty()) {
            lastSelection = now
            return
        }
        val settled = settled(now, lastSelection, touched, model)
        if (settled != now) select(settled)
        lastSelection = settled
    }

    /** Selects [range], keeping which end the selection grows from. */
    private fun select(range: Utf16Range) {
        val clamped = range.clamped(text?.length ?: 0)
        if (selectionStart > selectionEnd) setSelection(clamped.end, clamped.start) else setSelection(clamped.start, clamped.end)
    }

    /** Moves a selection end inside a mark to its nearer edge, telling no one. */
    private fun snapSelection() {
        val editable = text ?: return
        if (BaseInputConnection.getComposingSpanStart(editable) >= 0) return
        val now = orderedSelection
        val snapped = model.snap(now)
        if (snapped != now) {
            depth += 1
            try {
                select(snapped)
            } finally {
                depth -= 1
            }
            reportedSelection = snapped
        }
        lastSelection = snapped
    }

    private fun closeStep() {
        history.close(orderedSelection, model.marks, insertedMark)
        insertedMark = false
    }

    /**
     * Tells the listener of the directives if they changed, then of the
     * change, then of the selection if it moved since it last heard.
     */
    private fun report() {
        reportDirectives()
        if (changePending) {
            changePending = false
            listener?.onMarkdownChanged(this)
        }
        val selection = orderedSelection
        if (selection != reportedSelection) {
            reportedSelection = selection
            listener?.onSelectionChanged(this)
        }
    }

    /** Whether there's an edit to undo. */
    internal val canUndo: Boolean get() = history.canUndo

    internal val canRedo: Boolean get() = history.canRedo

    /** Keeps the next edit from joining the last undo step. */
    internal fun endUndoStep() = history.seal()

    internal fun undo() {
        val step = history.undo() ?: return
        replay(step, back = true)
    }

    internal fun redo() {
        val step = history.redo() ?: return
        replay(step, back = false)
    }

    /**
     * Undoes [step], or with [back] false does it again: its changes go
     * into the text in turn, then its marks and its selection. If the text
     * no longer holds what the step expects, as after the app set marks
     * across it, undo stops there and forgets the rest.
     */
    private fun replay(step: EditHistory.Step, back: Boolean) {
        val editable = text ?: return
        oneEvent {
            applying = true
            replaying = true
            beginBatchEdit()
            try {
                val changes = if (back) step.changes.asReversed() else step.changes
                val held = changes.all { change ->
                    val (from, to) = if (back) change.inserted to change.removed else change.removed to change.inserted
                    val range = Utf16Range(change.at, change.at + from.length)
                    if (range.end > editable.length || editable.substring(range.start, range.end) != from ||
                        model.widen(range) != range
                    ) {
                        return@all false
                    }
                    editable.replace(range.start, range.end, to)
                    true
                }
                if (!held) {
                    history.clear()
                } else {
                    step.marks?.let { (before, after) ->
                        val marks = if (back) before else after
                        if (marks != model.marks) {
                            remember(model.setMarks(marks))
                            followDirectives()
                        }
                    }
                }
                select(if (back) step.before else step.after)
            } finally {
                endBatchEdit()
                replaying = false
                applying = false
            }
            flush(currentSelection)
            selectionMoved()
            updatePlaceholder()
        }
    }

    override fun onFocusChanged(focused: Boolean, direction: Int, previouslyFocusedRect: Rect?) {
        super.onFocusChanged(focused, direction, previouslyFocusedRect)
        if (!ready) return
        selectionMoved()
        listener?.onEditingChanged(this, focused)
    }

    // MARK: Appearance

    private fun makeContext(): StyleContext {
        val metrics = resources.displayMetrics
        val night = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        // Sizes in sp, as the system's font scale makes them.
        val base = theme.baseFontSize
        val scaled = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, base, metrics) / base
        return StyleContext(theme, metrics.density, scaled, night, resources).also {
            it.width = layoutWidth().toFloat()
        }
    }

    private fun applyContext() {
        val context = styleContext
        setTextSize(TypedValue.COMPLEX_UNIT_PX, context.bodySize)
        typeface = context.typeface(Face())
        setTextColor(context.palette.text)
        setHintTextColor(context.palette.placeholder)
        highlightColor = StyleContext.withAlpha(context.palette.accent, 0.25f)
        updatePlaceholder()
    }

    private fun refreshContext() {
        if (!ready) return
        styleContext = makeContext()
        applyContext()
        restyleAll()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!ready) return
        val fresh = makeContext()
        if (fresh.bodySize != styleContext.bodySize || fresh.night != styleContext.night ||
            fresh.density != styleContext.density
        ) {
            refreshContext()
        }
    }

    private fun updatePlaceholder(again: Boolean = false) {
        if (!ready) return
        val shown = placeholderText?.takeIf { pendingText.isNullOrEmpty() }
        // Setting the hint lays all the text out again, even when it's the
        // same, so it's set only when it changes.
        if (!again && TextUtils.equals(hint, shown)) return
        // The placeholder lays out as the empty text's line does, so the
        // space that line takes puts it where the first line's text will.
        hint = shown
    }

    private fun layoutWidth(): Int = max(width - totalPaddingLeft - totalPaddingRight, 0)

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (ready) checkWidth()
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        if (!ready) return
        watchLayout()
        // New padding narrows the text without resizing the view.
        checkWidth()
        checkContentHeight()
        hostRectsDirty = true
        placeHostedViews()
    }

    override fun onScrollChanged(horiz: Int, vert: Int, oldHoriz: Int, oldVert: Int) {
        super.onScrollChanged(horiz, vert, oldHoriz, oldVert)
        if (ready) placeHostedViews()
    }

    // A text taller than the view scrolls to the caret each time it lays
    // out, and a view that grows makes it lay out.
    override fun bringPointIntoView(offset: Int): Boolean =
        !keepScroll && !caretAway && !flinging && super.bringPointIntoView(offset)

    /** Stops a fling, as a caret the user moves or text they edit does, so the view scrolls to the caret. */
    private fun stopFling() {
        if (!flinging) return
        flinging = false
        flinger.forceFinished(true)
    }

    /**
     * After a drag or a fling leaves the caret out of sight, Android moves
     * it onto a line in sight. On a card's line the card would show its
     * source and move the lines under it, so the caret stays where it was,
     * as on iOS, and the text keeps its scroll until the caret moves.
     */
    override fun moveCursorToVisibleOffset(): Boolean {
        val layout = layout
        val end = selectionEnd
        if (!ready || layout == null || pendingStart >= 0 || end < 0) return super.moveCursorToVisibleOffset()
        // Out of sight as TextView works it out.
        val line = layout.getLineForOffset(end)
        val tall = layout.getLineTop(line + 1) - layout.getLineTop(line)
        val space = height - extendedPaddingTop - extendedPaddingBottom
        val slack = min(tall / 2, space / 4)
        if (layout.getLineTop(line) < scrollY + slack || layout.getLineTop(line + 1) > scrollY + space - slack) {
            caretAway = true
        }
        return false
    }

    private fun checkWidth() {
        val width = layoutWidth().toFloat()
        if (width == styleContext.width) return
        styleContext.width = width
        restyleWidthBound()
    }

    /** The laid-out text's height with the padding, or -1 before layout. */
    val contentHeight: Int
        get() = layout?.let { it.height + totalPaddingTop + totalPaddingBottom } ?: -1

    // The layout gives the empty line after a final line break, and the
    // empty text's one line, the font's own height, since no span reaches
    // a line without characters. The view pads that line to a body line's
    // height, so an empty message box is as tall as one holding a line of
    // text. With no text the baseline rises as a body line's does, so the
    // caret and the placeholder sit where that text will.

    override fun getCompoundPaddingTop(): Int = super.getCompoundPaddingTop() + emptyLineSpace(above = true)

    override fun getCompoundPaddingBottom(): Int = super.getCompoundPaddingBottom() + emptyLineSpace(above = false)

    /** What the empty last line lacks of a body line, above it or below it. */
    private fun emptyLineSpace(above: Boolean): Int {
        if (!ready) return 0
        val layout = layout ?: return 0
        val text = text ?: return 0
        if (text.isNotEmpty() && text[text.length - 1] != '\n') return 0
        val last = layout.lineCount - 1
        val top = layout.getLineTop(last)
        val line = styleContext.lineHeight.roundToInt()
        val lacking = max(line - (layout.getLineBottom(last) - top), 0)
        // After other lines the empty one keeps its place and only grows.
        val rise = if (text.isEmpty()) {
            (styleContext.above(styleContext.body, line) - (layout.getLineBaseline(last) - top)).coerceIn(0, lacking)
        } else {
            0
        }
        return if (above) rise else lacking - rise
    }

    private fun checkContentHeight() {
        val height = contentHeight
        if (height < 0 || height == lastContentHeight) return
        lastContentHeight = height
        listener?.onContentHeightChanged(this, height)
    }

    // MARK: Cards

    private fun cardMark(block: DrawnBlock): CardMark {
        hostedBlockView(block)?.let { view ->
            // Past the measure cache: the view may have changed since.
            view.forceLayout()
            view.measure(
                View.MeasureSpec.makeMeasureSpec(styleContext.width.roundToInt(), View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
            )
            // A view not yet sized keeps a line's room, so the text below
            // moves less when it shows.
            val height = view.measuredHeight.takeIf { it > 0 } ?: styleContext.lineHeight(styleContext.body).roundToInt()
            return CardMark(block, Cards.hostedHeight(height, styleContext), null, view)
        }
        val kind = block.kind
        val image = if (kind is BlockKind.Image) resolveImage(kind.url)?.let(imageLoader::image) else null
        val height = Cards.height(block, styleContext.width, styleContext, image)
        return CardMark(block, height, image)
    }

    /**
     * An image's address as one it may load from: https, or a file the
     * listener allows. A relative address resolves against [baseUrl].
     */
    fun resolveImage(address: String): String? {
        val trimmed = address.trim()
        if (trimmed.isEmpty()) return null
        val parsed = parse(trimmed) ?: return null
        val url = if (parsed.scheme == null) {
            val base = baseUrl?.let(::parse) ?: return null
            try {
                base.resolve(parsed)
            } catch (_: IllegalArgumentException) {
                return null
            }
        } else {
            parsed
        }
        return when (url.scheme?.lowercase()) {
            "https" -> url.toString()
            "file" -> url.toString().takeIf { listener?.allowsFileUrl(this, it) == true }
            else -> null
        }
    }

    private fun parse(address: String): URI? = try {
        URI(address)
    } catch (_: Exception) {
        try {
            // Spaces and the like, encoded as a browser would.
            val encoded = buildString {
                for (char in address) {
                    if (char.code <= 0x20 || char in "\"<>\\^`{|}" || char.code >= 0x7F) {
                        append(URLEncoder.encode(char.toString(), "UTF-8").replace("+", "%20"))
                    } else {
                        append(char)
                    }
                }
            }
            URI(encoded)
        } catch (_: Exception) {
            null
        }
    }

    private fun imageLoaded(url: String) {
        restyleCards { block ->
            val kind = block.kind
            kind is BlockKind.Image && resolveImage(kind.url) == url
        }
    }

    /** Restyles the blocks drawn as cards that [matching] picks. */
    private fun restyleCards(matching: (DrawnBlock) -> Boolean) {
        val editable = text ?: return
        val ranges = editable.getSpans(0, editable.length, LineSpan::class.java)
            .mapNotNull { cardBlock(editable, it) }
            .filter(matching)
            .map { it.range.utf16 }
        if (ranges.isEmpty()) return
        keepScroll = true
        // A picture above the screen that loads keeps the text in sight still.
        holdingShown { restyle(ranges, currentSelection, wholeLines = true) }
    }

    /**
     * The block [span]'s card draws, where it is now. The card keeps the
     * block as it was styled, which started where the span did, and text
     * typed above moves the span without restyling it.
     */
    private fun cardBlock(text: Spanned, span: LineSpan): DrawnBlock? {
        val block = span.mark.card?.block ?: return null
        return block.moved(text.getSpanStart(span) - block.range.from.toInt())
    }

    /**
     * Restyles the lines whose look follows from the text's width: cards
     * are as wide as the text and pictures as tall as that makes them, and
     * a long formula's pill is cut to the width.
     */
    private fun restyleWidthBound() {
        val editable = text ?: return
        val ranges = ArrayList<Utf16Range>()
        for (span in editable.getSpans(0, editable.length, LineSpan::class.java)) {
            cardBlock(editable, span)?.let { ranges.add(it.range.utf16) }
        }
        for (span in editable.getSpans(0, editable.length, GlyphSpan::class.java)) {
            if (span.glyph is Glyph.Formula || span.hosted != null) {
                ranges.add(Utf16Range(editable.getSpanStart(span), editable.getSpanEnd(span)))
            }
        }
        if (ranges.isNotEmpty()) restyle(ranges, currentSelection, wholeLines = true)
    }

    // MARK: Hosted views

    private fun hostedBlockView(block: DrawnBlock): View? {
        if (hostLayer == null) return null
        val key = HostKey(block.range.from.toInt(), false, block.kind, block.source)
        hostPool[key]?.let { return it }
        val view = listener?.viewForBlock(this, block) ?: return null
        hostPool[key] = view
        return view
    }

    /** The listener's view for an inline item and the width the line keeps for it. */
    private fun hostedAtom(atom: InlineAtom): HostedAtom? {
        if (hostLayer == null) return null
        val key = HostKey(atom.start, true, atom.kind, (atom.end - atom.start).toString())
        val view = hostPool[key] ?: listener?.viewForAtom(this, atom)?.also { hostPool[key] = it } ?: return null
        val unspecified = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        view.forceLayout()
        view.measure(unspecified, unspecified)
        return HostedAtom(view, min(view.measuredWidth.toFloat(), max(styleContext.width, 1f)), view.measuredHeight)
    }

    /** Puts the view a span being replaced holds where the new spans for its item find it. */
    private fun poolHosted(text: Spanned, span: Any) {
        when (span) {
            is LineSpan -> {
                val view = span.mark.card?.hosted ?: return
                val block = cardBlock(text, span) ?: return
                hostPool[HostKey(block.range.from.toInt(), false, block.kind, block.source)] = view
            }
            is GlyphSpan -> {
                val view = span.hosted ?: return
                val atom = hostedAtomOf(text, span) ?: return
                hostPool[HostKey(atom.start, true, atom.kind, (atom.end - atom.start).toString())] = view
            }
        }
    }

    /** The inline item [span] draws, where it is now. */
    private fun hostedAtomOf(text: Spanned, span: GlyphSpan): InlineAtom? {
        val start = text.getSpanStart(span)
        val end = text.getSpanEnd(span)
        if (start < 0) return null
        val kind = when (val glyph = span.glyph) {
            is Glyph.Formula -> InlineAtom.Kind.Formula(glyph.source)
            is Glyph.Directive -> InlineAtom.Kind.Directive(glyph.directive.at(start))
            else -> return null
        }
        return InlineAtom(kind, start, end)
    }

    private fun noteHosted(span: Any) {
        when (span) {
            is LineSpan -> span.mark.card?.hosted?.let { addedHosted.add(HostedEntry(span, it, false, 0)) }
            is GlyphSpan -> span.hosted?.let { addedHosted.add(HostedEntry(span, it, true, span.hostedHeight)) }
        }
    }

    /**
     * Keeps the views the spans hold in the layer, and takes out those no
     * span holds any more, as an edit that took a block's text away.
     */
    private fun refreshHostedViews() {
        hostPool.clear()
        val editable = text
        if (hostedEntries.isEmpty() && addedHosted.isEmpty() && hostedSet.isEmpty()) return
        hostedEntries.removeAll { editable == null || editable.getSpanStart(it.span) < 0 }
        hostedEntries.addAll(addedHosted)
        addedHosted.clear()
        val layer = hostLayer
        val kept: MutableSet<View> = Collections.newSetFromMap(IdentityHashMap())
        for (entry in hostedEntries) kept.add(entry.view)
        for (view in hostedSet) if (view !in kept) (view.parent as? ViewGroup)?.takeIf { it === layer }?.removeView(view)
        hostedSet.clear()
        hostedSet.addAll(kept)
        if (layer != null) {
            for (view in kept) {
                if (view.parent === layer) continue
                (view.parent as? ViewGroup)?.removeView(view)
                // Out of sight until it's placed.
                view.visibility = View.INVISIBLE
                layer.addView(view)
            }
        }
        hostRectsDirty = true
        placeHostedViews()
    }

    /**
     * Lays the hosted views over their items, as far as the text scrolled.
     * Views out of sight hide.
     */
    private fun placeHostedViews() {
        if (hostedEntries.isEmpty()) return
        val layer = hostLayer ?: return
        val layout = layout ?: return
        val editable = text ?: return
        if (!originIn(layer, hostOrigin)) return
        placedScrollX = scrollX
        placedScrollY = scrollY
        val relocate = hostRectsDirty
        hostRectsDirty = false
        // The text shows within the padding, and so do the views: one
        // partly out of it is cut to it.
        val top = scrollY.toFloat()
        val bottom = top + height - totalPaddingTop - totalPaddingBottom
        val left = scrollX.toFloat()
        val right = left + width - totalPaddingLeft - totalPaddingRight
        for (entry in hostedEntries) {
            val view = entry.view
            // Text still styled as it was before an edit may not be a card
            // or a formula any more. Its view waits for the piece that
            // restyles it.
            if (overStale(entry, editable)) {
                if (view.visibility != View.INVISIBLE) view.visibility = View.INVISIBLE
                continue
            }
            if ((relocate || !entry.located) && !locate(entry, layout, editable)) {
                view.visibility = View.INVISIBLE
                continue
            }
            val rect = entry.rect
            if (rect.height() <= 0f || rect.bottom <= top || rect.top >= bottom) {
                if (view.visibility != View.INVISIBLE) view.visibility = View.INVISIBLE
                continue
            }
            val width = rect.width().roundToInt()
            val height = rect.height().roundToInt()
            if (view.width != width || view.height != height || view.isLayoutRequested) {
                view.measure(
                    View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
                )
                view.layout(0, 0, width, height)
            }
            val x = (hostOrigin.x + rect.left).roundToInt()
            val y = (hostOrigin.y + rect.top).roundToInt()
            view.translationX = x.toFloat()
            view.translationY = y.toFloat()
            clipToContent(view, x - (hostOrigin.x + left).roundToInt(), y - (hostOrigin.y + top).roundToInt(), right - left, bottom - top)
            if (view.visibility != View.VISIBLE) view.visibility = View.VISIBLE
        }
    }

    /**
     * Cuts [view] to the text's area, [wide] by [tall] pixels, from which
     * it lies [x] and [y] pixels in.
     */
    private fun clipToContent(view: View, x: Int, y: Int, wide: Float, tall: Float) {
        val clip = hostClip
        clip.set(max(-x, 0), max(-y, 0), min(wide.toInt() - x, view.width), min(tall.toInt() - y, view.height))
        val whole = clip.left == 0 && clip.top == 0 && clip.right == view.width && clip.bottom == view.height
        val current = view.clipBounds
        if (whole) {
            if (current != null) view.clipBounds = null
        } else if (current != clip) {
            view.clipBounds = Rect(clip)
        }
    }
    private val hostClip = Rect()

    /** Places every hosted view as a layout does, from where its item lies now. */
    internal fun placeHostedViewsAfresh() {
        hostRectsDirty = true
        placeHostedViews()
    }

    /** Whether [entry]'s card starts, or its formula lies partly, in stale text. */
    private fun overStale(entry: HostedEntry, text: Spanned): Boolean {
        if (stale.isEmpty()) return false
        val start = text.getSpanStart(entry.span)
        if (start < 0) return false
        if (!entry.inline) return isStale(start)
        val end = text.getSpanEnd(entry.span)
        return stale.any { it.start < end && start < it.end }
    }

    /** Where the layout's origin is in [layer], as the text scrolled. */
    private fun originIn(layer: ViewGroup, out: PointF): Boolean {
        var x = (totalPaddingLeft - scrollX).toFloat()
        var y = (totalPaddingTop - scrollY).toFloat()
        var view: View = this
        while (view !== layer) {
            x += view.left + view.translationX
            y += view.top + view.translationY
            val parent = view.parent as? View ?: return false
            if (parent !== layer) {
                x -= parent.scrollX
                y -= parent.scrollY
            }
            view = parent
        }
        out.set(x, y)
        return true
    }

    /** Finds where [entry]'s view goes: over its card, or centered on its line as a formula's pill is. */
    private fun locate(entry: HostedEntry, layout: Layout, text: Spanned): Boolean {
        val start = text.getSpanStart(entry.span)
        val end = text.getSpanEnd(entry.span)
        if (start < 0 || end <= start) return false
        when (val span = entry.span) {
            is LineSpan -> {
                val lineTop = layout.getLineTop(layout.getLineForOffset(start)).toFloat()
                val lineBottom = layout.getLineBottom(layout.getLineForOffset(end - 1)).toFloat()
                val margin = styleContext.dp(Cards.MARGIN)
                entry.rect.set(span.mark.indent, lineTop + margin, styleContext.width, lineBottom - margin)
            }
            is GlyphSpan -> {
                // The line grew to fit the view, which sits on the middle
                // of the text's lower case letters, as a formula's pill.
                val line = layout.getLineForOffset(start)
                val x = layout.getPrimaryHorizontal(start) + span.lead
                val height = entry.natural.toFloat()
                val center = layout.getLineBaseline(line) - span.middle
                entry.rect.set(x, center - height / 2, x + span.width, center + height / 2)
            }
            else -> return false
        }
        entry.located = true
        return true
    }

    /**
     * Measures the listener's views again and lays the text out around
     * their new sizes, for the cards and inline items [matching] picks. A
     * view calls for this when what it shows changes size.
     *
     * Experimental: its shape may change in a minor version.
     */
    fun reloadHostedViews(matching: (HostedItem) -> Boolean) {
        val editable = text ?: return
        val ranges = ArrayList<Utf16Range>()
        for (entry in hostedEntries) {
            when (val span = entry.span) {
                is LineSpan -> cardBlock(editable, span)?.takeIf { matching(HostedItem.Block(it)) }
                    ?.let { ranges.add(it.range.utf16) }
                is GlyphSpan -> {
                    val atom = hostedAtomOf(editable, span) ?: continue
                    if (matching(HostedItem.Atom(atom))) ranges.add(Utf16Range(atom.start, atom.end))
                }
            }
        }
        if (ranges.isEmpty()) return
        keepScroll = true
        // A view above the screen that grows keeps the text in sight still.
        holdingShown { restyle(ranges, currentSelection, wholeLines = true) }
    }

    /**
     * The views the listener gave that the editor still holds, by where
     * their items start in the text. An edit moves them with their items;
     * an item the edit changed has none until it's restyled.
     *
     * Experimental: its shape may change in a minor version.
     */
    fun hostedViews(): List<HostedView> {
        val editable = text ?: return emptyList()
        return hostedEntries.mapNotNull { entry ->
            val start = editable.getSpanStart(entry.span)
            if (start < 0) null else HostedView(start, entry.inline, entry.view)
        }
    }

    /**
     * Lets go of every view the listener gave and asks for them again, as
     * when which items it draws changed.
     *
     * Experimental: its shape may change in a minor version.
     */
    fun reloadAllHostedViews() {
        keepScroll = true
        hostedEntries.clear()
        refreshHostedViews()
        restyleAll()
    }

    // MARK: Keys

    override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
        val base = super.onCreateInputConnection(outAttrs) ?: return null
        // Enter breaks the line rather than acting.
        outAttrs.imeOptions = outAttrs.imeOptions or EditorInfo.IME_FLAG_NO_ENTER_ACTION
        return KeyConnection(base)
    }

    /**
     * Soft keyboards send Enter and Backspace as text or deletions, not
     * keys; these take the core's edits as hardware keys do.
     */
    private inner class KeyConnection(target: InputConnection) : InputConnectionWrapper(target, true) {
        override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean {
            touched = false
            val key = when (text?.toString()) {
                "\n" -> Key.ENTER
                "\t" -> Key.TAB
                else -> null
            }
            if (key != null && key(key)) return true
            return super.commitText(text, newCursorPosition)
        }

        override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean {
            touched = false
            if (beforeLength == 1 && afterLength == 0 && caretOnly() && key(Key.BACKSPACE)) return true
            // The platform deletes before the selection first and counts
            // on what it took after, which a mark can make more.
            if (beforeLength > 0 && afterLength > 0 && model.marks.isNotEmpty()) {
                return deleteAround(beforeLength, afterLength)
            }
            return super.deleteSurroundingText(beforeLength, afterLength)
        }

        override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean {
            touched = false
            if (beforeLength == 1 && afterLength == 0 && caretOnly() && key(Key.BACKSPACE)) return true
            return super.deleteSurroundingTextInCodePoints(beforeLength, afterLength)
        }

        override fun setComposingText(text: CharSequence?, newCursorPosition: Int): Boolean {
            touched = false
            return super.setComposingText(text, newCursorPosition)
        }

        /** A word to compose again stops at a mark's edge, and inside one there's none. */
        override fun setComposingRegion(start: Int, end: Int): Boolean {
            touched = false
            var from = min(start, end)
            var to = max(start, end)
            for (mark in model.marks) {
                val range = mark.range.utf16
                if (range.end <= from || range.start >= to) continue
                if (range.start <= from) from = max(from, range.end) else to = min(to, range.start)
            }
            if (from >= to && start != end) return finishComposingText()
            return super.setComposingRegion(from, max(from, to))
        }

        override fun setSelection(start: Int, end: Int): Boolean {
            touched = false
            return super.setSelection(start, end)
        }
    }

    /** Deletes [after] units after the selection, then [before] units before it, as one batch. */
    private fun deleteAround(before: Int, after: Int): Boolean {
        val editable = text ?: return false
        beginBatchEdit()
        try {
            var from = orderedSelection.start
            var to = orderedSelection.end
            // The composing text stays.
            val composingStart = BaseInputConnection.getComposingSpanStart(editable)
            val composingEnd = BaseInputConnection.getComposingSpanEnd(editable)
            if (composingStart >= 0 && composingEnd >= 0) {
                from = min(from, min(composingStart, composingEnd))
                to = max(to, max(composingStart, composingEnd))
            }
            editable.delete(to, min(to + after, editable.length))
            editable.delete(max(from - before, 0), from)
        } finally {
            endBatchEdit()
        }
        return true
    }

    private fun caretOnly(): Boolean = selectionStart == selectionEnd

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (!ready) return super.dispatchKeyEvent(event)
        touched = false
        return oneEvent { super.dispatchKeyEvent(event) }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (ready && isEditable) {
            when (keyCode) {
                KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER ->
                    if (event.hasNoModifiers() && key(Key.ENTER)) return true

                KeyEvent.KEYCODE_DEL -> if (event.hasNoModifiers() && key(Key.BACKSPACE)) return true

                KeyEvent.KEYCODE_FORWARD_DEL -> if (event.hasNoModifiers() && key(Key.DELETE)) return true

                // The view keeps its own undo, which puts marks back.
                KeyEvent.KEYCODE_Z -> when {
                    event.hasModifiers(KeyEvent.META_CTRL_ON) -> {
                        undo()
                        return true
                    }
                    event.hasModifiers(KeyEvent.META_CTRL_ON or KeyEvent.META_SHIFT_ON) -> {
                        redo()
                        return true
                    }
                }

                KeyEvent.KEYCODE_Y -> if (event.hasModifiers(KeyEvent.META_CTRL_ON)) {
                    redo()
                    return true
                }

                KeyEvent.KEYCODE_TAB -> when {
                    event.hasNoModifiers() -> {
                        if (!key(Key.TAB)) insertTab()
                        return true
                    }
                    event.hasModifiers(KeyEvent.META_SHIFT_ON) -> {
                        key(Key.SHIFT_TAB)
                        return true
                    }
                }
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun insertTab() {
        val editable = text ?: return
        val start = selectionStart
        val end = selectionEnd
        if (start < 0 || end < 0) return
        watchLayout()
        editable.replace(min(start, end), max(start, end), "\t")
    }

    /**
     * Takes the core's edit for a key, if it has one. Without one the key
     * does what it does in any text field.
     */
    private fun key(key: Key): Boolean {
        if (!ready || !isEditable || applying) return false
        val editable = text ?: return false
        if (BaseInputConnection.getComposingSpanStart(editable) >= 0) return false
        val selection = currentSelection ?: Utf16Range.caret(max(selectionStart, 0))
        val edit = model.document.key(selection.toTextRange(), key) ?: return false
        apply(edit)
        return true
    }

    /**
     * Applies an edit from the core as one step: each change goes into the
     * text back to front, and the text restyles once at the end.
     */
    fun apply(edit: Edit, keepingSelection: Boolean = false) {
        val editable = text ?: return
        oneEvent {
            val before = Utf16Range(max(selectionStart, 0), max(selectionEnd, 0))
            applying = true
            beginBatchEdit()
            try {
                edit.applyBackToFront { range, insert -> editable.replace(range.start, range.end, insert) }
                val selection = (if (keepingSelection) before else edit.selectedRange).clamped(editable.length)
                setSelection(selection.start, selection.end)
            } finally {
                endBatchEdit()
                applying = false
            }
            flush(currentSelection)
            selectionMoved()
            updatePlaceholder()
        }
    }

    override fun onTextContextMenuItem(id: Int): Boolean {
        if (!ready) return super.onTextContextMenuItem(id)
        if (!isEditable && id in EDITING_ITEMS) return true
        return oneEvent {
            when (id) {
                // The view keeps its own undo, which puts marks back.
                android.R.id.undo -> {
                    undo()
                    true
                }
                android.R.id.redo -> {
                    redo()
                    true
                }
                // Markdown is plain text; styles from elsewhere don't come along.
                android.R.id.paste -> super.onTextContextMenuItem(android.R.id.pasteAsPlainText)
                else -> super.onTextContextMenuItem(id)
            }
        }
    }

    // MARK: Taps

    private sealed class Target {
        class Task(val at: Int) : Target()
        class Block(val block: DrawnBlock) : Target()
        class Link(val target: dev.quietmark.ffi.LinkTarget) : Target()
    }

    private var pressed: Target? = null
    private var downX = 0f
    private var downY = 0f
    private var downTime = 0L
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

    private fun target(x: Float, y: Float): Target? {
        val layout = layout ?: return null
        val editable = text ?: return null
        val lx = x - totalPaddingLeft + scrollX
        val ly = y - totalPaddingTop + scrollY
        if (ly < 0 || ly > layout.height) return null
        val line = layout.getLineForVertical(ly.toInt())
        val start = layout.getLineStart(line)
        val end = layout.getLineEnd(line)
        if (start >= end) return null
        val paragraph = editable.getSpans(start, start + 1, LineSpan::class.java).firstOrNull()
        // A card spans the line whatever its hidden text's width. It keeps
        // the block as it was styled, so the model says where it is now.
        if (paragraph?.mark?.card != null) {
            return model.drawnBlockStartingAt(editable.getSpanStart(paragraph))?.let { Target.Block(it) }
        }
        if (isEditable) {
            val slack = styleContext.dp(8f)
            for (span in editable.getSpans(start, end, GlyphSpan::class.java)) {
                if (span.glyph !is Glyph.TaskBox) continue
                val spanStart = editable.getSpanStart(span)
                val left = layout.getPrimaryHorizontal(spanStart) + span.lead
                if (lx >= left - slack && lx <= left + span.width + slack) {
                    return Target.Task(editable.getSpanEnd(span) - 1)
                }
            }
        }
        if (lx > layout.getLineRight(line)) return null
        val index = layout.getOffsetForHorizontal(line, lx)
        for (candidate in intArrayOf(index, index - 1)) {
            if (candidate < start || candidate >= end) continue
            val link = editable.getSpans(candidate, candidate + 1, LinkSpan::class.java).firstOrNull()
            if (link != null && link.tappable) return Target.Link(link.target)
        }
        return null
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (!ready) return super.onTouchEvent(event)
        touched = true
        return oneEvent { touch(event) }
    }

    private fun touch(event: MotionEvent): Boolean {
        track(event)
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                pressed = target(event.x, event.y)
                downX = event.x
                downY = event.y
                downTime = SystemClock.uptimeMillis()
            }
            MotionEvent.ACTION_MOVE -> if (pressed != null &&
                (abs(event.x - downX) > touchSlop || abs(event.y - downY) > touchSlop)
            ) {
                pressed = null
            }
            MotionEvent.ACTION_UP -> {
                val target = pressed
                pressed = null
                if (target != null && SystemClock.uptimeMillis() - downTime < ViewConfiguration.getLongPressTimeout()) {
                    // The tap is the view's, and doesn't also place the
                    // caret: the text sees it canceled.
                    val cancel = MotionEvent.obtain(event)
                    cancel.action = MotionEvent.ACTION_CANCEL
                    super.onTouchEvent(cancel)
                    cancel.recycle()
                    press(target)
                    return true
                }
            }
            MotionEvent.ACTION_CANCEL -> pressed = null
        }
        val handled = super.onTouchEvent(event)
        if (event.actionMasked == MotionEvent.ACTION_UP) fling()
        return handled
    }

    private fun track(event: MotionEvent) {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                flinger.forceFinished(true)
                velocity?.recycle()
                velocity = VelocityTracker.obtain()
                downScrollY = scrollY
                // Inside a scroll view, a drag on text that scrolls moves
                // the text, and a drag on text that fits moves the scroll
                // view.
                parent?.requestDisallowInterceptTouchEvent(canScrollVertically(1) || canScrollVertically(-1))
            }
            MotionEvent.ACTION_CANCEL -> {
                velocity?.recycle()
                velocity = null
                return
            }
        }
        velocity?.addMovement(event)
    }

    /** Carries on a drag that scrolled the text, once the finger lifts. */
    private fun fling() {
        val tracker = velocity ?: return
        velocity = null
        tracker.computeCurrentVelocity(1000, maxFling.toFloat())
        val speed = -tracker.yVelocity.roundToInt()
        tracker.recycle()
        val layout = layout ?: return
        val range = layout.height - (height - totalPaddingTop - totalPaddingBottom)
        if (scrollY == downScrollY || range <= 0 || abs(speed) < minFling) return
        flinger.fling(scrollX, scrollY, 0, speed, scrollX, scrollX, 0, range)
        flinging = true
        postInvalidateOnAnimation()
    }

    private fun press(target: Target) {
        when (target) {
            is Target.Task -> model.document.toggleTask(target.at.toUInt())?.let { apply(it, keepingSelection = true) }
            is Target.Block -> {
                val edit = listener?.onBlockPressed(this, target.block) ?: true
                if (!edit || !isEditable) return
                if (!isFocused) requestFocus()
                setSelection(min(target.block.caret.toInt(), text?.length ?: 0))
                showKeyboard()
            }
            is Target.Link -> {
                val url = model.url(target.target) ?: return
                val listener = listener
                if (listener != null) listener.onLinkPressed(this, url) else openLink(context, url)
            }
        }
    }

    /** Focuses the editor and shows the keyboard, as a tap in it would. */
    fun beginEditing() {
        if (requestFocus() && isEditable) showKeyboard()
    }

    /** Hides the keyboard and gives up focus. */
    fun endEditing() {
        inputMethods()?.hideSoftInputFromWindow(windowToken, 0)
        val root = rootView as? android.view.ViewGroup
        if (root == null || android.os.Build.VERSION.SDK_INT > android.os.Build.VERSION_CODES.O || !isInTouchMode) {
            clearFocus()
            return
        }
        // Older versions hand focus to the window's first field, which may
        // be this one again.
        val focusability = root.descendantFocusability
        root.descendantFocusability = android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS
        clearFocus()
        root.descendantFocusability = focusability
    }

    private fun showKeyboard() {
        inputMethods()?.showSoftInput(this, 0)
    }

    private fun inputMethods() =
        context.getSystemService(Context.INPUT_METHOD_SERVICE) as? android.view.inputmethod.InputMethodManager

    // MARK: Accessibility

    // The platform calls these only while an accessibility service is on.

    private val spoken by lazy { SpokenText(resources) }

    /**
     * Where a service's last step over a line or more left the caret, at
     * the start of the next line, or -1 once the caret moves otherwise. The
     * person heard the line before it.
     */
    private var readTo = -1

    /** Whether a service is stepping the caret over a line or more, which it reads whole. */
    private var steppingLines = false

    private class CaretTask(val edit: Edit, val ticks: Boolean, val label: String)

    /** The task on the line the caret is on, or the line a service just read. */
    private fun caretTask(): CaretTask? {
        val editable = text ?: return null
        if (!isEditable || pendingText != null || selectionEnd < 0) return null
        val at = if (readTo > 0 && selectionEnd == readTo && caretOnly()) readTo - 1 else selectionEnd
        val edit = model.document.toggleTask(at.toUInt()) ?: return null
        val change = edit.changes.singleOrNull() ?: return null
        val line = Paragraphs.content(editable, Paragraphs.at(editable, at))
        val words = Utf16Range(min(change.range.to.toInt() + 1, line.end), line.end)
        return CaretTask(edit, change.insert.isNotBlank(), spoken.label(editable, words))
    }

    /** The link the caret is in or beside, if it has an address. */
    private fun caretLink(): LinkSpan? {
        val editable = text ?: return null
        val at = selectionEnd
        if (at < 0) return null
        return editable.getSpans(at, at, LinkSpan::class.java).firstOrNull { model.url(it.target) != null }
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        val editable = text
        if (!ready || editable == null) return
        if (!isEditable) {
            // Text to read, as it is to the person.
            info.className = TextView::class.java.name
            info.isEditable = false
            info.removeAction(AccessibilityAction.ACTION_SET_TEXT)
            info.removeAction(AccessibilityAction.ACTION_CUT)
            info.removeAction(AccessibilityAction.ACTION_PASTE)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) info.removeAction(AccessibilityAction.ACTION_IME_ENTER)
        }
        if (editable.isEmpty()) return
        info.text = spoken.node(editable) { press(Target.Link(it)) }
        caretTask()?.let { task ->
            val name = if (task.ticks) R.string.quietmark_mark_done else R.string.quietmark_mark_not_done
            info.addAction(AccessibilityAction(R.id.quietmark_toggle_task, resources.getString(name, task.label)))
        }
        caretLink()?.let { link ->
            val words = Utf16Range(editable.getSpanStart(link), editable.getSpanEnd(link))
            val name = resources.getString(R.string.quietmark_open_link, spoken.label(editable, words))
            info.addAction(AccessibilityAction(R.id.quietmark_open_link, name))
        }
    }

    override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
        if (!ready) return super.performAccessibilityAction(action, arguments)
        // A step into a mark goes on to its other edge, as a key's does.
        touched = false
        return oneEvent {
            when (action) {
                R.id.quietmark_toggle_task -> tickCaretTask()
                R.id.quietmark_open_link -> caretLink()?.let { press(Target.Link(it.target)) } != null
                AccessibilityNodeInfo.ACTION_NEXT_AT_MOVEMENT_GRANULARITY,
                AccessibilityNodeInfo.ACTION_PREVIOUS_AT_MOVEMENT_GRANULARITY,
                -> {
                    val granularity = arguments?.getInt(AccessibilityNodeInfo.ACTION_ARGUMENT_MOVEMENT_GRANULARITY_INT) ?: 0
                    steppingLines = granularity > AccessibilityNodeInfo.MOVEMENT_GRANULARITY_WORD
                    try {
                        val moved = super.performAccessibilityAction(action, arguments)
                        val at = selectionEnd
                        val on = moved && action == AccessibilityNodeInfo.ACTION_NEXT_AT_MOVEMENT_GRANULARITY
                        if (on && steppingLines && at > 0 && text?.get(at - 1) == '\n') readTo = at
                        moved
                    } finally {
                        steppingLines = false
                    }
                }
                AccessibilityNodeInfo.ACTION_SET_TEXT, AccessibilityNodeInfo.ACTION_CUT, AccessibilityNodeInfo.ACTION_PASTE ->
                    isEditable && super.performAccessibilityAction(action, arguments)
                else -> super.performAccessibilityAction(action, arguments)
            }
        }
    }

    private fun tickCaretTask(): Boolean {
        val task = caretTask() ?: return false
        val read = readTo
        apply(task.edit, keepingSelection = true)
        readTo = read
        // The box isn't an element of its own, whose state would be read.
        @Suppress("DEPRECATION")
        announceForAccessibility(
            resources.getString(if (task.ticks) R.string.quietmark_task_done else R.string.quietmark_task_not_done),
        )
        return true
    }

    /** The text the caret passed reads as the node's does, at the same offsets. */
    override fun onPopulateAccessibilityEvent(event: AccessibilityEvent) {
        super.onPopulateAccessibilityEvent(event)
        val editable = text
        if (!ready || editable.isNullOrEmpty()) return
        if (event.eventType != AccessibilityEvent.TYPE_VIEW_TEXT_TRAVERSED_AT_MOVEMENT_GRANULARITY &&
            event.eventType != AccessibilityEvent.TYPE_VIEW_TEXT_SELECTION_CHANGED
        ) {
            return
        }
        val last = event.text.lastIndex
        if (last < 0 || event.text[last]?.length != editable.length) return
        val caret = max(selectionEnd, 0)
        event.text[last] = spoken.event(editable, caret, if (steppingLines) atRest(editable, caret) else null)
    }

    /**
     * The paragraph holding [caret] styled as with the caret away, in a
     * copy of the text. A step back over a line leaves the caret at its
     * start, where its marker shows. Null in a block drawn whole, whose
     * source the caret walks through line by line.
     */
    private fun atRest(text: Editable, caret: Int): Spanned? {
        val line = Paragraphs.at(text, caret)
        if (line.isEmpty) return null
        val styled = SpannableString(text.toString())
        var whole = false
        Styler(styleContext, model, text, line, selection = null, lineAt = ::lineAt).style { span, from, to ->
            if (span is LineSpan && span.mark.hidesLines) whole = true
            styled.setSpan(span, from, to, StyledText.FLAGS)
        }
        return if (whole) null else styled
    }

    // MARK: Drawing

    private val shape = Path()
    private val box = RectF()
    private val radii = FloatArray(8)

    override fun onDraw(canvas: Canvas) {
        // A parent can lay the text out after a frame draws, as a React
        // Native view does, and the text scrolls to the caret as it lays
        // out.
        if (!isLayoutRequested) keepScroll = false
        // Stale text is restyled before it shows, and a fling moves the
        // text while it draws, so this is the last place to catch it.
        // Holding the text on screen still can scroll the view after the
        // canvas was moved for the old scroll, so this frame moves it on.
        val scrolled = scrollY
        if (ready && stale.isNotEmpty()) restyleShownStale()
        val held = scrollY - scrolled
        if (held != 0) {
            canvas.save()
            canvas.translate(0f, -held.toFloat())
        }
        // Holding the text still placed the views for its new scroll, as
        // the text draws this frame.
        if (ready && hostRectsDirty) placeHostedViews()
        if (ready) watchLayout()
        val layout = layout
        val editable = text
        if (ready && layout != null && editable != null && editable.isNotEmpty()) {
            canvas.save()
            canvas.translate(totalPaddingLeft.toFloat(), totalPaddingTop.toFloat())
            drawDecorations(canvas, layout, editable)
            canvas.restore()
        }
        super.onDraw(canvas)
        if (held != 0) canvas.restore()
    }

    /** Block backgrounds, cards, table grids and code pills, under the text. */
    private fun drawDecorations(canvas: Canvas, layout: Layout, text: Spanned) {
        val top = max(scrollY - totalPaddingTop, 0)
        val bottom = scrollY - totalPaddingTop + height
        val first = layout.getLineForVertical(top)
        val last = layout.getLineForVertical(max(bottom, top))
        val from = layout.getLineStart(first)
        val to = layout.getLineEnd(last)
        val context = styleContext
        val width = context.width
        val paint = context.fill
        for (span in text.getSpans(from, to, LineSpan::class.java)) {
            val mark = span.mark
            if (!mark.drawsSomething) continue
            val start = text.getSpanStart(span)
            val end = text.getSpanEnd(span)
            if (start < 0 || end <= start) continue
            val lineTop = layout.getLineTop(layout.getLineForOffset(start)).toFloat()
            val lineBottom = layout.getLineBottom(layout.getLineForOffset(end - 1)).toFloat()
            paint.reset()
            paint.isAntiAlias = true
            mark.card?.let { card ->
                val margin = context.dp(Cards.MARGIN)
                box.set(mark.indent, lineTop + margin, width, lineBottom - margin)
                if (box.height() > 0 && card.hosted == null) Cards.draw(canvas, card, box, context)
                return@let
            }
            if (mark.card != null) continue
            mark.callout?.let { kind ->
                paint.color = StyleContext.withAlpha(context.palette.calloutTint(kind), 0.1f)
                canvas.drawRect(0f, lineTop, width, lineBottom, paint)
            }
            for (depth in 0 until mark.quote) {
                val tint = if (depth == 0) mark.callout?.let(context.palette::calloutTint) else null
                paint.color = tint ?: context.palette.quoteBar
                val x = depth * context.quoteStep + context.dp(2f)
                canvas.drawRect(x, lineTop, x + context.dp(3f), lineBottom, paint)
            }
            if (mark.code) {
                val radius = context.dp(6f)
                val topRadius = if (mark.roundTop) radius else 0f
                val bottomRadius = if (mark.roundBottom) radius else 0f
                radii.fill(0f)
                for (i in 0..3) radii[i] = topRadius
                for (i in 4..7) radii[i] = bottomRadius
                box.set(mark.indent, lineTop, width, lineBottom)
                shape.rewind()
                shape.addRoundRect(box, radii, Path.Direction.CW)
                paint.color = context.palette.codeBackground
                canvas.drawPath(shape, paint)
            }
            mark.table?.let { row ->
                val line = context.hairline
                val left = (mark.indent + row.start).roundToInt() - line / 2
                val right = (mark.indent + row.end).roundToInt() + line / 2
                if (row.header) {
                    paint.color = context.palette.tableHeaderBackground
                    canvas.drawRect(left, lineTop, right, lineBottom, paint)
                }
                paint.color = context.palette.tableGrid
                if (row.first) canvas.drawRect(left, lineTop, right, lineTop + line, paint)
                canvas.drawRect(left, lineBottom - line, right, lineBottom, paint)
            }
        }
        drawMarks(canvas, layout, text, from, to)
        drawInline(canvas, layout, text, from, to)
    }

    /** Each mark's background, a line's height of the font around it, a piece per line it spans. */
    private fun drawMarks(canvas: Canvas, layout: Layout, text: Spanned, from: Int, to: Int) {
        if (model.marks.isEmpty()) return
        val context = styleContext
        val paint = context.fill
        val pad = context.dp(2f)
        for (span in text.getSpans(from, to, MarkSpan::class.java)) {
            val color = span.style.background ?: continue
            val start = text.getSpanStart(span)
            val end = text.getSpanEnd(span)
            if (start < 0 || end <= start) continue
            val mark = text.getSpans(start, start + 1, LineSpan::class.java).firstOrNull()?.mark ?: continue
            if (mark.hidesLines) continue
            val font = text.getSpans(start, start + 1, FontSpan::class.java).firstOrNull()?.font ?: context.body
            val height = min(context.lineHeightOf(font) + context.dp(2f), mark.height.toFloat())
            val radius = span.style.cornerRadius
            for (line in layout.getLineForOffset(start)..layout.getLineForOffset(end - 1)) {
                val lineStart = layout.getLineStart(line)
                val lineEnd = layout.getLineEnd(line)
                val a = max(start, lineStart)
                val b = min(end, lineEnd)
                if (b <= a) continue
                val x1 = layout.getPrimaryHorizontal(a)
                val x2 = if (b < lineEnd) layout.getPrimaryHorizontal(b) else layout.getLineRight(line)
                if (x2 <= x1) continue
                val center = layout.getLineBaseline(line) - mark.above + mark.height / 2f
                box.set(x1 - pad, center - height / 2, x2 + pad, center + height / 2)
                paint.reset()
                paint.isAntiAlias = true
                paint.color = color
                canvas.drawRoundRect(box, radius, radius, paint)
            }
        }
    }

    private fun drawInline(canvas: Canvas, layout: Layout, text: Spanned, from: Int, to: Int) {
        val context = styleContext
        val paint = context.fill
        val pad = context.dp(3f)
        val radius = context.dp(4f)
        for (span in text.getSpans(from, to, InlineSpan::class.java)) {
            val start = text.getSpanStart(span)
            val end = text.getSpanEnd(span)
            if (start < 0 || end <= start) continue
            val mark = text.getSpans(start, start + 1, LineSpan::class.java).firstOrNull()?.mark ?: continue
            if (mark.hidesLines) continue
            val font = text.getSpans(start, start + 1, FontSpan::class.java).firstOrNull()?.font ?: context.mono
            val height = min(context.lineHeightOf(font) + context.dp(2f), mark.height.toFloat())
            for (line in layout.getLineForOffset(start)..layout.getLineForOffset(end - 1)) {
                val lineStart = layout.getLineStart(line)
                val lineEnd = layout.getLineEnd(line)
                val a = max(start, lineStart)
                val b = min(end, lineEnd)
                if (b <= a) continue
                val x1 = layout.getPrimaryHorizontal(a)
                val x2 = if (b < lineEnd) layout.getPrimaryHorizontal(b) else layout.getLineRight(line)
                if (x2 <= x1) continue
                val center = layout.getLineBaseline(line) - mark.above + mark.height / 2f
                box.set(x1 - pad, center - height / 2, x2 + pad, center + height / 2)
                paint.reset()
                paint.isAntiAlias = true
                paint.color = context.palette.inlineCodeBackground
                canvas.drawRoundRect(box, radius, radius, paint)
                if (span.key) {
                    val inset = context.hairline / 2
                    box.inset(inset, inset)
                    paint.style = android.graphics.Paint.Style.STROKE
                    paint.strokeWidth = context.hairline
                    paint.color = context.palette.cardBorder
                    canvas.drawRoundRect(box, radius, radius, paint)
                }
            }
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (ready) scheduleRestyle()
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        main.removeCallbacks(spansSettled)
        main.removeCallbacks(restyleLater)
        restyleScheduled = false
    }

    companion object {
        /**
         * Texts this long or longer, in UTF-16 units, are read off the main
         * thread when set.
         */
        @JvmStatic
        var backgroundReadThreshold = 100_000

        /**
         * Where [selection] goes when an end lies inside a mark, coming from
         * [from]: an arrow key's step in from one edge goes on to the other,
         * and a touch, or anything else, goes to the nearer edge.
         */
        @JvmStatic
        internal fun settled(selection: Utf16Range, from: Utf16Range, byTouch: Boolean, model: EditorModel): Utf16Range {
            fun end(at: Int, was: Int): Int {
                val mark = model.widen(Utf16Range.caret(at))
                if (mark.isEmpty) return at
                if (!byTouch) {
                    if (was == mark.start) return mark.end
                    if (was == mark.end) return mark.start
                }
                return model.snap(Utf16Range.caret(at)).start
            }
            val start = end(selection.start, from.start)
            if (selection.isEmpty) return Utf16Range.caret(start)
            val stop = end(selection.end, from.end)
            return Utf16Range(min(start, stop), max(start, stop))
        }

        /** How much text one styling pass takes while the whole text is set. */
        private const val CHUNK = 32_768

        /**
         * An edit that restyles more than this, in UTF-16 units, restyles
         * the text near the caret and the text on screen at once, and the
         * rest a piece at a time.
         */
        internal var restyleLaterThreshold = 8_192

        /** About how much text restyles at once around the caret, and in each piece after. */
        internal var restyleStep = 1_024

        /** How long the rest waits after an edit, so the edit's frame draws first. */
        private const val RESTYLE_DELAY = 16L

        /** How long the rest waits while the view is busy with an edit. */
        private const val BUSY_DELAY = 100L

        /** How long each turn at the rest takes, in nanoseconds. */
        private const val RESTYLE_BUDGET = 6_000_000L

        private val EDITING_ITEMS = setOf(
            android.R.id.cut, android.R.id.paste, android.R.id.pasteAsPlainText, android.R.id.replaceText,
            android.R.id.undo, android.R.id.redo,
        )

        private val reader = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "quietmark-reader").apply { isDaemon = true }
        }

        /** Opens a web or mail address in the app that handles it. */
        @JvmStatic
        fun openLink(context: Context, url: String) {
            val uri = Uri.parse(url)
            if (uri.scheme?.lowercase() !in setOf("http", "https", "mailto")) return
            val intent = Intent(Intent.ACTION_VIEW, uri)
            if (context !is android.app.Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                context.startActivity(intent)
            } catch (_: ActivityNotFoundException) {
                // Nothing handles it.
            }
        }
    }
}
