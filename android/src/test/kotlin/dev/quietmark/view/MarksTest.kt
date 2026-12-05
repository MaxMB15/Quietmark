// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.view

import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.SystemClock
import android.text.Spanned
import android.text.style.MetricAffectingSpan
import android.text.style.ReplacementSpan
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.inputmethod.BaseInputConnection
import dev.quietmark.ColorSpan
import dev.quietmark.FontSpan
import dev.quietmark.LayoutWatcher
import dev.quietmark.MarkSpan
import dev.quietmark.MarkStyle
import dev.quietmark.QuietmarkEditText
import dev.quietmark.core.EditorModel
import dev.quietmark.core.Utf16Range
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.noteOptions
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A view's marks: what the listener hears as they come and go, how they
 * draw, and the edits the corpus can't press, as composing, a keyboard's
 * deletions and an edit that reaches the text some way the view didn't
 * see coming.
 */
@RunWith(QuietmarkTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp-xhdpi")
class MarksTest {
    private lateinit var window: TestWindow
    private val mention = "Ask @main.rs now"

    @Before
    fun setUp() {
        window = TestWindow()
    }

    @After
    fun tearDown() {
        window.close()
    }

    private fun mark(id: String, from: Int, to: Int, kind: String = "file") =
        Mark(id, TextRange(from.toUInt(), to.toUInt()), kind)

    private fun caret(at: Int) = Utf16Range.caret(at)

    /** The document holds what the view shows. */
    private fun held(view: QuietmarkEditText) {
        assertEquals("the document's text", view.model.document.text(), view.text.toString())
        assertEquals("the document's marks", view.model.document.marks(), view.marks)
    }

    private fun press(view: QuietmarkEditText, code: Int, meta: Int = 0) {
        val now = SystemClock.uptimeMillis()
        view.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0, meta))
        view.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, code, 0, meta))
        window.idle()
    }

    private fun undo(view: QuietmarkEditText) {
        view.onTextContextMenuItem(android.R.id.undo)
        window.idle()
    }

    private fun redo(view: QuietmarkEditText) {
        view.onTextContextMenuItem(android.R.id.redo)
        window.idle()
    }

    // MARK: Setting

    @Test
    fun settingMarksTellsNothingAndTakesTheCaretOutOfThem() {
        val view = window.editor(mention, caret(6))
        view.marks = listOf(mark("a", 4, 12))
        window.idle()
        assertEquals(emptyList<String>(), view.events)
        assertEquals(caret(4), view.selection)
        assertEquals(listOf(mark("a", 4, 12)), view.marks)
        held(view)
        view.marks = emptyList()
        window.idle()
        assertEquals(emptyList<String>(), view.events)
        held(view)
    }

    @Test
    fun settingTheTextWithMarksTellsNothingAndClearsUndo() {
        val view = window.editor("one")
        view.connection.commitText("x", 1)
        window.idle()
        assertTrue(view.canUndo)
        view.events.clear()
        view.setMarkdown(mention, listOf(mark("a", 4, 12)))
        window.idle()
        assertEquals(emptyList<String>(), view.events)
        assertFalse(view.canUndo)
        assertEquals(listOf(mark("a", 4, 12)), view.marks)
        held(view)
        // Setting the Markdown alone leaves no marks.
        view.markdown = mention
        assertEquals(emptyList<Mark>(), view.marks)
        held(view)
    }

    @Test
    fun aLongTextReadOffTheMainThreadKeepsTheMarksSetLast() {
        val view = window.editor("")
        val threshold = QuietmarkEditText.backgroundReadThreshold
        QuietmarkEditText.backgroundReadThreshold = 10
        try {
            view.setMarkdown(mention, listOf(mark("a", 4, 12)))
            assertEquals(listOf(mark("a", 4, 12)), view.marks)
            view.marks = listOf(mark("b", 0, 3, "word"))
            assertEquals(listOf(mark("b", 0, 3, "word")), view.marks)
            repeat(200) {
                window.idle()
                if (view.text.toString() == mention) return@repeat
                Thread.sleep(10)
            }
            assertEquals(mention, view.text.toString())
            assertEquals(listOf(mark("b", 0, 3, "word")), view.marks)
            assertEquals(emptyList<String>(), view.events)
            held(view)
        } finally {
            QuietmarkEditText.backgroundReadThreshold = threshold
        }
    }

    // MARK: Inserting

    @Test
    fun insertingAMarkTellsOfTheChangeThenTheSelectionAndUndoesWhole() {
        val view = window.editor("Ask  now", caret(4))
        view.insertMark("f", "file", "@main.rs")
        window.idle()
        assertEquals(listOf("change", "selection"), view.events)
        assertEquals(mention, view.text.toString())
        assertEquals(listOf(mark("f", 4, 12)), view.marks)
        assertEquals(caret(12), view.selection)
        held(view)

        view.events.clear()
        undo(view)
        assertEquals(listOf("change", "selection"), view.events)
        assertEquals("Ask  now", view.text.toString())
        assertEquals(emptyList<Mark>(), view.marks)
        assertEquals(caret(4), view.selection)
        held(view)

        redo(view)
        assertEquals(mention, view.text.toString())
        assertEquals(listOf(mark("f", 4, 12)), view.marks)
        assertEquals(caret(12), view.selection)
        held(view)
    }

    @Test
    fun insertingAMarkWithNoTextDoesNothing() {
        val view = window.editor("Ask  now", caret(4))
        view.insertMark("f", "file", "")
        window.idle()
        assertEquals(emptyList<String>(), view.events)
        assertEquals("Ask  now", view.text.toString())
        assertFalse(view.canUndo)
    }

    @Test
    fun insertingAMarkOverOneInTheSelectionTakesItWhole() {
        val view = window.editor(mention, caret(6))
        view.marks = listOf(mark("a", 4, 12))
        view.setSelection(2, 6)
        window.idle()
        // The selection's end went out of the mark, to its far edge.
        assertEquals(Utf16Range(2, 12), view.selection)
        view.insertMark("b", "word", "it")
        window.idle()
        assertEquals("Asit now", view.text.toString())
        assertEquals(listOf(mark("b", 2, 4, "word")), view.marks)
        held(view)
    }

    // MARK: The selection

    /**
     * An arrow key's step in from one edge goes on to the other, a
     * selection's end too, and a touch goes to the nearer edge.
     */
    @Test
    fun aStepIntoAMarkGoesOverItAndATouchToItsNearerEdge() {
        EditorModel(mention, noteOptions(), listOf(mark("a", 4, 12))).use { model ->
            fun settle(selection: Utf16Range, from: Utf16Range, byTouch: Boolean) =
                QuietmarkEditText.settled(selection, from, byTouch, model)
            assertEquals(caret(12), settle(caret(5), caret(4), byTouch = false))
            assertEquals(caret(4), settle(caret(11), caret(12), byTouch = false))
            assertEquals(Utf16Range(0, 4), settle(Utf16Range(0, 11), Utf16Range(0, 12), byTouch = false))
            assertEquals(caret(4), settle(caret(5), caret(12), byTouch = true))
            assertEquals(caret(12), settle(caret(10), caret(4), byTouch = true))
            assertEquals(caret(12), settle(caret(10), caret(0), byTouch = false))
            assertEquals(caret(2), settle(caret(2), caret(4), byTouch = false))
        }
    }

    @Test
    fun theArrowsStepOverAMarkWhole() {
        val view = window.editor(mention, caret(4))
        view.marks = listOf(mark("a", 4, 12))
        press(view, KeyEvent.KEYCODE_DPAD_RIGHT)
        assertEquals(caret(12), view.selection)
        assertEquals(listOf("selection"), view.events)
        press(view, KeyEvent.KEYCODE_DPAD_LEFT)
        assertEquals(caret(4), view.selection)
        // Extending the selection takes the mark whole too.
        val shift = KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON
        val now = SystemClock.uptimeMillis()
        view.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_SHIFT_LEFT, 0, shift))
        press(view, KeyEvent.KEYCODE_DPAD_RIGHT, shift)
        view.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, KeyEvent.KEYCODE_SHIFT_LEFT, 0))
        assertEquals(Utf16Range(4, 12), view.selection)
    }

    @Test
    fun theAppsSelectionGoesOutOfAMark() {
        val view = window.editor(mention, caret(0))
        view.marks = listOf(mark("a", 4, 12))
        view.setSelection(6)
        window.idle()
        assertEquals(caret(4), view.selection)
        assertEquals(listOf("selection"), view.events)
    }

    // MARK: Keys

    @Test
    fun backspaceAfterAMarkTakesItAndDeleteBeforeOneToo() {
        val view = window.editor(mention, caret(12))
        view.marks = listOf(mark("a", 4, 12))
        press(view, KeyEvent.KEYCODE_DEL)
        assertEquals("Ask  now", view.text.toString())
        assertEquals(emptyList<Mark>(), view.marks)
        assertEquals(caret(4), view.selection)
        assertEquals(listOf("change", "selection"), view.events)
        held(view)

        val other = window.editor(mention, caret(4))
        other.marks = listOf(mark("a", 4, 12))
        press(other, KeyEvent.KEYCODE_FORWARD_DEL)
        assertEquals("Ask  now", other.text.toString())
        assertEquals(emptyList<Mark>(), other.marks)
        assertEquals(caret(4), other.selection)
        assertEquals(listOf("change"), other.events)
        held(other)
    }

    @Test
    fun theUndoKeysUndoAndRedoWithTheMarks() {
        val view = window.editor("Ask  now", caret(4))
        view.insertMark("f", "file", "@main.rs")
        press(view, KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON)
        assertEquals("Ask  now", view.text.toString())
        assertEquals(emptyList<Mark>(), view.marks)
        press(view, KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON or KeyEvent.META_SHIFT_ON)
        assertEquals(mention, view.text.toString())
        assertEquals(listOf(mark("f", 4, 12)), view.marks)
        press(view, KeyEvent.KEYCODE_Z, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON)
        press(view, KeyEvent.KEYCODE_Y, KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON)
        assertEquals(mention, view.text.toString())
        assertEquals(listOf(mark("f", 4, 12)), view.marks)
        held(view)
    }

    // MARK: The keyboard

    @Test
    fun typingOverASelectionTellsOfTheChangeThenTheSelection() {
        val view = window.editor("one two", Utf16Range(0, 3))
        view.connection.commitText("x", 1)
        window.idle()
        assertEquals("x two", view.text.toString())
        assertEquals(listOf("change", "selection"), view.events)
    }

    @Test
    fun typingUndoesAsOneStepAndRedoes() {
        val view = window.editor("")
        for (letter in listOf("o", "n", "e")) view.connection.commitText(letter, 1)
        window.idle()
        undo(view)
        assertEquals("", view.text.toString())
        assertFalse(view.canUndo)
        redo(view)
        assertEquals("one", view.text.toString())
        assertEquals(caret(3), view.selection)
        held(view)
    }

    /** Composing at a mark's edge leaves the mark whole and puts the text outside it. */
    @Test
    fun composingAtAMarksEdgeLeavesTheMark() {
        for ((at, text, moved) in listOf(Triple(12, "Ask @main.rsk now", 4), Triple(4, "Ask k@main.rs now", 5))) {
            val view = window.editor(mention, caret(at))
            view.marks = listOf(mark("a", 4, 12))
            view.connection.setComposingText("k", 1)
            view.connection.finishComposingText()
            window.idle()
            assertEquals(text, view.text.toString())
            assertEquals(listOf(mark("a", moved, moved + 8)), view.marks)
            held(view)
        }
    }

    /**
     * A keyboard's word to compose again stops at a mark's edge: one that
     * reaches into a mark ends where it starts, one that starts in a mark
     * starts where it ends, and one inside a mark is none.
     */
    @Test
    fun aComposingRegionStopsAtAMarksEdge() {
        val view = window.editor(mention, caret(16))
        view.marks = listOf(mark("a", 4, 12))
        for ((from, to, region) in listOf(
            Triple(13, 16, Utf16Range(13, 16)),
            Triple(0, 8, Utf16Range(0, 4)),
            Triple(6, 14, Utf16Range(12, 14)),
            Triple(5, 10, null),
        )) {
            view.connection.finishComposingText()
            view.connection.setComposingRegion(from, to)
            val editable = view.text!!
            val start = BaseInputConnection.getComposingSpanStart(editable)
            val end = BaseInputConnection.getComposingSpanEnd(editable)
            assertEquals("composing $from..$to", region, if (start < 0) null else Utf16Range(start, end))
        }
        assertEquals(mention, view.text.toString())
    }

    @Test
    fun aKeyboardsDeletionThatReachesIntoAMarkTakesAllOfIt() {
        val view = window.editor(mention, caret(14))
        view.marks = listOf(mark("a", 4, 12))
        view.connection.deleteSurroundingText(3, 0)
        window.idle()
        assertEquals("Ask ow", view.text.toString())
        assertEquals(emptyList<Mark>(), view.marks)
        assertEquals(caret(4), view.selection)
        assertEquals(listOf("change", "selection"), view.events)
        held(view)
    }

    @Test
    fun aKeyboardsBackspaceAfterAMarkTakesIt() {
        val view = window.editor(mention, caret(12))
        view.marks = listOf(mark("a", 4, 12))
        view.connection.deleteSurroundingText(1, 0)
        window.idle()
        assertEquals("Ask  now", view.text.toString())
        assertEquals(caret(4), view.selection)
        assertEquals(listOf("change", "selection"), view.events)
        held(view)
    }

    /**
     * A keyboard's deletion on both sides of the caret takes the mark
     * before it whole and still only the character after it.
     */
    @Test
    fun aKeyboardsDeletionBothSidesOfTheCaretTakesAMarkWhole() {
        val view = window.editor(mention, caret(12))
        view.marks = listOf(mark("a", 4, 12))
        view.connection.deleteSurroundingText(2, 1)
        window.idle()
        assertEquals("Ask now", view.text.toString())
        assertEquals(emptyList<Mark>(), view.marks)
        assertEquals(caret(4), view.selection)
        assertEquals(listOf("change", "selection"), view.events)
        held(view)
        undo(view)
        assertEquals(mention, view.text.toString())
        assertEquals(listOf(mark("a", 4, 12)), view.marks)
        held(view)
    }

    @Test
    fun pastingOverAMarkTakesItAndUndoesWithIt() {
        val view = window.editor(mention, Utf16Range(0, 12))
        view.marks = listOf(mark("a", 4, 12))
        val clipboard = window.activity.getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText("text", "xy"))
        view.onTextContextMenuItem(android.R.id.paste)
        window.idle()
        assertEquals("xy now", view.text.toString())
        assertEquals(emptyList<Mark>(), view.marks)
        assertEquals(caret(2), view.selection)
        assertEquals(listOf("change", "selection"), view.events)
        held(view)
        undo(view)
        assertEquals(mention, view.text.toString())
        assertEquals(listOf(mark("a", 4, 12)), view.marks)
        assertEquals(Utf16Range(0, 12), view.selection)
        held(view)
    }

    /** A tap inside a mark puts the caret at its nearer edge, and the listener hears of it once. */
    @Test
    fun aTapInsideAMarkGoesToItsNearerEdge() {
        for ((inside, edge) in listOf(5 to 4, 11 to 12)) {
            val view = window.editor(mention, caret(0))
            view.marks = listOf(mark("a", 4, 12))
            window.settle(view)
            val layout = view.layout
            val x = view.totalPaddingLeft + (layout.getPrimaryHorizontal(inside) + layout.getPrimaryHorizontal(inside + 1)) / 2
            val y = view.totalPaddingTop + (layout.getLineTop(0) + layout.getLineBottom(0)) / 2f
            val down = SystemClock.uptimeMillis()
            view.dispatchTouchEvent(MotionEvent.obtain(down, down, MotionEvent.ACTION_DOWN, x, y, 0))
            view.dispatchTouchEvent(MotionEvent.obtain(down, down + 50, MotionEvent.ACTION_UP, x, y, 0))
            window.idle()
            assertEquals("a tap at $inside", caret(edge), view.selection)
            assertEquals(listOf("selection"), view.events)
        }
    }

    /**
     * Text that reaches the editable some way the view didn't widen still
     * takes the whole mark, and the listener hears of it once.
     */
    @Test
    fun anEditThatReachesIntoAMarkUnseenStillTakesAllOfIt() {
        // The caret before the mark stays, and one after it moves back by
        // all the mark had.
        for ((at, after) in listOf(0 to 0, 14 to 6)) {
            val view = window.editor(mention, caret(at))
            view.marks = listOf(mark("a", 4, 12))
            view.text!!.replace(6, 8, "")
            window.idle()
            assertEquals("Ask  now", view.text.toString())
            assertEquals(emptyList<Mark>(), view.marks)
            assertEquals(caret(after), view.selection)
            assertEquals(if (at == after) listOf("change") else listOf("change", "selection"), view.events)
            held(view)
            // It undoes, marks and all.
            undo(view)
            assertEquals(mention, view.text.toString())
            assertEquals(listOf(mark("a", 4, 12)), view.marks)
            held(view)
        }
    }

    // MARK: Drawing

    @Test
    fun aMarkDrawsInItsKindsColoursAtTheTextsOwnSize() {
        val view = window.editor(mention, caret(0))
        val text = view.text as Spanned
        val font = text.getSpans(6, 7, FontSpan::class.java).map { it.font }
        view.markStyles = mapOf("file" to MarkStyle(background = Color.RED, foreground = Color.BLUE, cornerRadius = 4f))
        view.marks = listOf(mark("a", 4, 12), mark("w", 13, 16, "word"))
        window.idle()
        val spans = text.getSpans(6, 7, MarkSpan::class.java)
        assertEquals(1, spans.size)
        val span = spans[0]
        assertEquals(4, text.getSpanStart(span))
        assertEquals(12, text.getSpanEnd(span))
        assertEquals(MarkStyle(Color.RED, Color.BLUE, 4f), span.style)
        // It changes how the text looks and nothing of its size.
        assertFalse(MetricAffectingSpan::class.java.isInstance(span) || ReplacementSpan::class.java.isInstance(span))
        assertEquals(listOf(Color.BLUE), text.getSpans(6, 7, ColorSpan::class.java).map { it.color })
        assertEquals(font, text.getSpans(6, 7, FontSpan::class.java).map { it.font })
        // A kind with no style draws as plain text.
        assertEquals(0, text.getSpans(14, 15, MarkSpan::class.java).size)

        view.markStyles = emptyMap()
        window.idle()
        assertEquals(0, text.getSpans(6, 7, MarkSpan::class.java).size)
        assertFalse(text.getSpans(6, 7, ColorSpan::class.java).any { it.color == Color.BLUE })
        assertEquals(emptyList<String>(), view.events)
    }

    @Test
    fun aMarkFillsItsBackground() {
        val view = window.editor(mention, caret(0))
        view.markStyles = mapOf("file" to MarkStyle(background = Color.RED))
        view.marks = listOf(mark("a", 4, 12))
        window.settle(view)
        val layout = view.layout
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        view.draw(canvas)
        val x = view.totalPaddingLeft + layout.getPrimaryHorizontal(4)
        val y = view.totalPaddingTop + layout.getLineBaseline(0) - view.textSize / 4
        // Just before the mark's first character, where its fill reaches
        // past the text, and well before it.
        assertEquals(Color.RED, bitmap.getPixel((x - 1).toInt(), y.toInt()))
        assertNotEquals(Color.RED, bitmap.getPixel((x - view.textSize).toInt(), y.toInt()))
    }

    /**
     * A mark's fill goes where the mark goes. An edit before it moves it
     * along, as the text after an edit moves, and the text layout isn't
     * told of that move; the view still draws again, the fill where the
     * mark now is, a letter's width along for a letter typed before it.
     * The same when a mark comes or goes: inserted, undone, redone, or set.
     */
    @Test
    fun aMarksFillFollowsItAsTheTextMoves() {
        val view = window.editor("Ask @main.rs now\n\nSee @lib.rs too", caret(0))
        view.markStyles = mapOf("file" to MarkStyle(background = Color.RED))
        view.marks = listOf(mark("a", 4, 12), mark("b", 22, 29))
        window.settle(view)
        val text = view.text as Spanned
        // The view's watcher stands in for the layout's, so this is the
        // case where a mark moved along goes unheard by the layout.
        assertEquals(1, text.getSpans(0, text.length, LayoutWatcher::class.java).size)
        assertTrue(drawn(view).filledAt(view, 4))
        assertTrue(drawn(view).filledAt(view, 22))

        // A letter before the first mark moves its fill along the line by
        // the letter's width.
        val a = spot(view, 4)
        val row = a.second
        val before = drawn(view).firstFill(row)
        val shadow = shadowOf(view)
        shadow.clearWasInvalidated()
        view.connection.commitText("x", 1)
        window.idle()
        assertEquals(listOf(mark("a", 5, 13), mark("b", 23, 30)), view.marks)
        assertTrue("the view draws again", shadow.wasInvalidated())
        window.settle(view)
        val width = view.layout.getPrimaryHorizontal(1) - view.layout.getPrimaryHorizontal(0)
        assertTrue(width > 4)
        drawn(view).let { bitmap ->
            val after = bitmap.firstFill(row)
            assertTrue("a fill before and after", before >= 0 && after >= 0)
            assertEquals(width, (after - before).toFloat(), 1f)
            assertFalse(bitmap.filled(a))
            assertTrue(bitmap.filledAt(view, 23))
        }

        // A new paragraph above the second moves it down a line, and its
        // own paragraph isn't read again.
        val b = spot(view, 23)
        view.setSelection(17)
        window.idle()
        shadow.clearWasInvalidated()
        press(view, KeyEvent.KEYCODE_ENTER)
        val moved = view.marks.single { it.id == "b" }.range.from.toInt()
        assertTrue("the mark moved", moved > 23)
        assertTrue("the view draws again", shadow.wasInvalidated())
        window.settle(view)
        drawn(view).let { bitmap ->
            assertTrue(view.layout.getLineForOffset(moved) > view.layout.getLineForOffset(17))
            assertTrue(bitmap.filledAt(view, moved))
            assertFalse(bitmap.filled(b))
        }

        // One inserted draws; its undo takes the fill, and redo brings it
        // back. It goes after a space, so no letter's ink is where its fill
        // shows past it.
        view.setSelection(view.text!!.length)
        window.idle()
        view.connection.commitText(" ", 1)
        window.idle()
        val end = view.text!!.length
        shadow.clearWasInvalidated()
        view.insertMark("c", "file", "@x.rs")
        window.idle()
        assertEquals(mark("c", end, end + 5), view.marks.last())
        assertTrue("the view draws again", shadow.wasInvalidated())
        window.settle(view)
        val c = spot(view, end)
        assertTrue(drawn(view).filled(c))
        shadow.clearWasInvalidated()
        undo(view)
        assertEquals(2, view.marks.size)
        assertTrue("the view draws again", shadow.wasInvalidated())
        window.settle(view)
        assertFalse(drawn(view).filled(c))
        shadow.clearWasInvalidated()
        redo(view)
        assertEquals(3, view.marks.size)
        assertTrue("the view draws again", shadow.wasInvalidated())
        window.settle(view)
        assertTrue(drawn(view).filled(c))

        // Marks set to none take every fill, the text as it was.
        val first = spot(view, 5)
        shadow.clearWasInvalidated()
        view.marks = emptyList()
        window.idle()
        assertTrue("the view draws again", shadow.wasInvalidated())
        window.settle(view)
        drawn(view).let { bitmap ->
            assertFalse(bitmap.filled(first))
            assertFalse(bitmap.filledAt(view, moved))
        }
    }

    /** Where a fill reaches past the character at [offset]: just before it, a quarter of the text's size above its baseline. */
    private fun spot(view: QuietmarkEditText, offset: Int): Pair<Int, Int> {
        val layout = view.layout
        val x = view.totalPaddingLeft + layout.getPrimaryHorizontal(offset) - 1
        val y = view.totalPaddingTop + layout.getLineBaseline(layout.getLineForOffset(offset)) - view.textSize / 4
        return x.toInt() to y.toInt()
    }

    private fun drawn(view: QuietmarkEditText): Bitmap {
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.WHITE)
        view.draw(canvas)
        return bitmap
    }

    private fun Bitmap.filled(spot: Pair<Int, Int>): Boolean {
        val (x, y) = spot
        return x in 0 until width && y in 0 until height && getPixel(x, y) == Color.RED
    }

    private fun Bitmap.filledAt(view: QuietmarkEditText, offset: Int) = filled(spot(view, offset))

    /** Where the first red from the left is on row [y], or -1. */
    private fun Bitmap.firstFill(y: Int): Int = (0 until width).firstOrNull { getPixel(it, y) == Color.RED } ?: -1
}
