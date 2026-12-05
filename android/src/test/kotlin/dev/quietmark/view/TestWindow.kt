// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.view

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.widget.LinearLayout
import android.widget.ScrollView
import dev.quietmark.QuietmarkEditText
import dev.quietmark.core.Utf16Range
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.noteOptions
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf

/** A view that notes what its listener hears, in order. */
internal class SpiedEditText(context: Context) : QuietmarkEditText(context) {
    val events = ArrayList<String>()

    init {
        listener = object : Listener {
            override fun onMarkdownChanged(view: QuietmarkEditText) {
                events.add("change")
            }

            override fun onSelectionChanged(view: QuietmarkEditText) {
                events.add("selection")
            }
        }
    }

    /** The selection, its ends in order. */
    val selection: Utf16Range get() = Utf16Range(minOf(selectionStart, selectionEnd), maxOf(selectionStart, selectionEnd))

    /** The keyboard's connection, as a focused editor gives it. */
    val connection: InputConnection by lazy { onCreateInputConnection(EditorInfo())!! }
}

/** An activity's window, a phone's width, to put editors in. */
internal class TestWindow {
    val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val container = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        // Focus a view gives up lands here, not on the next editor.
        isFocusable = true
        isFocusableInTouchMode = true
    }
    private val views = ArrayList<QuietmarkEditText>()

    init {
        activity.setContentView(ScrollView(activity).apply { addView(container) })
    }

    /**
     * A focused editor with [text], read on the main thread, the keyboard
     * connected, and [selection], or the caret at the end, with nothing
     * yet heard.
     */
    fun editor(text: String, selection: Utf16Range? = null, options: Options = noteOptions()): SpiedEditText {
        val threshold = QuietmarkEditText.backgroundReadThreshold
        QuietmarkEditText.backgroundReadThreshold = Int.MAX_VALUE
        try {
            val view = SpiedEditText(activity)
            views.add(view)
            container.addView(view, ViewGroup.LayoutParams(WIDTH, ViewGroup.LayoutParams.WRAP_CONTENT))
            view.options = options
            view.markdown = text
            check(view.requestFocus()) { "the editor took no focus" }
            view.connection
            val at = selection ?: Utf16Range.caret(text.length)
            view.setSelection(at.start, at.end)
            settle(view)
            view.events.clear()
            return view
        } finally {
            QuietmarkEditText.backgroundReadThreshold = threshold
        }
    }

    /** Runs what waits on the main thread, and lays the view out. */
    fun settle(view: View) {
        idle()
        view.measure(
            View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
        )
        view.layout(0, 0, WIDTH, view.measuredHeight)
        idle()
    }

    fun idle() = shadowOf(Looper.getMainLooper()).idle()

    fun close() {
        views.forEach { it.model.close() }
    }

    companion object {
        const val WIDTH = 720
    }
}
