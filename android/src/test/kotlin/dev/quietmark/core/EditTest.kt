// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.Document
import dev.quietmark.ffi.Edit
import dev.quietmark.ffi.Key
import dev.quietmark.ffi.noteOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A key's edit or a task toggle, applied as a view applies it: change by
 * change to its own text, each mirrored into the model. The text, the model
 * and the core's own result have to stay the same, byte for byte.
 */
class EditTest {
    private class Mirror(start: String) {
        val text = StringBuilder(start)
        val model = EditorModel(start, noteOptions())

        fun apply(edit: Edit) {
            edit.applyBackToFront { range, insert ->
                text.replace(range.start, range.end, insert)
                model.replace(range, insert)
            }
        }

        /** Applies the edit and checks it against the core applying it to a copy of the text before. */
        fun check(edit: Edit) {
            val reference = Document(text.toString(), noteOptions())
            reference.apply(edit)
            apply(edit)
            assertEquals(reference.text(), text.toString())
            assertEquals(text.toString(), model.document.text())
            assertEquals(text.toString().toByteArray().size, model.document.text().toByteArray().size)
            assertTrue(edit.selectedRange.end <= text.length)
            reference.close()
        }

        fun key(key: Key, caret: Int): Edit? = model.document.key(Utf16Range.caret(caret).toTextRange(), key)
    }

    @Test
    fun enterContinuesAList() {
        val mirror = Mirror("- 😀 one")
        val edit = assertNotNullOf(mirror.key(Key.ENTER, mirror.text.length))
        mirror.check(edit)
        assertEquals("- 😀 one\n- ", mirror.text.toString())
        assertEquals(Utf16Range.caret(mirror.text.length), edit.selectedRange)
    }

    @Test
    fun enterOnAnEmptyItemEndsTheList() {
        val mirror = Mirror("- one\n- ")
        mirror.check(assertNotNullOf(mirror.key(Key.ENTER, mirror.text.length)))
        assertFalse(mirror.text.endsWith("- "))
    }

    @Test
    fun tabAndShiftTabRoundTrip() {
        val start = "- one\n- twé"
        val mirror = Mirror(start)
        mirror.check(assertNotNullOf(mirror.key(Key.TAB, mirror.text.length)))
        assertNotEquals(start, mirror.text.toString())
        mirror.check(assertNotNullOf(mirror.key(Key.SHIFT_TAB, mirror.text.length)))
        assertEquals(start, mirror.text.toString())
    }

    @Test
    fun backspaceAfterABulletKeepsTheTextExact() {
        val mirror = Mirror("- é\n- ")
        mirror.key(Key.BACKSPACE, mirror.text.length)?.let { mirror.check(it) }
        assertEquals(mirror.text.toString(), mirror.model.document.text())
    }

    @Test
    fun keysOutsideListsLeaveTheViewToIt() {
        val mirror = Mirror("plain 😀 text")
        assertNull(mirror.key(Key.TAB, 5))
        assertNull(mirror.key(Key.SHIFT_TAB, 5))
    }

    @Test
    fun toggleTaskTicksAndClears() {
        val mirror = Mirror("# Tasks\n\n- [ ] 😀 buy\n- [x] sell")
        mirror.check(assertNotNullOf(mirror.model.document.toggleTask(12u)))
        assertEquals("# Tasks\n\n- [x] 😀 buy\n- [x] sell", mirror.text.toString())
        mirror.check(assertNotNullOf(mirror.model.document.toggleTask((mirror.text.length - 1).toUInt())))
        assertEquals("# Tasks\n\n- [x] 😀 buy\n- [ ] sell", mirror.text.toString())
        assertNull(mirror.model.document.toggleTask(2u))
    }

    @Test
    fun editApplyMatchesTheMirror() {
        val mirror = Mirror("1. one\n2. two")
        val edit = assertNotNullOf(mirror.key(Key.ENTER, 6))
        val copy = StringBuilder(mirror.text)
        edit.applyTo(copy)
        mirror.check(edit)
        assertEquals(mirror.text.toString(), copy.toString())
    }

    private fun <T : Any> assertNotNullOf(value: T?): T {
        assertNotNull(value)
        return value!!
    }
}
