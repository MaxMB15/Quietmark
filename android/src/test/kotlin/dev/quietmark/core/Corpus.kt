// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.BlockRule
import dev.quietmark.ffi.DirectiveRule
import dev.quietmark.ffi.Form
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.Look
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.Marker
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.messageOptions
import dev.quietmark.ffi.noteOptions
import java.io.File

/** A case that failed, at a line of its file. */
class CorpusFailure(val line: Int, message: String) : Exception(message)

class CorpusStep(val kind: String, val body: String, val line: Int)

class CorpusCase(
    val name: String,
    val steps: MutableList<CorpusStep> = ArrayList(),
    /** A `Pending:` line names `android`. */
    var pending: Boolean = false,
    /** An `Only: views` line: it needs what only a view keeps. */
    var viewsOnly: Boolean = false,
)

/** A mark a `mark` key inserts. */
data class CorpusNewMark(val id: String, val kind: String, val text: String)

/**
 * Reads the corpus, the files under `corpus/` at the top of the repository,
 * and prints what a case checks, for the runners that put it through the
 * model and through the view. `corpus/README.md` says how a case is
 * written. Every offset is in UTF-16 units; a fence counts in characters.
 * A step that goes wrong throws an [IllegalStateException], which the
 * runner gives the step's line.
 */
object Corpus {
    private val KINDS = setOf("options", "text", "view", "keys", "expect", "marks", "directives")

    /** The views a `Pending:` line can name. */
    private val VIEWS = setOf("web", "apple", "android")

    private val FORMS = mapOf("container" to Form.CONTAINER, "leaf" to Form.LEAF, "text" to Form.TEXT)

    val root: File get() = File(System.getProperty("quietmark.corpus") ?: "../corpus")

    /** The corpus's case files, in path order. */
    fun files(): List<File> = root.walkTopDown()
        .filter { it.isFile && it.extension == "md" && it.name != "README.md" }
        .sortedBy { it.path }
        .toList()

    /**
     * Runs [body] on each case [skip] doesn't skip, and on only those whose
     * name holds `QUIETMARK_CASE` when it's set. Returns how many ran and
     * what failed, each failure with its file and line.
     */
    fun runCases(skip: (CorpusCase) -> Boolean, body: (CorpusCase) -> Unit): Pair<Int, List<String>> {
        val only = System.getenv("QUIETMARK_CASE")
        var count = 0
        val failures = ArrayList<String>()
        for (file in files()) {
            val shown = file.relativeTo(root).path
            val parsed = try {
                parse(file.readText())
            } catch (failure: CorpusFailure) {
                failures.add("corpus/$shown:${failure.line}: ${failure.message}")
                continue
            }
            for (case in parsed) {
                if (only != null && !case.name.contains(only)) continue
                if (skip(case)) continue
                count++
                try {
                    body(case)
                } catch (failure: CorpusFailure) {
                    failures.add("corpus/$shown:${failure.line} \"${case.name}\"\n${failure.message}")
                }
            }
        }
        return count to failures
    }

    /**
     * Each `## name` starts a case, and the fences after it that name one of
     * the kinds are its steps. An `Only:` line other than `Only: views` is a
     * mistake. Any other fence, and all prose but a `Pending:` or `Only:`
     * line, is left alone.
     */
    fun parse(source: String): List<CorpusCase> {
        val cases = ArrayList<CorpusCase>()
        val lines = source.split('\n')
        var index = 0
        while (index < lines.size) {
            val line = lines[index]
            val opened = index
            index++
            if (line.startsWith("## ")) {
                cases.add(CorpusCase(line.removePrefix("## ").trim()))
                continue
            }
            if (line.startsWith("Pending:")) {
                val views = line.removePrefix("Pending:").split(',').map { it.trim() }
                views.firstOrNull { it !in VIEWS }?.let { throw CorpusFailure(opened + 1, "a view it doesn't know: $it") }
                cases.lastOrNull()?.let { it.pending = it.pending || "android" in views }
                continue
            }
            if (line.startsWith("Only:")) {
                val only = line.removePrefix("Only:").trim()
                if (only != "views") throw CorpusFailure(opened + 1, "an `Only:` it doesn't know: $only")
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
            if (!closed) throw CorpusFailure(opened + 1, "a fence never closes")
            if (kind !in KINDS) continue
            val case = cases.lastOrNull() ?: throw CorpusFailure(opened + 1, "a `$kind` fence before any `## ` case")
            case.steps.add(CorpusStep(kind, body.joinToString("\n"), opened + 1))
        }
        return cases
    }

    fun readOptions(body: String): Options {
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

    /**
     * The marks a `marks` fence writes, `id from..to kind` a line, with the
     * range in characters.
     */
    fun readMarks(text: String, body: String): List<Mark> =
        body.lines().map { it.trim() }.filter { it.isNotEmpty() }.map { line ->
            val match = Regex("""^(\S+) (\d+)\.\.(\d+) (\S+)$""").matchEntire(line)
                ?: error("a mark it can't read: $line")
            val (id, from, to, kind) = match.destructured
            Mark(id, TextRange(unit(text, from.toInt()).toUInt(), unit(text, to.toInt()).toUInt()), kind)
        }

    /** The marks as a `marks` fence writes them. */
    fun showMarks(text: String, marks: List<Mark>): String = marks.joinToString("\n") { mark ->
        val from = text.codePointCount(0, mark.range.from.toInt())
        val to = text.codePointCount(0, mark.range.to.toInt())
        "${mark.id} $from..$to ${mark.kind}"
    }

    /**
     * The mark a `mark id kind text` key inserts, or null for another key.
     * Quotes keep spaces at the text's ends.
     */
    fun readMarkKey(line: String): CorpusNewMark? {
        if (!line.startsWith("mark ")) return null
        val match = Regex("""^mark (\S+) (\S+) (.+)$""").matchEntire(line)
            ?: error("a mark to insert it can't read: $line")
        val (id, kind, raw) = match.destructured
        val text = if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) raw.substring(1, raw.length - 1) else raw
        return CorpusNewMark(id, kind, text)
    }

    /** Where [count] characters into [text] falls, in UTF-16 units. */
    private fun unit(text: String, count: Int): Int = text.offsetByCodePoints(0, count)

    /** Whether [at] falls inside a surrogate pair. */
    fun splitsPair(text: CharSequence, at: Int): Boolean =
        at > 0 && at < text.length && text[at].isLowSurrogate() && text[at - 1].isHighSurrogate()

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
