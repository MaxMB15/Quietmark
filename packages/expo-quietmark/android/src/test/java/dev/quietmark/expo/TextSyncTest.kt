// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

import android.app.Activity
import android.os.Looper
import android.view.inputmethod.EditorInfo
import android.widget.FrameLayout
import dev.quietmark.QuietmarkEditText
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.TextRange
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runners.model.FrameworkMethod
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.internal.bytecode.InstrumentationConfiguration

/**
 * What the app hears from an editor as its text and marks change, and
 * what the text and marks it gives do. The view sends these as events.
 */
@RunWith(TextSyncTest.Runner::class)
@Config(sdk = [35])
class TextSyncTest {
    /** Robolectric, with the bindings and JNA left as they are, or its sandbox stubs their native methods. */
    class Runner(testClass: Class<*>) : RobolectricTestRunner(testClass) {
        override fun createClassLoaderConfig(method: FrameworkMethod): InstrumentationConfiguration =
            InstrumentationConfiguration.Builder(super.createClassLoaderConfig(method))
                .doNotAcquirePackage("com.sun.jna")
                .doNotAcquirePackage("dev.quietmark.ffi")
                .doNotAcquirePackage("kotlin.")
                .build()
    }

    private lateinit var activity: Activity
    private lateinit var editor: QuietmarkEditText
    private lateinit var sync: TextSync
    private val heard = ArrayList<Pair<String, Map<String, Any>>>()
    private val mention = "Ask @main.rs now"
    private val file = mark("f", 4, 12)

    @Before
    fun setUp() {
        activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        editor = QuietmarkEditText(activity)
        activity.setContentView(FrameLayout(activity).apply { addView(editor, 400, 800) })
        sync = TextSync(editor, { heard.add("change" to it) }, { heard.add("selection" to it) })
        editor.listener = object : QuietmarkEditText.Listener {
            override fun onMarkdownChanged(view: QuietmarkEditText) = sync.textChanged()

            override fun onSelectionChanged(view: QuietmarkEditText) = sync.selectionChanged()
        }
        editor.requestFocus()
        idle()
    }

