// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.text.Spannable
import android.text.Spanned
import java.util.IdentityHashMap

/**
 * Text and spans the view hands to `setText` in one go.
 *
 * `SpannableString` looks a span up by walking every span, so styling a
 * long note in one takes time that grows with the square of its spans. This
 * keeps an index, and the editable copied from it takes each span in
 * constant time. It's a [Spannable] so `TextView` copies it once, not
 * twice.
 */
internal class StyledText(private val text: String) : Spannable {
    private var spans = arrayOfNulls<Any>(64)
    private var starts = IntArray(64)
    private var ends = IntArray(64)
    private var flags = IntArray(64)
    private var count = 0
    private val index = IdentityHashMap<Any, Int>()

    override val length: Int get() = text.length

    override fun get(index: Int): Char = text[index]

    override fun subSequence(startIndex: Int, endIndex: Int): CharSequence = text.subSequence(startIndex, endIndex)

    override fun toString(): String = text

    override fun setSpan(what: Any, start: Int, end: Int, flags: Int) {
        require(start in 0..end && end <= text.length) { "span $start..$end outside 0..${text.length}" }
        val at = index[what]
        if (at != null) {
            starts[at] = start
            ends[at] = end
            this.flags[at] = flags
            return
        }
        if (count == spans.size) {
            val size = count * 2
            spans = spans.copyOf(size)
            starts = starts.copyOf(size)
            ends = ends.copyOf(size)
            this.flags = this.flags.copyOf(size)
        }
        spans[count] = what
        starts[count] = start
        ends[count] = end
        this.flags[count] = flags
        index[what] = count
        count++
    }

    override fun removeSpan(what: Any) {
        val at = index.remove(what) ?: return
        val last = count - 1
        if (at != last) {
            val moved = spans[last]!!
            spans[at] = moved
            starts[at] = starts[last]
            ends[at] = ends[last]
            flags[at] = flags[last]
            index[moved] = at
        }
        spans[last] = null
        count--
    }

    override fun <T : Any?> getSpans(start: Int, end: Int, type: Class<T>?): Array<T> {
        val kind = type ?: Any::class.java
        val found = ArrayList<Any>()
        for (i in 0 until count) {
            val span = spans[i]!!
            if (!kind.isInstance(span)) continue
            val spanStart = starts[i]
            val spanEnd = ends[i]
            if (spanStart > end || spanEnd < start) continue
            // As the platform's own spanned text: a span that only touches
            // a non-empty range at one end isn't in it.
            if (spanStart != spanEnd && start != end && (spanStart == end || spanEnd == start)) continue
            found.add(span)
        }
        @Suppress("UNCHECKED_CAST")
        val array = java.lang.reflect.Array.newInstance(kind, found.size) as Array<T>
        for (i in found.indices) {
            @Suppress("UNCHECKED_CAST")
            array[i] = found[i] as T
        }
        return array
    }

    override fun getSpanStart(tag: Any?): Int = tag?.let(index::get)?.let { starts[it] } ?: -1

    override fun getSpanEnd(tag: Any?): Int = tag?.let(index::get)?.let { ends[it] } ?: -1

    override fun getSpanFlags(tag: Any?): Int = tag?.let(index::get)?.let { flags[it] } ?: 0

    override fun nextSpanTransition(start: Int, limit: Int, type: Class<*>?): Int {
        val kind = type ?: Any::class.java
        var next = limit
        for (i in 0 until count) {
            if (!kind.isInstance(spans[i])) continue
            val spanStart = starts[i]
            val spanEnd = ends[i]
            if (spanStart in (start + 1) until next) next = spanStart
            if (spanEnd in (start + 1) until next) next = spanEnd
        }
        return next
    }

    companion object {
        const val FLAGS = Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
    }
}
