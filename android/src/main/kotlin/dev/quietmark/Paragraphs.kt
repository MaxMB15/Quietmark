// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import dev.quietmark.core.Utf16Range

/**
 * Paragraphs as Android lays text out: runs of text that end with a line
 * break, which they include, or at the text's end.
 */
internal object Paragraphs {
    /** Where the paragraph holding [index] starts. */
    fun start(text: CharSequence, index: Int): Int {
        var start = index.coerceIn(0, text.length)
        while (start > 0 && text[start - 1] != '\n') start--
        return start
    }

    /** Where the paragraph holding [index] ends, past its line break. */
    fun end(text: CharSequence, index: Int): Int {
        var end = index.coerceIn(0, text.length)
        while (end < text.length && text[end] != '\n') end++
        return if (end < text.length) end + 1 else end
    }

    /** The paragraph holding [index]; past a final line break, an empty one. */
    fun at(text: CharSequence, index: Int): Utf16Range = Utf16Range(start(text, index), end(text, index))

    /**
     * The whole paragraphs a range is in. An empty range is in the
     * paragraph it sits in.
     */
    fun covering(text: CharSequence, range: Utf16Range): Utf16Range {
        val clamped = range.clamped(text.length)
        val last = if (clamped.isEmpty) clamped.start else clamped.end - 1
        return Utf16Range(start(text, clamped.start), maxOf(end(text, last), clamped.end))
    }

    /** A paragraph without its line break. */
    fun content(text: CharSequence, paragraph: Utf16Range): Utf16Range {
        var end = paragraph.end
        while (end > paragraph.start && (text[end - 1] == '\n' || text[end - 1] == '\r')) end--
        return Utf16Range(paragraph.start, end)
    }
}

/** The part two ranges share; empty, at the later start, when they don't meet. */
internal fun Utf16Range.clip(other: Utf16Range): Utf16Range {
    val start = maxOf(start, other.start)
    return Utf16Range(start, maxOf(start, minOf(end, other.end)))
}

/** Whether [index] is one of the range's characters. */
internal operator fun Utf16Range.contains(index: Int): Boolean = index >= start && index < end
