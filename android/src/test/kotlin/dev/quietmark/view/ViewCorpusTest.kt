// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.view

import android.os.SystemClock
import android.view.KeyEvent
import dev.quietmark.core.Corpus
import dev.quietmark.core.CorpusCase
import dev.quietmark.core.CorpusFailure
import dev.quietmark.core.CorpusStep
import dev.quietmark.core.Utf16Range
import dev.quietmark.core.absolute
import dev.quietmark.core.textView
import dev.quietmark.ffi.Marker
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.noteOptions
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Runs the corpus, the files under `corpus/` at the top of the repository,
 * through the view, as the iOS and web views' runners do: the `Only: views`
 * cases too, which need the view's own undo. Each key goes in the way a
 * keyboard hands it to the view, and the view's text, selection and marks
 * are what the case checks. A case whose prose has a `Pending:` line naming
 * `android` is skipped. Set `QUIETMARK_CASE` to part of a case's name to run
 * only the cases that match.
 *
 * After each line of keys, the listener must have heard of it as an app
 * would: nothing, or one change, then at most one selection change.
 */
@RunWith(QuietmarkTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp-xhdpi")
class ViewCorpusTest {
    private lateinit var window: TestWindow

    @Before
    fun setUp() {
        window = TestWindow()
    }

    @After
    fun tearDown() {
        window.close()
    }

    @Test
    fun corpus() {
        val (count, failures) = Corpus.runCases({ it.pending }) { run(it) }
        assertTrue("no corpus cases ran", count > 0)
        assertTrue(
            "${failures.size} of $count corpus cases failed\n\n${failures.joinToString("\n\n")}",
            failures.isEmpty(),
        )
    }

    @Test
    fun noMarksCaseWaitsOnAView() {
        val pending = Corpus.files()
            .filter { it.parentFile?.name == "marks" }
            .flatMap { file -> Corpus.parse(file.readText()).filter { it.pending }.map { "${file.name}: ${it.name}" } }
        assertTrue("marks cases still pending on android: $pending", pending.isEmpty())
    }

    private fun run(case: CorpusCase) {
        var options = noteOptions()
        var view: SpiedEditText? = null
        var checks = 0
        // Whether a step since the text has done anything, after which a
        // `marks` fence says what the marks are rather than setting them.
        var stepped = false
        for (step in case.steps) {
            try {
                when (step.kind) {
                    "options" -> {
                        options = Corpus.readOptions(step.body)
                        view?.options = options
                    }
                    "text" -> {
                        val (text, selection) = Corpus.carets(step.body)
                        view = editor(text, selection, options)
                        stepped = false
                    }
                    else -> {
                        val now = view ?: error("a `${step.kind}` fence before the case's `text`")
                        if (check(step, now, stepped)) checks++
                        stepped = true
                    }
                }
            } catch (message: IllegalStateException) {
                throw CorpusFailure(step.line, message.message ?: "failed")
            }
        }
        if (checks == 0) throw CorpusFailure(case.steps.firstOrNull()?.line ?: 0, "a case with no `view` or `expect`")
    }

    private fun editor(text: String, selection: Utf16Range, options: Options): SpiedEditText {
        val view = window.editor(text, selection, options)
        // The window's editor goes to the end; the case's carets say where.
        view.setSelection(selection.start, selection.end)
        window.idle()
        view.endUndoStep()
        view.events.clear()
        return view
    }

    /** One step after the case's text. Returns whether it checked something. */
    private fun check(step: CorpusStep, view: SpiedEditText, stepped: Boolean): Boolean {
        val text = view.text.toString()
        when (step.kind) {
            "marks" -> {
                if (stepped) {
                    val got = Corpus.showMarks(text, view.marks)
                    check(got == step.body) { Corpus.differs("marks", step.body, got) }
                    return true
                }
                view.events.clear()
                view.marks = Corpus.readMarks(text, step.body)
                window.idle()
                check(view.events.isEmpty()) { "setting the marks told the listener ${view.events}" }
                return false
            }
            "view" -> {
                val got = textView(text, drawnMarkers(view), view.selection)
                check(got == step.body) { Corpus.differs("view", step.body, got) }
                return true
            }
            "keys" -> {
                for (line in step.body.lines().filter { it.isNotBlank() }) {
                    press(view, line.trimEnd())
                    view.endUndoStep()
                }
                return false
            }
            "expect" -> {
                val got = Corpus.withCarets(text, view.selection)
                check(got == step.body) { Corpus.differs("text", step.body, got) }
                return true
            }
            "directives" -> {
                val got = Corpus.showDirectives(text, view.model.document.look())
                check(got == step.body) { Corpus.differs("directives", step.body, got) }
                return true
            }
            else -> error("a fence it doesn't know: ${step.kind}")
        }
    }

    /** The markers the view draws from, the model's looks of each block, counted from the text's start. */
    private fun drawnMarkers(view: SpiedEditText): List<Marker> {
        val model = view.model
        return model.blocks.indices.flatMap { index ->
            val base = model.base(index)
            val line = model.blocks[index].line.toInt()
            model.look(index).markers.map { it.absolute(base, line) }
        }
    }

    /** One line of a `keys` fence, pressed as a keyboard presses it on the view. */
    private fun press(view: SpiedEditText, line: String) {
        if (line.startsWith("type ")) {
            var typed = line.removePrefix("type ")
            if (typed.length >= 2 && typed.startsWith('"') && typed.endsWith('"')) {
                typed = typed.substring(1, typed.length - 1)
            }
            var at = 0
            while (at < typed.length) {
                val next = typed.offsetByCodePoints(at, 1)
                val one = typed.substring(at, next)
                event(view, "typing $one of $line") { view.connection.commitText(one, 1) }
                at = next
            }
            return
        }
        Corpus.readMarkKey(line)?.let { mark ->
            event(view, line) { view.insertMark(mark.id, mark.kind, mark.text) }
            return
        }
        event(view, line) { pressOne(view, line) }
    }

    private fun pressOne(view: SpiedEditText, line: String) {
        val text = view.text.toString()
        val selection = view.selection
        when (line) {
            "Enter" -> view.connection.commitText("\n", 1)
            "Tab" -> key(view, KeyEvent.KEYCODE_TAB)
            "Shift-Tab" -> key(view, KeyEvent.KEYCODE_TAB, KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON)
            "Backspace" -> key(view, KeyEvent.KEYCODE_DEL)
            "Delete" -> key(view, KeyEvent.KEYCODE_FORWARD_DEL)
            "Left", "Right" -> {
                // The system moves the caret a character, or to the
                // selection's end, and the view keeps it out of the marks.
                val left = line == "Left"
                val to = when {
                    !selection.isEmpty -> if (left) selection.start else selection.end
                    left && selection.start == 0 -> 0
                    left -> Character.offsetByCodePoints(text, selection.start, -1)
                    selection.end == text.length -> selection.end
                    else -> Character.offsetByCodePoints(text, selection.end, 1)
                }
                view.setSelection(to)
            }
            "Toggle" -> view.model.document.toggleTask(selection.start.toUInt())?.let { view.apply(it) }
            "Undo" -> view.onTextContextMenuItem(android.R.id.undo)
            "Redo" -> view.onTextContextMenuItem(android.R.id.redo)
            else -> error("a key it doesn't know: $line")
        }
    }

    private fun key(view: SpiedEditText, code: Int, meta: Int = 0) {
        val now = SystemClock.uptimeMillis()
        view.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0, meta))
        view.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, code, 0, meta))
    }

    /**
     * Does what one event does, and checks the listener heard of it as an
     * app would: one change, then at most one selection change, or a
     * selection change alone, or nothing.
     */
    private fun event(view: SpiedEditText, what: String, body: () -> Unit) {
        val text = view.text.toString()
        val marks = view.marks
        val selection = view.selection
        view.events.clear()
        body()
        window.idle()
        val held = view.model.document.text()
        check(held == view.text.toString()) {
            "after $what\n" + Corpus.differs("document text", view.text.toString(), held)
        }
        val changed = view.text.toString() != text || view.marks != marks
        val moved = view.selection != selection
        val expected = (if (changed) listOf("change") else emptyList()) + (if (moved) listOf("selection") else emptyList())
        check(view.events == expected) { "after $what the listener heard ${view.events}, not $expected" }
    }
}
