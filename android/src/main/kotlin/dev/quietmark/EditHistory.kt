// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import dev.quietmark.core.Utf16Range
import dev.quietmark.ffi.Mark

/**
 * The view's undo and redo. A step is what one event changed: the text it
 * replaced, piece by piece, and the selection before and after. A step that
 * took a mark or added one keeps the marks from before and after too, so
 * undo puts them back with the same id and kind. Typing on from where the
 * last step left off joins that step.
 */
internal class EditHistory {
    class Change(val at: Int, val removed: String, val inserted: String)

    class Step(val before: Utf16Range, val marksBefore: List<Mark>) {
        val changes = ArrayList<Change>(1)
        var after: Utf16Range = before

        /** The marks before and after, kept when the step took or added one rather than only moving them. */
        var marks: Pair<List<Mark>, List<Mark>>? = null

        /** Whether the next step may join this one. */
        var open = true
    }

    private val undos = ArrayList<Step>()
    private val redos = ArrayList<Step>()
    private var current: Step? = null

    val canUndo: Boolean get() = undos.isNotEmpty()
    val canRedo: Boolean get() = redos.isNotEmpty()

    /** Starts a step, unless one is under way. */
    fun begin(selection: Utf16Range, marks: List<Mark>) {
        if (current == null) current = Step(selection, marks)
    }

    fun record(at: Int, removed: String, inserted: String) {
        current?.changes?.add(Change(at, removed, inserted))
    }

    /**
     * Ends the step under way with [selection] and [marks] as the edit left
     * them. With no step under way, a selection that moved keeps the next
     * edit from joining the last step.
     */
    fun close(selection: Utf16Range, marks: List<Mark>, insertedMark: Boolean) {
        val step = current
        if (step == null) {
            undos.lastOrNull()?.let { if (it.after != selection) it.open = false }
            return
        }
        current = null
        if (step.changes.isEmpty()) return
        step.after = selection
        val moved = step.marksBefore.size == marks.size &&
            step.marksBefore.indices.all { step.marksBefore[it].id == marks[it].id && step.marksBefore[it].kind == marks[it].kind }
        if (insertedMark || !moved) step.marks = step.marksBefore to marks
        redos.clear()
        val last = undos.lastOrNull()
        if (last != null && joins(last, step)) {
            last.changes += step.changes
            last.after = step.after
            return
        }
        step.open = step.marks == null && step.changes.size == 1
        undos += step
    }

    /** Keeps the next edit from joining the last step. */
    fun seal() {
        undos.lastOrNull()?.open = false
    }

    /** The step to undo, which redo then does again. */
    fun undo(): Step? {
        val step = undos.removeLastOrNull() ?: return null
        step.open = false
        redos += step
        return step
    }

    fun redo(): Step? {
        val step = redos.removeLastOrNull() ?: return null
        undos += step
        return step
    }

    fun clear() {
        undos.clear()
        redos.clear()
        current = null
    }

    private fun joins(last: Step, next: Step): Boolean {
        if (!last.open || next.marks != null || next.changes.size != 1 || last.after != next.before) return false
        val before = last.changes.last()
        val change = next.changes[0]
        // Typing on, or taking back what was just typed, or composing it again.
        if (change.at >= before.at && change.at + change.removed.length <= before.at + before.inserted.length) return true
        // Deleting on backwards or forwards.
        return before.inserted.isEmpty() && change.inserted.isEmpty() &&
            (change.at + change.removed.length == before.at || change.at == before.at)
    }
}
