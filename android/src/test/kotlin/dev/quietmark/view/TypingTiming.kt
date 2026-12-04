// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.view

import android.app.Activity
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.LinearLayout
import android.widget.ScrollView
import dev.quietmark.QuietmarkEditText
import dev.quietmark.core.EditorModel
import dev.quietmark.core.Utf16Range
import dev.quietmark.ffi.noteOptions
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Times typing into a note of about 100 KB, on the JVM: the model's part
 * of a keystroke, and a whole keystroke through the view under
 * Robolectric. Also a fence opened and closed near the top of the core
 * bench's note, which changes how everything below it reads. Neither is a
 * device's frame time; they compare one build with another on the same
 * machine.
 *
 * It runs only when asked, and appends what it measured to
 * build/quietmark-timing.txt:
 *
 *     ./gradlew testDebugUnitTest --tests '*TypingTiming*' -Pquietmark.timing=1
 */
@RunWith(QuietmarkTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp-xhdpi")
class TypingTiming {
    private val note: String = buildString {
        while (length < 100_000) append(QuietmarkEditTextTest.SAMPLE).append('\n')
    }

    /** Where typing goes: inside a paragraph halfway down the note. */
    private val caret: Int = note.indexOf("**exactly**", note.length / 2) + 4

    private val out = File("build/quietmark-timing.txt")

    @Before
    fun onlyWhenAsked() {
        assumeTrue(System.getProperty("quietmark.timing").orEmpty().isNotEmpty())
    }

    /**
     * The model's part of a keystroke: mirroring one typed character into
     * the document and taking in what changed, then reading the looks a
     * restyle would. Also a focus going in and out with the caret there.
     */
    @Test
    fun theModelsPartOfAKeystroke() {
        EditorModel(note, noteOptions()).use { model ->
            for (index in model.blocks.indices) model.look(index)
            var at = caret
            val times = LongArray(KEYS)
            for (round in -WARMUP until KEYS) {
                val start = System.nanoTime()
                val dirty = model.replace(Utf16Range.caret(at), "x")
                for (range in dirty) for (index in model.blocksTouching(range)) model.look(index)
                val took = System.nanoTime() - start
                if (round >= 0) times[round] = took
                at += 1
            }
            val focus = LongArray(KEYS)
            for (round in -WARMUP until KEYS) {
                val start = System.nanoTime()
                model.flips(null, Utf16Range.caret(at))
                model.flips(Utf16Range.caret(at), null)
                val took = System.nanoTime() - start
                if (round >= 0) focus[round] = took
            }
            report("model", "${model.blocks.size} blocks", "keystroke" to times, "focus in and out" to focus)
        }
    }

    /**
     * A whole keystroke through the view: the keyboard commits a
     * character, the model takes it in, the touched paragraphs restyle and
     * the layout reflows, until the main thread is idle again.
     */
    @Test
    fun aKeystrokeThroughTheView() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val container = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        activity.setContentView(ScrollView(activity).apply { addView(container) })
        val threshold = QuietmarkEditText.backgroundReadThreshold
        QuietmarkEditText.backgroundReadThreshold = Int.MAX_VALUE
        val view = QuietmarkEditText(activity)
        try {
            container.addView(view, ViewGroup.LayoutParams(WIDTH, ViewGroup.LayoutParams.WRAP_CONTENT))
            // Laid out before the note goes in, so the note styles once at
            // its width rather than again when the first layout gives it one.
            settle(view)
            view.markdown = note
            view.requestFocus()
            view.setSelection(caret)
            settle(view)
            val connection = view.onCreateInputConnection(EditorInfo())!!
            val times = LongArray(VIEW_KEYS)
            for (round in -VIEW_WARMUP until VIEW_KEYS) {
                val start = System.nanoTime()
                connection.commitText("x", 1)
                idle()
                val took = System.nanoTime() - start
                if (round >= 0) times[round] = took
            }
            val focus = LongArray(VIEW_KEYS)
            for (round in -VIEW_WARMUP until VIEW_KEYS) {
                val start = System.nanoTime()
                view.clearFocus()
                idle()
                view.requestFocus()
                idle()
                val took = System.nanoTime() - start
                if (round >= 0) focus[round] = took
            }
            val spans = view.text!!.let { it.getSpans(0, it.length, Any::class.java).size }
            report("view", "${view.model.blocks.size} blocks, $spans spans", "keystroke" to times, "focus out and in" to focus)
        } finally {
            QuietmarkEditText.backgroundReadThreshold = threshold
            view.model.close()
        }
    }

    /**
     * The model's part of opening a fence near the top and closing it
     * again: mirroring the keystroke and reading the looks a restyle would.
     */
    @Test
    fun theModelsPartOfAFence() {
        EditorModel(fenceNote, noteOptions()).use { model ->
            for (index in model.blocks.indices) model.look(index)
            model.replace(Utf16Range.caret(fenceLine), "\n\n~~")
            val opened = LongArray(FENCE_KEYS)
            val closed = LongArray(FENCE_KEYS)
            val mark = fenceLine + 4
            for (round in -FENCE_WARMUP until FENCE_KEYS) {
                var start = System.nanoTime()
                var dirty = model.replace(Utf16Range.caret(mark), "~")
                for (range in dirty) for (index in model.blocksTouching(range)) model.look(index)
                if (round >= 0) opened[round] = System.nanoTime() - start
                start = System.nanoTime()
                dirty = model.replace(Utf16Range(mark, mark + 1), "")
                for (range in dirty) for (index in model.blocksTouching(range)) model.look(index)
                if (round >= 0) closed[round] = System.nanoTime() - start
            }
            report(
                "model", "${model.blocks.size} blocks", "fence opened" to opened, "fence closed" to closed,
                text = fenceNote,
            )
        }
    }

    /**
     * Opening a fence near the top and closing it again through the view:
     * the keyboard commits a `~` or deletes it, and everything below
     * restyles, until the main thread is idle again.
     */
    @Test
    fun aFenceThroughTheView() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val container = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        activity.setContentView(ScrollView(activity).apply { addView(container) })
        val threshold = QuietmarkEditText.backgroundReadThreshold
        QuietmarkEditText.backgroundReadThreshold = Int.MAX_VALUE
        val view = QuietmarkEditText(activity)
        try {
            container.addView(view, ViewGroup.LayoutParams(WIDTH, ViewGroup.LayoutParams.WRAP_CONTENT))
            settle(view)
            view.markdown = fenceNote
            view.requestFocus()
            view.setSelection(fenceLine)
            settle(view)
            val connection = view.onCreateInputConnection(EditorInfo())!!
            connection.commitText("\n\n~~", 1)
            idle()
            val opened = LongArray(VIEW_KEYS)
            val closed = LongArray(VIEW_KEYS)
            for (round in -VIEW_WARMUP until VIEW_KEYS) {
                var start = System.nanoTime()
                connection.commitText("~", 1)
                idle()
                if (round >= 0) opened[round] = System.nanoTime() - start
                start = System.nanoTime()
                connection.deleteSurroundingText(1, 0)
                idle()
                if (round >= 0) closed[round] = System.nanoTime() - start
            }
            val spans = view.text!!.let { it.getSpans(0, it.length, Any::class.java).size }
            report(
                "view", "${view.model.blocks.size} blocks, $spans spans", "fence opened" to opened,
                "fence closed" to closed, text = fenceNote,
            )
        } finally {
            QuietmarkEditText.backgroundReadThreshold = threshold
            view.model.close()
        }
    }

    private fun settle(view: View) {
        idle()
        view.measure(
            View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
        )
        view.layout(0, 0, WIDTH, view.measuredHeight)
        idle()
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun report(what: String, size: String, vararg series: Pair<String, LongArray>, text: String = note) {
        val line = StringBuilder("$what: ${text.length} UTF-16 units, $size")
        for ((name, times) in series) {
            val sorted = times.sorted()
            val median = sorted[sorted.size / 2] / 1e6
            val p90 = sorted[sorted.size * 9 / 10] / 1e6
            val mean = times.average() / 1e6
            line.append("; $name median %.3f ms, p90 %.3f ms, mean %.3f ms".format(median, p90, mean))
        }
        out.parentFile?.mkdirs()
        out.appendText("${System.getProperty("quietmark.timing")} $line\n")
    }

    /** The core bench's note: one section repeated to about 100 KB. */
    private val fenceNote: String = buildString {
        while (length < 100 * 1024) append(SECTION)
    }

    /**
     * Where the fence goes: a line of its own after the first heading, as
     * the core bench puts it. Tildes, since the note's first backtick fence
     * would close a backtick one.
     */
    private val fenceLine: Int = fenceNote.indexOf("Planning") - 1

    companion object {
        private const val WIDTH = 720
        private const val FENCE_WARMUP = 3
        private const val FENCE_KEYS = 30

        /** One section of a note, as the core bench repeats it. */
        private val SECTION = """
            |## Week notes
            |
            |Planning went well. We agreed on the **next steps** and wrote them down in
            |the [tracker][t], with a few open questions for later.[^q]
            |
            |- [ ] Write the summary
            |- [x] Send the invites
            |- [ ] Book a room for *Thursday*
            |  - with a screen
            |
            |1. Read the draft
            |2. Leave comments
            |
            |> A quote someone said in the meeting,
            |> over two lines.
            |
            |```rust
            |fn main() {
            |    println!("hello");
            |}
            |```
            |
            || Name | Role |
            || --- | --- |
            || Ana | Lead |
            || Ben | Design |
            |
            |Some `inline code`, a link to <https://example.com>, and ~~old~~ text.
            |
            |[t]: https://example.com/tracker
            |[^q]: Open questions go here.
            |
            |
        """.trimMargin()
        private const val WARMUP = 50
        private const val KEYS = 300

        // Fewer through the view, where Robolectric makes each one slow.
        private const val VIEW_WARMUP = 2
        private const val VIEW_KEYS = 12
    }
}
