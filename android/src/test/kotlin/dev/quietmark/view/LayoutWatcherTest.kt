// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.view

import android.text.DynamicLayout
import android.text.Editable
import android.text.SpanWatcher
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextPaint
import android.text.TextWatcher
import android.text.style.RelativeSizeSpan
import dev.quietmark.HiddenSpan
import dev.quietmark.LayoutWatcher
import dev.quietmark.ShiftSpan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * The watcher in front of a text layout's own passes it everything but
 * the editor's spans an edit only moves along.
 */
@RunWith(QuietmarkTestRunner::class)
@Config(sdk = [24, 29, 33, 35])
class LayoutWatcherTest {
    /** Stands in for the layout's watcher, and notes what reaches it. */
    private class Layout : TextWatcher, SpanWatcher {
        val names = HashMap<Any, String>()
        val calls = ArrayList<String>()

        private fun name(what: Any) = names[what] ?: what.javaClass.simpleName

        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
            calls.add("before $start $count $after")
        }

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) {
            calls.add("text $start $before $count")
        }

        override fun afterTextChanged(s: Editable) {
            calls.add("after")
        }

        override fun onSpanAdded(text: Spannable, what: Any, start: Int, end: Int) {
            calls.add("added ${name(what)}")
        }

        override fun onSpanRemoved(text: Spannable, what: Any, start: Int, end: Int) {
            calls.add("removed ${name(what)}")
        }

        override fun onSpanChanged(text: Spannable, what: Any, ostart: Int, oend: Int, nstart: Int, nend: Int) {
            calls.add("changed ${name(what)}")
        }

        fun take(): List<String> = calls.toList().also { calls.clear() }
    }

    private val layout = Layout()
    private val watcher = LayoutWatcher(layout)
    private val text = SpannableStringBuilder("0123456789abcdefghij")

    private fun set(name: String, span: Any, start: Int, end: Int) {
        layout.names[span] = name
        text.setSpan(span, start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }

    init {
        layout.names[watcher] = "watcher"
        // As the layout sets its own: over the whole text, ahead of the text view's.
        text.setSpan(watcher, 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE or (128 shl Spanned.SPAN_PRIORITY_SHIFT))
        set("before", ShiftSpan(1), 0, 2)
        set("around", HiddenSpan(), 4, 8)
        set("at the edit", ShiftSpan(2), 6, 7)
        set("past", ShiftSpan(3), 10, 12)
        set("theirs past", RelativeSizeSpan(2f), 10, 12)
        set("far past", HiddenSpan(), 14, 20)
        layout.take()
    }

    /** The names of the spans whose changes reached the layout. */
    private fun changed(calls: List<String>): Set<String> =
        calls.filter { it.startsWith("changed ") }.map { it.removePrefix("changed ") }.toSet()

    @Test
    fun anEditPassesOnAllButTheEditorsSpansItMovesAlong() {
        text.insert(6, "xy")
        val calls = layout.take()
        assertEquals(listOf("before 6 0 2", "text 6 0 2", "after"), calls.filter { !it.startsWith("changed") })
        assertEquals(setOf("watcher", "around", "at the edit", "theirs past"), changed(calls))
    }

    @Test
    fun aDeletionPassesOnAllButTheEditorsSpansItMovesBack() {
        text.delete(5, 6)
        val calls = changed(layout.take())
        assertTrue(calls.containsAll(listOf("watcher", "around", "theirs past")))
        assertFalse(calls.any { it in listOf("before", "past", "far past") })
    }

    /**
     * Only a change that moves both ends of one of the editor's spans by
     * what the edit added, from past where the edit ended, is held back.
     */
    @Test
    fun whatCountsAsMovedAlong() {
        fun passed(what: Any, ostart: Int, oend: Int, nstart: Int, nend: Int): Boolean {
            watcher.onSpanChanged(text, what, ostart, oend, nstart, nend)
            return layout.take().isNotEmpty()
        }
        val ours = ShiftSpan(1)
        val theirs = RelativeSizeSpan(2f)
        watcher.beforeTextChanged(text, 6, 0, 2)
        layout.take()
        assertFalse(passed(ours, 10, 12, 12, 14))
        assertFalse(passed(ours, 7, 9, 9, 11))
        assertTrue(passed(theirs, 10, 12, 12, 14))
        assertTrue(passed(ours, 4, 8, 4, 10))
        assertTrue(passed(ours, 6, 7, 8, 9))
        assertTrue(passed(ours, 10, 12, 13, 15))
        assertTrue(passed(ours, 10, 12, 12, 13))
        watcher.settled()
        assertTrue(passed(ours, 10, 12, 12, 14))
        watcher.beforeTextChanged(text, 6, 2, 2)
        layout.take()
        assertTrue(passed(ours, 10, 12, 10, 12))
    }

    @Test
    fun addedAndRemovedSpansPassOn() {
        val span = ShiftSpan(4)
        set("new", span, 16, 18)
        text.removeSpan(span)
        assertEquals(listOf("added new", "removed new"), layout.take())
    }

    /** Once an edit is over, a span moved by as much is moved, not carried along. */
    @Test
    fun aSpanMovedAfterAnEditPassesOn() {
        val past = layout.names.entries.single { it.value == "past" }.key
        text.insert(6, "xy")
        watcher.settled()
        layout.take()
        text.setSpan(past, 14, 16, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        assertEquals(listOf("changed past"), layout.take())
    }

    /** Text replaced by as much text moves nothing along. */
    @Test
    fun anEditOfTheSameLengthMovesNothing() {
        text.replace(6, 8, "xy")
        assertFalse(changed(layout.take()).any { it in listOf("past", "theirs past", "far past") })
    }

    // MARK: Standing in for the layout's own

    /** A text layout over [text], which sets its own watcher on it. */
    private fun layOut(text: CharSequence) =
        DynamicLayout(text, TextPaint(), 200, android.text.Layout.Alignment.ALIGN_NORMAL, 1f, 0f, false)

    /** The watchers of the layout's own kind on [text]. */
    private fun layoutsOwn(text: Spannable): List<Any> =
        text.getSpans(0, text.length, SpanWatcher::class.java).filter { it.javaClass.name == LayoutWatcher.LAYOUTS_OWN }

    /** Where [span] is on [text] and how it was set. */
    private fun placed(text: Spannable, span: Any) = Triple(text.getSpanStart(span), text.getSpanEnd(span), text.getSpanFlags(span))

    /**
     * Ours goes where the layout's own was, set as it was, and the layout's
     * own comes off, as does one of ours left from before.
     */
    @Test
    fun standsInForTheLayoutsOwn() {
        val text = SpannableStringBuilder("one\ntwo\nthree")
        layOut(text)
        text.setSpan(LayoutWatcher(Layout()), 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        val own = layoutsOwn(text).single()
        val where = placed(text, own)
        val watcher = LayoutWatcher.wrap(text)
        assertNotNull(watcher)
        assertSame(own, watcher!!.layout)
        assertEquals(emptyList<Any>(), layoutsOwn(text))
        assertEquals(listOf(watcher), text.getSpans(0, text.length, LayoutWatcher::class.java).toList())
        assertEquals(where, placed(text, watcher))
    }

    /** Text with no watcher of the layout's kind on it is left as it is. */
    @Test
    fun withoutTheLayoutsOwnNothingStandsIn() {
        val text = SpannableStringBuilder("one\ntwo")
        val other = Layout()
        text.setSpan(other, 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        assertNull(LayoutWatcher.wrap(text))
        assertEquals(listOf<Any>(other), text.getSpans(0, text.length, SpanWatcher::class.java).toList())
    }

    /** If ours can't be set, the layout's own goes back where it was, as it was. */
    @Test
    fun theLayoutsOwnGoesBackIfOursCantBeSet() {
        val text = object : SpannableStringBuilder("one\ntwo\nthree") {
            override fun setSpan(what: Any?, start: Int, end: Int, flags: Int) {
                if (what is LayoutWatcher) throw IllegalStateException("not this one")
                super.setSpan(what, start, end, flags)
            }
        }
        layOut(text)
        val own = layoutsOwn(text).single()
        val where = placed(text, own)
        assertNull(LayoutWatcher.wrap(text))
        assertEquals(listOf(own), layoutsOwn(text))
        assertEquals(where, placed(text, own))
        assertEquals(emptyList<Any>(), text.getSpans(0, text.length, LayoutWatcher::class.java).toList())
    }

    /** Switched off, ours stays off the text, and one left from before goes. */
    @Test
    fun switchedOffNothingStandsIn() {
        val text = SpannableStringBuilder("one\ntwo")
        layOut(text)
        val own = layoutsOwn(text).single()
        text.setSpan(LayoutWatcher(Layout()), 0, text.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        LayoutWatcher.enabled = false
        try {
            assertNull(LayoutWatcher.wrap(text))
        } finally {
            LayoutWatcher.enabled = true
        }
        assertEquals(listOf(own), layoutsOwn(text))
        assertEquals(emptyList<Any>(), text.getSpans(0, text.length, LayoutWatcher::class.java).toList())
    }

    /**
     * A new layout puts its own watcher on the text, and takes the last
     * one's off. Ours, in front of the last one's, goes then too, and
     * standing in for the new one works as before.
     */
    @Test
    fun aNewLayoutTakesOursOff() {
        val text = SpannableStringBuilder("one\ntwo\nthree")
        layOut(text)
        assertNotNull(LayoutWatcher.wrap(text))
        layOut(text)
        assertEquals(emptyList<Any>(), text.getSpans(0, text.length, LayoutWatcher::class.java).toList())
        assertEquals(1, layoutsOwn(text).size)
        val second = LayoutWatcher.wrap(text)
        assertNotNull(second)
        assertEquals(listOf(second), text.getSpans(0, text.length, LayoutWatcher::class.java).toList())
        assertEquals(emptyList<Any>(), layoutsOwn(text))
    }

    /** A copy of the text has neither ours nor the layout's own. */
    @Test
    fun aCopyLeavesOursBehind() {
        val text = SpannableStringBuilder("one\ntwo\nthree")
        layOut(text)
        val watcher = LayoutWatcher.wrap(text)
        assertNotNull(watcher)
        for (copy in listOf<Spanned>(SpannableStringBuilder(text), text.subSequence(0, 7) as Spanned)) {
            assertEquals(emptyList<Any>(), copy.getSpans(0, copy.length, LayoutWatcher::class.java).toList())
            assertEquals(emptyList<Any>(), layoutsOwn(copy as Spannable))
        }
        assertEquals(listOf(watcher), text.getSpans(0, text.length, LayoutWatcher::class.java).toList())
    }
}
