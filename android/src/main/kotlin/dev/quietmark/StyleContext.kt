// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.content.res.Resources
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Typeface
import android.os.Build
import android.text.TextPaint
import dev.quietmark.ffi.Glyph
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** A typeface as the styler builds it up: family, weight and slant. */
internal data class Face(val mono: Boolean = false, val weight: Int = 400, val italic: Boolean = false) {
    val bold: Boolean get() = weight >= 600
}

/** A font: a face at a size in pixels. */
internal data class Font(val face: Face, val size: Float)

/**
 * The fonts, sizes and colors of one styling pass: the theme at the
 * current font scale, density and appearance. Spans hold it, so drawing
 * uses the same values the text was styled with.
 */
internal class StyleContext(
    val theme: QuietmarkTheme,
    /** Pixels per dp. */
    val density: Float,
    /** Pixels per sp, which follows the system's font size. */
    scaledDensity: Float,
    /** Whether the dark palette is in use. */
    val night: Boolean,
    /** Where the words a card draws come from. */
    val resources: Resources,
) {
    // Caches first: the sizes below measure fonts as they're set up.
    private val typefaces = HashMap<Face, Typeface>()
    private val faces = HashMap<Typeface, Face>()
    private val measures = HashMap<Font, Metrics>()
    private val fontMetrics = HashMap<Font, Paint.FontMetricsInt>()
    private val textPaints = HashMap<Font, TextPaint>()

    val palette: QuietmarkPalette = theme.palette(night)
    val bodySize: Float = theme.baseFontSize * scaledDensity
    val body = Font(Face(), bodySize)
    val mono = Font(Face(mono = true), bodySize * 0.9f)
    val small = Font(Face(), bodySize * 0.78f)
    val smallMono = Font(Face(mono = true), bodySize * 0.74f)
    val lineHeight: Float = (lineHeightOf(body) * theme.lineHeightMultiple).roundToInt().toFloat()
    private val headings: List<Font> = theme.headingScales.map { scale ->
        Font(Face(weight = if (scale >= 1.25f) 700 else 600), (bodySize * scale).roundToInt().toFloat())
    }

    fun heading(level: Int): Font = headings[level.coerceIn(1, headings.size) - 1]

    /** The height a line with [font] takes. */
    fun lineHeight(font: Font): Float =
        max(lineHeight, (lineHeightOf(font) * theme.lineHeightMultiple).roundToInt().toFloat())

    fun dp(value: Float): Float = value * density

    // MARK: Typefaces and metrics

    fun typeface(face: Face): Typeface = typefaces.getOrPut(face) {
        val family = if (face.mono) Typeface.MONOSPACE else Typeface.DEFAULT
        val typeface = if (Build.VERSION.SDK_INT >= 28) {
            Typeface.create(family, face.weight, face.italic)
        } else {
            val style = when {
                face.bold && face.italic -> Typeface.BOLD_ITALIC
                face.bold -> Typeface.BOLD
                face.italic -> Typeface.ITALIC
                else -> Typeface.NORMAL
            }
            Typeface.create(family, style)
        }
        faces[typeface] = face
        typeface
    }

    /** The face a paint draws with, as far as the styler set it. */
    fun face(paint: Paint): Face = paint.typeface?.let { faces[it] } ?: Face()

    fun apply(font: Font, paint: Paint) {
        paint.typeface = typeface(font.face)
        paint.textSize = font.size
    }

    fun paint(font: Font, color: Int = palette.text): TextPaint {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG)
        apply(font, paint)
        paint.color = color
        return paint
    }

    /** Line height, cap height and x-height for a font. */
    class Metrics(val lineHeight: Float, val ascent: Float, val capHeight: Float, val xHeight: Float)

    fun metrics(font: Font): Metrics = measures.getOrPut(font) {
        val paint = paint(font)
        val fm = paint.fontMetrics
        val bounds = Rect()
        paint.getTextBounds("H", 0, 1, bounds)
        val cap = bounds.height().toFloat()
        paint.getTextBounds("x", 0, 1, bounds)
        Metrics(fm.descent - fm.ascent + fm.leading, -fm.ascent, cap, bounds.height().toFloat())
    }

    /** The metrics of the font a paint is set to. */
    fun metrics(paint: Paint): Metrics = metrics(Font(face(paint), paint.textSize))

    fun lineHeightOf(font: Font): Float = metrics(font).lineHeight

    fun measure(text: String, font: Font): Float = ceil(textPaint(font).measureText(text))

    /** The space a cell border keeps, which spaces table columns. */
    val gutter: Float = (bodySize * 1.1f).roundToInt().toFloat()

    val formulaFont: Font = Font(Face(mono = true, italic = true), bodySize * 0.82f)

    val quoteStep: Float = dp(QUOTE_STEP)
    val codeInset: Float = dp(CODE_INSET)

    /** A one-dp line, at least a pixel wide. */
    val hairline: Float = max(1f, dp(1f).roundToInt().toFloat())

    /** The width lines lay out in, which rules and cards span. */
    var width: Float = 0f

    /**
     * The space a glyph takes in text of [size] pixels, in whole pixels as
     * a replacement span keeps it. A formula's pill is cut to [limit], the
     * width it was styled for.
     */
    fun glyphWidth(glyph: Glyph, size: Float, limit: Float): Float = when (glyph) {
        is Glyph.Bullet -> (size * 0.6f).roundToInt().toFloat()
        is Glyph.TaskBox -> (size * 1.1f).roundToInt().toFloat()
        is Glyph.Rule, is Glyph.Block, is Glyph.Directive -> 0f
        is Glyph.CellBorder -> gutter
        is Glyph.LineBreak -> ceil(measure("\u21B5", small) + dp(2f))
        is Glyph.Footnote -> ceil(measure(glyph.number.toString(), small) + dp(3f))
        is Glyph.Formula ->
            min(measure(glyph.source, formulaFont) + dp(14f), max(limit * 0.9f, dp(40f))).roundToInt().toFloat()
    }

    /** A font's own ascent and descent, as layouts measure lines with. */
    fun fontMetrics(font: Font): Paint.FontMetricsInt = fontMetrics.getOrPut(font) { paint(font).fontMetricsInt }

    /**
     * How far below a line's top the baseline sits when text in [font] is
     * centered in a line [height] pixels tall.
     */
    fun above(font: Font, height: Int): Int {
        val fm = fontMetrics(font)
        return -fm.ascent + ((height - (fm.descent - fm.ascent)) / 2f).roundToInt()
    }

    // MARK: Drawing

    /** A paint for shapes, set up again for each one. */
    val fill = Paint(Paint.ANTI_ALIAS_FLAG)

    /** A shared paint for drawing text in [font]. */
    fun textPaint(font: Font, color: Int = palette.text): TextPaint {
        val paint = textPaints.getOrPut(font) { paint(font) }
        paint.color = color
        return paint
    }

    companion object {
        const val QUOTE_STEP = 16f
        const val CODE_INSET = 12f

        /** [color] with its alpha scaled by [fraction]. */
        fun withAlpha(color: Int, fraction: Float): Int =
            (color and 0xFFFFFF) or ((Color.alpha(color) * fraction).roundToInt() shl 24)
    }
}
