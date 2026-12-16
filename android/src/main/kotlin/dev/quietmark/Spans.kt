// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.graphics.Canvas
import android.graphics.Paint
import android.text.Layout
import android.text.Spanned
import android.text.TextPaint
import android.text.style.CharacterStyle
import android.text.style.ClickableSpan
import android.text.style.LeadingMarginSpan
import android.text.style.LineHeightSpan
import android.text.style.MetricAffectingSpan
import android.text.style.ReplacementSpan
import android.text.style.UpdateAppearance
import android.text.style.UpdateLayout
import android.view.View
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.LinkTarget
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt

// What the styler leaves on the text. Each span is the editor's own, so a
// restyle removes exactly what it set and nothing an app or the platform
// added. The ones that change how text measures ask the layout to reflow
// their lines as they're set or removed. The others don't, so the view
// reflows each range it styled once more, after setting all its spans. An
// edit moving them along with the text after it reflows nothing for them:
// see LayoutWatcher.

/** A span the editor set. */
internal interface QuietmarkSpan

/** A font other than the body's. */
internal class FontSpan(private val context: StyleContext, val font: Font) : MetricAffectingSpan(), QuietmarkSpan {
    override fun updateMeasureState(paint: TextPaint) = context.apply(font, paint)

    override fun updateDrawState(paint: TextPaint) = context.apply(font, paint)
}

internal class ColorSpan(val color: Int) : CharacterStyle(), UpdateAppearance, QuietmarkSpan {
    override fun updateDrawState(paint: TextPaint) {
        paint.color = color
    }
}

internal class StrikeSpan : CharacterStyle(), UpdateAppearance, QuietmarkSpan {
    override fun updateDrawState(paint: TextPaint) {
        paint.isStrikeThruText = true
    }
}

internal class UnderlineSpan : CharacterStyle(), UpdateAppearance, QuietmarkSpan {
    override fun updateDrawState(paint: TextPaint) {
        paint.isUnderlineText = true
    }
}

internal class HighlightSpan(val color: Int) : CharacterStyle(), UpdateAppearance, QuietmarkSpan {
    override fun updateDrawState(paint: TextPaint) {
        paint.bgColor = color
    }
}

/** Raises text by [pixels], or lowers it when negative. */
internal class ShiftSpan(val pixels: Int) : MetricAffectingSpan(), QuietmarkSpan {
    override fun updateMeasureState(paint: TextPaint) {
        paint.baselineShift -= pixels
    }

    override fun updateDrawState(paint: TextPaint) {
        paint.baselineShift -= pixels
    }
}

/** A link's text. A tap opens it when its syntax hides. */
internal class LinkSpan(val target: LinkTarget, val tappable: Boolean) : QuietmarkSpan {
    private var clickable: ClickableSpan? = null

    /**
     * The link as an accessibility service clicks it, which calls [open].
     * The service names it by an id that each new span has another of, so
     * the link keeps the one it gave.
     */
    fun clickable(open: (LinkTarget) -> Unit): ClickableSpan = clickable ?: object : ClickableSpan() {
        override fun onClick(widget: View) = open(target)
    }.also { clickable = it }
}

/** Inline code or a keyboard key, which the view draws a pill under. */
internal class InlineSpan(val key: Boolean) : QuietmarkSpan

/**
 * One mark's text, which the view fills behind in [style]'s background.
 * Each mark has its own, so two side by side draw apart.
 */
internal class MarkSpan(val style: MarkStyle) : QuietmarkSpan

/**
 * Syntax that takes no space. The caret steps over it whole; it shows as
 * soon as the caret reaches the text it belongs to.
 */
internal class HiddenSpan : ReplacementSpan(), QuietmarkSpan {
    override fun getSize(paint: Paint, text: CharSequence?, start: Int, end: Int, fm: Paint.FontMetricsInt?): Int = 0

    override fun draw(
        canvas: Canvas, text: CharSequence?, start: Int, end: Int, x: Float, top: Int, y: Int, bottom: Int,
        paint: Paint,
    ) = Unit
}

/**
 * Syntax drawn as a glyph: it takes the glyph's [width], plus [lead]
 * before it and [trail] after it, which line a table's cells up.
 */
