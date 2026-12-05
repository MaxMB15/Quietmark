// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.view

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.os.Looper
import android.os.SystemClock
import android.text.Spanned
import android.text.style.LineHeightSpan
import android.view.Choreographer
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.AnimationUtils
import android.view.inputmethod.EditorInfo
import android.widget.Scroller
import dev.quietmark.Cards
import dev.quietmark.GlyphSpan
import dev.quietmark.InlineAtom
import dev.quietmark.LineSpan
import dev.quietmark.QuietmarkEditText
import dev.quietmark.contains
import dev.quietmark.core.EditorModel
import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.DirectiveRule
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Form
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.TextRange
import dev.quietmark.ffi.noteOptions
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowChoreographer
import java.time.Duration
import kotlin.math.roundToInt

/**
 * An app's views laid inside the text: a card or a formula takes the
 * view's size, the view sits over it as the text scrolls and changes,
 * and a tap a view lets through edits what's under it.
 */
@RunWith(QuietmarkTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp-xhdpi")
class HostingTest {
    private lateinit var activity: Activity
    private lateinit var layer: Layer
    private val views = ArrayList<QuietmarkEditText>()

    @get:Rule
    val files = TemporaryFolder()

    /** Lays out the editor only, as a host layer has to, [tall] pixels high. */
    private class Layer(context: Context, val tall: Int = HEIGHT) : ViewGroup(context) {
        var editor: QuietmarkEditText? = null

        /**
         * As in a React Native app: a layout request goes no further than
         * the layer, which lays itself out after the frame instead of in
         * it.
         */
        var postsLayout = false

        override fun requestLayout() {
            if (!postsLayout) return super.requestLayout()
            forceLayout()
            post {
                measure(
                    MeasureSpec.makeMeasureSpec(WIDTH, MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(tall, MeasureSpec.EXACTLY),
                )
                layout(left, top, right, bottom)
            }
        }

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            editor?.measure(
                MeasureSpec.makeMeasureSpec(WIDTH, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(tall, MeasureSpec.EXACTLY),
            )
            setMeasuredDimension(WIDTH, tall)
        }

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            editor?.layout(0, 0, WIDTH, tall)
        }
    }

    /** A view that wants a set size, as an app's view does. */
    private class Box(context: Context, var wide: Int, var tall: Int) : View(context) {
        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            fun pick(spec: Int, wanted: Int) =
                if (MeasureSpec.getMode(spec) == MeasureSpec.EXACTLY) MeasureSpec.getSize(spec) else wanted
            setMeasuredDimension(pick(widthMeasureSpec, wide), pick(heightMeasureSpec, tall))
        }
    }

    private class Asked {
        val blocks = ArrayList<DrawnBlock>()
        val atoms = ArrayList<InlineAtom>()
        val pressed = ArrayList<DrawnBlock>()
        var directiveChanges = 0
    }

    @Before
    fun setUp() {
        // The animation clock keeps the last time it read on this thread,
        // which a test before this one can leave ahead of this test's
        // clock, and then an animated scroll never ends. Reading it here
        // sets it back.
        AnimationUtils.currentAnimationTimeMillis()
        activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        layer = Layer(activity)
        activity.setContentView(layer)
    }

    @After
    fun tearDown() {
        views.forEach { it.model.close() }
    }

    private fun editor(
        text: String,
        asked: Asked = Asked(),
        block: (DrawnBlock) -> View? = { null },
        atom: (InlineAtom) -> View? = { null },
        into: Layer = layer,
        options: Options? = null,
        allows: (String) -> Boolean = { true },
    ): QuietmarkEditText {
        val view = QuietmarkEditText(activity)
        if (options != null) view.options = options
        views.add(view)
        view.listener = object : QuietmarkEditText.Listener {
            override fun viewForBlock(view: QuietmarkEditText, block: DrawnBlock): View? {
                asked.blocks.add(block)
                return block(block)
            }

            override fun viewForAtom(view: QuietmarkEditText, atom: InlineAtom): View? {
                asked.atoms.add(atom)
                return atom(atom)
            }

            override fun onBlockPressed(view: QuietmarkEditText, block: DrawnBlock): Boolean {
                asked.pressed.add(block)
                return true
            }

            override fun allowsFileUrl(view: QuietmarkEditText, url: String): Boolean = allows(url)

            override fun onDirectivesChanged(view: QuietmarkEditText) {
                asked.directiveChanges += 1
            }
        }
        into.editor = view
        into.addView(view)
        view.hostLayer = into
        view.markdown = text
        settle(into)
        return view
    }

    private fun settle(target: Layer = layer) {
        idle()
        target.measure(
            View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(target.tall, View.MeasureSpec.EXACTLY),
        )
        target.layout(0, 0, WIDTH, target.tall)
        idle()
    }

    private fun idle() = shadowOf(Looper.getMainLooper()).idle()

    private fun <T> spans(view: QuietmarkEditText, kind: Class<T>): List<T> {
        val text = view.text as Spanned
        return text.getSpans(0, text.length, kind).toList()
    }

    private fun card(view: QuietmarkEditText): LineSpan = spans(view, LineSpan::class.java).single { it.mark.card != null }

    private fun margin(view: QuietmarkEditText): Int = (view.resources.displayMetrics.density * Cards.MARGIN).roundToInt()

    /** Where a card's view has to be in the layer, as the text scrolled. */
    private fun cardTop(view: QuietmarkEditText, span: LineSpan): Float {
        val text = view.text as Spanned
        val line = view.layout.getLineForOffset(text.getSpanStart(span))
        return (view.totalPaddingTop - view.scrollY + view.layout.getLineTop(line) + margin(view)).toFloat()
    }

    private fun tap(target: View, x: Float, y: Float) {
        val time = SystemClock.uptimeMillis()
        val down = MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, x, y, 0)
        val up = MotionEvent.obtain(time, time + 50, MotionEvent.ACTION_UP, x, y, 0)
        target.dispatchTouchEvent(down)
        target.dispatchTouchEvent(up)
        down.recycle()
        up.recycle()
        idle()
    }

    private val math = { block: DrawnBlock -> block.kind is BlockKind.Math }

    @Test
    fun aHostedCardTakesItsViewsHeight() {
        val box = Box(activity, 0, 200)
        val asked = Asked()
        val view = editor("$$\nx^2\n$$\n\nafter", asked, block = { if (math(it)) box else null })
        val span = card(view)
        assertSame(box, span.mark.card?.hosted)
        assertEquals(200 + margin(view) * 2, span.mark.height)
        assertSame(layer, box.parent)
        assertEquals(View.VISIBLE, box.visibility)
        assertEquals(200, box.height)
        assertEquals(view.width - view.totalPaddingLeft - view.totalPaddingRight, box.width)
        assertEquals(cardTop(view, span), box.translationY)
        assertEquals(view.totalPaddingLeft.toFloat(), box.translationX)

        // A view that grows lays the text out again around it.
        val after = (view.text as Spanned).indexOf("after")
        val below = view.layout.getLineTop(view.layout.getLineForOffset(after))
        box.tall = 300
        view.reloadHostedViews { true }
        settle()
        assertEquals(300 + margin(view) * 2, card(view).mark.height)
        assertEquals(below + 100, view.layout.getLineTop(view.layout.getLineForOffset(after)))
        assertEquals(300, box.height)
        assertEquals(1, asked.blocks.size)
    }

    @Test
    fun aHostedFormulaKeepsItsViewsWidth() {
        val box = Box(activity, 120, 24)
        val asked = Asked()
        val view = editor("A \$x^2\$ in a line", asked, atom = { box })
        val span = spans(view, GlyphSpan::class.java).single { it.hosted != null }
        assertSame(box, span.hosted)
        assertEquals(120f, span.width)
        assertEquals(InlineAtom(InlineAtom.Kind.Formula("x^2"), 2, 7), asked.atoms.single())
        val start = (view.text as Spanned).getSpanStart(span)
        val x = view.totalPaddingLeft + view.layout.getPrimaryHorizontal(start)
        assertEquals(x.roundToInt().toFloat(), box.translationX)
        assertEquals(120, box.width)
        assertEquals(24, box.height)
        // The text after it starts past the view.
        val next = view.layout.getPrimaryHorizontal((view.text as Spanned).getSpanEnd(span))
        assertEquals(view.layout.getPrimaryHorizontal(start) + 120f, next, 1f)
    }

    @Test
    fun aHostedViewMovesAsTheTextScrolls() {
        val box = Box(activity, 0, 120)
        val filler = (1..40).joinToString("\n\n") { "Line $it" }
        val view = editor("$filler\n\n$$\nx^2\n$$\n\nafter", block = { if (math(it)) box else null })
        val span = card(view)
        assertTrue(view.layout.height > HEIGHT)
        // Below the fold, out of sight.
        assertEquals(View.INVISIBLE, box.visibility)
        val line = view.layout.getLineForOffset((view.text as Spanned).getSpanStart(span))
        view.scrollTo(0, view.layout.getLineTop(line) - 100)
        assertEquals(View.VISIBLE, box.visibility)
        assertEquals(cardTop(view, span), box.translationY)
        assertEquals(view.totalPaddingTop + 100f + margin(view), box.translationY)
        view.scrollTo(0, view.layout.getLineTop(line) - 40)
        assertEquals(view.totalPaddingTop + 40f + margin(view), box.translationY)
        view.scrollTo(0, view.layout.getLineBottom(line) + 10)
        assertEquals(View.INVISIBLE, box.visibility)
    }

    /**
     * A fling moves the text as the view draws, through its scroller,
     * which doesn't report a scroll change. The view moves with it.
     */
    @Test
    fun aHostedViewMovesWithAFling() {
        val box = Box(activity, 0, 120)
        val filler = (1..40).joinToString("\n\n") { "Line $it" }
        val view = editor("$filler\n\n$$\nx^2\n$$\n\nafter", block = { if (math(it)) box else null })
        val span = card(view)
        val line = view.layout.getLineForOffset((view.text as Spanned).getSpanStart(span))
        view.scrollTo(0, view.layout.getLineTop(line) - 300)
        assertEquals(cardTop(view, span), box.translationY)
        val scroller = Scroller(activity)
        view.setScroller(scroller)
        scroller.startScroll(0, view.scrollY, 0, 200, 1000)
        var moved = false
        repeat(20) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16))
            val before = view.scrollY
            // As drawing a frame does.
            view.computeScroll()
            moved = moved || view.scrollY != before
            assertEquals("at scroll ${view.scrollY}", cardTop(view, span), box.translationY)
        }
        assertTrue("the scroller didn't move the text", moved)
    }

    /**
     * A view that grows lays the text out again, and the text stays where
     * it was scrolled to, though the caret is out of sight. A tap on the
     * view didn't move the caret, so nothing scrolls to it.
     */
    @Test
    fun aGrowingViewKeepsTheScroll() {
        val box = Box(activity, 0, 120)
        val before = (1..10).joinToString("\n\n") { "Line $it" }
        val after = (11..60).joinToString("\n\n") { "Line $it" }
        val view = editor("$before\n\n$$\nx^2\n$$\n\n$after", block = { if (math(it)) box else null })
        assertTrue(view.requestFocus())
        view.setSelection(view.text!!.length)
        frames(view)
        val line = view.layout.getLineForOffset((view.text as Spanned).getSpanStart(card(view)))
        view.scrollTo(0, view.layout.getLineTop(line) - 150)
        frames(view)
        val scrolled = view.scrollY
        val caretLine = view.layout.getLineForOffset(view.selectionStart)
        assertTrue(view.layout.getLineTop(caretLine) > scrolled + HEIGHT)

        box.tall = 220
        view.reloadHostedViews { true }
        settle()
        frames(view)
        assertEquals(220, box.height)
        assertEquals(scrolled, view.scrollY)
        assertEquals(cardTop(view, card(view)), box.translationY)

        box.tall = 160
        view.reloadAllHostedViews()
        settle()
        frames(view)
        assertEquals(160, box.height)
        assertEquals(scrolled, view.scrollY)

        // Moving the caret still brings it into sight.
        view.setSelection(view.text!!.length - 1)
        frames(view)
        assertTrue(view.scrollY > scrolled)
    }

    /**
     * A picture that loads while the caret is out of sight makes its card
     * taller, and the text keeps its scroll.
     */
    @Test
    fun aLoadingPictureKeepsTheScroll() {
        val picture = files.newFile("picture.png")
        picture.outputStream().use { Bitmap.createBitmap(400, 400, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
        val before = (1..10).joinToString("\n\n") { "Line $it" }
        val after = (11..60).joinToString("\n\n") { "Line $it" }
        // A relative address loads nothing until the base is set.
        val view = editor("$before\n\n![A picture](picture.png)\n\n$after")
        assertTrue(view.requestFocus())
        view.setSelection(view.text!!.length)
        frames(view)
        val line = view.layout.getLineForOffset((view.text as Spanned).getSpanStart(card(view)))
        view.scrollTo(0, view.layout.getLineTop(line) - 150)
        frames(view)
        val scrolled = view.scrollY
        val waiting = card(view).mark.height
        view.baseUrl = files.root.toURI().toString()
        val deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos()
        while (card(view).mark.card?.image == null && System.nanoTime() < deadline) {
            Thread.sleep(10)
            idle()
        }
        assertTrue("the picture loads", card(view).mark.card?.image != null)
        settle()
        frames(view)
        assertTrue(card(view).mark.height > waiting)
        assertEquals(scrolled, view.scrollY)
    }

    /**
     * A view that grows in a frame, as React Native resizes one, keeps the
     * scroll though the frame draws before the text lays out. The caret a
     * fling leaves on the last line in sight goes out of sight under it.
     */
    @Test
    fun aGrowingViewKeepsTheScrollWhenTheTextLaysOutLater() {
        layer.postsLayout = true
        val box = Box(activity, 0, 120)
        val before = (1..10).joinToString("\n\n") { "Line $it" }
        val after = (11..60).joinToString("\n\n") { "Line $it" }
        val view = editor("$before\n\n$$\nx^2\n$$\n\n$after", block = { if (math(it)) box else null })
        assertTrue(view.requestFocus())
        frames(view)
        val line = view.layout.getLineForOffset((view.text as Spanned).getSpanStart(card(view)))
        view.scrollTo(0, view.layout.getLineTop(line) - 150)
        frames(view)
        val scrolled = view.scrollY
        val low = view.layout.getLineForVertical(scrolled + HEIGHT - 150)
        view.setSelection(view.layout.getLineStart(low))
        frames(view)
        assertEquals(scrolled, view.scrollY)

        // Robolectric's frames don't draw the text, so the test does.
        val canvas = Canvas(Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888))
        fun drawnFrames() {
            frames(view)
            layer.draw(canvas)
            frames(view)
        }
        fun resize(tall: Int, reload: () -> Unit) {
            Choreographer.getInstance().postFrameCallback {
                box.tall = tall
                reload()
                // The frame draws, and the layer lays out after it.
                layer.draw(canvas)
            }
            drawnFrames()
        }

        resize(400) { view.reloadHostedViews { true } }
        assertEquals(400, box.height)
        val caretLine = view.layout.getLineForOffset(view.selectionStart)
        assertTrue(view.layout.getLineTop(caretLine) > scrolled + HEIGHT)
        assertEquals(scrolled, view.scrollY)
        assertEquals(cardTop(view, card(view)), box.translationY)

        resize(160) { view.reloadAllHostedViews() }
        assertEquals(160, box.height)
        assertEquals(scrolled, view.scrollY)

        // Typing still brings the caret into sight.
        resize(400) { view.reloadHostedViews { true } }
        assertEquals(scrolled, view.scrollY)
        view.text!!.insert(view.selectionStart, "a")
        drawnFrames()
        assertTrue(view.scrollY > scrolled)
    }

    // MARK: Directives

    private val directiveOptions = noteOptions().copy(
        directives = listOf(
            DirectiveRule("card", listOf(Form.CONTAINER)),
            DirectiveRule("video", listOf(Form.LEAF)),
            DirectiveRule("abbr", listOf(Form.TEXT)),
        ),
    )

    private fun directiveName(block: DrawnBlock): String? = (block.kind as? BlockKind.Directive)?.name

    private fun hostedGlyph(view: QuietmarkEditText): GlyphSpan = spans(view, GlyphSpan::class.java).single { it.hosted != null }

    /** Where a line's top is in the layer, as the text scrolled. */
    private fun lineTop(view: QuietmarkEditText, line: Int): Int =
        view.totalPaddingTop - view.scrollY + view.layout.getLineTop(line)

    /**
     * Each form the app registered asks for a view from the core's own
     * data, and the editor lists the directive under an id.
     */
    @Test
    fun directivesAskForViewsInEachForm() {
        val pill = Box(activity, 90, 30)
        val video = Box(activity, 0, 80)
        val card = Box(activity, 0, 150)
        val asked = Asked()
        val text = "Say :abbr[HT]{k=v} here\n\n::video[Intro]{src=a.mp4}\n\n:::card{n=1}\nbody\n:::\n\nend"
        val view = editor(
            text, asked, options = directiveOptions, atom = { pill },
            block = { when (directiveName(it)) { "video" -> video; "card" -> card; else -> null } },
        )
        val atom = asked.atoms.single()
        val directive = (atom.kind as InlineAtom.Kind.Directive).directive
        assertEquals("abbr", directive.name)
        assertEquals(Form.TEXT, directive.form)
        assertEquals(InlineAtom(atom.kind, 4, 18), atom)
        // Counted from the text's start, as the item is.
        assertEquals(TextRange(4u, 18u), directive.range)
        assertEquals("HT", directive.label?.text)
        assertEquals(90f, hostedGlyph(view).width)
        assertSame(layer, pill.parent)
        assertEquals(View.VISIBLE, pill.visibility)

        assertEquals(listOf("video", "card"), asked.blocks.map(::directiveName))
        assertEquals(80, video.height)
        assertEquals(150, card.height)

        assertEquals(listOf("abbr", "video", "card"), view.directives.map { it.name })
        assertEquals(1, asked.directiveChanges)
        val abbr = view.directive(4, Form.TEXT)!!
        assertEquals(TextRange(0u, 14u), abbr.directive.range)
        val videoAt = text.indexOf("::video")
        assertEquals("video", view.directive(videoAt, Form.LEAF)?.name)
        assertNull(view.directive(videoAt, Form.CONTAINER))
        val cardAt = text.indexOf(":::card")
        assertEquals("body", view.directive(cardAt, Form.CONTAINER)?.content)
    }

    /**
     * Before the app sizes its view, an inline directive keeps its
     * label's width and a block a line's height, so the text moves less
     * when the view shows.
     */
    @Test
    fun anUnsizedViewKeepsRoomForItsItem() {
        val pill = Box(activity, 0, 0)
        val card = Box(activity, 0, 0)
        val view = editor(
            "Say :abbr[HT] here\n\n:::card\nbody\n:::\n\nend", options = directiveOptions,
            atom = { pill }, block = { card },
        )
        val plain = Layer(activity)
        (layer.parent as ViewGroup).addView(plain)
        val other = editor("Say HT here", into = plain)
        val text = view.text as Spanned
        val after = view.layout.getPrimaryHorizontal(text.indexOf(" here"))
        assertEquals(other.layout.getPrimaryHorizontal(other.text!!.indexOf(" here")), after, 1f)
        val line = view.layout.getLineBottom(0) - view.layout.getLineTop(0)
        assertEquals(line + margin(view) * 2, card(view).mark.height)

        pill.wide = 50
        pill.tall = 20
        card.tall = 120
        view.reloadHostedViews { true }
        settle()
        assertEquals(50f, hostedGlyph(view).width)
        assertEquals(120 + margin(view) * 2, card(view).mark.height)
        assertEquals(50, pill.width)
        assertEquals(120, card.height)
    }

    /** An inline view taller than its line grows the line, and shows whole. */
    @Test
    fun aTallInlineViewGrowsItsLine() {
        val pill = Box(activity, 60, 120)
        val view = editor("Before\n\nSay :abbr[HT] here\n\nAfter", options = directiveOptions, atom = { pill })
        val layout = view.layout
        val text = view.text as Spanned
        fun height(line: Int) = layout.getLineBottom(line) - layout.getLineTop(line)
        val plain = height(0)
        assertTrue(plain < 120)
        val line = layout.getLineForOffset(text.getSpanStart(hostedGlyph(view)))
        assertTrue("the line is ${height(line)} pixels", height(line) >= 120)
        assertEquals(plain, height(layout.getLineForOffset(text.indexOf("After"))))
        assertEquals(120, pill.height)
        assertTrue(pill.translationY >= lineTop(view, line))
        assertTrue(pill.translationY + 120 <= lineTop(view, line) + height(line))
        // It sits on the text's middle, as a formula's pill does.
        val baseline = view.totalPaddingTop - view.scrollY + layout.getLineBaseline(line)
        assertEquals(baseline - hostedGlyph(view).middle, pill.translationY + 60, 1f)
    }

    /**
     * A view above the first line in sight that grows, as a card or a
     * line's own view, leaves the text in sight where it was.
     */
    @Test
    fun aViewGrowingAboveTheScreenKeepsTheTextInSightStill() {
        val card = Box(activity, 0, 120)
        val pill = Box(activity, 40, 20)
        val after = (1..60).joinToString("\n\n") { "Line $it" }
        val view = editor(
            ":::card\nbody\n:::\n\nSay :abbr[HT] here\n\n$after", options = directiveOptions,
            block = { card }, atom = { pill },
        )
        assertTrue(view.requestFocus())
        view.setSelection(view.text!!.length)
        frames(view)
        val text = view.text as Spanned
        val below = view.layout.getLineForOffset(text.indexOf("Line 3"))
        view.scrollTo(0, view.layout.getLineTop(below))
        frames(view)
        fun firstOnScreen(): Pair<Int, Int> {
            val first = view.shownRange!!.start
            return first to view.layout.getLineTop(view.layout.getLineForOffset(first)) - view.scrollY
        }
        val (first, onScreen) = firstOnScreen()
        assertTrue(first > text.indexOf("Say"))
        val scrolled = view.scrollY

        card.tall = 300
        view.reloadHostedViews { true }
        settle()
        frames(view)
        assertEquals(onScreen, view.layout.getLineTop(view.layout.getLineForOffset(first)) - view.scrollY)
        assertEquals(scrolled + 180, view.scrollY)

        pill.tall = 200
        view.reloadHostedViews { true }
        settle()
        frames(view)
        assertEquals(onScreen, view.layout.getLineTop(view.layout.getLineForOffset(first)) - view.scrollY)
        assertTrue(view.scrollY > scrolled + 180)
    }

    /**
     * Typing moves the glyphs after the caret along, and lays out again
     * only the paragraph it typed in: not the whole text, nor each
     * paragraph a glyph lies in. The text lays out as a fresh layout of it
     * does.
     */
    @Test
    fun typingLaysOutOnlyTheParagraphItTypedIn() {
        val after = (1..6).joinToString("\n\n") { "Line $it" }
        val view = editor(
            "Start here\n\n$after\n\nSay :abbr[HT] here\n\n:::card\nbody\n:::\n\nend",
            options = directiveOptions, block = { Box(activity, 0, 80) }, atom = { Box(activity, 40, 20) },
        )
        assertTrue(view.requestFocus())
        view.setSelection("Start here".length)
        frames(view)
        val editable = view.text!!
        val typed = LineProbe()
        val below = LineProbe()
        editable.setSpan(typed, 0, "Start here".length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
        val say = editable.indexOf("Say")
        editable.setSpan(below, say, editable.indexOf('\n', say), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        frames(view)
        typed.lines = 0
        below.lines = 0

        editable.insert(view.selectionStart, "a")
        frames(view)
        assertTrue("the typed paragraph lays out", typed.lines > 0)
        assertEquals("the paragraph below stays as it was laid out", 0, below.lines)

        // With a placeholder too, which shows only while the text is empty.
        view.placeholder = "Write here"
        frames(view)
        typed.lines = 0
        below.lines = 0
        for (letter in "bc") editable.insert(view.selectionStart, letter.toString())
        frames(view)
        assertTrue(typed.lines > 0)
        assertEquals(0, below.lines)

        val text = view.text as Spanned
        val tops = listOf("Say", "body", "end").map { view.layout.getLineTop(view.layout.getLineForOffset(text.indexOf(it))) }
        val height = view.layout.height
        editable.removeSpan(typed)
        editable.removeSpan(below)
        view.restyleAll()
        settle()
        frames(view)
        val fresh = view.text as Spanned
        assertEquals(tops, listOf("Say", "body", "end").map { view.layout.getLineTop(view.layout.getLineForOffset(fresh.indexOf(it))) })
        assertEquals(height, view.layout.height)
    }

    /** Counts the lines laid out in the paragraph it covers. */
    private class LineProbe : LineHeightSpan {
        var lines = 0

        override fun chooseHeight(text: CharSequence, start: Int, end: Int, spanstartv: Int, lineHeight: Int, fm: Paint.FontMetricsInt) {
            lines += 1
        }
    }

    /** A view partly scrolled out of the text's area is cut to it, and not drawn over the padding. */
    @Test
    fun aViewPartlyOutOfTheTextIsCutToIt() {
        val card = Box(activity, 0, 200)
        val before = (1..10).joinToString("\n\n") { "Line $it" }
        val after = (11..60).joinToString("\n\n") { "Line $it" }
        val view = editor("$before\n\n:::card\nbody\n:::\n\n$after", options = directiveOptions, block = { card })
        val line = view.layout.getLineForOffset((view.text as Spanned).getSpanStart(card(view)))
        view.scrollTo(0, view.layout.getLineTop(line) + margin(view) + 40)
        assertEquals(View.VISIBLE, card.visibility)
        assertEquals(view.totalPaddingTop - 40f, card.translationY)
        assertEquals(Rect(0, 40, card.width, 200), card.clipBounds)
        view.scrollTo(0, view.layout.getLineTop(line) - 100)
        assertNull(card.clipBounds)
        // Past the bottom edge too.
        view.scrollTo(0, view.layout.getLineTop(line) + margin(view) - (HEIGHT - view.totalPaddingBottom - view.totalPaddingTop) + 50)
        assertEquals(Rect(0, 0, card.width, 50), card.clipBounds)
    }

    /**
     * The listener hears when a directive comes, goes or reads
     * differently, and not when text typed elsewhere only moves it.
     */
    @Test
    fun theListenerHearsWhenADirectiveReadsDifferently() {
        val asked = Asked()
        val view = editor(
            "Say :abbr[HT] here\n\n:::card\nbody\n:::\n\nend", asked, options = directiveOptions,
            atom = { Box(activity, 40, 20) }, block = { Box(activity, 0, 100) },
        )
        assertEquals(1, asked.directiveChanges)
        val (abbr, card) = view.directives.map { it.id }
        val editable = view.text!!
        editable.insert(editable.length, " more")
        editable.insert(0, "Now ")
        idle()
        assertEquals(1, asked.directiveChanges)
        assertEquals(listOf(abbr, card), view.directives.map { it.id })
        val label = editable.indexOf("HT")
        editable.replace(label, label + 2, "HTML")
        idle()
        assertEquals(2, asked.directiveChanges)
        assertEquals("HTML", view.directives[0].directive.label?.text)
        assertEquals(abbr, view.directives[0].id)
        // Taking its first character away ends it.
        val start = editable.indexOf(":abbr")
        editable.delete(start, start + 1)
        idle()
        assertEquals(3, asked.directiveChanges)
        assertEquals(listOf(card), view.directives.map { it.id })
        // A whole new text matches by what each reads. Only moving the
        // card is no news; a new directive is.
        view.markdown = "Top\n\n:::card\nbody\n:::"
        settle()
        assertEquals(3, asked.directiveChanges)
        assertEquals(listOf(card), view.directives.map { it.id })
        view.markdown = "Top :abbr[New]\n\n:::card\nbody\n:::"
        settle()
        assertEquals(4, asked.directiveChanges)
        assertEquals(card, view.directives[1].id)
        assertTrue(view.directives[0].id !in listOf(abbr, card))
    }

    /**
     * A mark over a directive's text keeps it from reading as one, as it
     * does any Markdown there, and the listener hears it go and come back.
     */
    @Test
    fun aMarkOverADirectiveTakesItAway() {
        val asked = Asked()
        val view = editor(
            "Say :abbr[HT] here\n\n:::card\nbody\n:::\n\nend", asked, options = directiveOptions,
            atom = { Box(activity, 40, 20) }, block = { Box(activity, 0, 100) },
        )
        assertEquals(1, asked.directiveChanges)
        val card = view.directives[1].id
        val start = view.text!!.indexOf(":abbr")
        view.marks = listOf(Mark("pill", TextRange(start.toUInt(), (start + ":abbr[HT]".length).toUInt()), "file"))
        settle()
        assertEquals(2, asked.directiveChanges)
        assertEquals(listOf(card), view.directives.map { it.id })
        view.marks = emptyList()
        settle()
        assertEquals(3, asked.directiveChanges)
        assertEquals(listOf("abbr", "card"), view.directives.map { it.directive.name })
        assertEquals(card, view.directives[1].id)
    }

    /**
     * An edit that reaches into a mark takes all of it, and a directive
     * after it still reads its own source.
     */
    @Test
    fun anEditIntoAMarkKeepsTheDirectivesAfterItRight() {
        val view = editor("A pill then :abbr[HT] end", options = directiveOptions, atom = { Box(activity, 40, 20) })
        val pill = view.text!!.indexOf("pill")
        view.marks = listOf(Mark("pill", TextRange(pill.toUInt(), (pill + 4).toUInt()), "file"))
        val id = view.directives.first().id
        view.text!!.replace(0, pill + 1, "B")
        settle()
        assertEquals("B then :abbr[HT] end", view.markdown)
        assertEquals(listOf(":abbr[HT]"), view.directives.map { it.source })
        assertEquals(id, view.directives.first().id)
    }

    /** Undo and redo take a mark and put it back with its text, which spells no directive. */
    @Test
    fun redoingAMarkKeepsTheDirectiveItSpellsAway() {
        val view = editor("Say  here", options = directiveOptions, atom = { Box(activity, 40, 20) })
        view.setSelection(4)
        view.insertMark("f", "file", ":abbr[HT]")
        settle()
        assertEquals(emptyList<String>(), view.directives.map { it.directive.name })
        view.onTextContextMenuItem(android.R.id.undo)
        settle()
        assertEquals("Say  here", view.markdown)
        view.onTextContextMenuItem(android.R.id.redo)
        settle()
        assertEquals("Say :abbr[HT] here", view.markdown)
        assertEquals(1, view.marks.size)
        assertEquals(emptyList<String>(), view.directives.map { it.directive.name })
    }

    /** Editing a directive's source puts the caret where it says, which shows the source. */
    @Test
    fun editingADirectivesSourceShowsIt() {
        val box = Box(activity, 0, 100)
        val view = editor("Top\n\n:::card{n=1}\nbody\n:::\n\nend", options = directiveOptions, block = { box })
        val entry = view.directives.single()
        assertTrue(view.editDirectiveSource(entry.id))
        settle()
        assertEquals(entry.location + entry.directive.caret.toInt(), view.selectionStart)
        assertTrue(spans(view, LineSpan::class.java).none { it.mark.card != null })
        assertTrue(!view.editDirectiveSource(-1))
        view.isEditable = false
        assertTrue(!view.editDirectiveSource(entry.id))
    }

    /** A picture refused as a file loads once the listener allows it and the editor tries again. */
    @Test
    fun reloadingImagesTriesARefusedPictureAgain() {
        val picture = files.newFile("allowed.png")
        picture.outputStream().use { Bitmap.createBitmap(40, 40, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
        var allowed = false
        val view = editor("![A picture](${picture.toURI()})\n\nend", allows = { allowed })
        val deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos()
        repeat(20) {
            Thread.sleep(5)
            idle()
        }
        assertNull(card(view).mark.card?.image)
        allowed = true
        view.reloadImages()
        while (card(view).mark.card?.image == null && System.nanoTime() < deadline) {
            Thread.sleep(10)
            idle()
        }
        assertNotNull(card(view).mark.card?.image)
    }

    /**
     * A refused picture above the screen that loads once the listener
     * allows it makes its card taller, and the text in sight stays where
     * it was.
     */
    @Test
    fun aPictureLoadingAboveTheScreenKeepsTheTextInSightStill() {
        val picture = files.newFile("above.png")
        picture.outputStream().use { Bitmap.createBitmap(400, 400, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
        var allowed = false
        val after = (1..60).joinToString("\n\n") { "Line $it" }
        val view = editor("![A picture](${picture.toURI()})\n\n$after", allows = { allowed })
        assertTrue(view.requestFocus())
        view.setSelection(view.text!!.length)
        repeat(20) {
            Thread.sleep(5)
            idle()
        }
        frames(view)
        assertNull(card(view).mark.card?.image)
        val text = view.text as Spanned
        view.scrollTo(0, view.layout.getLineTop(view.layout.getLineForOffset(text.indexOf("Line 5"))))
        frames(view)
        val first = view.shownRange!!.start
        assertTrue(first > text.indexOf("Line 1"))
        fun onScreen() = view.layout.getLineTop(view.layout.getLineForOffset(first)) - view.scrollY
        val was = onScreen()
        val waiting = card(view).mark.height

        allowed = true
        view.reloadImages()
        val deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos()
        while (card(view).mark.card?.image == null && System.nanoTime() < deadline) {
            Thread.sleep(10)
            idle()
        }
        assertNotNull(card(view).mark.card?.image)
        settle()
        frames(view)
        assertTrue(card(view).mark.height > waiting)
        assertEquals(was, onScreen())
    }

    /** Runs frames as the screen does, long enough for an animated scroll to end. */
    private fun frames(view: QuietmarkEditText) = repeat(25) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16))
        view.computeScroll()
    }

    /**
     * A drag that starts on a card's view, as an app hands the editor when
     * its view doesn't keep it, scrolls the text and leaves the block and
     * the caret alone.
     */
    @Test
    fun aDragFromAHostedCardScrolls() {
        val box = Box(activity, 0, 120)
        val asked = Asked()
        val before = (1..40).joinToString("\n\n") { "Line $it" }
        val after = (41..80).joinToString("\n\n") { "Line $it" }
        val view = editor("$before\n\n$$\nx^2\n$$\n\nbelow\n\n$after", asked, block = { if (math(it)) box else null })
        assertTrue(view.requestFocus())
        val span = card(view)
        val line = view.layout.getLineForOffset((view.text as Spanned).getSpanStart(span))
        view.scrollTo(0, view.layout.getLineTop(line) - 150)
        val caret = (view.text as Spanned).indexOf("below")
        view.setSelection(caret)
        settle()
        assertEquals(View.VISIBLE, box.visibility)
        val x = box.translationX + box.width / 2f
        val y = box.translationY + box.height / 2f
        val scrolled = view.scrollY
        val time = SystemClock.uptimeMillis()
        val events = listOf(
            MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, x, y, 0),
            MotionEvent.obtain(time, time + 16, MotionEvent.ACTION_MOVE, x, y - 40, 0),
            MotionEvent.obtain(time, time + 32, MotionEvent.ACTION_MOVE, x, y - 80, 0),
            MotionEvent.obtain(time, time + 300, MotionEvent.ACTION_UP, x, y - 80, 0),
        )
        for (event in events) {
            view.dispatchTouchEvent(event)
            event.recycle()
        }
        idle()
        assertEquals(scrolled + 80, view.scrollY)
        assertTrue(asked.pressed.isEmpty())
        assertEquals(caret, view.selectionStart)
        assertSame(layer, box.parent)
        assertEquals(cardTop(view, span), box.translationY)
    }

    /**
     * A drag that leaves the caret out of sight leaves it there, as on
     * iOS, so the card it's past keeps drawing and its view stays. The
     * text keeps its scroll as cards lay out again, until the caret moves
     * or the text changes.
     */
    @Test
    fun aDragLeavesTheCaretOutOfSight() {
        val box = Box(activity, 0, 120)
        val before = (1..20).joinToString("\n\n") { "Line $it" }
        val after = (21..60).joinToString("\n\n") { "Line $it" }
        val text = "$before\n\n$$\nx^2\n$$\n\n$after"
        val view = editor(text, block = { if (math(it)) box else null })
        assertTrue(view.requestFocus())
        val top = view.layout.getLineTop(view.layout.getLineForOffset(text.indexOf("$$")))
        val space = view.height - view.extendedPaddingTop - view.extendedPaddingBottom

        fun cardStays() {
            assertSame(box, card(view).mark.card?.hosted)
            assertSame(layer, box.parent)
            assertEquals(cardTop(view, card(view)), box.translationY)
        }

        // The caret above: the drag ends with the card at the top, where
        // Android would have put the caret in the card.
        view.setSelection(0)
        frames(view)
        view.scrollTo(0, top - 10 - 80)
        frames(view)
        drag(view, -80f)
        assertEquals(top - 10, view.scrollY)
        assertEquals(0, view.selectionStart)
        cardStays()
        frames(view)
        assertEquals(top - 10, view.scrollY)

        // The card growing lays the text out again, and the text stays.
        box.tall = 200
        view.reloadHostedViews { true }
        frames(view)
        assertEquals(200, box.height)
        assertEquals(top - 10, view.scrollY)
        cardStays()
        // Robolectric's frames don't draw the text, so the test does. That
        // ends the hold a reload sets, and the caret's own hold goes on.
        draw(view)
        frames(view)
        assertEquals(top - 10, view.scrollY)

        // Deleting at the caret leaves it where it is and brings the text
        // back to it.
        view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_FORWARD_DEL))
        view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_FORWARD_DEL))
        frames(view)
        assertEquals(0, view.selectionStart)
        assertTrue(view.scrollY <= view.layout.getLineTop(0))

        // The caret below: the drag ends with the card at the bottom.
        view.setSelection(view.text!!.length)
        frames(view)
        val bottom = view.layout.getLineTop(view.layout.getLineForOffset(view.text!!.indexOf("$$"))) + card(view).mark.height
        val scrolled = bottom + 10 - space
        view.scrollTo(0, scrolled + 80)
        frames(view)
        drag(view, 80f)
        assertEquals(scrolled, view.scrollY)
        assertEquals(view.text!!.length, view.selectionStart)
        cardStays()
        frames(view)
        assertEquals(scrolled, view.scrollY)

        // Typing brings the text back to the caret.
        view.onCreateInputConnection(EditorInfo())!!.commitText("x", 1)
        frames(view)
        val line = view.layout.getLineForOffset(view.selectionStart)
        assertEquals(view.text!!.length, view.selectionStart)
        assertTrue(view.layout.getLineBottom(line) <= view.scrollY + space)
    }

    /**
     * A card that fills the view keeps drawing as a drag leaves the caret
     * above it, and the text stays where the drag left it, until a key
     * moves the caret.
     */
    @Test
    fun aDragOverATallCardLeavesTheCaret() {
        val box = Box(activity, 0, HEIGHT + 300)
        val before = (1..20).joinToString("\n\n") { "Line $it" }
        val after = (21..60).joinToString("\n\n") { "Line $it" }
        val text = "$before\n\n$$\nx^2\n$$\n\n$after"
        val view = editor(text, block = { if (math(it)) box else null })
        assertTrue(view.requestFocus())
        view.setSelection(0)
        frames(view)
        val top = view.layout.getLineTop(view.layout.getLineForOffset(text.indexOf("$$")))
        val scrolled = top + 50

        view.scrollTo(0, scrolled - 80)
        frames(view)
        drag(view, -80f)
        assertEquals(scrolled, view.scrollY)
        assertEquals(0, view.selectionStart)
        assertSame(box, card(view).mark.card?.hosted)
        assertSame(layer, box.parent)
        assertEquals(cardTop(view, card(view)), box.translationY)
        frames(view)
        assertEquals(scrolled, view.scrollY)
        assertEquals(0, view.selectionStart)

        // The keyboard showing and hiding keeps the scroll too.
        for (tall in listOf(HEIGHT - 200, HEIGHT)) {
            view.measure(
                View.MeasureSpec.makeMeasureSpec(WIDTH, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(tall, View.MeasureSpec.EXACTLY),
            )
            view.layout(0, 0, WIDTH, tall)
            frames(view)
            assertEquals(scrolled, view.scrollY)
        }

        // A key that moves the caret brings it back into sight.
        view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_RIGHT))
        view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_RIGHT))
        frames(view)
        assertEquals(1, view.selectionStart)
        assertTrue(view.scrollY <= view.layout.getLineTop(0))
    }

    /**
     * Drags the text by [by] pixels, then holds still before lifting, so
     * the text doesn't fling.
     */
    private fun drag(view: QuietmarkEditText, by: Float) {
        val time = SystemClock.uptimeMillis()
        val x = 100f
        val y = HEIGHT / 2f
        val events = listOf(
            MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, x, y, 0),
            MotionEvent.obtain(time, time + 16, MotionEvent.ACTION_MOVE, x, y + by / 2, 0),
            MotionEvent.obtain(time, time + 32, MotionEvent.ACTION_MOVE, x, y + by, 0),
            MotionEvent.obtain(time, time + 260, MotionEvent.ACTION_MOVE, x, y + by, 0),
            MotionEvent.obtain(time, time + 280, MotionEvent.ACTION_MOVE, x, y + by, 0),
            MotionEvent.obtain(time, time + 300, MotionEvent.ACTION_UP, x, y + by, 0),
        )
        for (event in events) {
            view.dispatchTouchEvent(event)
            event.recycle()
        }
        idle()
    }

    @Test
    fun aTapAViewLetsThroughEditsTheBlock() {
        val box = Box(activity, 0, 120)
        val asked = Asked()
        val view = editor("before\n\n$$\nx^2\n$$\n\nafter", asked, block = { if (math(it)) box else null })
        assertTrue(view.requestFocus())
        view.setSelection(0)
        settle()
        val x = box.translationX + box.width / 2f
        val y = box.translationY + box.height / 2f
        tap(layer, x, y)
        assertTrue(asked.pressed.single().kind is BlockKind.Math)
        assertEquals(asked.pressed.single().caret.toInt(), view.selectionStart)
        settle()
        // The caret in the block shows its source: the view goes.
        assertTrue(spans(view, LineSpan::class.java).none { it.mark.card != null })
        assertNull(box.parent)
        assertTrue(view.hostedViews().isEmpty())
        // And comes back, asked for again, once the caret leaves.
        view.setSelection(0)
        settle()
        assertSame(layer, box.parent)
        assertEquals(2, asked.blocks.size)
    }

    @Test
    fun hostedViewsFollowTheirItemsThroughEdits() {
        val first = Box(activity, 0, 80)
        val second = Box(activity, 0, 90)
        val formula = Box(activity, 60, 20)
        val asked = Asked()
        val text = "intro\n\n$$\nx\n$$\n\nmid \$y\$ here\n\n$$\nz\n$$\n\nend"
        val view = editor(
            text, asked,
            block = { if ((it.kind as? BlockKind.Math) != null && it.source.contains("x")) first else second },
            atom = { formula },
        )
        assertTrue(view.requestFocus())
        view.setSelection(0)
        settle()
        val before = view.hostedViews().sortedBy { it.location }
        assertEquals(listOf(text.indexOf("$$"), text.indexOf("\$y"), text.lastIndexOf("$$\nz")), before.map { it.location })
        assertEquals(listOf(false, true, false), before.map { it.inline })
        view.onCreateInputConnection(EditorInfo())!!.commitText("more ", 1)
        settle()
        val after = view.hostedViews().sortedBy { it.location }
        assertEquals(before.map { it.location + 5 }, after.map { it.location })
        assertEquals(before.map { it.view }, after.map { it.view })
        assertEquals(2, asked.blocks.size)
        assertEquals(1, asked.atoms.size)
        for (box in listOf(first, second, formula)) assertSame(layer, box.parent)
    }

    @Test
    fun aViewGoesWithItsBlock() {
        val box = Box(activity, 0, 80)
        val view = editor("intro\n\n$$\nx\n$$\n\nend", block = { box })
        assertSame(layer, box.parent)
        val text = view.text!!
        val start = text.indexOf("$$")
        text.delete(start, start + "$$\nx\n$$\n\n".length)
        settle()
        assertNull(box.parent)
        assertTrue(view.hostedViews().isEmpty())
        assertEquals("intro\n\nend", view.markdown)
    }

    @Test
    fun reloadingAllAsksForEveryViewAgain() {
        val boxes = ArrayList<Box>()
        val asked = Asked()
        val view = editor("$$\nx\n$$\n\nend", asked, block = { Box(activity, 0, 50).also(boxes::add) })
        assertEquals(1, boxes.size)
        view.reloadAllHostedViews()
        settle()
        assertEquals(2, boxes.size)
        assertNull(boxes[0].parent)
        assertSame(layer, boxes[1].parent)
        assertSame(boxes[1], view.hostedViews().single().view)
    }

    // MARK: Restyling a piece at a time

    /**
     * A fence opened near the top of a long note turns the formulas and
     * math blocks below it into code, and closing it brings them back,
     * both a piece at a time. Between pieces no view shows over text still
     * styled as it was before the edit; once done, the lines and every
     * view are where a fresh view puts them.
     */
    @Test
    fun aFenceFarAboveHostedItems() {
        val edits = listOf(
            type("\n\n~~~", after = "Intro paragraph"),
            delete(after = "Intro paragraph\n\n~~~"),
            type("~", after = "Intro paragraph\n\n~~"),
        )
        checkPieces(QuietmarkEditTextTest.MIXED.repeat(4), edits, smallPieces = false)
        checkPieces(QuietmarkEditTextTest.MIXED.repeat(4), edits, smallPieces = true)
    }

    /** Typing through a note, with pieces small enough that most edits leave some. */
    @Test
    fun typingThroughANoteInSmallPieces() {
        val edits = listOf("# Title", "Inline math \$a", "x^2", "**bold**", "graph TD").map { type("z", after = it) } +
            listOf(type("\n\n~~~", after = "Intro paragraph"), delete(after = "Intro paragraph\n\n~~~"))
        checkPieces(QuietmarkEditTextTest.MIXED, edits, smallPieces = true)
    }

    /**
     * Pieces restyled above the screen hold the text in sight still, by
     * scrolling as much as their lines changed height. The views in sight
     * stay over their items, and appear as pieces restyle theirs.
     */
    @Test
    fun piecesAboveTheScreenKeepTheViewsWithTheText() {
        inPieces {
            val view = closedFence()
            val caret = middle(view)
            draw(view)
            var moving = 0
            var shown = 0
            var piece = 0
            while (view.stale.isNotEmpty()) {
                val what = "piece $piece"
                val first = view.shownRange!!.start
                val above = top(view, first)
                val onScreen = above - view.scrollY
                view.restyleStale(pieces = 1)
                if (top(view, first) != above) moving += 1
                assertEquals("$what: the first line on screen moved", onScreen, top(view, first) - view.scrollY)
                shownOverStale(view)?.let { fail("$what: $it") }
                shown = maxOf(shown, assertPlaced(view, what))
                draw(view)
                assertPlaced(view, "$what, drawn")
                piece += 1
            }
            assertTrue("no piece changed the height above the screen", moving > 0)
            assertTrue("no views showed", shown > 0)
            val range = view.shownRange!!
            assertTrue("the caret went off screen", caret in range.start..range.end)
        }
    }

    /**
     * Drawing restyles the stale text in sight, and holds the text still
     * when that takes in lines above the screen. The views move with it
     * in the same frame.
     */
    @Test
    fun drawingStaleTextKeepsTheViewsWithTheText() {
        inPieces {
            val view = closedFence()
            var held = 0
            var shown = 0
            var scroll = Int.MAX_VALUE
            while (view.stale.isNotEmpty() && scroll > 0) {
                val most = view.layout.height + view.totalPaddingTop + view.totalPaddingBottom - HEIGHT
                scroll = (minOf(scroll, most) - HEIGHT / 3).coerceAtLeast(0)
                view.scrollTo(0, scroll)
                val what = "at scroll $scroll"
                val first = view.shownRange!!.start
                val onScreen = top(view, first) - view.scrollY
                draw(view)
                if (view.scrollY != scroll) held += 1
                assertEquals("$what: the first line on screen moved", onScreen, top(view, first) - view.scrollY)
                shownOverStale(view)?.let { fail("$what: $it") }
                shown = maxOf(shown, assertPlaced(view, what))
                scroll = view.scrollY
            }
            assertTrue("no frame restyled lines above the screen to another height", held > 0)
            assertTrue("no views showed", shown > 0)
        }
    }

    /**
     * A fling carries on from where holding the text still put it, and
     * the views go with the text each frame. The caret it carries out of
     * sight stays there once it stops, as after a drag.
     */
    @Test
    fun aFlingCarriesTheViewsWithTheHeldText() {
        pausedFrames {
            inPieces {
                val view = closedFence()
                middle(view)
                draw(view)
                flingUp(view)
                var held = 0
                var shown = 0
                var frame = 0
                var left = false
                while (view.stale.isNotEmpty() && frame < 40) {
                    val what = "frame $frame at scroll ${view.scrollY}"
                    // A frame: the fling moves the text, and drawing
                    // restyles the stale text it brought in sight.
                    view.computeScroll()
                    assertPlaced(view, what)
                    draw(view)
                    shown = maxOf(shown, assertPlaced(view, "$what, drawn"))
                    // A piece between frames.
                    val first = view.shownRange!!.start
                    val above = top(view, first)
                    val onScreen = above - view.scrollY
                    view.restyleStale(pieces = 1)
                    if (top(view, first) != above) held += 1
                    assertPlaced(view, "$what, restyled")
                    // The fling's next frame, at the same time.
                    view.computeScroll()
                    assertEquals("$what: the fling undid holding the text still", onScreen, top(view, first) - view.scrollY)
                    assertPlaced(view, "$what, scrolled")
                    if (!inSight(view, view.selectionStart)) left = true
                    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16))
                    frame += 1
                }
                assertTrue("no piece changed the height above the screen", held > 0)
                assertTrue("no views showed", shown > 0)
                assertTrue("the fling never took the caret out of sight", left)
                val caret = view.selectionStart
                untilStill(view)
                val still = view.scrollY
                repeat(5) { frame(view) }
                assertEquals("the caret moved", caret, view.selectionStart)
                assertTrue("the caret came back into sight", !inSight(view, caret))
                assertEquals("the text scrolled back to the caret", still, view.scrollY)
            }
        }
    }

    @Test
    fun typingStopsAFlingAndShowsTheCaret() {
        pausedFrames {
            inPieces {
                val view = closedFence()
                middle(view)
                draw(view)
                flingUp(view)
                var frame = 0
                while (inSight(view, view.selectionStart) && frame < 20) {
                    frame(view)
                    frame += 1
                }
                assertTrue("the fling left the caret in sight", !inSight(view, view.selectionStart))
                view.onCreateInputConnection(EditorInfo())!!.commitText("x", 1)
                val typed = view.selectionStart
                untilStill(view)
                assertEquals("the caret moved", typed, view.selectionStart)
                assertTrue("the text didn't come back to the caret", inSight(view, typed))
            }
        }
    }

    /**
     * Runs [block] with frames that come only as the test lets time pass.
     * A frame asked for when none is due would otherwise move the test's
     * clock on by a frame, and a fling with it, mid-frame.
     */
    private fun pausedFrames(block: () -> Unit) {
        val paused = ShadowChoreographer.isPaused()
        ShadowChoreographer.setPaused(true)
        try {
            block()
        } finally {
            ShadowChoreographer.setPaused(paused)
        }
    }

    /** A quick drag up the screen, which flings the text on down. */
    private fun flingUp(view: QuietmarkEditText) {
        val time = SystemClock.uptimeMillis()
        listOf(
            MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, 100f, 500f, 0),
            MotionEvent.obtain(time, time + 10, MotionEvent.ACTION_MOVE, 100f, 400f, 0),
            MotionEvent.obtain(time, time + 20, MotionEvent.ACTION_MOVE, 100f, 250f, 0),
            MotionEvent.obtain(time, time + 30, MotionEvent.ACTION_MOVE, 100f, 100f, 0),
            MotionEvent.obtain(time, time + 31, MotionEvent.ACTION_UP, 100f, 100f, 0),
        ).forEach {
            view.dispatchTouchEvent(it)
            it.recycle()
        }
    }

    /** A frame: the text scrolls, draws, and the main thread runs what's due. */
    private fun frame(view: QuietmarkEditText) {
        view.computeScroll()
        draw(view)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(16))
    }

    /** Frames until the text has stopped scrolling. */
    private fun untilStill(view: QuietmarkEditText) {
        var still = 0
        var frames = 0
        while (still < 3) {
            val was = view.scrollY
            frame(view)
            still = if (view.scrollY == was) still + 1 else 0
            frames += 1
            assertTrue("the text kept scrolling", frames < 600)
        }
    }

    private fun inSight(view: QuietmarkEditText, at: Int) = view.shownRange!!.let { at in it.start..it.end }

    /**
     * A long note with a view for each math block and formula, in an
     * editor a phone's screen high. A fence opened after the first
     * paragraph turns all below it to code, and closing it again leaves
     * that text to come back to cards and formulas a piece at a time.
     */
    private fun closedFence(): QuietmarkEditText {
        val note = QuietmarkEditTextTest.MIXED.repeat(3)
        val view = piecesEditor(note)
        // As the app's host view adds it: text that changes height lays
        // out nothing.
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        settle()
        assertTrue(view.layout.height > HEIGHT)
        assertTrue(view.requestFocus())
        view.setSelection(note.indexOf("Intro paragraph") + "Intro paragraph".length)
        settle()
        val ic = view.onCreateInputConnection(EditorInfo())!!
        ic.commitText("\n\n~~~", 1)
        settle()
        view.restyleStale()
        ic.deleteSurroundingText(1, 0)
        settle()
        assertTrue("closing the fence left nothing to restyle later", view.stale.isNotEmpty())
        return view
    }

    /**
     * Puts the caret on the second formula's line, halfway down the note,
     * and scrolls that line to the middle of the screen, with the math
     * block above it in sight and stale text above the screen and below
     * it. Returns the caret.
     */
    private fun middle(view: QuietmarkEditText): Int {
        val text = view.markdown
        val caret = text.indexOf("Inline math", text.indexOf("Inline math") + 1)
        view.setSelection(caret)
        view.scrollTo(0, top(view, caret) + view.totalPaddingTop - HEIGHT / 2)
        return caret
    }

    private fun top(view: QuietmarkEditText, at: Int) = view.layout.let { it.getLineTop(it.getLineForOffset(at)) }

    /** Draws a frame as the layer does, which restyles the stale text in sight. */
    private fun draw(view: QuietmarkEditText) {
        val canvas = Canvas(Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888))
        canvas.translate(-view.scrollX.toFloat(), -view.scrollY.toFloat())
        view.draw(canvas)
    }

    /**
     * Checks every view sits where placing them all afresh puts them, as
     * the text is laid out and scrolled now. Returns how many show.
     */
    private fun assertPlaced(view: QuietmarkEditText, what: String): Int {
        val got = places(view)
        view.placeHostedViewsAfresh()
        assertEquals("$what: views", places(view), got)
        return got.lines().count { !it.endsWith("hidden") }
    }

    /** Runs [block] with stale text restyled in pieces of a hundred units or so. */
    private fun inPieces(block: () -> Unit) {
        val threshold = QuietmarkEditText.restyleLaterThreshold
        val step = QuietmarkEditText.restyleStep
        val part = EditorModel.partLookThreshold
        QuietmarkEditText.restyleLaterThreshold = 64
        QuietmarkEditText.restyleStep = 96
        EditorModel.partLookThreshold = 64
        try {
            block()
        } finally {
            QuietmarkEditText.restyleLaterThreshold = threshold
            QuietmarkEditText.restyleStep = step
            EditorModel.partLookThreshold = part
        }
    }

    /** An edit made after [anchor]: [insert] typed, or a backspace if it's empty. */
    private class Edit(val anchor: String, val insert: String)

    private fun type(insert: String, after: String) = Edit(after, insert)

    private fun delete(after: String) = Edit(after, "")

    /** A view for each math block, and one for each formula. */
    private fun piecesEditor(text: String, into: Layer = layer) = editor(
        text,
        block = { if (it.kind is BlockKind.Math) Box(activity, 0, 104) else null },
        atom = { Box(activity, 74, 28) },
        into = into,
    )

    /**
     * Makes [edits] through the input connection and restyles what each
     * leaves a piece at a time, without drawing, which would restyle what
     * shows. The editor is taller than its text, so every view is in sight
     * and none may show over stale text. Small pieces cut through most
     * kinds of block.
     */
    private fun checkPieces(start: String, edits: List<Edit>, smallPieces: Boolean) {
        val threshold = QuietmarkEditText.restyleLaterThreshold
        val step = QuietmarkEditText.restyleStep
        if (smallPieces) {
            QuietmarkEditText.restyleLaterThreshold = 64
            QuietmarkEditText.restyleStep = 96
        }
        try {
            val pace = if (smallPieces) "small pieces" else "pieces"
            layer = Layer(activity, TALL)
            activity.setContentView(layer)
            val view = piecesEditor(start)
            assertTrue("no views to host", view.hostedViews().isNotEmpty())
            assertTrue(view.requestFocus())
            var deferred = false
            var shown = 0
            for ((index, edit) in edits.withIndex()) {
                val what = "$pace, edit $index (${edit.insert.ifEmpty { "delete" }} after ${edit.anchor})"
                val found = view.markdown.indexOf(edit.anchor)
                assertTrue("no '${edit.anchor}'", found >= 0)
                view.setSelection(found + edit.anchor.length)
                settle()
                val ic = view.onCreateInputConnection(EditorInfo())!!
                if (edit.insert.isEmpty()) ic.deleteSurroundingText(1, 0) else ic.commitText(edit.insert, 1)
                settle()
                assertTrue("$what: the text is taller than the editor", view.layout.height < TALL)
                deferred = deferred || view.stale.isNotEmpty()
                var piece = 0
                while (true) {
                    shownOverStale(view)?.let { fail("$what, piece $piece: $it") }
                    if (view.stale.isEmpty()) break
                    view.restyleStale(pieces = 1)
                    settle()
                    piece += 1
                }
                shown = maxOf(shown, compareWithFresh(view, what))
            }
            assertTrue("$pace left nothing to restyle later", deferred)
            assertTrue("$pace showed no views to compare", shown > 0)
        } finally {
            QuietmarkEditText.restyleLaterThreshold = threshold
            QuietmarkEditText.restyleStep = step
        }
    }

    /** A view in sight over text still styled as it was before an edit. */
    private fun shownOverStale(view: QuietmarkEditText): String? {
        for (item in view.hostedViews()) {
            if (item.view.parent !== view.parent || item.view.visibility != View.VISIBLE) continue
            val range = view.stale.firstOrNull { item.location in it } ?: continue
            return "a view at ${item.location} shows over stale text $range"
        }
        return null
    }

    /**
     * Compares [view]'s lines and views with a fresh view of the same text
     * and selection. Returns how many views show.
     */
    private fun compareWithFresh(view: QuietmarkEditText, what: String): Int {
        val start = view.selectionStart
        val end = view.selectionEnd
        val got = lines(view)
        val gotPlaces = places(view)
        val other = Layer(activity, TALL)
        val root = layer.parent as ViewGroup
        root.addView(other)
        try {
            val fresh = piecesEditor(view.markdown, into = other)
            assertTrue(fresh.requestFocus())
            fresh.setSelection(start, end)
            settle(other)
            assertEquals("$what: lines", lines(fresh), got)
            assertEquals("$what: views", places(fresh), gotPlaces)
        } finally {
            root.removeView(other)
        }
        assertTrue(view.requestFocus())
        view.setSelection(start, end)
        settle()
        return gotPlaces.lines().count { !it.endsWith("hidden") }
    }

    private fun lines(view: QuietmarkEditText): String {
        val layout = view.layout
        return (0 until layout.lineCount).joinToString("\n") { line ->
            "${layout.getLineStart(line)}..${layout.getLineEnd(line)} ${layout.getLineTop(line)}..${layout.getLineBottom(line)}"
        }
    }

    /** Where each view shows, in text order. */
    private fun places(view: QuietmarkEditText): String = view.hostedViews()
        .sortedWith(compareBy({ it.location }, { it.inline }))
        .joinToString("\n") { item ->
            val box = item.view
            val shown = box.parent === view.parent && box.visibility == View.VISIBLE
            val where = if (shown) {
                "${box.translationX.roundToInt()},${box.translationY.roundToInt()} ${box.width}x${box.height}"
            } else {
                "hidden"
            }
            "${if (item.inline) "atom" else "card"} at ${item.location}: $where"
        }

    companion object {
        private const val WIDTH = 720
        private const val HEIGHT = 600

        /** Taller than a long note's text, so every view in it is in sight. */
        private const val TALL = 200_000
    }
}
