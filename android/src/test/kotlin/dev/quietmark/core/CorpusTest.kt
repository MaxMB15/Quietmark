// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.Document
import dev.quietmark.ffi.Edit
import dev.quietmark.ffi.Key
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.noteOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Runs every case in the corpus, the files under `corpus/` at the top of the
 * repository, through the Kotlin bindings and the model a view keeps, with
 * every offset in UTF-16 units. `corpus/README.md` says how a case is
 * written; the Rust test that runs the same cases is
 * `crates/quietmark/tests/corpus.rs`. Set `QUIETMARK_CASE` to part of a
 * case's name to run only the cases that match.
 *
 * The bindings have no whole-text functions, so where the Rust test checks
 * a document against them, this one checks it against a document read
 * fresh from the same text and marks. A case whose prose has a `Pending:`
 * line naming `android` is skipped, as is one with an `Only: views` line,
 * which needs what only a view keeps; the view's tests run those.
 */
class CorpusTest {
    /** The text, its selection, and a model whose document follows both. */
    private class State(var text: String, var selection: Utf16Range, val model: EditorModel) {
        val document: Document get() = model.document

        /** A document read fresh from the text and the marks. */
        fun fresh(options: Options): Document = Document.withMarks(text, options, model.marks)
    }

    @Test
    fun corpus() {
        assertTrue("no corpus files under ${Corpus.root.absolutePath}", Corpus.files().isNotEmpty())
        val (count, failures) = Corpus.runCases({ it.pending || it.viewsOnly }) { run(it) }
        assertTrue("no corpus cases ran", count > 0)
        assertTrue(
            "${failures.size} of $count corpus cases failed\n\n${failures.joinToString("\n\n")}",
            failures.isEmpty(),
        )
    }

    @Test
    fun aCaseOnlyViewsRunIsMarkedAndAnotherOnlyIsAMistake() {
        val cases = Corpus.parse("## a\n\nOnly: views\n\n```text\nx\n```\n\n## b\n\n```text\ny\n```\n")
        assertEquals(listOf("a" to true, "b" to false), cases.map { it.name to it.viewsOnly })
        val failure = assertThrows(CorpusFailure::class.java) { Corpus.parse("## a\n\nOnly: web\n") }
        assertEquals(3, failure.line)
    }

    @Test
    fun marksReadAndShowInCharacters() {
        val text = "👋 @main.rs"
        val marks = Corpus.readMarks(text, "file 2..10 file\n")
        assertEquals(listOf(Mark("file", TextRange(3u, 11u), "file")), marks)
        assertEquals("file 2..10 file", Corpus.showMarks(text, marks))
        assertThrows(IllegalStateException::class.java) { Corpus.readMarks(text, "file 2-10 file") }
    }

    @Test
    fun aMarkKeyReadsItsIdKindAndText() {
        assertEquals(CorpusNewMark("f", "file", " @a "), Corpus.readMarkKey("mark f file \" @a \""))
        assertNull(Corpus.readMarkKey("type mark"))
        assertThrows(IllegalStateException::class.java) { Corpus.readMarkKey("mark f file") }
    }

    private fun run(case: CorpusCase) {
        var options = noteOptions()
        var state: State? = null
        var checks = 0
        // Whether a step since the text has done anything, after which a
        // `marks` fence says what the marks are rather than setting them.
        var stepped = false
        val first = case.steps.firstOrNull()?.line ?: 0
        try {
            for (step in case.steps) {
                try {
                    when (step.kind) {
                        "options" -> {
                            options = Corpus.readOptions(step.body)
                            state?.model?.setOptions(options)
                        }
                        "text" -> {
                            val (text, selection) = Corpus.carets(step.body)
                            state?.model?.close()
                            state = State(text, selection, EditorModel(text, options))
                            stepped = false
                        }
                        else -> {
                            val now = state ?: error("a `${step.kind}` fence before the case's `text`")
                            if (runStep(step, now, options, stepped)) checks++
                            stepped = true
                        }
                    }
                } catch (message: IllegalStateException) {
                    throw CorpusFailure(step.line, message.message ?: "failed")
                }
            }
        } finally {
            state?.model?.close()
        }
        if (checks == 0) throw CorpusFailure(first, "a case with no `view` or `expect`")
    }

