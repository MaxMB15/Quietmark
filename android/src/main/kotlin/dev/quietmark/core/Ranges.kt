// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.Look
import dev.quietmark.ffi.Marker
import dev.quietmark.ffi.TextRange

/**
 * A run of text from [start] up to but not including [end], in UTF-16 code
 * units as a Java string and an Android `Editable` count them. The bindings
 * count the same way, so a [TextRange] converts without looking at the
 * text.
 */
data class Utf16Range(val start: Int, val end: Int) {
    val length: Int get() = end - start
    val isEmpty: Boolean get() = start == end

    /**
     * Whether a selection is on this range, its ends included, which is when
     * syntax shows.
     */
    fun touches(selection: Utf16Range): Boolean = selection.start <= end && selection.end >= start

    /** The smallest range holding both. */
    fun covering(other: Utf16Range): Utf16Range =
        Utf16Range(minOf(start, other.start), maxOf(end, other.end))

    fun clamped(length: Int): Utf16Range {
        val from = start.coerceIn(0, length)
        return Utf16Range(from, end.coerceIn(from, length))
    }

    fun toTextRange(): TextRange = TextRange(start.toUInt(), end.toUInt())

    companion object {
        fun caret(at: Int): Utf16Range = Utf16Range(at, at)
    }
}

/** The range in a text whose block starts [base] units in. */
fun TextRange.absolute(base: Int): Utf16Range = Utf16Range(base + from.toInt(), base + to.toInt())

val TextRange.utf16: Utf16Range get() = absolute(0)

val TextRange.length: Int get() = to.toInt() - from.toInt()

/**
 * Whether the marker shows for a selection in a block that starts [base]
 * units into the text. With no selection, as in a view that isn't being
 * edited, only markers without a reveal show.
 */
fun Marker.shows(base: Int, selection: Utf16Range?): Boolean {
    val reveal = reveal ?: return true
    selection ?: return false
    return reveal.absolute(base).touches(selection)
}

/** A look with nothing in it, for a block the document no longer has. */
val EMPTY_LOOK: Look = Look(
    spans = emptyList(),
    lines = emptyList(),
    markers = emptyList(),
    fences = emptyList(),
    code = emptyList(),
    tables = emptyList(),
    links = emptyList(),
    linkDefinitions = emptyList(),
    noteDefinitions = emptyList(),
)
