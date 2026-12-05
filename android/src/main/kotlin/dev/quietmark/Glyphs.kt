// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.text.TextUtils
import dev.quietmark.ffi.Glyph
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Draws the glyphs hidden syntax gives way to, as the iOS view does. */
internal object Glyphs {
    private val path = Path()
    private val rect = RectF()

    /**
     * Draws [span]'s glyph with its left edge at [x], in a line from [top]
     * to [bottom] whose text sits on [baseline].
     */
    fun draw(canvas: Canvas, span: GlyphSpan, context: StyleContext, x: Float, top: Float, baseline: Float, bottom: Float) {
        val palette = context.palette
        val font = span.font
        val width = span.width
        val metrics = context.metrics(font)
        val paint = context.fill
        paint.reset()
        paint.isAntiAlias = true
        when (val glyph = span.glyph) {
            is Glyph.Bullet -> {
                val size = (font.size * 0.3f).roundToInt().toFloat()
                paint.color = palette.text
                canvas.drawCircle(x + width / 2, baseline - metrics.xHeight / 2, size / 2, paint)
            }

            is Glyph.TaskBox -> {
                val side = min(width - 3, (metrics.capHeight * 1.4f).roundToInt().toFloat())
                if (side <= 0f) return
                val left = x + (width - side) / 2
                val boxTop = baseline - metrics.capHeight / 2 - side / 2
                rect.set(left, boxTop, left + side, boxTop + side)
                if (glyph.checked) {
                    paint.color = palette.accent
                    canvas.drawRoundRect(rect, side * 0.25f, side * 0.25f, paint)
                    path.rewind()
                    path.moveTo(left + side * 0.25f, boxTop + side * 0.52f)
                    path.lineTo(left + side * 0.43f, boxTop + side * 0.7f)
                    path.lineTo(left + side * 0.76f, boxTop + side * 0.32f)
                    paint.style = Paint.Style.STROKE
                    paint.strokeWidth = max(context.dp(1.5f), side * 0.12f)
                    paint.strokeCap = Paint.Cap.ROUND
                    paint.strokeJoin = Paint.Join.ROUND
                    paint.color = Color.WHITE
                    canvas.drawPath(path, paint)
                } else {
                    val inset = context.dp(0.75f)
                    rect.inset(inset, inset)
                    paint.style = Paint.Style.STROKE
                    paint.strokeWidth = context.dp(1.5f)
                    paint.color = palette.secondaryText
                    canvas.drawRoundRect(rect, side * 0.22f, side * 0.22f, paint)
                }
            }

            is Glyph.Rule -> {
                val line = context.hairline
                val y = ((top + bottom) / 2).roundToInt() - line / 2
                paint.color = palette.rule
                canvas.drawRect(0f, y, context.width, y + line, paint)
            }

            is Glyph.CellBorder -> {
                val line = context.hairline
                val left = (x + width / 2).roundToInt() - line / 2
                paint.color = palette.tableGrid
                canvas.drawRect(left, top, left + line, bottom, paint)
            }

            is Glyph.LineBreak -> {
                val text = context.textPaint(context.small, palette.syntax)
                canvas.drawText("↵", x + context.dp(1f), baseline, text)
            }

            is Glyph.Footnote -> {
                val text = context.textPaint(context.small, palette.link)
                canvas.drawText(glyph.number.toString(), x + context.dp(1.5f), baseline - font.size * 0.38f, text)
            }

            is Glyph.Formula -> {
                val formula = context.formulaFont
                val formulaMetrics = context.metrics(formula)
                val height = (formulaMetrics.lineHeight + context.dp(4f)).roundToInt().toFloat()
                val center = baseline - metrics.xHeight / 2
                rect.set(x + context.dp(2f), center - height / 2, x + context.dp(2f) + max(width - context.dp(4f), 0f), center + height / 2)
                paint.color = palette.inlineCodeBackground
                canvas.drawRoundRect(rect, height / 2, height / 2, paint)
                val inner = rect.width() - context.dp(10f)
                if (inner <= 0f) return
                val text = context.textPaint(formula, palette.text)
                val shown = TextUtils.ellipsize(glyph.source, text, inner, TextUtils.TruncateAt.END)
                val fm = context.fontMetrics(formula)
                val textBaseline = rect.centerY() - (fm.ascent + fm.descent) / 2f
                canvas.save()
                canvas.clipRect(rect)
                canvas.drawText(shown, 0, shown.length, rect.left + context.dp(5f), textBaseline, text)
                canvas.restore()
            }

            is Glyph.Block, is Glyph.Directive -> Unit
        }
    }
}
