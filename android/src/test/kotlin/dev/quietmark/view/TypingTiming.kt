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
 * Robolectric. Neither is a device's frame time; they compare one build
 * with another on the same machine.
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

    private fun report(what: String, size: String, vararg series: Pair<String, LongArray>) {
        val line = StringBuilder("$what: ${note.length} UTF-16 units, $size")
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

    companion object {
        private const val WIDTH = 720
        private const val WARMUP = 50
        private const val KEYS = 300

        // Fewer through the view, where Robolectric makes each one slow.
        private const val VIEW_WARMUP = 2
        private const val VIEW_KEYS = 12
    }
}
