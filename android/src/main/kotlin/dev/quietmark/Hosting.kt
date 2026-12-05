// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.view.View
import dev.quietmark.ffi.DrawnBlock

/**
 * An item drawn whole inside a line, such as a `$formula$`, from [start]
 * to [end] in the text, syntax included.
 *
 * Experimental: its shape may change in a minor version.
 */
data class InlineAtom(val kind: Kind, val start: Int, val end: Int) {
    sealed class Kind {
        data class Formula(val source: String) : Kind()

        /**
         * A `:name[label]{attributes}` the app registered in its text form,
         * counted from the text's start.
         */
        data class Directive(val directive: dev.quietmark.ffi.Directive) : Kind()
    }
}

/**
 * A block or an inline item the listener may draw with a view.
 *
 * Experimental: its shape may change in a minor version.
 */
sealed class HostedItem {
    data class Block(val block: DrawnBlock) : HostedItem()

    data class Atom(val atom: InlineAtom) : HostedItem()
}

/**
 * A view the listener gave that the editor holds, by where its item starts
 * in the text, in UTF-16 units.
 *
 * Experimental: its shape may change in a minor version.
 */
data class HostedView(val location: Int, val inline: Boolean, val view: View)

/**
 * A view for an inline item, the width the line keeps for it and the
 * height it wants, in pixels. A width of 0 is a view not yet sized.
 */
internal class HostedAtom(val view: View, val width: Float, val height: Int)
