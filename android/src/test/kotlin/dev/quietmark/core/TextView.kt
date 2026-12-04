// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.Form
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.Marker

/** The caret, and each end of a selection, in a view. */
const val CARET = '‸'

/**
 * The text as a view shows it, in plain text, as the core's own `view`
 * prints it: each hidden marker gives way to its glyph, a folded line goes,
 * and `‸` marks the selection's ends. [markers] count from the start of
 * the text.
 */
fun textView(text: String, markers: List<Marker>, selection: Utf16Range): String {
    val hidden = markers
        .filter { !it.shows(0, selection) && it.range.length > 0 }
        .map { marker ->
            val range = if (marker.fold) withLineBreak(text, marker.range.utf16) else marker.range.utf16
            range to (marker.glyph?.let(::glyphText) ?: "")
        }
        .sortedWith(compareBy<Pair<Utf16Range, String>> { it.first.start }.thenByDescending { it.first.end })

    val carets = ArrayDeque(
        if (selection.isEmpty) listOf(selection.start) else listOf(selection.start, selection.end),
    )
    val out = StringBuilder(text.length + 8)
    var at = 0
    for ((range, glyph) in hidden) {
        // A marker inside one already hidden goes with it.
        if (range.end <= at) continue
        val from = maxOf(range.start, at)
        pushText(out, text, at, from, carets)
        while (carets.firstOrNull() == from) {
            carets.removeFirst()
            out.append(CARET)
        }
        out.append(glyph)
        while (carets.firstOrNull()?.let { it < range.end } == true) {
            carets.removeFirst()
            out.append(CARET)
        }
        at = range.end
    }
    pushText(out, text, at, text.length, carets)
    repeat(carets.size) { out.append(CARET) }
    return out.toString()
}

private fun pushText(out: StringBuilder, text: String, from: Int, to: Int, carets: ArrayDeque<Int>) {
    var at = from
    while (carets.firstOrNull()?.let { it < to } == true) {
        val caret = maxOf(carets.removeFirst(), at)
        out.append(text, at, caret)
        out.append(CARET)
        at = caret
    }
    out.append(text, at, to)
}

/** A folded line's range, with the line break that goes with it. */
private fun withLineBreak(text: String, line: Utf16Range): Utf16Range = when {
    text.startsWith("\n", line.end) -> Utf16Range(line.start, line.end + 1)
    line.start > 0 && text[line.start - 1] == '\n' -> Utf16Range(line.start - 1, line.end)
    else -> line
}

private fun glyphText(glyph: Glyph): String = when (glyph) {
    is Glyph.Bullet -> "•"
    is Glyph.TaskBox -> if (glyph.checked) "☑" else "☐"
    is Glyph.Rule -> "───"
    is Glyph.CellBorder -> "│"
    is Glyph.LineBreak -> "↵"
    is Glyph.Footnote -> "⟦^${glyph.number}⟧"
    is Glyph.Formula -> "⟦formula⟧"
    is Glyph.Block -> when (val kind = glyph.block.kind) {
        is BlockKind.Math -> "⟦math⟧"
        is BlockKind.Image -> "⟦image⟧"
        is BlockKind.Callout -> "⟦${kind.kind}⟧"
        is BlockKind.Html -> "⟦html⟧"
        is BlockKind.Fence -> "⟦${kind.info}⟧"
        is BlockKind.Directive -> if (kind.directive.form == Form.LEAF) "⟦::${kind.name}⟧" else "⟦:::${kind.name}⟧"
    }
    is Glyph.Directive -> "⟦:${glyph.directive.name}⟧"
}
