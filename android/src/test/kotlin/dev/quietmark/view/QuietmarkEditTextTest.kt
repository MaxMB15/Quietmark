// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.view

import android.app.Activity
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import android.os.SystemClock
import android.text.DynamicLayout
import android.text.Editable
import android.text.SpanWatcher
import android.text.Spanned
import android.text.TextWatcher
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.widget.LinearLayout
import android.widget.ScrollView
import dev.quietmark.ColorSpan
import dev.quietmark.FontSpan
import dev.quietmark.GlyphSpan
import dev.quietmark.HiddenSpan
import dev.quietmark.HighlightSpan
import dev.quietmark.InlineSpan
import dev.quietmark.LayoutWatcher
import dev.quietmark.LineMark
import dev.quietmark.LineSpan
import dev.quietmark.LinkSpan
import dev.quietmark.QuietmarkEditText
import dev.quietmark.QuietmarkPalette
import dev.quietmark.QuietmarkSpan
import dev.quietmark.ShiftSpan
import dev.quietmark.clip
import dev.quietmark.core.EditorModel
import dev.quietmark.core.Utf16Range
import dev.quietmark.core.applyTo
import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.Document
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.Key
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.messageOptions
import dev.quietmark.ffi.noteOptions
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.min
import kotlin.random.Random

/**
 * The view in a window: what a restyle leaves after each edit has to be
 * what styling the same text afresh gives, the text has to stay the
 * Markdown byte for byte, and keys and taps take the core's edits.
 */
