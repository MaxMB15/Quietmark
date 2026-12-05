// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.view

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.LinearLayout
import android.widget.ScrollView
import dev.quietmark.InlineAtom
import dev.quietmark.MarkStyle
import dev.quietmark.QuietmarkEditText
import dev.quietmark.core.EditorModel
import dev.quietmark.core.Utf16Range
import dev.quietmark.ffi.DirectiveRule
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Form
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.noteOptions
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.lang.management.ManagementFactory
import kotlin.math.max

/**
 * Times typing into a note of about 100 KB, on the JVM: the model's part
 * of a keystroke, and a whole keystroke through the view under
 * Robolectric. Also a fence opened and closed near the top of the core
 * bench's note, which changes how everything below it reads; the view
 * restyles near the caret and what it shows in the keystroke, and the
 * rest a piece at a time after, which is timed apart, and that fence
 * taken off a note that was opened with it. And a keystroke among marks:
 * the model's part in a note of about 10 KB with 50 of them, and one
 * through the view typed right before a mark in the note of 100 KB.
 * Fence times are
 * also given as the time the thread ran, which is the steadier on a
 * machine busy with other work. Neither is a device's frame time; they
 * compare one build with another on the same machine.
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
     * A keystroke beside directives an app draws with its own views: the
     * keyboard's character goes in as an app's bench types it, between
     * two parts of a note that holds about a hundred of them, timed with
     * the directives registered and hosted and with none registered, when
     * they stay source. The editor scrolls itself, as a screen's does.
     */
    @Test
    fun aKeystrokeBesideHostedViews() {
        val hosted = typeBesideViews(directiveOptions)
        val source = typeBesideViews(noteOptions())
        report("view", "beside hosted views", *hosted.first.named("hosted keystroke"), *hosted.second.named("hosted, laid out"), text = viewsNote)
        report("view", "beside source", *source.first.named("source keystroke"), *source.second.named("source, laid out"), text = viewsNote)
    }

    /** The time a typed character takes to go in, and to go in and lay out, with [options]. */
    private fun typeBesideViews(options: Options): Pair<Times, Times> {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val layer = Layer(activity)
        activity.setContentView(layer)
        val view = QuietmarkEditText(activity)
        view.options = options
        view.listener = object : QuietmarkEditText.Listener {
            override fun viewForBlock(view: QuietmarkEditText, block: DrawnBlock): View = Box(activity, 0, 74)

            override fun viewForAtom(view: QuietmarkEditText, atom: InlineAtom): View = Box(activity, 48, 22)
        }
        layer.editor = view
        layer.addView(view)
        view.hostLayer = layer
        val inserted = Times(VIEW_KEYS)
        val laidOut = Times(VIEW_KEYS)
        try {
            view.markdown = viewsNote
            settle(layer, HEIGHT)
            view.requestFocus()
            val middle = view.length() / 2
            view.setSelection(middle)
            view.text!!.replace(middle, middle, "\n\n")
            view.setSelection(middle + 1)
            settle(layer, HEIGHT)
            view.scrollTo(0, max(view.layout.getLineTop(view.layout.getLineForOffset(middle)) - HEIGHT / 2, 0))
            settle(layer, HEIGHT)
            for (round in -VIEW_WARMUP until VIEW_KEYS) {
                val editable = view.text!!
                val letter = PHRASE[(round + VIEW_WARMUP) % PHRASE.length].toString()
                val clock = Clock()
                editable.replace(view.selectionStart, view.selectionEnd, letter)
                inserted[round] = clock
                settle(layer, HEIGHT)
                laidOut[round] = clock
            }
        } finally {
            view.model.close()
        }
        return inserted to laidOut
    }

    /** Lays out the editor only, as a host layer has to. */
    private class Layer(context: Context) : ViewGroup(context) {
        var editor: QuietmarkEditText? = null

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            editor?.measure(
                MeasureSpec.makeMeasureSpec(WIDTH, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(HEIGHT, MeasureSpec.EXACTLY),
            )
            setMeasuredDimension(WIDTH, HEIGHT)
        }

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            editor?.layout(0, 0, WIDTH, HEIGHT)
        }
    }

    /** A view that wants a set size, as an app's view does. */
    private class Box(context: Context, val wide: Int, val tall: Int) : View(context) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            fun pick(spec: Int, wanted: Int) =
                if (MeasureSpec.getMode(spec) == MeasureSpec.EXACTLY) MeasureSpec.getSize(spec) else wanted
            setMeasuredDimension(pick(widthMeasureSpec, wide), pick(heightMeasureSpec, tall))
        }
    }

    /** A note like the example app's, with directives of every form in each part. */
    private val viewsNote: String = (1..24).joinToString("\n") { index ->
        """
            |## Part $index
            |
            |A line with :tag[x$index]{tone=violet} in it, and words after it so it wraps onto a second line on a phone.
            |
            |:::counter{start=$index}
            |:::
            |
            |Text between the two blocks, with :check[a box] to tick.
            |
            |:::note
            |Tap this note to edit its source.
            |:::
            |
            |::tall{rows=2}
            |
        """.trimMargin()
    }

    private val directiveOptions = noteOptions().copy(
        directives = listOf(
            DirectiveRule("counter", listOf(Form.CONTAINER, Form.LEAF)),
            DirectiveRule("note", listOf(Form.CONTAINER)),
            DirectiveRule("tall", listOf(Form.LEAF)),
            DirectiveRule("tag", listOf(Form.TEXT)),
            DirectiveRule("check", listOf(Form.TEXT)),
        ),
    )

    /**
     * The model's part of a keystroke in a note of about 10 KB with 50
     * marks across it, which the core moves along with the edit and the
     * model reads back, against the same note with none.
     */
    @Test
    fun theModelsPartOfAKeystrokeAmongMarks() {
        val at = shortNote.indexOf("**exactly**", shortNote.length / 2) + 4
        val plain = modelKeystrokes(shortNote, at, emptyList())
        val marked = modelKeystrokes(shortNote, at, spread(shortNote, 50, avoiding = at))
        report("model", "50 marks", "keystroke, no marks" to plain, "keystroke, 50 marks" to marked, text = shortNote)
    }

    private fun modelKeystrokes(text: String, caret: Int, marks: List<Mark>): LongArray =
        EditorModel(text, noteOptions(), marks).use { model ->
            assertEquals("the marks the note took", marks, model.marks)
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
            times
        }

    /**
     * A whole keystroke through the view, as [aKeystrokeThroughTheView]
     * times it, typed right before a mark, with 49 more across the note:
     * the view widens the edit over any mark it reaches, the core moves
     * the marks, and the caret settles.
     */
    @Test
    fun aKeystrokeBesideAMark() {
        val beside = Mark("beside", TextRange(caret.toUInt(), (caret + 5).toUInt()), "file")
        val marks = (spread(note, 49, avoiding = caret) + beside).sortedBy { it.range.from }
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val container = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        activity.setContentView(ScrollView(activity).apply { addView(container) })
        val threshold = QuietmarkEditText.backgroundReadThreshold
        QuietmarkEditText.backgroundReadThreshold = Int.MAX_VALUE
        val view = QuietmarkEditText(activity)
        try {
            container.addView(view, ViewGroup.LayoutParams(WIDTH, ViewGroup.LayoutParams.WRAP_CONTENT))
            settle(view)
            view.markStyles = mapOf("file" to MarkStyle(background = 0x330A84FF))
            view.setMarkdown(note, marks)
            view.requestFocus()
            view.setSelection(caret)
            settle(view)
            assertEquals(marks, view.marks)
            val connection = view.onCreateInputConnection(EditorInfo())!!
            val times = LongArray(VIEW_KEYS)
            for (round in -VIEW_WARMUP until VIEW_KEYS) {
                val start = System.nanoTime()
                connection.commitText("x", 1)
                idle()
                val took = System.nanoTime() - start
                if (round >= 0) times[round] = took
            }
            // Each keystroke went in before the mark, which moved along.
            assertEquals(caret + VIEW_WARMUP + VIEW_KEYS, view.selectionStart)
            assertEquals(view.selectionStart.toUInt(), view.marks.first { it.id == "beside" }.range.from)
            val spans = view.text!!.let { it.getSpans(0, it.length, Any::class.java).size }
            report("view", "${view.model.blocks.size} blocks, $spans spans, 50 marks", "keystroke beside a mark" to times)
        } finally {
            QuietmarkEditText.backgroundReadThreshold = threshold
            view.model.close()
        }
    }

    /** [count] marks on plain words spread evenly across [text], none touching [avoiding]. */
    private fun spread(text: String, count: Int, avoiding: Int): List<Mark> {
        val words = Regex("(?<= )[a-z]{4,}(?=[ ,.])").findAll(text).map { it.range }
            .filter { avoiding !in it.first..it.last + 1 }
            .toList()
        check(words.size >= count) { "only ${words.size} words to mark" }
        return (0 until count).map { index ->
            val word = words[index * words.size / count]
            Mark("m$index", TextRange(word.first.toUInt(), (word.last + 1).toUInt()), "file")
        }
    }

    /** A note of about 10 KB, as [note] is of 100 KB. */
    private val shortNote: String = buildString {
        while (length < 10_000) append(QuietmarkEditTextTest.SAMPLE).append('\n')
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
            val opened = Times(FENCE_KEYS)
            val closed = Times(FENCE_KEYS)
            val mark = fenceLine + 4
            for (round in -FENCE_WARMUP until FENCE_KEYS) {
                var clock = Clock()
                var dirty = model.replace(Utf16Range.caret(mark), "~")
                looks(model, dirty, near = mark)
                opened[round] = clock
                clock = Clock()
                dirty = model.replace(Utf16Range(mark, mark + 1), "")
                looks(model, dirty, near = mark)
                closed[round] = clock
            }
            report(
                "model", "${model.blocks.size} blocks", *opened.named("fence opened"), *closed.named("fence closed"),
                text = fenceNote,
            )
        }
    }

    /**
     * Reads the looks the view reads at once for a change: all it touches,
     * or for a long change only those near the caret, and of a long block
     * only the part around what it styles.
     */
    private fun looks(model: EditorModel, dirty: List<Utf16Range>, near: Int) {
        val long = dirty.sumOf { it.length } > QuietmarkEditText.restyleLaterThreshold
        val start = maxOf(near - QuietmarkEditText.restyleStep / 2, 0)
        val window = Utf16Range(start, start + QuietmarkEditText.restyleStep)
        for (range in dirty) {
            val read = if (long) Utf16Range(maxOf(range.start, window.start), minOf(range.end, window.end)) else range
            if (long && read.start >= read.end) continue
            for (index in model.blocksTouching(read)) model.look(index, read)
        }
    }

    /**
     * Opening a fence near the top and closing it again through the view,
     * the size of a phone's screen: the keyboard commits a `~` or deletes
     * it, the view restyles near the caret, the main thread goes idle, and
     * the view restyles what it shows, as it does before it draws. What's
     * left restyles later, a piece at a time, timed apart and all at once.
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
            container.addView(view, ViewGroup.LayoutParams(WIDTH, HEIGHT))
            settle(view, HEIGHT)
            view.markdown = fenceNote
            view.requestFocus()
            view.setSelection(fenceLine)
            settle(view, HEIGHT)
            val connection = view.onCreateInputConnection(EditorInfo())!!
            connection.commitText("\n\n~~", 1)
            idle()
            view.restyleStale()
            val opened = Times(VIEW_KEYS)
            val closed = Times(VIEW_KEYS)
            val openedLater = Times(VIEW_KEYS)
            val closedLater = Times(VIEW_KEYS)
            fun keystroke(times: Times, later: Times, round: Int, key: () -> Unit) {
                var clock = Clock()
                key()
                idle()
                view.restyleShownStale()
                times[round] = clock
                clock = Clock()
                view.restyleStale()
                later[round] = clock
            }
            for (round in -VIEW_WARMUP until VIEW_KEYS) {
                keystroke(opened, openedLater, round) { connection.commitText("~", 1) }
                keystroke(closed, closedLater, round) { connection.deleteSurroundingText(1, 0) }
            }
            val spans = view.text!!.let { it.getSpans(0, it.length, Any::class.java).size }
            report(
                "view", "${view.model.blocks.size} blocks, $spans spans",
                *opened.named("fence opened"), *closed.named("fence closed"),
                *openedLater.named("opened, later"), *closedLater.named("closed, later"),
                text = fenceNote,
            )
        } finally {
            QuietmarkEditText.backgroundReadThreshold = threshold
            view.model.close()
        }
    }

    /**
     * The fence near the top taken off a note that was opened with it, so
     * nothing read the text it holds before: the model's part, and the
     * keystroke through the view as [aFenceThroughTheView] times it. Each
     * round opens the note again, which isn't timed.
     */
    @Test
    fun aFenceItOpenedWith() {
        val held = fenceNote.substring(0, fenceLine) + "\n\n~~~" + fenceNote.substring(fenceLine)
        val mark = fenceLine + 5
        val model = Times(FENCE_KEYS)
        for (round in -FENCE_WARMUP until FENCE_KEYS) {
            EditorModel(held, noteOptions()).use { opened ->
                val clock = Clock()
                val dirty = opened.replace(Utf16Range(mark - 1, mark), "")
                looks(opened, dirty, near = mark - 1)
                model[round] = clock
            }
        }
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val container = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
        activity.setContentView(ScrollView(activity).apply { addView(container) })
        val threshold = QuietmarkEditText.backgroundReadThreshold
        QuietmarkEditText.backgroundReadThreshold = Int.MAX_VALUE
        val taken = Times(VIEW_KEYS)
        val later = Times(VIEW_KEYS)
        var blocks = 0
        try {
            for (round in -VIEW_WARMUP until VIEW_KEYS) {
                val view = QuietmarkEditText(activity)
                try {
                    container.addView(view, ViewGroup.LayoutParams(WIDTH, HEIGHT))
                    settle(view, HEIGHT)
                    view.markdown = held
                    view.requestFocus()
                    view.setSelection(mark)
                    settle(view, HEIGHT)
                    val connection = view.onCreateInputConnection(EditorInfo())!!
                    var clock = Clock()
                    connection.deleteSurroundingText(1, 0)
                    idle()
                    view.restyleShownStale()
                    taken[round] = clock
                    clock = Clock()
                    view.restyleStale()
                    later[round] = clock
                    assertEquals(fenceNote.substring(0, fenceLine) + "\n\n~~" + fenceNote.substring(fenceLine), view.markdown)
                    blocks = view.model.blocks.size
                } finally {
                    container.removeView(view)
                    view.model.close()
                }
            }
        } finally {
            QuietmarkEditText.backgroundReadThreshold = threshold
        }
        report("model", "opened with a fence", *model.named("taken off"), text = held)
        report("view", "opened with a fence, $blocks blocks", *taken.named("taken off"), *later.named("taken off, later"), text = held)
    }

    private fun settle(view: View, height: Int? = null) {
        idle()
        view.measure(
            View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
            if (height != null) {
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY)
            } else {
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
            },
        )
        view.layout(0, 0, WIDTH, view.measuredHeight)
        idle()
    }

    /** When something started, as the time that passed and the time this thread ran. */
    private class Clock {
        val wall = System.nanoTime()
        val cpu = threads.currentThreadCpuTime
    }

    /** How long each round took, as the time that passed and the time the thread ran. */
    private class Times(rounds: Int) {
        val wall = LongArray(rounds)
        val cpu = LongArray(rounds)

        /** Stops [clock] for [round], kept unless it's a warmup round. */
        operator fun set(round: Int, clock: Clock) {
            val wallNow = System.nanoTime()
            val cpuNow = threads.currentThreadCpuTime
            if (round < 0) return
            wall[round] = wallNow - clock.wall
            cpu[round] = cpuNow - clock.cpu
        }

        fun named(name: String): Array<Pair<String, LongArray>> = arrayOf(name to wall, "$name cpu" to cpu)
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
        private const val HEIGHT = 1_600
        private val threads = ManagementFactory.getThreadMXBean()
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

        /** What the app's bench types. */
        private const val PHRASE = "the quick brown fox \$x^2\$ jumps "
    }
}
