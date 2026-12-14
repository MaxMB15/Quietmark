// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

import dev.quietmark.QuietmarkEditText
import dev.quietmark.ffi.Mark

/**
 * The text and marks an app controls, with the number of the latest change
 * it had heard of. A part left null is the editor's own.
 */
data class AppValue(val text: String?, val marks: List<Mark>?, val eventCount: Int)

/**
 * Keeps the editor's text and marks and the app's in step. It applies what
 * the app gives, and tells the app of each change, numbered, then of the
 * selection. A value older than the latest change is dropped: the app
 * hadn't heard of the typing since, and setting it would undo it.
 *
 * It knows nothing of Expo, so tests drive it with an editor alone.
 */
class TextSync(
    private val editor: QuietmarkEditText,
    private val onChange: (Map<String, Any>) -> Unit,
    private val onSelection: (Map<String, Any>) -> Unit,
) {
    /** How many changes it has told of. */
    var eventCount = 0
        private set
    private var started = false
    private var sentSelection: Pair<Int, Int>? = null

    /**
     * Applies a batch of props. The first sets the starting text and marks:
     * what [value] holds, and the defaults for what it leaves to the
     * editor. A later one sets what [value] holds that differs from the
     * editor's, and is null when the batch didn't change it. A new text
     * tells of the selection if it moved. New marks alone tell nothing.
     */
    fun apply(value: AppValue?, defaultText: String?, defaultMarks: List<Mark>) {
        if (!started) {
            started = true
            val text = value?.text ?: defaultText.orEmpty()
            val marks = inTextOrder(value?.marks ?: defaultMarks)
            if (text != editor.markdown || marks != editor.marks) {
                editor.setMarkdown(text, marks)
                if (value?.text != null) sendSelectionIfMoved()
            }
            return
        }
        if (value == null || value.eventCount < eventCount) return
        val marks = value.marks?.let(::inTextOrder)
        if (value.text != null && value.text != editor.markdown) {
            editor.setMarkdown(value.text, marks.orEmpty())
            sendSelectionIfMoved()
        } else if (marks != null && marks != editor.marks) {
            editor.marks = marks
        }
    }

    /** Replaces the text, as the app asked, and tells it the text changed. */
    fun setText(text: String) {
        started = true
        editor.markdown = text
        sendChange()
        sendSelectionIfMoved()
    }

    /** Inserts at the selection as typing would, so it undoes. */
    fun insertText(text: String) {
        val before = eventCount
        editor.insertMarkdown(text)
        // The editor may already have told of the change.
        if (eventCount == before) sendChange()
        sendSelectionIfMoved()
    }

    /**
     * Puts [text] in place of the selection as one mark, as one undo step.
     * The editor tells of the change, then of the selection.
     */
    fun insertMark(id: String, kind: String, text: String) = editor.insertMark(id, kind, text)

    /** Replaces the marks, keeping the text and undo, and tells nothing. */
    fun setMarks(marks: List<Mark>) {
        editor.marks = inTextOrder(marks)
    }

    fun setSelection(start: Int, end: Int) {
        val length = editor.length()
        val from = minOf(start, end).coerceIn(0, length)
        val to = maxOf(start, end).coerceIn(0, length)
        editor.setSelection(from, to)
        sendSelectionIfMoved()
    }

    /** The editor's text changed. */
    fun textChanged() {
        sendChange()
        sendSelectionIfMoved()
    }

    fun selectionChanged() = sendSelectionIfMoved()

    private fun sendChange() {
        eventCount += 1
        onChange(mapOf("text" to editor.markdown, "marks" to editor.marks.map(::payload), "eventCount" to eventCount))
    }

    private fun sendSelectionIfMoved() {
        val start = minOf(editor.selectionStart, editor.selectionEnd)
        val end = maxOf(editor.selectionStart, editor.selectionEnd)
        if (start < 0) return
        val range = start to end
        if (range == sentSelection) return
        sentSelection = range
        onSelection(mapOf("start" to start, "end" to end))
    }

    companion object {
        fun payload(mark: Mark): Map<String, Any> = mapOf(
            "id" to mark.id,
            "kind" to mark.kind,
            "range" to mapOf("from" to mark.range.from.toInt(), "to" to mark.range.to.toInt()),
        )

        /**
         * The editor keeps marks in text order, so the app's read in that
         * order compare equal to the same marks the editor holds.
         */
        fun inTextOrder(marks: List<Mark>): List<Mark> = marks.sortedWith(compareBy({ it.range.from }, { it.range.to }))
    }
}
