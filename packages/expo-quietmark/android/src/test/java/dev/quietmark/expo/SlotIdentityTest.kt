// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * How hosted items keep their ids as the text changes, the same checks as
 * the iOS ones in `tests/ios/SlotIdentityTests.swift`.
 */
class SlotIdentityTest {
    private fun note(location: Int, text: String = "Tap this note") =
        SlotIdentity.Found(false, "note", "", text, location, 10)

    private fun formula(location: Int, source: String) =
        SlotIdentity.Found(true, "formula", "", source, location, source.length + 2)

    /**
     * The editor's views after an edit: each item's view moves with it,
     * and the items at [except] have none, as the edit changed them.
     */
    private fun held(
        identity: SlotIdentity,
        except: Set<Int> = emptySet(),
        moved: (Int) -> Int = { it },
    ): Map<SlotIdentity.Place, String> = identity.items
        .filterIndexed { index, _ -> index !in except }
        .associate { SlotIdentity.Place(moved(it.location), it.inline) to it.id }

    @Test
    fun eachNoteKeepsItsIdWhenTheMiddleOnesTextChanges() {
        // Notes that read the same; the caret is in the middle one, so the
        // editor holds no view for it, and typing changes its text.
        val identity = SlotIdentity()
        identity.update(listOf(note(0), note(20), note(40)))
        val before = identity.items.map { it.id }
        val changed = identity.update(
            listOf(note(0), note(20, "Edited Tap this note"), note(47)),
            held(identity, except = setOf(1), moved = { if (it >= 40) it + 7 else it }),
        )
        assertTrue("an edited note changes what the app sees", changed)
        assertEquals(before, identity.items.map { it.id })
    }

    @Test
    fun theNotesAroundANewOneKeepTheirIds() {
        val identity = SlotIdentity()
        identity.update(listOf(note(0), note(20), note(40)))
        val before = identity.items.map { it.id }
        identity.update(
            listOf(note(0), note(20), note(40), note(60)),
            held(identity, moved = { if (it >= 20) it + 20 else it }),
        )
        val after = identity.items.map { it.id }
        assertEquals(listOf(before[0], before[1], before[2]), listOf(after[0], after[2], after[3]))
        assertFalse("the new note gets a new id", after[1] in before)
    }

    @Test
    fun deletingTheFirstNoteKeepsTheOthersIds() {
        val identity = SlotIdentity()
        identity.update(listOf(note(0), note(20), note(40)))
        val before = identity.items.map { it.id }
        identity.update(listOf(note(0), note(20)), held(identity, except = setOf(0), moved = { it - 20 }))
        assertEquals(listOf(before[1], before[2]), identity.items.map { it.id })
    }

    @Test
    fun theSameItemsAgainChangeNothing() {
        // With no views held, as after the text is replaced, items match by
        // content in order.
        val identity = SlotIdentity()
        identity.update(listOf(note(0), formula(15, "x^2"), note(20)))
        val before = identity.items.map { it.id }
        assertFalse(identity.update(listOf(note(0), formula(15, "x^2"), note(20))))
        assertEquals(before, identity.items.map { it.id })
    }

    @Test
    fun aFormulaEditedInPlaceKeepsItsId() {
        val identity = SlotIdentity()
        identity.update(listOf(formula(5, "x^2"), formula(30, "x^2")))
        val before = identity.items.map { it.id }
        identity.update(
            listOf(formula(5, "x^23"), formula(31, "x^2")),
            held(identity, except = setOf(0), moved = { if (it >= 10) it + 1 else it }),
        )
        assertEquals(before, identity.items.map { it.id })
    }

    @Test
    fun aBlockWhoseNameChangedGetsANewId() {
        val identity = SlotIdentity()
        identity.update(listOf(note(0)))
        val before = identity.items[0].id
        identity.update(listOf(SlotIdentity.Found(false, "counter", "", "", 0, 10)), held(identity))
        assertNotEquals(before, identity.items[0].id)
    }
}
