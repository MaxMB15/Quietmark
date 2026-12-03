// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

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
    /** Blocks that draw whole, with ranges in the text. */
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
         * The plan for a block that starts [base] units into the text. With
         * no selection, every marker that can hide hides.
         */
        fun of(look: Look, base: Int, selection: Utf16Range?): HidePlan {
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
                        cards.add(absolute(glyph.block, base))
                    }
                    glyph != null && range.length > 0 -> runs.add(Run(range, Mode.Glyph(glyph)))
                    else -> runs.add(Run(range, Mode.Hidden))
                }
                if (marker.fold) folds.add(range)
            }
            return HidePlan(runs, folds, cards)
        }

        private fun absolute(block: DrawnBlock, base: Int): DrawnBlock = block.copy(
            range = block.range.absolute(base).toTextRange(),
            caret = base.toUInt() + block.caret,
        )
    }
}
