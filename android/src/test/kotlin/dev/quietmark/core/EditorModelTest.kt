// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.noteOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The model's block list and looks as edits go in, and what a selection flips. */
class EditorModelTest {
    @Test
    fun blocksFollowEditsAsAFreshReadGivesThem() {
        // Edits that add, join and split blocks, with wide characters on
        // both sides, checked each time against the document's own list.
        val text = StringBuilder("é 😀\n\n- [ ] ü **b**\n\n> 😀 x\n\n```\ncode\n```\n\nplain [a]\n\n[a]: https://example.com")
        val inserts = listOf("x", "é", "😀\n", "\n\n", "", "**ü**", "```\n", "> ")
        EditorModel(text.toString(), noteOptions()).use { model ->
            var seed = 11
            for (round in 0 until 300) {
                seed = seed * 1_103_515_245 + 12_345
                var from = (seed ushr 8) % (text.length + 1)
                var to = minOf(from + (seed ushr 20) % 5, text.length)
                // A view never splits a surrogate pair.
                if (from in 1 until text.length && Character.isLowSurrogate(text[from])) from -= 1
                if (to in 1 until text.length && Character.isLowSurrogate(text[to])) to -= 1
                val insert = inserts[round % inserts.size]
                text.replace(from, to, insert)
                model.replace(Utf16Range(from, to), insert)
                assertEquals("round $round", text.toString(), model.document.text())
                assertEquals("round $round", text.length, model.length)
                assertEquals("round $round", model.document.blocks(), model.blocks)
                EditorModel(text.toString(), noteOptions()).use { fresh ->
                    for (index in model.blocks.indices) {
                        assertEquals("round $round block $index", fresh.look(index), model.look(index))
                    }
                }
            }
        }
    }

    @Test
    fun focusFlipsOnlyTheMarkersAtTheCaret() {
        EditorModel("**a** and **b**\n\n*c* and *d*", noteOptions()).use { model ->
            val caret = Utf16Range.caret(2)
            val flips = model.flips(null, caret)
            assertEquals(listOf(Utf16Range(0, 2), Utf16Range(3, 5)), flips.map { it.range })
            assertEquals(flips.map { it.range }, model.flips(caret, null).map { it.range })
            assertTrue(model.flips(null, Utf16Range.caret(8)).isEmpty())
        }
    }

    @Test
    fun aSecondBlockFlipsOnlyItsOwnMarkers() {
        EditorModel("**a** and **b**\n\n*c* and *d*", noteOptions()).use { model ->
            val caret = Utf16Range.caret(18)
            assertEquals(listOf(Utf16Range(17, 18), Utf16Range(19, 20)), model.flips(null, caret).map { it.range })
        }
    }
}
