// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.Document
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.noteOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HidePlanTest {
    private fun plans(text: String, selection: Utf16Range?): List<HidePlan> {
        EditorModel(text, noteOptions()).use { model -> return plans(model, selection) }
    }

    private fun plans(model: EditorModel, selection: Utf16Range?): List<HidePlan> =
        model.blocks.indices.map { HidePlan.of(model.look(it), model.base(it), selection, model.blocks[it].line.toInt()) }

    private fun runs(plans: List<HidePlan>, text: String): List<Pair<String, HidePlan.Mode>> =
        plans.flatMap { it.runs }.map { text.substring(it.range.start, it.range.end) to it.mode }

    private fun caret(at: Int) = Utf16Range.caret(at)

    @Test
    fun syntaxHidesOffTheSelectionAndShowsOnIt() {
        val text = "a **bold** word"
        assertEquals(listOf(HidePlan.Mode.Hidden, HidePlan.Mode.Hidden), runs(plans(text, caret(0)), text).map { it.second })
        assertEquals(listOf(HidePlan.Mode.Syntax, HidePlan.Mode.Syntax), runs(plans(text, caret(5)), text).map { it.second })
        // An end of the reveal counts as on it.
        assertEquals(listOf(HidePlan.Mode.Syntax, HidePlan.Mode.Syntax), runs(plans(text, caret(10)), text).map { it.second })
    }

    @Test
    fun aViewNotBeingEditedHidesEverything() {
        val text = "a **bold** word"
        assertEquals(listOf(HidePlan.Mode.Hidden, HidePlan.Mode.Hidden), runs(plans(text, null), text).map { it.second })
    }

    @Test
    fun aBulletKeepsItsGlyphsSpace() {
        val text = "intro\n\n- item"
        val bullet = HidePlan.Mode.Glyph(Glyph.Bullet)
        assertEquals(bullet, runs(plans(text, caret(0)), text).first { it.first == "-" }.second)
        // It shows with the caret on it, not on the item's words.
        assertEquals(bullet, runs(plans(text, caret(11)), text).first { it.first == "-" }.second)
        assertEquals(HidePlan.Mode.Syntax, runs(plans(text, caret(7)), text).first { it.first == "-" }.second)
    }

    @Test
    fun aTaskDrawsItsBox() {
        val text = "intro\n\n- [x] done"
        val modes = runs(plans(text, caret(0)), text).map { it.second }
        assertTrue("$modes", HidePlan.Mode.Glyph(Glyph.TaskBox(true)) in modes)
    }

    @Test
    fun aFenceLineFoldsWhileHidden() {
        val text = "intro\n\n```\ncode\n```"
        val folds = plans(text, caret(0)).flatMap { it.folds }.map { text.substring(it.start, it.end) }
        assertEquals(listOf("```", "```"), folds)
        assertTrue(plans(text, caret(13)).flatMap { it.folds }.isEmpty())
    }

    @Test
    fun aFormulaBlockDrawsAsACard() {
        val text = "intro\n\n$$\nx^2\n$$"
        val cards = plans(text, caret(0)).flatMap { it.cards }
        assertEquals(1, cards.size)
        assertEquals(BlockKind.Math, cards[0].kind)
        assertEquals(7, cards[0].range.from.toInt())
        assertEquals(text.length, cards[0].range.to.toInt())
        // Being edited, it reads as its source: no card and no muted runs.
        val on = plans(text, caret(11))
        assertTrue(on.flatMap { it.cards }.isEmpty())
        assertFalse(runs(on, text).any { it.second == HidePlan.Mode.Syntax && it.first.contains("x^2") })
    }

    @Test
    fun cardsCountFromTheTextsStart() {
        // Each block's look counts from the block's start; a card's offsets
        // and lines come out as the whole text read at once gives them.
        val text = "😀 intro\n\n- a\n- b\n\n$$\nx^2\n$$\n\n```mermaid\ngraph\n```"
        EditorModel(text, noteOptions()).use { model ->
            val cards = plans(model, null).flatMap { it.cards }
            assertEquals(2, cards.size)
            assertEquals(model.document.look().markers.mapNotNull { (it.glyph as? Glyph.Block)?.block }, cards)
            assertEquals(listOf(5u, 9u), cards.map { it.firstLine })
        }
    }

    @Test
    fun aCardTypedAboveIsFoundWhereAFreshReadPutsIt() {
        // A view restyles only the blocks an edit touches, so a card keeps
        // the block it was styled with while text typed above moves it. A
        // press asks the model for the block on the card's line instead.
        val text = StringBuilder("intro\n\n$$\nx^2\n$$\n\nafter")
        EditorModel(text.toString(), noteOptions()).use { model ->
            val styled = plans(model, null).flatMap { it.cards }.first()
            for ((at, insert) in listOf(0 to "more ", 0 to "new\n\n", 3 to "é😀")) {
                text.insert(at, insert)
                val dirty = model.replace(Utf16Range.caret(at), insert)
                val fresh = Document(text.toString(), noteOptions()).use { document ->
                    document.look().markers.firstNotNullOf { (it.glyph as? Glyph.Block)?.block }
                }
                val start = fresh.range.from.toInt()
                assertFalse(insert, dirty.any { it.start < fresh.range.to.toInt() && it.end > start })
                assertNotEquals(insert, styled.range, fresh.range)
                assertEquals(insert, fresh, model.drawnBlockStartingAt(start))
                assertNull(insert, model.drawnBlockStartingAt(start + 1))
                // The card's line tells how far the stored block moved.
                val moved = styled.moved(start - styled.range.from.toInt())
                assertEquals(insert, fresh.range, moved.range)
                assertEquals(insert, fresh.caret, moved.caret)
            }
        }
    }

    @Test
    fun flipsNameOnlyTheMarkersThatChange() {
        val text = "a **bold** and *it*"
        EditorModel(text, noteOptions()).use { model ->
            assertTrue(model.flips(caret(0), caret(1)).isEmpty())
            val into = model.flips(caret(0), caret(5))
            assertEquals(listOf("**", "**"), into.map { text.substring(it.range.start, it.range.end) })
            assertTrue(model.flips(caret(5), caret(6)).isEmpty())
            assertEquals(4, model.flips(caret(5), caret(17)).size)
        }
    }

    @Test
    fun offsetsCountUtf16Units() {
        // An emoji is two units in Kotlin and four bytes in the core.
        val text = "😀 **b**"
        val hidden = runs(plans(text, caret(0)), text)
        assertEquals(listOf("**" to HidePlan.Mode.Hidden, "**" to HidePlan.Mode.Hidden), hidden)
        EditorModel(text, noteOptions()).use { assertEquals(text.length, it.length) }
    }
}
