// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.Document
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.noteOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The model's block list and looks as edits go in, what a selection flips,
 * and its marks.
 */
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

    private fun mark(id: String, from: Int, to: Int, kind: String = "file") =
        Mark(id, TextRange(from.toUInt(), to.toUInt()), kind)

    @Test
    fun aModelStartsWithItsMarks() {
        EditorModel("Ask @a.rs now", noteOptions(), listOf(mark("a", 4, 9))).use { model ->
            assertEquals(listOf(mark("a", 4, 9)), model.marks)
        }
    }

    @Test
    fun settingMarksRedrawsTheBlocksTheyComeOrGoOn() {
        val text = "one\n\n**two** x\n\nthree"
        EditorModel(text, noteOptions()).use { model ->
            // Read every look first, so a stale one would stay.
            for (index in model.blocks.indices) model.look(index)
            val dirty = model.setMarks(listOf(mark("s", 7, 9, "star")))
            assertTrue("$dirty", dirty.any { it.start <= 5 && it.end >= 14 })
            Document.withMarks(text, noteOptions(), model.marks).use { whole ->
                val markers = model.blocks.indices.flatMap { index ->
                    model.look(index).markers.map { it.absolute(model.base(index), model.blocks[index].line.toInt()) }
                }
                assertEquals(whole.look().markers, markers)
            }
        }
    }

    @Test
    fun insertingAMarkTakesTheMarksTheRangeReachesInto() {
        val text = StringBuilder("Ask @a.rs now")
        EditorModel(text.toString(), noteOptions(), listOf(mark("a", 4, 9))).use { model ->
            val range = model.widen(Utf16Range.caret(6))
            assertEquals(Utf16Range(4, 9), range)
            text.replace(range.start, range.end, "@b.rs")
            model.insertMark(range, "b", "file", "@b.rs")
            assertEquals(text.toString(), model.document.text())
            assertEquals(listOf(mark("b", 4, 9)), model.marks)
        }
    }

    @Test
    fun theMarksFollowEachEdit() {
        EditorModel("Ask @a.rs now", noteOptions(), listOf(mark("a", 4, 9))).use { model ->
            model.replace(Utf16Range.caret(0), "So ")
            assertEquals(listOf(mark("a", 7, 12)), model.marks)
            model.replace(model.widen(Utf16Range(8, 9)), "")
            assertEquals(emptyList<Mark>(), model.marks)
            model.insertMark(Utf16Range.caret(7), "b", "file", "@b")
            assertEquals(listOf(mark("b", 7, 9)), model.marks)
            model.setText("plain")
            assertEquals(emptyList<Mark>(), model.marks)
        }
    }

    @Test
    fun withoutMarksSnapAndWidenChangeNothing() {
        EditorModel("Ask @a.rs now", noteOptions()).use { model ->
            assertEquals(Utf16Range(5, 7), model.snap(Utf16Range(5, 7)))
            assertEquals(Utf16Range.caret(5), model.widen(Utf16Range.caret(5)))
        }
    }

    @Test
    fun aCaretInsideAMarkSnapsToItsNearerEdge() {
        EditorModel("Ask @main.rs now", noteOptions(), listOf(mark("a", 4, 12))).use { model ->
            assertEquals(Utf16Range.caret(4), model.snap(Utf16Range.caret(5)))
            assertEquals(Utf16Range.caret(12), model.snap(Utf16Range.caret(10)))
            assertEquals(Utf16Range.caret(2), model.snap(Utf16Range.caret(2)))
        }
    }
}
