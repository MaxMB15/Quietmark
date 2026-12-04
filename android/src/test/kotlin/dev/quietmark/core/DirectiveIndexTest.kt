// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.DirectiveRule
import dev.quietmark.ffi.Form
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.noteOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The directives a text holds, found from the core's data and followed through edits. */
class DirectiveIndexTest {
    private val options: Options = noteOptions().copy(
        directives = listOf(
            DirectiveRule("card", listOf(Form.CONTAINER)),
            DirectiveRule("video", listOf(Form.LEAF)),
            DirectiveRule("abbr", listOf(Form.TEXT)),
        ),
    )

    private fun index(model: EditorModel, text: String) = DirectiveIndex().also { it.read(model, text) }

    /** What the app reads of each entry, and where it is. */
    private fun read(index: DirectiveIndex) =
        index.entries.map { listOf(it.location, it.directive, it.source, it.content) }

    @Test
    fun findsEachFormFromTheCoresData() {
        val text = "😀 :abbr[HT]{k=v} and :note[x]\n\n::video[Intro]{src=a.mp4}\n\n:::card{n=1}\nbody\n:::\n\n:::other\nx\n:::"
        EditorModel(text, options).use { model ->
            val index = index(model, text)
            val entries = index.entries
            assertEquals(listOf("abbr", "video", "card"), entries.map { it.name })
            assertEquals(listOf(Form.TEXT, Form.LEAF, Form.CONTAINER), entries.map { it.form })
            val abbr = entries[0]
            assertEquals(3, abbr.location)
            // Its own offsets count from its first character.
            assertEquals(TextRange(0u, 14u), abbr.directive.range)
            assertEquals(TextRange(6u, 8u), abbr.directive.label?.range)
            assertEquals(":abbr[HT]{k=v}", abbr.source)
            assertNull(abbr.content)
            assertEquals(TextRange(3u, 17u), abbr.absolute.range)
            val video = entries[1]
            assertEquals(text.indexOf("::video"), video.location)
            assertEquals("Intro", video.directive.label?.text)
            val card = entries[2]
            assertEquals(text.indexOf(":::card"), card.location)
            assertEquals(":::card{n=1}\nbody\n:::", card.source)
            assertEquals("body", card.content)
            assertEquals(listOf("n" to "1"), card.directive.attributes.pairs.map { it.key to it.value })
            assertEquals(card, index.at(card.location, Form.CONTAINER))
            assertNull(index.at(card.location, Form.LEAF))
        }
    }

    @Test
    fun aNameOrFormNotRegisteredStaysOut() {
        val text = ":::abbr\nx\n:::\n\n::card[x]\n\n:video[y] :other[z]"
        EditorModel(text, options).use { model ->
            assertTrue(index(model, text).entries.isEmpty())
        }
    }

    @Test
    fun followingEditsMatchesAFreshRead() {
        // Edits that make, break, move and join directives, checked each
        // time against a read of the whole text.
        val text = StringBuilder(
            "é :abbr[a] 😀\n\n::video[v]{x=1}\n\n:::card\nbody :abbr[b]\n:::\n\n- :abbr[c]\n\n```\n:abbr[d]\n```\n\ntail",
        )
        val inserts = listOf(":abbr[x]", "\n\n", "x", "", ":::card\n", ":::\n", "::video[y]\n", "```\n", "😀", "]")
        EditorModel(text.toString(), options).use { model ->
            val index = index(model, text.toString())
            var seed = 7
            for (round in 0 until 400) {
                seed = seed * 1_103_515_245 + 12_345
                var from = (seed ushr 8) % (text.length + 1)
                var to = minOf(from + (seed ushr 20) % 6, text.length)
                if (from in 1 until text.length && Character.isLowSurrogate(text[from])) from -= 1
                if (to in 1 until text.length && Character.isLowSurrogate(text[to])) to -= 1
                val insert = inserts[round % inserts.size]
                text.replace(from, to, insert)
                model.replace(Utf16Range(from, to), insert)
                index.follow(model, text)
                EditorModel(text.toString(), options).use { fresh ->
                    assertEquals("round $round: $text", read(index(fresh, text.toString())), read(index))
                }
            }
        }
    }

    @Test
    fun aDirectiveKeepsItsIdWhileItsFirstCharacterStays() {
        val text = StringBuilder("intro :abbr[HT]\n\n:::card\nbody\n:::\n\nend")
        EditorModel(text.toString(), options).use { model ->
            val index = index(model, text.toString())
            val (abbr, card) = index.entries.map { it.id }
            fun edit(from: Int, to: Int, insert: String): Boolean {
                text.replace(from, to, insert)
                model.replace(Utf16Range(from, to), insert)
                return index.follow(model, text)
            }
            // Typing elsewhere changes nothing the app reads.
            assertFalse(edit(text.length, text.length, " more"))
            // Typing before both moves them along.
            assertFalse(edit(0, 0, "New "))
            assertEquals(listOf(abbr, card), index.entries.map { it.id })
            assertEquals(text.indexOf(":abbr"), index.entries[0].location)
            // A new label is news, but the same directive.
            val label = text.indexOf("HT")
            assertTrue(edit(label, label + 2, "HTML"))
            assertEquals("HTML", index.entries[0].directive.label?.text)
            assertEquals(abbr, index.entries[0].id)
            // So is a new body.
            val body = text.indexOf("body")
            assertTrue(edit(body, body + 4, "more body"))
            assertEquals("more body", index.entries[1].content)
            assertEquals(card, index.entries[1].id)
            // Taking its first character away ends it; writing it again
            // makes a new one.
            val start = text.indexOf(":abbr")
            assertTrue(edit(start, start + 1, ""))
            assertEquals(listOf(card), index.entries.map { it.id })
            assertTrue(edit(start, start, ":"))
            assertNotEquals(abbr, index.entries[0].id)
            assertEquals(card, index.entries[1].id)
        }
    }

    @Test
    fun aWholeNewTextMatchesByContentInOrder() {
        val first = ":abbr[a] :abbr[b]\n\n:::card\nx\n:::"
        EditorModel(first, options).use { model ->
            val index = index(model, first)
            val (a, b, card) = index.entries.map { it.id }
            val second = ":abbr[b] :abbr[c]\n\n:::card\nx\n:::\n\n:abbr[a]"
            model.setText(second)
            assertTrue(index.follow(model, second))
            assertEquals(listOf(b, null, card, a), index.entries.map { it.id.takeIf { id -> id in setOf(a, b, card) } })
            // The same text again changes nothing.
            model.setText(second)
            assertFalse(index.follow(model, second))
        }
    }
}
