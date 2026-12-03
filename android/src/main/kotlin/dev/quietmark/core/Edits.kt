// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.Edit

/**
 * Applies the changes back to front, so each one's range, counted in the
 * text before the edit, still points at the same text. [replace] gets each
 * change's range and its text.
 */
inline fun Edit.applyBackToFront(replace: (Utf16Range, String) -> Unit) {
    for (change in changes.asReversed()) {
        replace(change.range.utf16, change.insert)
    }
}

/** Applies the edit to a builder, as a view applies it to its text. */
fun Edit.applyTo(text: StringBuilder) {
    applyBackToFront { range, insert -> text.replace(range.start, range.end, insert) }
}

/** Where the selection goes once the edit is applied. */
val Edit.selectedRange: Utf16Range get() = selection.utf16
