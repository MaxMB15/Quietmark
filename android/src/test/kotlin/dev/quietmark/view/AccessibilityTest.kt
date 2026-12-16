// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.view

import android.content.Context
import android.os.Bundle
import android.os.Parcel
import android.text.Spanned
import android.text.TextUtils
import android.text.style.ClickableSpan
import android.text.style.TtsSpan
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import dev.quietmark.QuietmarkEditText
import dev.quietmark.QuietmarkSpan
import dev.quietmark.core.Utf16Range
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.messageOptions
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What the view tells an accessibility service, such as TalkBack: text
 * that reads as it draws at the editor's own offsets, and actions for what
 * a tap does.
 */
@Suppress("DEPRECATION") // Announcements, which say what an action did.
@RunWith(QuietmarkTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp-xhdpi")
class AccessibilityTest {
    private lateinit var window: TestWindow
    private lateinit var manager: AccessibilityManager

    @Before
    fun setUp() {
        window = TestWindow()
        manager = window.activity.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager
        shadowOf(manager).setEnabled(true)
    }

    @After
    fun tearDown() = window.close()

    // MARK: Reading

    @Test
    fun hiddenSyntaxIsNotReadAndOffsetsStay() {
        val text = "Some **bold** and `code`, ~~gone~~ words\n\nend"
        val view = window.editor(text)
        assertEquals(text, view.node.said.toString())
        assertEquals("Some bold and code , gone words\n\nend", heard(view.node.said))
    }

    @Test
    fun syntaxAtTheCaretIsRead() {
        val view = window.editor("Some **bold** words", Utf16Range.caret(8))
        assertEquals("Some **bold** words", heard(view.node.said))
    }

    @Test
    fun boxesReadAsDoneOrNotDone() {
        val view = window.editor("- [ ] milk\n- [x] bread\n- eggs\n\nend")
        assertEquals("Not done milk\nDone bread\n• eggs\n\nend", heard(view.node.said))
    }

    @Test
    fun headingsReadWithTheirLevel() {
        val view = window.editor("## Shop ##\n\nList\n====\n\nend")
        assertEquals("Heading 2 Shop\n\nList\nHeading 1\n\nend", heard(view.node.said))
    }

    @Test
    fun glyphsReadAsWhatTheyStandFor() {
        val view = window.editor("So \$x^2\$ holds[^1]<br>here\n\n---\n\n| a | b |\n| - | - |\n| c | d |\n\n[^1]: foot\n\nend")
        assertEquals(
            "So x^2 holds Footnote 1 , here\n\nDivider\n\na , b\n\nc , d\n\n[^1]: foot\n\nend",
            heard(view.node.said),
        )
    }

    @Test
    fun cardsReadTheirLabelAndWhatTheyShow() {
        val view = window.editor(
            "\$\$\nE = mc\n\$\$\n\n![A cat](https://example.com/c.png)\n\n![](https://example.com/d.png)\n\n" +
                "> [!NOTE]\n> Mind the **gap**\n\nend",
        )
        assertEquals(
            "Math\nE = mc\n\n\n\nImage, A cat\n\nImage\n\nNote\nMind the **gap**\n\n\nend",
            heard(view.node.said),
        )
    }

    /** The first version the library runs on, and the last before TalkBack read replaced text itself. */
    @Test
    @Config(sdk = [24, 29])
    fun olderVersionsReadAndTickToo() {
        val view = window.editor("## Shop\n\n- [ ] **oat** milk\n\nend", Utf16Range.caret(25))
        assertEquals("Heading 2 Shop\n\nNot done oat milk\n\nend", heard(view.node.said))
        assertTrue(view.performAccessibilityAction(view.node.named("Mark as done")!!.id, null))
        assertEquals("## Shop\n\n- [x] **oat** milk\n\nend", view.markdown)
        view.isEditable = false
        assertNull(view.node.named("Mark as"))
        assertFalse(view.node.isEditable)
    }

    @Test
    fun aMessageBoxReadsWhatItShows() {
        val view = window.editor("- [ ] **milk**\n\nend", options = messageOptions())
        assertEquals("- [ ] milk\n\nend", heard(view.node.said))
    }

    @Test
    fun theHintIsReadWhileTheTextIsEmpty() {
        val view = window.editor("")
        view.placeholder = "Write something"
        assertEquals("Write something", view.node.hintText.toString())
        assertNull(view.node.named("Mark as done"))
    }

    /** A service gets the node over a binder, which drops one past a megabyte. */
    @Test
    fun aLongNotesNodeFitsInATransaction() {
        val view = window.editor("# Some **bold** and [a link](https://example.com) here\n\n".repeat(2_500) + "end")
        view.restyleStale()
        val parcel = Parcel.obtain()
        TextUtils.writeToParcel(view.node.said, parcel, 0)
        assertTrue("${parcel.dataSize()} bytes", parcel.dataSize() < 700_000)
        assertTrue(heard(view.node.said).startsWith("Heading 1 Some bold and a link here\n\nHeading 1 Some"))
        parcel.recycle()
    }

    // MARK: Moving through the text

    @Test
    fun aStepOverALineReadsItAsItDraws() {
        val text = "Some **bold** words\n- [ ] milk\n- [x] bread\n\nend"
        val view = window.editor(text, Utf16Range.caret(0))
        val steps = List(3) { view.step(AccessibilityNodeInfo.MOVEMENT_GRANULARITY_LINE) }
        assertEquals(listOf("Some bold words\n", "Not done milk\n", "Done bread\n"), steps)
        assertEquals(text.indexOf("\n\nend") + 1, view.selectionStart)
        // Going back, the caret lands on the line's start, which shows its
        // marker. The line still reads as it did at rest.
        val back = List(2) { view.step(AccessibilityNodeInfo.MOVEMENT_GRANULARITY_LINE, forward = false) }
        assertEquals(listOf("Done bread\n", "Not done milk\n"), back)
        assertEquals(text, view.markdown)
    }

    @Test
    fun stepsThroughACardReadItsSource() {
        val view = window.editor("a\n\n\$\$\nE = mc\n\$\$\n\nend", Utf16Range.caret(2))
        val steps = List(5) { view.step(AccessibilityNodeInfo.MOVEMENT_GRANULARITY_LINE) }
        assertEquals(listOf("\n", "$$\n", "E = mc\n"), steps.take(3))
    }

    @Test
    fun characterAndWordStepsKeepTheTextsOffsets() {
        val view = window.editor("a **bold** b", Utf16Range.caret(0))
        assertEquals(listOf("a", " ", "*", "*", "b"), List(5) { view.step(AccessibilityNodeInfo.MOVEMENT_GRANULARITY_CHARACTER) })
        assertEquals(5, view.selectionStart)
        view.setSelection(0)
        assertEquals(listOf("a", "bold", "b"), List(3) { view.step(AccessibilityNodeInfo.MOVEMENT_GRANULARITY_WORD) })
    }

    @Test
    fun aCharacterStepCrossesAMark() {
        val view = window.editor("Ask @max now", Utf16Range.caret(0))
        view.marks = listOf(Mark("m", TextRange(4u, 8u), "person"))
        // A touch puts an end inside a mark at its nearer edge, which a
        // step from the left edge would never leave.
        val press = MotionEvent.obtain(0, 0, MotionEvent.ACTION_CANCEL, 0f, 0f, 0)
        view.dispatchTouchEvent(press)
        press.recycle()
        view.setSelection(4)
        view.step(AccessibilityNodeInfo.MOVEMENT_GRANULARITY_CHARACTER)
        assertEquals(8, view.selectionStart)
    }

    // MARK: Tasks

    @Test
    fun theCaretsTaskTicksByAnAction() {
        val view = window.editor("- [ ] **oat** milk\n- [x] bread\n\nend", Utf16Range.caret(17))
        val action = view.node.named("Mark as done")!!
        assertEquals("Mark as done: oat milk", action.label)
        assertTrue(view.performAccessibilityAction(action.id, null))
        assertEquals("- [x] **oat** milk\n- [x] bread\n\nend", view.markdown)
        assertEquals(Utf16Range.caret(17), view.selection)
        assertEquals(listOf("change"), view.events)
        assertEquals("Done", said(AccessibilityEvent.TYPE_ANNOUNCEMENT))

        val clear = view.node.named("Mark as not done")!!
        assertEquals("Mark as not done: oat milk", clear.label)
        assertTrue(view.performAccessibilityAction(clear.id, null))
        assertEquals("- [ ] **oat** milk\n- [x] bread\n\nend", view.markdown)
        assertEquals("Not done", said(AccessibilityEvent.TYPE_ANNOUNCEMENT))
        assertStyledAsAfresh(view)
    }

    @Test
    fun aTaskTicksWithoutTheKeyboard() {
        val view = window.editor("- [ ] milk\n\nend", Utf16Range.caret(8))
        view.clearFocus()
        window.settle(view)
        assertFalse(view.isFocused)
        assertTrue(view.performAccessibilityAction(view.node.named("Mark as done")!!.id, null))
        assertEquals("- [x] milk\n\nend", view.markdown)
        assertEquals("Done milk\n\nend", heard(view.node.said))
    }

    /** A step over a line leaves the caret at the start of the next, past the line the person just heard. */
    @Test
    fun afterAStepOverALineTheActionIsForTheLineRead() {
        val view = window.editor("- [ ] milk\n- [ ] bread\n\nend", Utf16Range.caret(0))
        view.step(AccessibilityNodeInfo.MOVEMENT_GRANULARITY_LINE)
        assertEquals(11, view.selectionStart)
        assertEquals("Mark as done: milk", view.node.named("Mark as done")!!.label)
        assertTrue(view.performAccessibilityAction(view.node.named("Mark as done")!!.id, null))
        assertEquals("- [x] milk\n- [ ] bread\n\nend", view.markdown)
        // The caret put there by anything else is on the line it's on.
        view.setSelection(10)
        view.step(AccessibilityNodeInfo.MOVEMENT_GRANULARITY_CHARACTER)
        assertEquals(11, view.selectionStart)
        assertEquals("Mark as done: bread", view.node.named("Mark as done")!!.label)
        view.setSelection(12)
        view.setSelection(11)
        assertEquals("Mark as done: bread", view.node.named("Mark as done")!!.label)
    }

    @Test
    fun aLineWithoutATaskOffersNone() {
        val view = window.editor("- milk\n\nend", Utf16Range.caret(3))
        assertNull(view.node.named("Mark as"))
    }

    // MARK: Links

    @Test
    fun linksOpenFromTheText() {
        val opened = ArrayList<String>()
        val view = window.editor("See [the **list**](https://example.com/a) and <https://example.com/b>\n\nend")
        view.listener = object : QuietmarkEditText.Listener {
            override fun onLinkPressed(view: QuietmarkEditText, url: String) {
                opened.add(url)
            }
        }
        val text = crossed(view.node.said) as Spanned
        val links = text.getSpans(0, text.length, ClickableSpan::class.java).sortedBy { text.getSpanStart(it) }
        assertEquals(
            listOf("the list", "https://example.com/b"),
            links.map { heard(text.subSequence(text.getSpanStart(it), text.getSpanEnd(it))) },
        )
        links.forEach { click(view, it) }
        assertEquals(listOf("https://example.com/a", "https://example.com/b"), opened)
    }

    @Test
    fun theCaretsLinkOpensByAnAction() {
        val opened = ArrayList<String>()
        val view = window.editor("See [the **list**](https://example.com/a) now", Utf16Range.caret(8))
        view.listener = object : QuietmarkEditText.Listener {
            override fun onLinkPressed(view: QuietmarkEditText, url: String) {
                opened.add(url)
            }
        }
        val action = view.node.named("Open link")!!
        assertTrue(view.performAccessibilityAction(action.id, null))
        assertEquals(listOf("https://example.com/a"), opened)
        view.setSelection(1)
        assertNull(view.node.named("Open link"))
    }

    // MARK: Read-only

    @Test
    fun aReadOnlyEditorOffersNoEdits() {
        val text = "- [ ] milk\n\n[a](https://example.com) end"
        val view = window.editor(text, Utf16Range(6, 8))
        view.isEditable = false
        val node = view.node
        assertFalse(node.isEditable)
        assertNull(node.named("Mark as"))
        val ids = node.actionList.map { it.id }
        for (action in listOf(AccessibilityAction.ACTION_SET_TEXT, AccessibilityAction.ACTION_CUT, AccessibilityAction.ACTION_PASTE)) {
            assertFalse("$action", action.id in ids)
        }
        assertTrue(AccessibilityAction.ACTION_COPY.id in ids)
        assertTrue(AccessibilityAction.ACTION_NEXT_AT_MOVEMENT_GRANULARITY.id in ids)
        assertEquals("Not done milk\n\na end", heard(node.said))

        assertFalse(view.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SET_TEXT, setText("gone")))
        assertEquals(text, view.markdown)
        assertEquals(text, view.model.document.text())
    }

    // MARK: Text a service sets

    @Test
    fun textAServiceSetsIsAnEdit() {
        val view = window.editor("# Old\n\nend")
        assertTrue(view.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SET_TEXT, setText("- [ ] **new**\n\nend")))
        window.settle(view)
        assertEquals("- [ ] **new**\n\nend", view.markdown)
        assertEquals("- [ ] **new**\n\nend", view.model.document.text())
        assertTrue("change" in view.events)
        assertEquals("Not done new\n\nend", heard(view.node.said))
        assertStyledAsAfresh(view)
        view.undo()
        assertEquals("# Old\n\nend", view.markdown)
    }

    // MARK: The app's own views

    private class Layer(context: Context) : ViewGroup(context) {
        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit
    }

    @Test
    fun aCardAnAppDrawsReadsItsViewsLabel() {
        val view = window.editor("\$\$\nE = mc\n\$\$\n\nend")
        val layer = Layer(window.activity)
        val drawing = object : View(window.activity) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) = setMeasuredDimension(200, 80)
        }
        drawing.contentDescription = "E equals m c"
        (view.parent as ViewGroup).removeView(view)
        layer.addView(view)
        window.activity.setContentView(layer)
        view.listener = object : QuietmarkEditText.Listener {
            override fun viewForBlock(view: QuietmarkEditText, block: DrawnBlock): View = drawing
        }
        view.hostLayer = layer
        window.settle(view)
        assertEquals("E equals m c\n\n\n\nend", heard(view.node.said))
        // The view itself is the layer's child, in the tree beside the editor.
        assertEquals(View.VISIBLE, drawing.visibility)
        assertTrue(drawing.isImportantForAccessibility)
        assertEquals("E equals m c", drawing.createAccessibilityNodeInfo().contentDescription)
    }

    // MARK: Cost

    @Test
    fun typingAsksNothingWhileNoServiceIsOn() {
        shadowOf(manager).setEnabled(false)
        var asked = 0
        val view = object : QuietmarkEditText(window.activity) {
            override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
                asked += 1
                super.onInitializeAccessibilityNodeInfo(info)
            }

            override fun onPopulateAccessibilityEvent(event: AccessibilityEvent) {
                asked += 1
                super.onPopulateAccessibilityEvent(event)
            }
        }
        val parent = window.editor("").parent as ViewGroup
        parent.addView(view)
        view.markdown = "- [ ] milk"
        view.requestFocus()
        view.setSelection(10)
        window.settle(view)
        view.text!!.insert(10, "s")
        view.setSelection(3)
        window.settle(view)
        assertEquals("- [ ] milks", view.markdown)
        assertEquals(0, asked)
        view.model.close()
    }

    // MARK: Helpers

    private val View.node: AccessibilityNodeInfo get() = createAccessibilityNodeInfo()

    /**
     * The text a service gets, in which the platform put stand-ins for
     * spans that can't cross. Robolectric's getText gives the one the view set.
     */
    private val AccessibilityNodeInfo.said: CharSequence
        get() = AccessibilityNodeInfo::class.java.getDeclaredField("mText").apply { isAccessible = true }.get(this) as CharSequence

    private fun AccessibilityNodeInfo.named(start: String): AccessibilityAction? =
        actionList.firstOrNull { it.label?.startsWith(start) == true }

    private fun setText(text: String) =
        Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }

    /** The last event of [type] the view sent. */
    private fun last(type: Int): AccessibilityEvent? =
        shadowOf(manager).sentAccessibilityEvents.lastOrNull { it.eventType == type }

    private fun said(type: Int): String? = last(type)?.text?.joinToString()

    /** Steps the caret as a screen reader does, and returns what it then reads. */
    private fun SpiedEditText.step(granularity: Int, forward: Boolean = true): String {
        val action = if (forward) {
            AccessibilityNodeInfo.ACTION_NEXT_AT_MOVEMENT_GRANULARITY
        } else {
            AccessibilityNodeInfo.ACTION_PREVIOUS_AT_MOVEMENT_GRANULARITY
        }
        val arguments = Bundle()
        arguments.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_MOVEMENT_GRANULARITY_INT, granularity)
        assertTrue(performAccessibilityAction(action, arguments))
        val event = last(AccessibilityEvent.TYPE_VIEW_TEXT_TRAVERSED_AT_MOVEMENT_GRANULARITY)
        assertNotNull("the step sent no event", event)
        val text = event!!.text.single()
        assertEquals(markdown, text.toString())
        val from = minOf(event.fromIndex, event.toIndex)
        val to = maxOf(event.fromIndex, event.toIndex)
        return heard(text, from, to)
    }

    /** [text] as a service gets it: over a binder, which keeps only the spans that can cross. */
    private fun crossed(text: CharSequence): CharSequence {
        val parcel = Parcel.obtain()
        TextUtils.writeToParcel(text, parcel, 0)
        parcel.setDataPosition(0)
        return TextUtils.CHAR_SEQUENCE_CREATOR.createFromParcel(parcel).also { parcel.recycle() }
    }

    /**
     * What TalkBack says for the part of [text] from [from] to [to]: a
     * speech span's words in place of the text under it, if the part holds
     * the span whole. Spaces next to each other are one, as in speech.
     */
    private fun heard(text: CharSequence, from: Int = 0, to: Int = text.length): String {
        val crossed = crossed(text)
        if (crossed !is Spanned) return crossed.substring(from, to)
        val out = StringBuilder()
        var at = from
        for (span in crossed.getSpans(from, to, TtsSpan::class.java).sortedBy { crossed.getSpanStart(it) }) {
            val start = crossed.getSpanStart(span)
            val end = crossed.getSpanEnd(span)
            if (start < from || end > to) continue
            out.append(crossed, at, start).append(span.args.getString(TtsSpan.ARG_TEXT))
            at = end
        }
        out.append(crossed, at, to)
        val said = out.toString().replace(Regex(" +"), " ").replace(Regex(" ?\n ?"), "\n")
        return if (said.isBlank()) said else said.trimStart(' ')
    }

    /**
     * Clicks a link in a node's text as the platform does for a service:
     * it finds the app's span by the id that crossed, in a node made anew.
     */
    private fun click(view: View, crossed: ClickableSpan) {
        val original = AccessibilityNodeInfo::class.java.getMethod("getOriginalText").invoke(view.node) as CharSequence
        val find = crossed.javaClass.getMethod("findClickableSpan", CharSequence::class.java)
        val span = find.invoke(crossed, original) as ClickableSpan?
        assertNotNull("the link isn't in the text any more", span)
        span!!.onClick(view)
    }

    /** The view's spans are those a fresh view gives the same text. */
    private fun assertStyledAsAfresh(view: QuietmarkEditText) {
        val fresh = window.editor(view.markdown, Utf16Range.caret(view.selectionStart))
        fun spans(of: QuietmarkEditText): List<String> {
            val text = of.text!!
            return text.getSpans(0, text.length, QuietmarkSpan::class.java)
                .map { "${it.javaClass.simpleName} ${text.getSpanStart(it)}-${text.getSpanEnd(it)}" }.sorted()
        }
        assertEquals(spans(fresh), spans(view))
    }
}