@RunWith(QuietmarkTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp-xhdpi")
class QuietmarkEditTextTest {
    private lateinit var activity: Activity
    private lateinit var container: LinearLayout
    private val views = ArrayList<QuietmarkEditText>()

    @Before
    fun setUp() {
        activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        container = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            // Focus a view gives up lands here, not on the next editor.
            isFocusable = true
            isFocusableInTouchMode = true
        }
        // A scroll view gives every editor its whole height, which a
        // focused view needs to keep focus through a layout.
        activity.setContentView(ScrollView(activity).apply { addView(container) })
    }

    @After
    fun tearDown() {
        views.forEach { it.model.close() }
    }

    private fun editor(text: String, focus: Boolean = true, setUp: (QuietmarkEditText) -> Unit = {}): QuietmarkEditText {
        val view = QuietmarkEditText(activity)
        views.add(view)
        setUp(view)
        container.addView(view, ViewGroup.LayoutParams(widths[view] ?: WIDTH, ViewGroup.LayoutParams.WRAP_CONTENT))
        view.markdown = text
        if (focus) {
            assertTrue(view.requestFocus())
            view.setSelection(text.length)
        }
        settle(view)
        return view
    }

    private fun settle(view: View) {
        idle()
        place(view)
        idle()
    }

    /** Measures and lays [view] out at its width and height. */
    private fun place(view: View) {
        val width = widths[view] ?: WIDTH
        val height = heights[view]
        view.measure(
            View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            if (height != null) {
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY)
            } else {
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
            },
        )
        view.layout(0, 0, width, view.measuredHeight)
    }

    /** Views given a height of their own, which scroll their text. */
    private val heights = HashMap<View, Int>()

    /** Views given a width other than [WIDTH]. */
    private val widths = HashMap<View, Int>()

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun connection(view: QuietmarkEditText): InputConnection = view.onCreateInputConnection(EditorInfo())!!

    // MARK: Restyling

    /**
     * After each step, the spans and the layout have to be what a fresh
     * view gives for the same text and selection.
     */
    @Test
    fun editsLeaveWhatAFreshViewDraws() {
        val view = editor(SAMPLE)
        check(view, "set")

        fun at(needle: String, offset: Int = needle.length): Int {
            val index = view.markdown.indexOf(needle)
            assertTrue("no '$needle'", index >= 0)
            return index + offset
        }

        fun type(at: Int, text: String) {
            view.setSelection(at)
            val ic = connection(view)
            for (char in text) ic.commitText(char.toString(), 1)
        }

        type(at("# Quietmark"), " notes")
        check(view, "heading")
        type(at("**exactly", 4), "x")
        check(view, "inside strong")
        view.setSelection(at("- Bullets"))
        assertTrue(connection(view).commitText("\n", 1))
        check(view, "enter in a list")
        type(at("| Apples", 8), "s")
        check(view, "table cell")
        type(at("console.log(greeting);"), " // hi")
        check(view, "fence")
        view.setSelection(at("\\int_0", 2))
        check(view, "caret in math")
        view.setSelection(at("Raw HTML"))
        check(view, "caret in html")
        view.setSelection(at("Fruit", 2))
        check(view, "caret in table")
        view.setSelection(at("> [!TIP]", 3), at("Done"))
        check(view, "selection across blocks")
        connection(view).commitText("", 1)
        check(view, "deleted across blocks")
        type(view.markdown.length, "\n- [ ] ")
        check(view, "typed a task")
        connection(view).deleteSurroundingText(1, 0)
        check(view, "backspace")
        val ic = connection(view)
        view.setSelection(at("A quote"))
        ic.setComposingText("Th", 1)
        check(view, "composing")
        ic.setComposingText("The", 1)
        ic.finishComposingText()
        check(view, "composed")
        view.setSelection(at("$$\n"), at("$$\n") + 1)
        check(view, "selected a math fence")
        view.clearFocus()
        check(view, "blurred")
    }

    @Test
    fun aLineThatSplitsOrJoinsRestylesBothHalves() {
        val view = editor("- [ ] one two\n\n```\ncode\n```\n\nend")
        view.setSelection(9)
        connection(view).commitText("\n", 1)
        check(view, "split a task")
        view.setSelection(view.markdown.indexOf("code"))
        connection(view).deleteSurroundingText(1, 0)
        check(view, "joined into a fence")
    }

    /**
     * Typing, and the caret coming and going, restyle the paragraphs they
     * touch and leave the rest of the text's spans alone.
     */
    @Test
    fun anEditRestylesOnlyWhatItTouches() {
        val view = editor((1..8).joinToString("\n\n") { "**p$it** with *more* text" }, focus = false)
        fun last(): List<Any> {
            val text = view.text as Spanned
            val at = text.toString().lastIndexOf("**p8")
            return text.getSpans(at, text.length, QuietmarkSpan::class.java).filter { text.getSpanStart(it) >= at }
        }
        val before = last()
        assertTrue(before.isNotEmpty())
        view.requestFocus()
        view.setSelection(2)
        settle(view)
        connection(view).commitText("x", 1)
        settle(view)
        view.clearFocus()
        settle(view)
        val after = last()
        assertEquals(before.size, after.size)
        assertTrue(before.all { span -> after.any { it === span } })
        check(view, "typed far above")
    }

    @Test
    fun optionsAndThemeRestyleEverything() {
        val view = editor("```js\nlet a = 1\n```\n\nafter")
        view.options = messageOptions()
        check(view, "message options")
        assertEquals(0, spans(view, LineSpan::class.java).count { it.mark.folded })
        view.options = noteOptions()
        view.theme = view.theme.copy(baseFontSize = 20f)
        check(view, "bigger theme")
    }

    /**
     * How a set of edits runs: restyling at once, then a little at a time
     * in small pieces after each edit, and with edits made while pieces
     * are left.
     */
    private enum class Pace { AT_ONCE, IN_PIECES, EDITING_BETWEEN_PIECES }

    /** An edit made after [anchor]: [insert] typed, or a backspace if it's empty. */
    private class Edit(val anchor: String, val insert: String)

    private fun type(insert: String, after: String) = Edit(after, insert)

    private fun delete(after: String) = Edit(after, "")

    /**
     * A fence opened near the top takes in the rest, and closing it gives
     * it back.
     */
    @Test
    fun openingAndClosingAFence() {
        checkPaces(
            MIXED,
            type("\n\n~~", after = "Intro paragraph"),
            type("~", after = "Intro paragraph\n\n~~"),
            delete(after = "Intro paragraph\n\n~~~"),
            type("~", after = "Intro paragraph\n\n~~"),
            type("x", after = "| a "),
            delete(after = "Intro paragraph\n\n~~~"),
        )
    }

    /**
     * Typing into an empty note, a letter and back, then a heading and the
     * empty lines after it, with the caret at the end of the text.
     */
    @Test
    fun typingIntoAnEmptyNote() {
        checkPaces(
            "",
            type("x", after = ""),
            delete(after = "x"),
            type("#", after = ""),
            type(" A heading", after = "#"),
            type("\n", after = "# A heading"),
            type("\n", after = "# A heading\n"),
            type("x", after = "# A heading\n\n"),
            delete(after = "# A heading\n\nx"),
        )
    }

    /** A fence in a long note, at the default sizes. */
    @Test
    fun aFenceInALongNote() {
        checkPaces(
            MIXED.repeat(5),
            type("\n\n~~", after = "Intro paragraph"),
            type("~", after = "Intro paragraph\n\n~~"),
            delete(after = "Intro paragraph\n\n~~~"),
            paces = listOf(Pace.AT_ONCE),
        )
    }

    /**
     * A letter lays out only the lines it touches: the view keeps its text
     * layout, with a placeholder or without one, rather than making a new
     * one for all the text.
     */
    @Test
    @Config(sdk = [24, 29, 33, 35])
    fun typingKeepsTheLayout() {
        for (placeholder in listOf(null, "Write something")) {
            val view = editor("one\n\ntwo") { it.placeholder = placeholder }
            val layout = view.layout
            val ic = connection(view)
            ic.commitText("x", 1)
            settle(view)
            ic.deleteSurroundingText(1, 0)
            settle(view)
            assertSame("placeholder $placeholder", layout, view.layout)
            assertEquals(placeholder, view.hint?.toString())
            container.removeView(view)
        }
    }

    /**
     * Edits all over a note, a seeded few dozen: letters, line breaks,
     * fences opened and closed, deletions and pastes. What each edit moves
     * along has to lay out as a fresh view does.
     */
    @Test
    @Config(sdk = [24, 29, 33, 35])
    fun editsAllOverANote() {
        val random = Random(20_261_204)
        val view = scrollingEditor(MIXED + "\n" + MIXED)
        val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        fun lineStart(text: String, at: Int) = text.lastIndexOf('\n', at - 1) + 1
        repeat(40) { index ->
            val text = view.markdown
            val at = random.nextInt(text.length + 1)
            val ic = connection(view)
            val edit = when (random.nextInt(6)) {
                0 -> {
                    view.setSelection(at)
                    ic.commitText("x", 1)
                    "x at $at"
                }
                1 -> {
                    view.setSelection(at)
                    ic.commitText("\n", 1)
                    "a line break at $at"
                }
                2 -> {
                    val line = lineStart(text, at)
                    view.setSelection(line)
                    ic.commitText(if (random.nextBoolean()) "~~~\n" else "```\n", 1)
                    "a fence at $line"
                }
                3 -> {
                    val fence = Regex("(?m)^(~~~|```)\n").findAll(text).toList().randomOrNull(random)?.range
                    if (fence == null) {
                        "nothing"
                    } else {
                        view.setSelection(fence.first, fence.last + 1)
                        ic.commitText("", 1)
                        "a fence taken off at ${fence.first}"
                    }
                }
                4 -> {
                    val end = min(text.length, at + random.nextInt(1, 40))
                    view.setSelection(at, end)
                    ic.commitText("", 1)
                    "deleted $at..$end"
                }
                else -> {
                    val from = random.nextInt(MIXED.length)
                    val piece = MIXED.substring(from, min(MIXED.length, from + random.nextInt(1, 160)))
                    view.setSelection(at)
                    ic.commitText(piece, 1)
                    "pasted ${piece.length} at $at"
                }
            }
            settle(view)
            view.draw(Canvas(bitmap))
            view.restyleStale()
            assertEquals(edit, 1 to 0, layoutWatchers(view))
            check(view, "edit $index: $edit")
        }
    }

    /**
     * A new text layout, as a new placeholder makes, has the view's watcher
     * put in place of its own before the next edit.
     */
    @Test
    @Config(sdk = [24, 29, 33, 35])
    fun aNewLayoutIsWatchedToo() {
        val view = editor(MIXED)
        val first = view.layout
        assertEquals(1 to 0, layoutWatchers(view))
        view.placeholder = "Write something"
        settle(view)
        assertNotSame(first, view.layout)
        view.setSelection(view.markdown.indexOf("Intro paragraph") + "Intro paragraph".length)
        connection(view).commitText("\n\n~~~", 1)
        assertEquals(1 to 0, layoutWatchers(view))
        check(view, "opened a fence after a new layout")
    }

    /**
     * The text layout made again between edits, and during one, as an app
     * may in its own text watcher: for new Markdown, a new placeholder, a
     * new width. The layout's own watcher hears every edit, by itself or
     * behind the view's, which never stands for a layout the view no
     * longer has; and the edits lay out as a fresh view does.
     */
    @Test
    @Config(sdk = [24, 29, 33, 35])
    fun newLayoutsBetweenAndDuringEdits() {
        val view = editor(MIXED)
        var during: (() -> Unit)? = null
        var made = 0
        view.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) = Unit

            override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) = Unit

            override fun afterTextChanged(s: Editable) {
                val change = during ?: return
                // What the change sets reaches here too.
                during = null
                try {
                    val layout = view.layout
                    change()
                    if (view.layout !== layout) made++
                } finally {
                    during = change
                }
            }
        })
        var placeholder: CharSequence = "Write something"
        val newPlaceholder = {
            placeholder = if (placeholder == "Write something") "Write" else "Write something"
            view.placeholder = placeholder
        }
        val newWidth = {
            val width = if ((widths[view] ?: WIDTH) == WIDTH) WIDTH - 120 else WIDTH
            widths[view] = width
            view.layoutParams.width = width
            place(view)
        }
        val newMarkdown = { view.markdown = view.markdown }
        val changes = listOf("new Markdown" to newMarkdown, "a new placeholder" to newPlaceholder, "a new width" to newWidth)
        for ((name, change) in changes) {
            val layout = view.layout
            change()
            settle(view)
            assertNotSame(name, layout, view.layout)
            fenceEdits(view, "$name between edits")
        }
        for ((name, change) in changes) {
            made = 0
            during = change
            fenceEdits(view, "$name during an edit")
            during = null
            assertEquals(name, 3, made)
        }
    }

    /** With its watcher switched off, the view leaves the layout's own on the text and lays out as before. */
    @Test
    fun withoutItsWatcherTheViewLaysOutAsBefore() {
        LayoutWatcher.enabled = false
        try {
            val view = editor(MIXED)
            assertEquals(0 to 1, layoutWatchers(view))
            fenceEdits(view, "switched off", watchers = 0 to 1)
        } finally {
            LayoutWatcher.enabled = true
        }
    }

    /**
     * Opens a fence that runs to the end of the note, types inside it and
     * takes it off again, checking each edit's watchers and layout. A
     * layout made since the view last drew, or began an edit, has the
     * layout's own watcher by itself until the view does.
     */
    private fun fenceEdits(view: QuietmarkEditText, step: String, watchers: Pair<Int, Int> = 1 to 0) {
        val bitmap = Bitmap.createBitmap(WIDTH, 200, Bitmap.Config.ARGB_8888)
        fun edit(name: String, start: Int, end: Int, insert: String) {
            val at = "$step: $name"
            view.setSelection(start, end)
            connection(view).commitText(insert, 1)
            assertTrue(at, layoutHears(view))
            settle(view)
            assertTrue(at, layoutHears(view))
            view.draw(Canvas(bitmap))
            view.restyleStale()
            assertEquals(at, watchers, layoutWatchers(view))
            assertTrue(at, layoutHears(view))
            check(view, at)
        }
        val intro = view.markdown.indexOf("Intro paragraph")
        edit("a fence opened", intro, intro, "~~~\n")
        val quote = view.markdown.indexOf("A quote") + 2
        edit("a letter in the fence", quote, quote, "x")
        val fence = view.markdown.indexOf("~~~\nIntro paragraph")
        edit("the fence taken off", fence, fence + 4, "")
    }

    /**
     * Whether the text layout's own watcher is on the text, by itself or
     * behind the view's, and nothing else of either kind is.
     */
    private fun layoutHears(view: QuietmarkEditText): Boolean {
        val own = DynamicLayout::class.java.getDeclaredField("mWatcher").apply { isAccessible = true }.get(view.layout)
        val text = view.text as Spanned
        val standing = text.getSpans(0, text.length, SpanWatcher::class.java)
            .filter { it is LayoutWatcher || it.javaClass.name == LayoutWatcher.LAYOUTS_OWN }
        return own != null && standing.size == 1 && (standing[0] === own || (standing[0] as? LayoutWatcher)?.layout === own)
    }

    /** How many of the view's watchers stand on the text, and how many of the layout's own. */
    private fun layoutWatchers(view: QuietmarkEditText): Pair<Int, Int> {
        val text = view.text as Spanned
        val watchers = text.getSpans(0, text.length, SpanWatcher::class.java)
        return watchers.count { it is LayoutWatcher } to watchers.count { it.javaClass.name == LayoutWatcher.LAYOUTS_OWN }
    }

    @Test
    fun typingThroughANoteInPieces() {
        val edits = listOf(
            "# Title", "**bold**", "- [ ] a task", "| a ", "let x", "x^2", "Inline math \$a", "graph TD",
            "nested quote", "A callout", "<kbd>Cmd", "[ref]:", "Para before code", "plain code",
        ).map { type("z", after = it) } + listOf(
            type("\n", after = "# Title"),
            type("`", after = "Para before code\n"),
            delete(after = "Para before code\n`"),
        )
        checkPaces(MIXED, *edits.toTypedArray())
    }

    /**
     * Text left to restyle later that an edit deletes whole goes with it,
     * and restyling what's left comes to an end.
     */
    @Test
    fun deletingTextLeftToRestyle() {
        paced(Pace.IN_PIECES) {
            val view = scrollingEditor(MIXED)
            view.setSelection(MIXED.indexOf("Intro paragraph") + "Intro paragraph".length)
            connection(view).commitText("\n\n~~~", 1)
            settle(view)
            view.restyleStale(pieces = 2)
            val gone = view.stale.last()
            view.setSelection(gone.start, gone.end)
            connection(view).commitText("", 1)
            settle(view)
            assertTrue(view.stale.none { it.isEmpty })
            view.restyleStale(pieces = 10_000)
            assertEquals(emptyList<Utf16Range>(), view.stale)
            check(view, "deleted what was left")
        }
    }

    /** Restyling waits for the main thread, a few pieces at a time. */
    @Test
    fun theRestRestylesOnItsOwn() {
        paced(Pace.IN_PIECES) {
            val view = scrollingEditor(MIXED)
            view.setSelection(MIXED.indexOf("Intro paragraph") + "Intro paragraph".length)
            connection(view).commitText("\n\n~~~", 1)
            settle(view)
            assertTrue(view.stale.isNotEmpty())
            repeat(1_000) {
                if (view.stale.isEmpty()) return@repeat
                shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(200))
            }
            assertEquals(emptyList<Utf16Range>(), view.stale)
            check(view, "restyled on its own")
        }
    }

    /**
     * Pieces restyled above the screen leave the text on it where it was,
     * though the lines they restyle change height: a fence opened near the
     * top leaves the text below it styled for what it was.
     */
    @Test
    fun piecesAboveTheScreenHoldTheTextStill() {
        paced(Pace.IN_PIECES) {
            val note = MIXED.repeat(3)
            val view = scrollingEditor(note)
            view.setSelection(note.indexOf("Intro paragraph") + "Intro paragraph".length)
            connection(view).commitText("\n\n~~~", 1)
            settle(view)
            // The caret halfway down, in the middle of the screen, with
            // stale text above the screen and below it.
            val text = view.markdown
            val caret = text.indexOf('\n', text.length / 2) + 1
            view.setSelection(caret)
            fun top(at: Int) = view.layout.let { it.getLineTop(it.getLineForOffset(at)) }
            view.scrollTo(0, top(caret) + view.totalPaddingTop - HEIGHT / 2)
            val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
            view.draw(Canvas(bitmap))
            var moving = 0
            while (view.stale.isNotEmpty()) {
                val first = view.shownRange!!.start
                val above = top(first)
                val shown = above - view.scrollY
                view.restyleStale(pieces = 1)
                if (top(first) != above) moving += 1
                assertEquals("the first line on screen moved", shown, top(first) - view.scrollY)
                view.draw(Canvas(bitmap))
            }
            assertTrue("no piece changed the height above the screen", moving > 0)
            val shown = view.shownRange!!
            assertTrue("the caret went off screen", caret in shown.start..shown.end)
            check(view, "held still")
        }
    }

    /**
     * Drawing restyles the stale text it shows, which can take in lines
     * above the screen, such as a table's first rows. They don't move the
     * text in sight either, in the frame that restyles them or after.
     */
    @Test
    fun drawingStaleTextHoldsTheTextStill() {
        paced(Pace.IN_PIECES) {
            val note = MIXED.repeat(3)
            val view = scrollingEditor(note)
            view.setSelection(note.indexOf("Intro paragraph") + "Intro paragraph".length)
            connection(view).commitText("\n\n~~~", 1)
            settle(view)
            view.restyleStale()
            // Closing the fence leaves all below it styled as code.
            connection(view).deleteSurroundingText(1, 0)
            settle(view)
            assertTrue(view.stale.isNotEmpty())
            fun top(at: Int) = view.layout.let { it.getLineTop(it.getLineForOffset(at)) }
            fun frame(): Bitmap {
                val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
                val canvas = Canvas(bitmap)
                canvas.translate(-view.scrollX.toFloat(), -view.scrollY.toFloat())
                view.draw(canvas)
                return bitmap
            }
            // From the end up, a third of a screen at a time.
            var held = 0
            var scroll = Int.MAX_VALUE
            while (view.stale.isNotEmpty() && scroll > 0) {
                val most = view.layout.height + view.totalPaddingTop + view.totalPaddingBottom - HEIGHT
                scroll = (minOf(scroll, most) - HEIGHT / 3).coerceAtLeast(0)
                view.scrollTo(0, scroll)
                val first = view.shownRange!!.start
                val shown = top(first) - view.scrollY
                val drawn = frame()
                if (view.scrollY != scroll) held += 1
                assertEquals("the first line on screen moved", shown, top(first) - view.scrollY)
                assertTrue("the frame that restyled differs from the next", drawn.sameAs(frame()))
                scroll = view.scrollY
            }
            assertTrue("no frame restyled lines above the screen to another height", held > 0)
            view.restyleStale()
            check(view, "drawn held still")
        }
    }

    /**
     * A fling sets the scroll each frame from where it started, and
     * carries on from where holding the text still put it, rather than
     * undo it.
     */
    @Test
    fun aFlingCarriesOnFromWhereTheTextWasHeld() {
        paced(Pace.IN_PIECES) {
            val note = MIXED.repeat(3)
            val view = scrollingEditor(note)
            view.setSelection(note.indexOf("Intro paragraph") + "Intro paragraph".length)
            connection(view).commitText("\n\n~~~", 1)
            settle(view)
            val text = view.markdown
            val caret = text.indexOf('\n', text.length / 2) + 1
            view.setSelection(caret)
            fun top(at: Int) = view.layout.let { it.getLineTop(it.getLineForOffset(at)) }
            view.scrollTo(0, top(caret) + view.totalPaddingTop - HEIGHT / 2)
            view.draw(Canvas(Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)))
            // A quick drag up the screen flings the text on down.
            val time = SystemClock.uptimeMillis()
            listOf(
                MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, 100f, 1_000f, 0),
                MotionEvent.obtain(time, time + 10, MotionEvent.ACTION_MOVE, 100f, 900f, 0),
                MotionEvent.obtain(time, time + 20, MotionEvent.ACTION_MOVE, 100f, 750f, 0),
                MotionEvent.obtain(time, time + 30, MotionEvent.ACTION_MOVE, 100f, 600f, 0),
                MotionEvent.obtain(time, time + 31, MotionEvent.ACTION_UP, 100f, 600f, 0),
            ).forEach {
                view.dispatchTouchEvent(it)
                it.recycle()
            }
            val lifted = view.scrollY
            var moved = false
            while (!moved && view.stale.isNotEmpty()) {
                view.computeScroll()
                val first = view.shownRange!!.start
                val above = top(first)
                val shown = above - view.scrollY
                view.restyleStale(pieces = 1)
                moved = top(first) != above
                // The fling's next frame, at the same time.
                view.computeScroll()
                assertEquals("the fling undid holding the text still", shown, top(first) - view.scrollY)
            }
            assertTrue("no piece changed the height above the screen", moved)
            val held = view.scrollY
            shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(100))
            view.computeScroll()
            assertTrue("the fling stopped", view.scrollY > held && held != lifted)
        }
    }

    /** Runs [block] with restyling at [pace]'s sizes. */
    private fun paced(pace: Pace, block: () -> Unit) {
        val threshold = QuietmarkEditText.restyleLaterThreshold
        val step = QuietmarkEditText.restyleStep
        val part = EditorModel.partLookThreshold
        if (pace != Pace.AT_ONCE) {
            QuietmarkEditText.restyleLaterThreshold = 64
            QuietmarkEditText.restyleStep = 96
            EditorModel.partLookThreshold = 64
        }
        try {
            block()
        } finally {
            QuietmarkEditText.restyleLaterThreshold = threshold
            QuietmarkEditText.restyleStep = step
            EditorModel.partLookThreshold = part
        }
    }

    /** An editor the size of a phone's screen, which scrolls its text. */
    private fun scrollingEditor(text: String): QuietmarkEditText {
        val view = QuietmarkEditText(activity)
        views.add(view)
        heights[view] = HEIGHT
        container.addView(view, ViewGroup.LayoutParams(WIDTH, HEIGHT))
        view.markdown = text
        assertTrue(view.requestFocus())
        view.setSelection(0)
        settle(view)
        return view
    }

    /**
     * Makes [edits] through the view's input connection at each pace, and
     * compares it with a fresh view of the same text once what it left is
     * restyled. Small paces restyle in pieces of a hundred units or so,
     * which cut through most kinds of block; one leaves pieces for the
     * next edit, and compares only once the edits are done. Drawing has to
     * leave nothing on screen to restyle.
     */
    private fun checkPaces(start: String, vararg edits: Edit, paces: List<Pace> = Pace.entries) {
        for (pace in paces) paced(pace) {
            val view = scrollingEditor(start)
            val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
            var deferred = false
            for ((index, edit) in edits.withIndex()) {
                val step = "$pace, edit $index (${edit.insert.ifEmpty { "delete" }} after ${edit.anchor})"
                val at = view.markdown.indexOf(edit.anchor)
                assertTrue("no '${edit.anchor}'", at >= 0)
                view.setSelection(at + edit.anchor.length)
                val ic = connection(view)
                if (edit.insert.isEmpty()) ic.deleteSurroundingText(1, 0) else ic.commitText(edit.insert, 1)
                settle(view)
                deferred = deferred || view.stale.isNotEmpty()
                view.draw(Canvas(bitmap))
                val shown = view.shownRange
                assertNotNull(step, shown)
                assertEquals("$step: stale on screen", emptyList<Utf16Range>(), view.stale.filter { !it.clip(shown!!).isEmpty })
                if (pace == Pace.EDITING_BETWEEN_PIECES && index + 1 < edits.size) {
                    view.restyleStale(pieces = 2)
                    continue
                }
                view.restyleStale()
                assertEquals(step, emptyList<Utf16Range>(), view.stale)
                check(view, step)
            }
            if (start.length > maxOf(200, QuietmarkEditText.restyleLaterThreshold * 2)) {
                assertTrue("$pace left nothing to restyle later", deferred)
            }
            container.removeView(view)
        }
    }

    private fun check(view: QuietmarkEditText, step: String) {
        settle(view)
        val text = view.markdown
        assertEquals(step, text, view.model.document.text())
        assertEquals(step, text.toByteArray().size, view.model.document.text().toByteArray().size)
        assertEquals(step, view.model.document.blocks(), view.model.blocks)
        val focused = view.isFocused
        val start = view.selectionStart
        val end = view.selectionEnd
        val expected = snapshot(view)
        val fresh = wholeLooks {
            editor(text, focus = focused) {
                widths[view]?.let { width -> widths[it] = width }
                it.options = view.options
                it.theme = view.theme
            }.also {
                if (focused) it.setSelection(start, end)
                settle(it)
            }
        }
        assertEquals(step, focused, fresh.isFocused)
        assertEquals("after: $step", snapshot(fresh), expected)
        container.removeView(fresh)
        if (focused) {
            view.requestFocus()
            view.setSelection(start, end)
        }
        settle(view)
    }

    /** What [block] makes, styled from whole looks, as a view just opened is. */
    private fun <T> wholeLooks(block: () -> T): T {
        val part = EditorModel.partLookThreshold
        EditorModel.partLookThreshold = Int.MAX_VALUE
        try {
            return block()
        } finally {
            EditorModel.partLookThreshold = part
        }
    }

    private fun snapshot(view: QuietmarkEditText): String {
        val text = view.text as Spanned
        val out = StringBuilder()
        text.getSpans(0, text.length, QuietmarkSpan::class.java)
            .map { span ->
                val detail = when (span) {
                    is FontSpan -> span.font.toString()
                    is ColorSpan -> Integer.toHexString(span.color)
                    is HighlightSpan -> Integer.toHexString(span.color)
                    is ShiftSpan -> span.pixels.toString()
                    is LinkSpan -> "${span.target} ${span.tappable}"
                    is InlineSpan -> span.key.toString()
                    is GlyphSpan -> "${span.glyph} ${span.font} ${span.width} ${span.lead} ${span.trail}"
                    is LineSpan -> describe(span.mark)
                    else -> ""
                }
                "${text.getSpanStart(span)}..${text.getSpanEnd(span)} ${span.javaClass.simpleName} $detail"
            }
            .sorted()
            .forEach { out.append(it).append('\n') }
        val layout = view.layout
        for (line in 0 until layout.lineCount) {
            out.append("line ${layout.getLineStart(line)}..${layout.getLineEnd(line)} ")
                .append("${layout.getLineTop(line)}..${layout.getLineBottom(line)}\n")
        }
        return out.toString()
    }

    private fun describe(mark: LineMark): String = listOf(
        mark.height, mark.above, mark.spacingBefore, mark.firstIndent, mark.restIndent, mark.quote, mark.callout,
        mark.indent, mark.code, mark.roundTop, mark.roundBottom, mark.table, mark.card?.block?.let(::fromItsStart),
        mark.card?.height, mark.folded,
    ).joinToString(" ")

    /**
     * A card's block counted from its own start and line. Its span says
     * where it starts, and a press asks the model for the rest.
     */
    private fun fromItsStart(block: DrawnBlock): DrawnBlock = block.copy(
        range = TextRange(0u, block.range.to - block.range.from),
        caret = block.caret - block.range.from,
        firstLine = 0u,
        lastLine = block.lastLine - block.firstLine,
    )

    private fun <T> spans(view: QuietmarkEditText, kind: Class<T>): List<T> {
        val text = view.text as Spanned
        return text.getSpans(0, text.length, kind).toList()
    }

    // MARK: Keys

    @Test
    fun enterContinuesAndEndsAList() {
        val view = editor("- one")
        assertTrue(view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER)))
        assertEquals("- one\n- ", view.markdown)
        assertEquals(view.markdown.length, view.selectionStart)
        // A soft keyboard sends it as text.
        assertTrue(connection(view).commitText("\n", 1))
        assertFalse(view.markdown.endsWith("- "))
        assertEquals(view.markdown, view.model.document.text())
    }

    /**
     * The corpus: Enter on an empty item leaves a blank line, with the caret
     * after it. Typed as a keyboard does, with the word still composing
     * or finished, through a key event or as text.
     */
    @Test
    fun enterTwiceEndsTheListWithABlankLine() {
        val key = { view: QuietmarkEditText ->
            assertTrue(view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER)))
        }
        val text = { view: QuietmarkEditText -> assertTrue(connection(view).commitText("\n", 1)) }
        for (above in listOf("", "# Title\n\nSome text.\n\n")) {
            for ((name, press) in listOf("key" to key, "text" to text)) {
                for (mode in listOf("committed", "composing", "finished")) {
                    // commitText replaces the composing region by contract, so a
                    // keyboard that sends the break as text finishes the word first.
                    if (name == "text" && mode == "composing") continue
                    val view = editor(above)
                    val ic = connection(view)
                    when (mode) {
                        "committed" -> ic.commitText("- one", 1)
                        else -> {
                            ic.commitText("- ", 1)
                            ic.setComposingText("one", 1)
                            if (mode == "finished") ic.finishComposingText()
                        }
                    }
                    press(view)
                    press(view)
                    val label = "$name, $mode, above=${above.length}"
                    assertEquals(label, "$above- one\n\n", view.markdown)
                    assertEquals(label, view.markdown.length, view.selectionStart)
                    assertEquals(label, view.markdown, view.model.document.text())
                }
            }
        }
    }

    @Test
    fun backspaceOnATaskTakesTheCoresEdit() {
        val start = "- [ ] buy\n- [ ] "
        val expected = StringBuilder(start)
        Document(start, noteOptions()).use { document ->
            document.key(Utf16Range.caret(start.length).toTextRange(), Key.BACKSPACE)?.applyTo(expected)
                ?: expected.deleteCharAt(expected.length - 1)
        }
        val view = editor(start)
        assertTrue(connection(view).deleteSurroundingText(1, 0))
        assertEquals(expected.toString(), view.markdown)
        val hardware = editor(start)
        hardware.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL))
        assertEquals(expected.toString(), hardware.markdown)
    }

    @Test
    fun tabIndentsAListAndShiftTabOutdents() {
        val view = editor("- one\n- two")
        view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_TAB))
        val indented = view.markdown
        assertTrue(indented != "- one\n- two")
        view.dispatchKeyEvent(
            KeyEvent(0, 0, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_TAB, 0, KeyEvent.META_SHIFT_ON),
        )
        assertEquals("- one\n- two", view.markdown)
        val plain = editor("plain")
        plain.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_TAB))
        assertEquals("plain\t", plain.markdown)
    }

    @Test
    fun typingATaskDrawsItsBox() {
        val view = editor("")
        val ic = connection(view)
        for (char in "- [ ] milk") ic.commitText(char.toString(), 1)
        assertEquals("- [ ] milk", view.markdown)
        view.clearFocus()
        settle(view)
        val box = spans(view, GlyphSpan::class.java).single()
        assertEquals(Glyph.TaskBox(false), box.glyph)
    }

    // MARK: Taps

    private fun tap(view: QuietmarkEditText, x: Float, y: Float) {
        val time = SystemClock.uptimeMillis()
        val down = MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, x, y, 0)
        val up = MotionEvent.obtain(time, time + 50, MotionEvent.ACTION_UP, x, y, 0)
        view.dispatchTouchEvent(down)
        view.dispatchTouchEvent(up)
        down.recycle()
        up.recycle()
        idle()
    }

    /** The middle of a span's first line, in the view's coordinates. */
    private fun middle(view: QuietmarkEditText, span: Any, x: Float? = null): Pair<Float, Float> {
        val text = view.text as Spanned
        val layout = view.layout
        val start = text.getSpanStart(span)
        val end = text.getSpanEnd(span)
        val line = layout.getLineForOffset(start)
        val left = layout.getPrimaryHorizontal(start)
        val right = if (layout.getLineForOffset(end) == line) layout.getPrimaryHorizontal(end) else layout.getLineRight(line)
        val y = (layout.getLineTop(line) + layout.getLineBottom(line)) / 2f
        return (view.totalPaddingLeft + (x ?: ((left + right) / 2))) to (view.totalPaddingTop + y)
    }

    @Test
    fun tappingATaskTicksItAndLeavesTheCaret() {
        val view = editor("- [ ] buy milk\n\nother")
        val caret = view.selectionStart
        val box = spans(view, GlyphSpan::class.java).single { it.glyph is Glyph.TaskBox }
        val (x, y) = middle(view, box, x = (view.layout.getPrimaryHorizontal((view.text as Spanned).getSpanStart(box)) + box.lead + box.width / 2))
        tap(view, x, y)
        assertEquals("- [x] buy milk\n\nother", view.markdown)
        assertEquals(caret, view.selectionStart)
        assertEquals(view.markdown, view.model.document.text())
    }

    @Test
    fun tappingALinkReportsItsAddress() {
        val pressed = ArrayList<String>()
        val view = editor("Read [the docs](https://example.com/docs) now\n\nother") {
            it.listener = object : QuietmarkEditText.Listener {
                override fun onLinkPressed(view: QuietmarkEditText, url: String) {
                    pressed.add(url)
                }
            }
        }
        val caret = view.selectionStart
        val link = spans(view, LinkSpan::class.java).single { it.tappable }
        val (x, y) = middle(view, link)
        tap(view, x, y)
        assertEquals(listOf("https://example.com/docs"), pressed)
        assertEquals(caret, view.selectionStart)
    }

    @Test
    fun tappingACardReportsTheBlockAndEditsIt() {
        val pressed = ArrayList<DrawnBlock>()
        var edit = false
        val view = editor("$$\nx^2\n$$\n\nafter") {
            it.listener = object : QuietmarkEditText.Listener {
                override fun onBlockPressed(view: QuietmarkEditText, block: DrawnBlock): Boolean {
                    pressed.add(block)
                    return edit
                }
            }
        }
        val caret = view.selectionStart
        val card = spans(view, LineSpan::class.java).single { it.mark.card != null }
        val (x, y) = middle(view, card, x = WIDTH / 2f)
        tap(view, x, y)
        assertEquals(1, pressed.size)
        assertTrue(pressed[0].kind is BlockKind.Math)
        assertEquals(caret, view.selectionStart)
        edit = true
        tap(view, x, y)
        assertEquals(pressed[1].caret.toInt(), view.selectionStart)
    }

    /**
     * Typing above a card moves it without restyling it, and pressing it
     * then reports where its block is now.
     */
    @Test
    fun aCardMovedByTypingAboveReportsWhereItIsNow() {
        val pressed = ArrayList<DrawnBlock>()
        val view = editor("intro\n\n$$\nx^2\n$$\n\nafter") {
            it.listener = object : QuietmarkEditText.Listener {
                override fun onBlockPressed(view: QuietmarkEditText, block: DrawnBlock): Boolean {
                    pressed.add(block)
                    return true
                }
            }
        }
        val card = spans(view, LineSpan::class.java).single { it.mark.card != null }
        view.setSelection(0)
        connection(view).commitText("more ", 1)
        view.setSelection(view.markdown.length)
        settle(view)
        assertTrue(spans(view, LineSpan::class.java).single { it.mark.card != null } === card)
        val (x, y) = middle(view, card, x = WIDTH / 2f)
        tap(view, x, y)
        val expected = Document(view.markdown, noteOptions()).use { document ->
            document.look().markers.firstNotNullOf { (it.glyph as? Glyph.Block)?.block }
        }
        assertEquals(expected, pressed.single())
        assertEquals(expected.caret.toInt(), view.selectionStart)
    }

    // MARK: Text

    @Test
    fun readOnlyKeepsTheText() {
        val view = editor("- one")
        view.isEditable = false
        connection(view).commitText("x", 1)
        view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
        assertEquals("- one", view.markdown)
        assertEquals("- one", view.model.document.text())
        view.markdown = "# set"
        assertEquals("# set", view.markdown)
    }

    @Test
    fun insertMarkdownReplacesTheSelection() {
        val view = editor("hello world")
        view.setSelection(6, 11)
        view.insertMarkdown("**there**")
        assertEquals("hello **there**", view.markdown)
        assertEquals(view.markdown.length, view.selectionStart)
        assertEquals(view.markdown, view.model.document.text())
    }

    @Test
    fun untypedTextStaysByteExact() {
        val text = "Ｔａｂｌｅ 😀\r\n|a|b|\n|-|-|\n|1|2|\n\n\t- odd  spacing  \n"
        val view = editor(text)
        assertEquals(text, view.markdown)
        view.setSelection(text.indexOf("|1|") + 2)
        connection(view).commitText("0", 1)
        assertEquals(text.replace("|1|2|", "|10|2|"), view.markdown)
    }

    @Test
    fun aLongTextLoadsOffTheMainThread() {
        val threshold = QuietmarkEditText.backgroundReadThreshold
        QuietmarkEditText.backgroundReadThreshold = 10
        try {
            val view = editor("")
            val long = "# Long\n\n" + "A line of **text**.\n".repeat(200)
            view.markdown = long
            assertEquals(long, view.markdown)
            repeat(200) {
                idle()
                if (view.text.toString() == long) return@repeat
                Thread.sleep(10)
            }
            assertEquals(long, view.text.toString())
            assertEquals(long, view.model.document.text())
        } finally {
            QuietmarkEditText.backgroundReadThreshold = threshold
        }
    }

    @Test
    fun placeholderAndContentHeight() {
        val heights = ArrayList<Int>()
        val view = editor("") {
            it.placeholder = "Write something"
            it.listener = object : QuietmarkEditText.Listener {
                override fun onContentHeightChanged(view: QuietmarkEditText, height: Int) {
                    heights.add(height)
                }
            }
        }
        assertEquals("Write something", view.hint.toString())
        val before = view.contentHeight
        val ic = connection(view)
        ic.commitText("one", 1)
        ic.commitText("\n", 1)
        ic.commitText("two", 1)
        settle(view)
        assertTrue(view.contentHeight > before)
        assertEquals(view.contentHeight, heights.last())
    }

    /**
     * An empty editor, and the empty line after a final line break, are as
     * tall as a line of text, so a message box doesn't jump when its first
     * letter or a new line's first letter is typed. With no text the
     * baseline, where the caret stands, is where the text's will be.
     */
    @Test
    fun anEmptyLineIsAsTallAsALineOfText() {
        fun height(text: String, setUp: (QuietmarkEditText) -> Unit = {}): Int {
            val view = editor(text, focus = false, setUp = setUp)
            assertEquals(text, view.measuredHeight, view.contentHeight)
            return view.contentHeight
        }
        fun baseline(text: String): Int {
            val view = editor(text, focus = false)
            return view.totalPaddingTop + view.layout.getLineBaseline(0)
        }
        val line = height("a")
        assertEquals("empty", line, height(""))
        assertEquals("baseline", baseline("a"), baseline(""))
        assertEquals("placeholder", line, height("") { it.placeholder = "Message" })
        assertEquals("message options", line, height("") { it.options = messageOptions() })
        val step = height("a\nb") - line
        for (before in listOf("a", "# Heading", "> quote", "- item", "```\ncode\n```", "$$\nx\n$$", "| a |\n| - |\n| 1 |")) {
            assertEquals("after $before", height(before) + step, height("$before\n"))
        }
    }

    @Test
    fun beginAndEndEditingMoveFocus() {
        val changes = ArrayList<Boolean>()
        val view = editor("text", focus = false) {
            it.listener = object : QuietmarkEditText.Listener {
                override fun onEditingChanged(view: QuietmarkEditText, editing: Boolean) {
                    changes.add(editing)
                }
            }
        }
        assertFalse(view.isFocused)
        view.beginEditing()
        assertTrue(view.isFocused)
        view.endEditing()
        assertFalse(view.isFocused)
        assertEquals(listOf(true, false), changes)
    }

    @Test
    fun newPaddingRestylesWhatTheWidthBounds() {
        val text = "Sum: $" + "a_1 + ".repeat(60) + "z$ end"
        val view = editor(text, focus = false)
        // The same size with new padding: only the text's width changes.
        val height = view.height
        view.layoutParams = LinearLayout.LayoutParams(WIDTH, height)
        settle(view)
        view.setPadding(120, 16, 120, 16)
        view.measure(
            View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, WIDTH, height)
        idle()
        val fresh = editor(text, focus = false) { it.setPadding(120, 16, 120, 16) }
        fun formula(of: QuietmarkEditText) = spans(of, GlyphSpan::class.java).single { it.glyph is Glyph.Formula }.width
        assertEquals(formula(fresh), formula(view), 0f)
    }

    @Test
    fun aQuickDragFlingsTheText() {
        val view = editor("line\n".repeat(200), focus = false)
        // A view shorter than its text, so it scrolls inside itself.
        view.measure(
            View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(400, View.MeasureSpec.EXACTLY),
        )
        view.layout(0, 0, WIDTH, 400)
        idle()
        val time = SystemClock.uptimeMillis()
        val events = listOf(
            MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, 100f, 350f, 0),
            MotionEvent.obtain(time, time + 10, MotionEvent.ACTION_MOVE, 100f, 300f, 0),
            MotionEvent.obtain(time, time + 20, MotionEvent.ACTION_MOVE, 100f, 200f, 0),
            MotionEvent.obtain(time, time + 30, MotionEvent.ACTION_MOVE, 100f, 100f, 0),
            MotionEvent.obtain(time, time + 31, MotionEvent.ACTION_UP, 100f, 100f, 0),
        )
        events.forEach {
            view.dispatchTouchEvent(it)
            it.recycle()
        }
        val lifted = view.scrollY
        assertTrue("the drag scrolls", lifted > 0)
        shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(500))
        repeat(60) { view.computeScroll() }
        assertTrue("the text keeps going after the finger lifts", view.scrollY > lifted)
    }

    @Test
    fun darkModeUsesTheDarkPalette() {
        val night = Configuration(activity.resources.configuration)
        night.uiMode = (night.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or Configuration.UI_MODE_NIGHT_YES
        val view = QuietmarkEditText(activity.createConfigurationContext(night))
        views.add(view)
        assertEquals(QuietmarkPalette.DARK.text, view.currentTextColor)
        val day = editor("text")
        assertEquals(QuietmarkPalette.LIGHT.text, day.currentTextColor)
    }

    // MARK: Drawing

    /**
     * Draws the sample, caret in and out, light and dark, into
     * build/quietmark-shots to look at.
     */
    @Test
    fun drawsEveryBlockKind() {
        val out = File("build/quietmark-shots").apply { mkdirs() }
        val view = editor(SAMPLE)
        draw(view, File(out, "sample-caret-at-end.png"))
        view.setSelection(SAMPLE.indexOf("| Pears") + 3)
        settle(view)
        draw(view, File(out, "sample-caret-in-table.png"))
        view.clearFocus()
        settle(view)
        draw(view, File(out, "sample-unfocused.png"))
        assertTrue(spans(view, HiddenSpan::class.java).isNotEmpty())
        assertTrue(spans(view, LineSpan::class.java).any { it.mark.card != null })

        val night = Configuration(activity.resources.configuration)
        night.uiMode = (night.uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or Configuration.UI_MODE_NIGHT_YES
        val dark = QuietmarkEditText(activity.createConfigurationContext(night))
        views.add(dark)
        container.addView(dark, ViewGroup.LayoutParams(WIDTH, ViewGroup.LayoutParams.WRAP_CONTENT))
        dark.markdown = SAMPLE
        settle(dark)
        draw(dark, File(out, "sample-dark.png"), background = 0xFF000000.toInt())
    }

    private fun draw(view: View, file: File, background: Int = 0xFFFFFFFF.toInt()) {
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(background)
        view.draw(canvas)
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        assertNotNull(bitmap)
    }

    companion object {
        private const val WIDTH = 720
        private const val HEIGHT = 1_200

        /** A note with most of what styles, four times over. */
        val MIXED = """
            # Title

            Intro paragraph with **bold**, *emphasis*, `code`, a [link](https://example.com), a [reference][ref] and a footnote.[^n]
            A line right before a heading
            ## Second heading

            - [ ] a task
            - [x] done task
              - nested item
                1. numbered

            > A quote
            > > nested quote

            > [!NOTE]
            > A callout line

            | Left | Center | Right |
            | :--- | :---: | ---: |
            | a | bb | ccc |
            | dddd | e | f |

            ```swift
            let x = 1
            print(x)
            ```

            ${'$'}${'$'}
            x^2 + y^2
            ${'$'}${'$'}

            Inline math ${'$'}a+b${'$'} here.

            ![picture](images/pic.png)

            ```mermaid
            graph TD
            A-->B
            ```

            Line with a break\
            next line

            ---

            <kbd>Cmd</kbd> and <mark>marked</mark>

            [ref]: https://example.com/ref
            [^n]: The note.

            Para before code
            ```
            plain code
            ```

        """.trimIndent().let { section -> (section + "\n").repeat(4) }

        val SAMPLE = """
            # Quietmark

            The text stays **exactly** as typed. Syntax hides while the caret is away and shows as it arrives: *emphasis*, ~~strike~~, `inline code`, <kbd>Cmd</kbd> <kbd>K</kbd>, <mark>marked</mark>, H<sub>2</sub>O, x<sup>2</sup> and a [link](https://example.com).

            ## Lists

            - Bullets
              - and nested ones
            1. Numbered
            2. lists

            - [x] Tap a box to tick it
            - [ ] or to open it again

            > A quote that runs long enough to wrap onto a second line.

            > [!TIP]
            > Callouts take their tint from their kind.

            ---

            | Fruit | Count | Colour |
            | :--- | ---: | :---: |
            | Apples | 3 | red |
            | Pears | 12 | green |

            ```ts
            const greeting = "hello";
            console.log(greeting);
            ```

            ```mermaid
            graph LR
              Draft --> Review --> Done
            ```

            $$
            \int_0^1 x^2 \, dx = \frac{1}{3}
            $$

            Inline math too: ${'$'}e^{i\pi} + 1 = 0${'$'}, and a footnote[^1].

            ![A picture that hasn't loaded](https://example.com/picture.png)

            <details>
            <summary>Raw HTML</summary>
            Drawn as a card.
            </details>

            :::cloze
            The app draws this block itself.
            :::

            [^1]: Footnotes stay as text.

        """.trimIndent()
    }
}
