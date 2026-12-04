// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.BlockRule
import dev.quietmark.ffi.DirectiveRule
import dev.quietmark.ffi.Document
import dev.quietmark.ffi.Edit
import dev.quietmark.ffi.Form
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.Key
import dev.quietmark.ffi.Look
import dev.quietmark.ffi.Marker
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.messageOptions
import dev.quietmark.ffi.noteOptions
import java.io.File
import org.junit.Assert.assertEquals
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
 * fresh from the same text. A case whose prose has a `Pending:` line
 * naming `android` is skipped, as is one with an `Only: views` line, which
 * needs what only a view keeps. The model holds no marks yet, so every
 * case with marks is skipped too.
 */
class CorpusTest {
    private class Failure(val line: Int, message: String) : Exception(message)

    private class Case(
        val name: String,
        val steps: MutableList<Step> = ArrayList(),
        var pending: Boolean = false,
        var viewsOnly: Boolean = false,
    )

    private class Step(val kind: String, val body: String, val line: Int)

    /** The text, its selection, and a model whose document follows both. */
    private class State(var text: String, var selection: Utf16Range, val model: EditorModel) {
        val document: Document get() = model.document
    }

    @Test
    fun corpus() {
        val root = File(System.getProperty("quietmark.corpus") ?: "../corpus")
        val files = root.walkTopDown()
            .filter { it.isFile && it.extension == "md" && it.name != "README.md" }
            .sortedBy { it.path }
            .toList()
        assertTrue("no corpus files under ${root.absolutePath}", files.isNotEmpty())
        val only = System.getenv("QUIETMARK_CASE")
        var cases = 0
        val failures = ArrayList<String>()
        for (file in files) {
            val shown = file.relativeTo(root).path
            val parsed = try {
                parse(file.readText())
            } catch (failure: Failure) {
                failures.add("corpus/$shown:${failure.line}: ${failure.message}")
                continue
            }
            for (case in parsed) {
                if (only != null && !case.name.contains(only)) continue
                if (case.pending || case.viewsOnly) continue
                cases++
                try {
                    run(case)
                } catch (failure: Failure) {
                    failures.add("corpus/$shown:${failure.line} \"${case.name}\"\n${failure.message}")
                }
            }
        }
        assertTrue("no corpus cases ran", cases > 0)
        assertTrue(
            "${failures.size} of $cases corpus cases failed\n\n${failures.joinToString("\n\n")}",
            failures.isEmpty(),
        )
    }

    @Test
    fun aCaseOnlyViewsRunIsMarkedAndAnotherOnlyIsAMistake() {
        val cases = parse("## a\n\nOnly: views\n\n```text\nx\n```\n\n## b\n\n```text\ny\n```\n")
        assertEquals(listOf("a" to true, "b" to false), cases.map { it.name to it.viewsOnly })
        val failure = assertThrows(Failure::class.java) { parse("## a\n\nOnly: web\n") }
        assertEquals(3, failure.line)
    }

    /**
     * Each `## name` starts a case, and the fences after it that name one of
     * [KINDS] are its steps. An `Only:` line other than `Only: views` is a
     * mistake. Any other fence, and all prose but a `Pending:` or `Only:`
     * line, is left alone.
     */
    private fun parse(source: String): List<Case> {
        val cases = ArrayList<Case>()
        val lines = source.split('\n')
        var index = 0
        while (index < lines.size) {
            val line = lines[index]
            val opened = index
            index++
            if (line.startsWith("## ")) {
                cases.add(Case(line.removePrefix("## ").trim()))
                continue
            }
            if (line.startsWith("Pending:")) {
                val views = line.removePrefix("Pending:").split(',').map { it.trim() }
                views.firstOrNull { it !in VIEWS }?.let { throw Failure(opened + 1, "a view it doesn't know: $it") }
                cases.lastOrNull()?.let { it.pending = it.pending || "android" in views }
                continue
            }
            if (line.startsWith("Only:")) {
                val only = line.removePrefix("Only:").trim()
                if (only != "views") throw Failure(opened + 1, "an `Only:` it doesn't know: $only")
                cases.lastOrNull()?.viewsOnly = true
                continue
            }
            val ticks = line.length - line.trimStart('`').length
            if (ticks < 3) continue
            val kind = line.substring(ticks).trim()
            val body = ArrayList<String>()
            var closed = false
            while (index < lines.size) {
                val inner = lines[index]
                index++
                val innerTicks = inner.length - inner.trimStart('`').length
                if (innerTicks >= ticks && inner.substring(innerTicks).isBlank()) {
                    closed = true
                    break
                }
                body.add(inner)
            }
            if (!closed) throw Failure(opened + 1, "a fence never closes")
            if (kind !in KINDS) continue
            val case = cases.lastOrNull() ?: throw Failure(opened + 1, "a `$kind` fence before any `## ` case")
            case.steps.add(Step(kind, body.joinToString("\n"), opened + 1))
        }
        return cases
    }

