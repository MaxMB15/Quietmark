// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.text.Editable
import android.text.SpanWatcher
import android.text.Spannable
import android.text.SpannableStringBuilder
import android.text.TextWatcher

/**
 * The text the view edits, which keeps the editor's own spans from the
 * layout.
 *
 * A glyph or a font is a span the layout reflows the paragraph of when it's
 * set, taken off or moved, and an edit moves every span after it, so a
 * keystroke would lay out again each paragraph below that holds one. The
 * layout watches this text through a stand-in that passes on every change
 * to the text and every other span, and the view reflows the ranges it
 * styled itself, once.
 */
internal class EditedText(source: CharSequence) : SpannableStringBuilder(source) {
    private var standIn: LayoutWatcher? = null

    /** The watcher of the layout that shows this text, which the view reflows a styled range with. */
    val layoutWatcher: SpanWatcher? get() = standIn?.inner

    override fun setSpan(what: Any?, start: Int, end: Int, flags: Int) {
        if (what is SpanWatcher && what is TextWatcher && what.javaClass.name == CHANGE_WATCHER) {
            // A new layout takes the place of the one before, as its
            // watcher would.
            standIn?.let { super.removeSpan(it) }
            val watcher = LayoutWatcher(what)
            standIn = watcher
            super.setSpan(watcher, start, end, flags)
            return
        }
        super.setSpan(what, start, end, flags)
    }

    override fun removeSpan(what: Any?) {
        val watcher = standIn
        if (watcher != null && what === watcher.inner) {
            standIn = null
            super.removeSpan(watcher)
            return
        }
        super.removeSpan(what)
    }

    /** Passes the layout's watcher everything but the editor's spans. */
    private class LayoutWatcher(val inner: SpanWatcher) : TextWatcher, SpanWatcher {
        private val text = inner as TextWatcher

        override fun beforeTextChanged(s: CharSequence, start: Int, count: Int, after: Int) =
            text.beforeTextChanged(s, start, count, after)

        override fun onTextChanged(s: CharSequence, start: Int, before: Int, count: Int) =
            text.onTextChanged(s, start, before, count)

        override fun afterTextChanged(s: Editable) = text.afterTextChanged(s)

        override fun onSpanAdded(text: Spannable, what: Any, start: Int, end: Int) {
            if (what !is QuietmarkSpan) inner.onSpanAdded(text, what, start, end)
        }

        override fun onSpanRemoved(text: Spannable, what: Any, start: Int, end: Int) {
            if (what !is QuietmarkSpan) inner.onSpanRemoved(text, what, start, end)
        }

        override fun onSpanChanged(text: Spannable, what: Any, ostart: Int, oend: Int, nstart: Int, nend: Int) {
            if (what !is QuietmarkSpan) inner.onSpanChanged(text, what, ostart, oend, nstart, nend)
        }
    }

    /** Makes the view's text one of these. */
    object Factory : Editable.Factory() {
        override fun newEditable(source: CharSequence): Editable = EditedText(source)
    }

    private companion object {
        const val CHANGE_WATCHER = "android.text.DynamicLayout\$ChangeWatcher"
    }
}
