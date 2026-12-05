// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.Directive
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.Look

/**
 * What a block's markers do for one selection: which syntax shows, which
 * hides and takes no space, which leaves exactly a glyph's space, which
 * lines fold away and which blocks draw whole.
 *
 * It's plain data, so the rules are tested apart from any view, and a view
 * only turns each run into spans.
 */
class HidePlan private constructor(
    val runs: List<Run>,
    /** Ranges whose lines fold away with their line breaks. */
    val folds: List<Utf16Range>,
    /** Blocks that draw whole, with ranges and lines in the text. */
    val cards: List<DrawnBlock>,
) {
    sealed class Mode {
        /** Syntax that shows, drawn muted. */
        object Syntax : Mode() {
            override fun toString() = "Syntax"
        }

        /** Syntax that takes no space. */
        object Hidden : Mode() {
            override fun toString() = "Hidden"
        }

        /**
         * Syntax that takes exactly the glyph's space. The range's last
         * character keeps the space; the ones before it take none.
         */
        data class Glyph(val glyph: dev.quietmark.ffi.Glyph) : Mode()
    }

    data class Run(val range: Utf16Range, val mode: Mode)

    companion object {
        /**
         * The plan for a block that starts [base] units into the text, on
         * its line [line]. With no selection, every marker that can hide
         * hides.
         */
        fun of(look: Look, base: Int, selection: Utf16Range?, line: Int = 0): HidePlan {
            val runs = ArrayList<Run>()
            val folds = ArrayList<Utf16Range>()
            val cards = ArrayList<DrawnBlock>()
            // Markers come outer first, and an outer marker that hides takes
            // the ones inside it along, so they're skipped.
            var hiddenUntil = -1
            for (marker in look.markers) {
                val range = marker.range.absolute(base)
                if (range.start < hiddenUntil && range.end <= hiddenUntil) continue
                val glyph = marker.glyph
                if (marker.shows(base, selection)) {
                    // A block or a formula being edited reads as its source,
                    // not as muted syntax.
                    if (glyph is Glyph.Block || glyph is Glyph.Formula) continue
                    runs.add(Run(range, Mode.Syntax))
                    continue
                }
                hiddenUntil = maxOf(hiddenUntil, range.end)
                when {
                    glyph is Glyph.Block -> {
                        runs.add(Run(range, Mode.Hidden))
                        cards.add(glyph.block.absolute(base, line))
                    }
                    glyph != null && range.length > 0 -> runs.add(Run(range, Mode.Glyph(glyph)))
                    else -> runs.add(Run(range, Mode.Hidden))
                }
                if (marker.fold) folds.add(range)
            }
            return HidePlan(runs, folds, cards)
        }
    }
}

/**
 * The block from a block's look, which counts from the block's start,
 * counted from the text's: the block starts [base] units in, on line
 * [line].
 */
fun DrawnBlock.absolute(base: Int, line: Int): DrawnBlock = moved(base).copy(
    firstLine = firstLine + line.toUInt(),
    lastLine = lastLine + line.toUInt(),
)

/**
 * The block [delta] units further on, as text typed above it moves it. Its
 * line numbers stay as they were.
 */
fun DrawnBlock.moved(delta: Int): DrawnBlock = if (delta == 0) this else copy(
    kind = (kind as? BlockKind.Directive)?.let { it.copy(directive = it.directive.moved(delta)) } ?: kind,
    range = range.absolute(delta).toTextRange(),
    caret = (caret.toInt() + delta).toUInt(),
)

/** The directive [delta] units further on, its label and body with it. */
fun Directive.moved(delta: Int): Directive = if (delta == 0) this else copy(
    range = range.absolute(delta).toTextRange(),
    label = label?.let { it.copy(range = it.range.absolute(delta).toTextRange()) },
    body = body?.absolute(delta)?.toTextRange(),
    caret = (caret.toInt() + delta).toUInt(),
)

/** The directive moved so that it starts at [location]. */
fun Directive.at(location: Int): Directive = moved(location - range.from.toInt())