    private fun run(case: Case) {
        var options = noteOptions()
        var state: State? = null
        var checks = 0
        val first = case.steps.firstOrNull()?.line ?: 0
        try {
            for (step in case.steps) {
                fun fail(message: String): Nothing = throw Failure(step.line, message)
                try {
                    when (step.kind) {
                        "options" -> {
                            options = readOptions(step.body)
                            state?.model?.setOptions(options)
                        }
                        "text" -> {
                            val (text, selection) = carets(step.body)
                            state?.model?.close()
                            state = State(text, selection, EditorModel(text, options))
                        }
                        else -> {
                            val now = state ?: fail("a `${step.kind}` fence before the case's `text`")
                            when (step.kind) {
                                "view" -> {
                                    checks++
                                    Document(now.text, options).use { whole ->
                                        val got = textView(now.text, whole.look().markers, now.selection)
                                        if (got != step.body) fail(differs("view", step.body, got))
                                        sameLook(now, whole, "as edited")
                                        for ((reached, how) in reached(now.text, options)) {
                                            reached.use { sameLook(it, whole, now.selection, how) }
                                        }
                                    }
                                }
                                "keys" -> {
                                    for (line in step.body.lines().filter { it.isNotBlank() }) {
                                        press(now, line)
                                        Document(now.text, options).use { sameLook(now, it, line) }
                                    }
                                }
                                "expect" -> {
                                    checks++
                                    val got = withCarets(now.text, now.selection)
                                    if (got != step.body) fail(differs("text", step.body, got))
                                }
                                "directives" -> {
                                    checks++
                                    val got = showDirectives(now.text, now.document.look())
                                    if (got != step.body) fail(differs("directives", step.body, got))
                                }
                                "marks" -> fail("the model holds no marks yet; mark the case pending for android")
                            }
                        }
                    }
                } catch (message: IllegalStateException) {
                    fail(message.message ?: "failed")
                }
            }
        } finally {
            state?.model?.close()
        }
        if (checks == 0) throw Failure(first, "a case with no `view` or `expect`")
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
        if (markers != expected) {
            check(false) {
                differs(
                    "view of the model's blocks $how",
                    textView(state.text, expected, state.selection),
                    textView(state.text, markers, state.selection),
                ) + "  the markers differ:\n    whole: $expected\n    blocks: $markers"
            }
        }
    }

    private fun sameLook(document: Document, whole: Document, selection: Utf16Range, how: String) {
        val got = document.look()
        val expected = whole.look()
        if (got == expected) return
        val text = document.text()
        val wanted = textView(text, expected.markers, selection)
        val shown = textView(text, got.markers, selection)
        var message = differs("view of a document $how", wanted, shown)
        if (wanted == shown) {
            message += "  the views match, the looks don't:\n    whole: $expected\n    document: $got"
        }
        check(false) { message }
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
     * model, or what a plain text view does with the key.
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
            else -> if (trimmed.startsWith("mark ")) {
                error("the model can't insert a mark yet; mark the case pending for android")
            } else {
                error("a key it doesn't know: $trimmed")
            }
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
        check(held == state.text) { differs("document text", state.text, held) }
    }

    private fun replace(state: State, range: Utf16Range, insert: String) {
        state.text = state.text.replaceRange(range.start, range.end, insert)
        state.model.replace(range, insert)
        state.selection = Utf16Range.caret(range.start + insert.length)
    }

