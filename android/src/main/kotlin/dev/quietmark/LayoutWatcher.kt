// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.text.Editable
import android.text.SpanWatcher
import android.text.Spannable
import android.text.TextWatcher

/**
 * Stands on the text in place of a text layout's own watcher, [layout],
 * and passes it every call but one kind: an edit moving one of the
 * editor's spans along with the text after it.
 *
 * The layout lays a span's lines out again when the span changes, where
 * it was and where it is. After an edit, the text reports each span past
 * it as changed, since each moves with its text, so a letter typed near
 * the top of a long note would lay out the rest of the note twice. Those
 * lines hold the same text and spans as before, and the layout keeps them
 * as they were, moved along; the lines the edit touched lay out again as
 * the text changes.
 *
 * Only the editor's own spans are held back, and only while an edit is
 * reported. The view sets new ones and removes them but never moves one,
 * so a change to one then that moves both its ends by what the edit
 * added, from past where the edit ended, is the edit moving it.
 *
 * Like the layout's own, it stays with the text it was put on, not with a
 * copy, as a watcher does, and goes when a new layout puts its own on the
 * text, as that takes the last layout's own off.
 */
internal class LayoutWatcher(val layout: SpanWatcher, private val edits: TextWatcher) : TextWatcher, SpanWatcher {
    constructor(layout: Any) : this(layout as SpanWatcher, layout as TextWatcher)

    /** Where the edit being reported ended before it, or -1 between edits. */
    private var editEnd = -1

    /** How much the edit being reported moved the text after it. */
    private var moved = 0

    override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) {
        editEnd = start + count
        moved = after - count
        edits.beforeTextChanged(s, start, count, after)
    }

    override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) =
        edits.onTextChanged(s, start, before, count)

    override fun afterTextChanged(s: Editable) = edits.afterTextChanged(s)

    override fun onSpanAdded(text: Spannable, what: Any, start: Int, end: Int) {
        layout.onSpanAdded(text, what, start, end)
        if (what.javaClass.name == LAYOUTS_OWN) text.removeSpan(this)
    }

    override fun onSpanRemoved(text: Spannable, what: Any, start: Int, end: Int) =
        layout.onSpanRemoved(text, what, start, end)

    override fun onSpanChanged(text: Spannable, what: Any, ostart: Int, oend: Int, nstart: Int, nend: Int) {
        val movedAlong = what is QuietmarkSpan && editEnd >= 0 && moved != 0 && ostart > editEnd &&
            nstart - ostart == moved && nend - oend == moved
        if (!movedAlong) layout.onSpanChanged(text, what, ostart, oend, nstart, nend)
    }

    /** The edit's report is over, and a span that changes now moved. */
    fun settled() {
        editEnd = -1
    }

    companion object {
        /** The class of a text layout's own watcher. */
        const val LAYOUTS_OWN = "android.text.DynamicLayout\$ChangeWatcher"

        /** Off, [wrap] leaves the layout's own watcher as it is. */
        internal var enabled = true

        /**
         * Puts a watcher on [text] in place of its layout's own, where and as
         * that one was set, and returns it. One put there for an earlier
         * layout goes. Without the layout's own, or if this one can't be
         * set, the text keeps the layout's own and this returns null.
         */
        fun wrap(text: Spannable): LayoutWatcher? {
            for (old in text.getSpans(0, text.length, LayoutWatcher::class.java)) text.removeSpan(old)
            if (!enabled) return null
            val own = text.getSpans(0, text.length, SpanWatcher::class.java)
                .firstOrNull { it.javaClass.name == LAYOUTS_OWN && it is TextWatcher } ?: return null
            val start = text.getSpanStart(own)
            val end = text.getSpanEnd(own)
            val flags = text.getSpanFlags(own)
            val watcher = LayoutWatcher(own)
            try {
                text.setSpan(watcher, start, end, flags)
                text.removeSpan(own)
            } catch (e: RuntimeException) {
                text.removeSpan(watcher)
                if (text.getSpanStart(own) < 0) text.setSpan(own, start, end, flags)
                return null
            }
            return watcher
        }
    }
}