    @After
    fun tearDown() {
        activity.finish()
        idle()
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun mark(id: String, from: Int, to: Int, kind: String = "file") =
        Mark(id, TextRange(from.toUInt(), to.toUInt()), kind)

    private fun change(text: String, marks: List<Mark>, count: Int) =
        "change" to mapOf("text" to text, "marks" to marks.map(TextSync::payload), "eventCount" to count)

    private fun selection(start: Int, end: Int = start) = "selection" to mapOf<String, Any>("start" to start, "end" to end)

    /** Starts the editor as the first batch of props would. */
    private fun start(text: String, marks: List<Mark> = emptyList(), caret: Int? = null) {
        sync.apply(null, text, marks)
        caret?.let { editor.setSelection(it) }
        idle()
        heard.clear()
    }

    private fun type(text: String) {
        editor.onCreateInputConnection(EditorInfo())!!.commitText(text, 1)
        idle()
    }

    private fun undo() {
        editor.onTextContextMenuItem(android.R.id.undo)
        idle()
    }

    private fun redo() {
        editor.onTextContextMenuItem(android.R.id.redo)
        idle()
    }

    @Test
    fun anEditTellsOfTheTextAndMarksThenTheSelection() {
        start(mention, listOf(file), caret = 16)
        type("!")
        assertEquals(listOf(change("$mention!", listOf(file), 1), selection(17)), heard)
    }

    @Test
    fun theFirstPropsStartWithTheDefaultsAndTellNothing() {
        sync.apply(null, mention, listOf(file))
        idle()
        assertEquals(mention, editor.markdown)
        assertEquals(listOf(file), editor.marks)
        assertEquals(emptyList<Any>(), heard)
    }

    @Test
    fun marksTheAppControlsJoinTheTextTheEditorKeeps() {
        sync.apply(AppValue(null, listOf(file), 0), mention, emptyList())
        idle()
        assertEquals(mention, editor.markdown)
        assertEquals(listOf(file), editor.marks)
        assertEquals(emptyList<Any>(), heard)
    }

    @Test
    fun marksFromPropsReplaceTheEditorsAndTellNothing() {
        start(mention, caret = 6)
        sync.apply(AppValue(mention, listOf(file), 0), null, emptyList())
        idle()
        assertEquals(listOf(file), editor.marks)
        // The caret left the mark for its nearer edge, unheard.
        assertEquals(4, editor.selectionStart)
        sync.apply(AppValue(null, emptyList(), 0), null, emptyList())
        idle()
        assertEquals(emptyList<Mark>(), editor.marks)
        assertEquals(emptyList<Any>(), heard)
    }

    @Test
    fun marksInAnyOrderReadAsTheEditorHoldsThem() {
        val word = mark("w", 0, 3, "word")
        sync.apply(AppValue(mention, listOf(file, word), 0), null, emptyList())
        idle()
        assertEquals(listOf(word, file), editor.marks)
        sync.setMarks(listOf(file))
        sync.setMarks(listOf(file, word))
        idle()
        assertEquals(listOf(word, file), editor.marks)
        assertEquals(emptyList<Any>(), heard.filter { it.first == "change" })
    }

    @Test
    fun marksTheEditorHoldsInAnotherOrderLeaveTypingOneUndoStep() {
        val word = mark("w", 0, 3, "word")
        sync.apply(AppValue(null, listOf(file, word), 0), mention, emptyList())
        editor.setSelection(16)
        idle()
        type("a")
        // A controlled app sends its marks again after each change.
        sync.apply(AppValue(null, listOf(file, word), sync.eventCount), null, emptyList())
        idle()
        type("b")
        undo()
        assertEquals(mention, editor.markdown)
    }

    @Test
    fun marksOlderThanTheLatestChangeAreDropped() {
        start(mention, listOf(file), caret = 16)
        type("!")
        heard.clear()
        // The app hadn't heard of the typing when it sent these.
        sync.apply(AppValue(null, emptyList(), 0), null, emptyList())
        idle()
        assertEquals(listOf(file), editor.marks)
        sync.apply(AppValue(null, emptyList(), 1), null, emptyList())
        idle()
        assertEquals(emptyList<Mark>(), editor.marks)
        assertEquals(emptyList<Any>(), heard)
    }

    @Test
    fun aValueWithMarksSetsBothAndTellsOnlyOfTheSelection() {
        start("one", caret = 3)
        sync.apply(AppValue(mention, listOf(file), 0), null, emptyList())
        idle()
        assertEquals(mention, editor.markdown)
        assertEquals(listOf(file), editor.marks)
        assertEquals(emptyList<Any>(), heard.filter { it.first == "change" })
    }

    @Test
    fun aValueAloneTakesTheMarks() {
        start(mention, listOf(file))
        sync.apply(AppValue("Ask @main.rs", null, 0), null, emptyList())
        idle()
        assertEquals(emptyList<Mark>(), editor.marks)
    }

    @Test
    fun settingMarksThroughTheRefTellsNothing() {
        start(mention, caret = 16)
        sync.setMarks(listOf(file))
        idle()
        assertEquals(listOf(file), editor.marks)
        assertEquals(emptyList<Any>(), heard)
    }

    @Test
    fun settingTheTextTakesTheMarksAndTellsOfIt() {
        start(mention, listOf(file), caret = 16)
        sync.setText("plain")
        idle()
        assertEquals(change("plain", emptyList(), 1), heard.first())
    }

    @Test
    fun insertingAMarkTellsOfTheChangeThenTheSelectionAndUndoesWhole() {
        start("Ask  now", caret = 4)
        sync.insertMark("f", "file", "@main.rs")
        idle()
        assertEquals(listOf(change(mention, listOf(file), 1), selection(12)), heard)

        heard.clear()
        undo()
        assertEquals(listOf(change("Ask  now", emptyList(), 2), selection(4)), heard)

        heard.clear()
        redo()
        assertEquals(listOf(change(mention, listOf(file), 3), selection(12)), heard)
    }

    @Test
    fun undoingTypingAfterAMarkLeavesTheMark() {
        start("Ask  now", caret = 4)
        sync.insertMark("f", "file", "@main.rs")
        idle()
        type("x")
        heard.clear()
        undo()
        assertEquals(listOf(change(mention, listOf(file), 3), selection(12)), heard)
    }
}