    /** Applies an edit, as a view does, after checking it's one a view could apply. */
    private fun apply(state: State, edit: Edit) {
        var at = 0
        for (change in edit.changes) {
            val range = change.range.utf16
            check(range.start >= at && range.end >= range.start && range.end <= state.text.length) {
                "an edit with changes out of order or bounds: $edit"
            }
            check(!splitsPair(state.text, range.start) && !splitsPair(state.text, range.end)) {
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
                !splitsPair(after, selection.start) && !splitsPair(after, selection.end),
        ) { "an edit whose selection is off its text: $edit" }
        state.text = after
        state.selection = selection
    }

    private fun splitsPair(text: String, at: Int): Boolean =
        at > 0 && at < text.length && text[at].isLowSurrogate() && text[at - 1].isHighSurrogate()

    private fun readOptions(body: String): Options {
        var options = noteOptions()
        for (line in body.lines().map { it.trim() }.filter { it.isNotEmpty() }) {
            val word = line.substringBefore(' ')
            val rest = if (line.contains(' ')) line.substringAfter(' ').trim() else ""
            val on = when (rest) {
                "on" -> true
                "off" -> false
                else -> null
            }
            options = when {
                word == "note" -> noteOptions()
                word == "message" -> messageOptions()
                word == "no-blocks" -> options.copy(blocks = emptyList())
                word == "fence" && rest.isNotEmpty() -> options.copy(blocks = options.blocks + BlockRule.Fence(rest))
                word == "directive" && rest.isNotEmpty() -> {
                    val words = rest.split(Regex("\\s+"))
                    val forms = words.drop(1).map { FORMS[it] ?: error("a directive form it doesn't know: $it") }
                    if (forms.isEmpty()) {
                        options.copy(blocks = options.blocks + BlockRule.Directive(words[0]))
                    } else {
                        options.copy(directives = options.directives + DirectiveRule(words[0], forms))
                    }
                }
                word == "fold_lines" && on != null -> options.copy(foldLines = on)
                word == "bullets" && on != null -> options.copy(bullets = on)
                word == "tasks" && on != null -> options.copy(tasks = on)
                word == "math" && on != null -> options.copy(math = on)
                word == "images" && on != null -> options.copy(images = on)
                word == "html" && on != null -> options.copy(html = on)
                word == "max_block" && rest.toULongOrNull() != null -> options.copy(maxBlock = rest.toULong())
                else -> error("an option it doesn't know: $line")
            }
        }
        return options
    }

    private companion object {
        val KINDS = setOf("options", "text", "view", "keys", "expect", "marks", "directives")

        /** The views a `Pending:` line can name. */
        val VIEWS = setOf("web", "apple", "android")

        val FORMS = mapOf("container" to Form.CONTAINER, "leaf" to Form.LEAF, "text" to Form.TEXT)

        /**
         * The directives a look draws, in the notation of the corpus's
         * `directives` fences, with ranges in characters.
         */
        fun showDirectives(text: String, look: Look): String {
            val found = look.markers.mapNotNull { marker ->
                when (val glyph = marker.glyph) {
                    is Glyph.Directive -> glyph.directive
                    is Glyph.Block -> (glyph.block.kind as? BlockKind.Directive)?.directive
                    else -> null
                }
            }.sortedBy { it.range.from }.distinctBy { it.range }
            fun chars(at: UInt) = text.codePointCount(0, at.toInt())
            fun quoted(value: String) = value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n")
            return found.joinToString("\n") { directive ->
                buildString {
                    val form = when (directive.form) {
                        Form.CONTAINER -> "container"
                        Form.LEAF -> "leaf"
                        Form.TEXT -> "text"
                    }
                    append("$form ${directive.name} ${chars(directive.range.from)}..${chars(directive.range.to)}")
                    directive.label?.let { append(" [${it.text}]") }
                    directive.attributes.id?.let { append(" #$it") }
                    for (name in directive.attributes.classes) append(" .$name")
                    for (pair in directive.attributes.pairs) append(" ${pair.key}=\"${quoted(pair.value)}\"")
                }
            }
        }

        /** Text with one `‸` for the caret, or two around a selection. */
        fun carets(marked: String): Pair<String, Utf16Range> {
            val at = marked.withIndex().filter { it.value == CARET }.mapIndexed { index, it -> it.index - index }
            val text = marked.replace(CARET.toString(), "")
            return when (at.size) {
                1 -> text to Utf16Range.caret(at[0])
                2 -> text to Utf16Range(at[0], at[1])
                0 -> error("the text needs a ‸ for the caret")
                else -> error("more than two ‸ in the text")
            }
        }

        fun withCarets(text: String, selection: Utf16Range): String = buildString {
            append(text, 0, selection.start)
            append(CARET)
            if (!selection.isEmpty) {
                append(text, selection.start, selection.end)
                append(CARET)
            }
            append(text, selection.end, text.length)
        }

        fun differs(what: String, expected: String, got: String): String = buildString {
            appendLine("  expected $what:")
            for (line in expected.split('\n')) appendLine("    $line")
            appendLine("  got:")
            for (line in got.split('\n')) appendLine("    $line")
        }

        /** The marker of a block that starts [base] units in, on line [line]. */
        fun Marker.absolute(base: Int, line: Int): Marker {
            val glyph = glyph
            return copy(
                range = range.absolute(base).toTextRange(),
                reveal = reveal?.absolute(base)?.toTextRange(),
                glyph = when (glyph) {
                    is Glyph.Block -> Glyph.Block(glyph.block.absolute(base, line))
                    is Glyph.Directive -> Glyph.Directive(glyph.directive.moved(base))
                    else -> glyph
                },
            )
        }
    }
}