internal class GlyphSpan(
    val glyph: Glyph,
    private val context: StyleContext,
    /** The font of the text around it, which sizes the glyph. */
    val font: Font,
    val width: Float,
    val lead: Float = 0f,
    val trail: Float = 0f,
    /** The listener's view drawn in the glyph's place, which the editor lays over it. */
    val hosted: View? = null,
    /** The height [hosted] wants, in pixels. */
    val hostedHeight: Int = 0,
) : ReplacementSpan(), QuietmarkSpan {
    val size: Int = (lead + width + trail).roundToInt()

    /**
     * Where [hosted]'s middle sits, above the baseline: on the middle of
     * the text's lower case letters, as a formula's pill is.
     */
    val middle: Float get() = context.metrics(font).xHeight / 2

    /** How far the hosted view reaches above the baseline, in whole pixels. */
    val reachAbove: Int get() = if (hosted == null) 0 else ceil(hostedHeight / 2f + middle).toInt()

    /** How far the hosted view reaches below the baseline, in whole pixels. */
    val reachBelow: Int get() = if (hosted == null) 0 else ceil(hostedHeight / 2f - middle).toInt()

    override fun getSize(paint: Paint, text: CharSequence?, start: Int, end: Int, fm: Paint.FontMetricsInt?): Int = size

    override fun draw(
        canvas: Canvas, text: CharSequence?, start: Int, end: Int, x: Float, top: Int, y: Int, bottom: Int,
        paint: Paint,
    ) {
        if (hosted != null) return
        Glyphs.draw(canvas, this, context, x + lead, top.toFloat(), y.toFloat(), bottom.toFloat())
    }
}

/** A table row's part of the grid. */
internal data class TableRowMark(
    val header: Boolean,
    val first: Boolean,
    val last: Boolean,
    /** Where the grid's left and right edges are, from the line's indent. */
    val start: Float,
    val end: Float,
)

/** How one paragraph lays out and what the view draws behind it. */
internal class LineMark(
    /** The height of each of its lines, or of the card. */
    val height: Int,
    /** How far below a line's top its baseline sits. */
    val above: Int = 0,
    /** Space above the paragraph's first line. */
    val spacingBefore: Int = 0,
    val firstIndent: Int = 0,
    /** Where wrapped lines start, past a list item's marks. */
    val restIndent: Int = 0,
    val quote: Int = 0,
    val callout: String? = null,
    /** The level of the heading it is, or 0. */
    val heading: Int = 0,
    /** Where quote bars and code backgrounds start. */
    val indent: Float = 0f,
    val code: Boolean = false,
    /**
     * The code background's top or bottom corners round, which differs
     * from the core's first and last while a fence's own lines fold.
     */
    val roundTop: Boolean = false,
    val roundBottom: Boolean = false,
    val table: TableRowMark? = null,
    val card: CardMark? = null,
    /** The paragraph folds away, taking no height. */
    val folded: Boolean = false,
    /** A glyph in the paragraph is drawn by the listener's view, which its line grows to fit. */
    val hostsViews: Boolean = false,
) {
    val drawsSomething: Boolean
        get() = quote > 0 || code || callout != null || table != null || card != null

    /** Whether the line above or below a code line sees this one fold. */
    val hidesLines: Boolean get() = folded || card != null
}

/**
 * One paragraph's height and indents. It sets every line's height itself,
 * whatever the fonts in it, and centers the text in it, as the iOS view
 * does.
 */
internal class LineSpan(val mark: LineMark) : LineHeightSpan, LeadingMarginSpan, QuietmarkSpan {
    override fun chooseHeight(
        text: CharSequence, start: Int, end: Int, spanstartv: Int, lineHeight: Int, fm: Paint.FontMetricsInt,
    ) {
        when {
            mark.folded -> {
                fm.ascent = 0
                fm.top = 0
                fm.descent = 0
                fm.bottom = 0
            }
            mark.card != null -> {
                fm.ascent = -mark.height
                fm.top = -mark.height
                fm.descent = 0
                fm.bottom = 0
            }
            else -> {
                val spanned = text as? Spanned
                val first = spanned?.getSpanStart(this) == start
                var above = mark.above
                var below = mark.height - mark.above
                // A view taller than the line makes the line taller, by as
                // much as it reaches past the line above and below.
                if (mark.hostsViews && spanned != null) {
                    for (glyph in spanned.getSpans(start, end, GlyphSpan::class.java)) {
                        if (glyph.hosted == null || spanned.getSpanStart(glyph) < start) continue
                        above = max(above, glyph.reachAbove)
                        below = max(below, glyph.reachBelow)
                    }
                }
                above += if (first) mark.spacingBefore else 0
                fm.ascent = -above
                fm.top = -above
                fm.descent = below
                fm.bottom = below
            }
        }
    }

    override fun getLeadingMargin(first: Boolean): Int = if (first) mark.firstIndent else mark.restIndent

    override fun drawLeadingMargin(
        canvas: Canvas, paint: Paint, x: Int, dir: Int, top: Int, baseline: Int, bottom: Int, text: CharSequence,
        start: Int, end: Int, first: Boolean, layout: Layout,
    ) = Unit
}

/**
 * Passed to the layout's change watcher to reflow a range the view
 * styled. It's never set on the text.
 */
internal object ReflowMark : UpdateLayout