    /** One step after the case's text. Returns whether it checked something. */
    private fun runStep(step: CorpusStep, now: State, options: Options, stepped: Boolean): Boolean {
        when (step.kind) {
            "marks" -> {
                if (stepped) {
                    val got = Corpus.showMarks(now.text, now.model.marks)
                    check(got == step.body) { Corpus.differs("marks", step.body, got) }
                    return true
                }
                // As a view's `marks` does: the marks go in, and a caret
                // inside one goes to its nearer edge.
                now.model.setMarks(Corpus.readMarks(now.text, step.body))
                now.selection = now.model.snap(now.selection)
                now.fresh(options).use { sameLook(now, it, "with its marks set") }
                return false
            }
            "view" -> {
                now.fresh(options).use { whole ->
                    val got = textView(now.text, whole.look().markers, now.selection)
                    check(got == step.body) { Corpus.differs("view", step.body, got) }
                    sameLook(now, whole, "as edited")
                    for ((reached, how) in reached(now.text, options)) {
                        reached.use {
                            // Marks set on a document reached without them
                            // draw the same.
                            it.setMarks(now.model.marks)
                            sameLook(it, whole, now.selection, "$how, its marks set after")
                        }
                    }
                }
                return true
            }
            "keys" -> {
                for (line in step.body.lines().filter { it.isNotBlank() }) {
                    press(now, line)
                    now.fresh(options).use { sameLook(now, it, line) }
                }
                return false
            }
            "expect" -> {
                val got = Corpus.withCarets(now.text, now.selection)
                check(got == step.body) { Corpus.differs("text", step.body, got) }
                return true
            }
            "directives" -> {
                val got = Corpus.showDirectives(now.text, now.document.look())
                check(got == step.body) { Corpus.differs("directives", step.body, got) }
                return true
            }
            else -> error("a fence it doesn't know: ${step.kind}")
        }
    }

    /**
     * Checks that the state's document, and the per-block looks its model
     * keeps, hold [whole]'s look, saying [how] they got there.
     */
    private fun sameLook(state: State, whole: Document, how: String) {
        sameLook(state.document, whole, state.selection, how)
        // A view draws from the model's looks, block by block, each counted
        // from its block's start.
        val model = state.model
        val markers = model.blocks.indices.flatMap { index ->
            val base = model.base(index)
            val line = model.blocks[index].line.toInt()
            model.look(index).markers.map { it.absolute(base, line) }
        }
        val expected = whole.look().markers
        check(markers == expected) {
            Corpus.differs(
                "view of the model's blocks $how",
                textView(state.text, expected, state.selection),
                textView(state.text, markers, state.selection),
            ) + "  the markers differ:\n    whole: $expected\n    blocks: $markers"
        }
    }

    private fun sameLook(document: Document, whole: Document, selection: Utf16Range, how: String) {
        val got = document.look()
        val expected = whole.look()
        if (got == expected) return
        val text = document.text()
        val wanted = textView(text, expected.markers, selection)
        val shown = textView(text, got.markers, selection)
        var message = Corpus.differs("view of a document $how", wanted, shown)
        if (wanted == shown) {
            message += "  the views match, the looks don't:\n    whole: $expected\n    document: $got"
        }
        error(message)
    }

    /**
     * Documents brought to [text] by a change from another text: from an
     * empty one, from the text without its middle third, and from the text
     * under an opening fence, which takes all of it in until it goes.
     */
    private fun reached(text: String, options: Options): List<Pair<Document, String>> {
        val out = ArrayList<Pair<Document, String>>()
        val empty = Document("", options)
        empty.replace(Utf16Range.caret(0).toTextRange(), text)
        out.add(empty to "typed into an empty one")
        // Never between the halves of a surrogate pair.
        fun floor(at: Int): Int = if (at > 0 && at < text.length && text[at].isLowSurrogate()) at - 1 else at
        val from = floor(text.length / 3)
        val to = floor(text.length * 2 / 3)
        val middle = Document(text.substring(0, from) + text.substring(to), options)
        middle.replace(Utf16Range.caret(from).toTextRange(), text.substring(from, to))
        out.add(middle to "given back its middle")
        val fenced = Document("```\n$text", options)
        fenced.replace(Utf16Range(0, 4).toTextRange(), "")
        out.add(fenced to "freed of a fence")
        return out
    }

    /**
     * One line of a `keys` fence, pressed as a view presses it: the core's
     * edit when it has one, applied change by change to the text and the
     * model, or what a plain text view does with the key. An edit that
     * reaches into a mark takes all of it.
     */
    private fun press(state: State, line: String) {
        val trimmed = line.trimEnd()
        if (trimmed.startsWith("type ")) {
            var typed = trimmed.removePrefix("type ")
            if (typed.length >= 2 && typed.startsWith('"') && typed.endsWith('"')) {
                typed = typed.substring(1, typed.length - 1)
            }
            var at = 0
            while (at < typed.length) {
                val next = typed.offsetByCodePoints(at, 1)
                replace(state, state.selection, typed.substring(at, next))
                at = next
            }
            inStep(state)
            return
        }
        Corpus.readMarkKey(trimmed)?.let { mark ->
            // As a view's `insertMark` does: the text goes over the
            // selection, widened over the marks it reaches into.
            val range = state.model.widen(state.selection)
            state.text = state.text.replaceRange(range.start, range.end, mark.text)
            state.model.insertMark(range, mark.id, mark.kind, mark.text)
            state.selection = Utf16Range.caret(range.start + mark.text.length)
            inStep(state)
            return
        }
        val pressed = when (trimmed) {
            "Enter" -> Key.ENTER
            "Tab" -> Key.TAB
            "Shift-Tab" -> Key.SHIFT_TAB
            "Backspace" -> Key.BACKSPACE
            "Delete" -> Key.DELETE
            "Left" -> Key.LEFT
            "Right" -> Key.RIGHT
            "Toggle" -> {
                state.document.toggleTask(state.selection.start.toUInt())?.let { apply(state, it) }
                inStep(state)
                return
            }
            else -> error("a key it doesn't know: $trimmed")
        }
        val edit = state.document.key(state.selection.toTextRange(), pressed)
        if (edit != null) {
            apply(state, edit)
            inStep(state)
            return
        }
        val selection = state.selection
        when (pressed) {
            Key.ENTER -> replace(state, selection, "\n")
            Key.TAB -> replace(state, selection, "\t")
            Key.SHIFT_TAB -> return
            Key.BACKSPACE -> when {
                !selection.isEmpty -> replace(state, selection, "")
                selection.start == 0 -> return
                else -> {
                    val before = Character.offsetByCodePoints(state.text, selection.start, -1)
                    replace(state, Utf16Range(before, selection.start), "")
                }
            }
            Key.DELETE -> when {
                !selection.isEmpty -> replace(state, selection, "")
                selection.end == state.text.length -> return
                else -> {
                    val after = Character.offsetByCodePoints(state.text, selection.end, 1)
                    replace(state, Utf16Range(selection.start, after), "")
                }
            }
            Key.LEFT, Key.RIGHT -> {
                val left = pressed == Key.LEFT
                state.selection = Utf16Range.caret(
                    when {
                        !selection.isEmpty -> if (left) selection.start else selection.end
                        left && selection.start == 0 -> 0
                        left -> Character.offsetByCodePoints(state.text, selection.start, -1)
                        selection.end == state.text.length -> selection.end
                        else -> Character.offsetByCodePoints(state.text, selection.end, 1)
                    },
                )
            }
        }
        inStep(state)
    }

    /** Checks that the document's text kept up with the case's. */
    private fun inStep(state: State) {
        val held = state.document.text()
        check(held == state.text) { Corpus.differs("document text", state.text, held) }
    }

    /**
     * Replaces [range], widened over each mark it reaches into, as a view
     * does before it touches its own text, and puts the caret after.
     */
    private fun replace(state: State, range: Utf16Range, insert: String) {
        val wide = state.model.widen(range)
        state.text = state.text.replaceRange(wide.start, wide.end, insert)
        state.model.replace(wide, insert)
        state.selection = Utf16Range.caret(wide.start + insert.length)
    }

    /** Applies an edit, as a view does, after checking it's one a view could apply. */
    private fun apply(state: State, edit: Edit) {
        var at = 0
        for (change in edit.changes) {
            val range = change.range.utf16
            check(range.start >= at && range.end >= range.start && range.end <= state.text.length) {
                "an edit with changes out of order or bounds: $edit"
            }
            check(!Corpus.splitsPair(state.text, range.start) && !Corpus.splitsPair(state.text, range.end)) {
                "an edit that splits a character: $edit"
            }
            at = range.end
        }
        val text = StringBuilder(state.text)
        edit.applyBackToFront { range, insert ->
            text.replace(range.start, range.end, insert)
            state.model.replace(range, insert)
        }
        val after = text.toString()
        val selection = edit.selectedRange
        check(
            selection.start <= selection.end && selection.end <= after.length &&
                !Corpus.splitsPair(after, selection.start) && !Corpus.splitsPair(after, selection.end),
        ) { "an edit whose selection is off its text: $edit" }
        state.text = after
        state.selection = selection
    }
}
