// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.content.res.Resources
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.LruCache
import android.view.View
import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.DrawnBlock
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * A block that draws whole on its line, and the picture it shows, if any.
 * A block the listener draws with a view of its own holds it in [hosted].
 */
internal class CardMark(val block: DrawnBlock, val height: Int, val image: Bitmap?, val hosted: View? = null)

/**
 * How a block drawn whole looks while the caret is off it: a card that
 * names its kind and shows the start of its source, or a picture.
 */
internal object Cards {
    /** Space between a card and the lines above and below it, in dp. */
    const val MARGIN = 4f
    private const val PADDING = 10f
    private const val GAP = 4f
    private const val MAX_PREVIEW_LINES = 6
    private const val MAX_IMAGE_HEIGHT = 320f
    private const val IMAGE_PLACEHOLDER_HEIGHT = 72f
    private const val RADIUS = 8f

    /** The height the card's line takes, its margins included, in pixels. */
    fun height(block: DrawnBlock, width: Float, context: StyleContext, image: Bitmap?): Int {
        val margin = context.dp(MARGIN) * 2
        if (block.kind is BlockKind.Image) {
            if (image == null || image.width <= 0 || width <= 0f) {
                return ceil(context.dp(IMAGE_PLACEHOLDER_HEIGHT) + margin).toInt()
            }
            // A picture's pixels count as dp, as an iOS picture's count as
            // points.
            val natural = image.width * context.density
            val fitted = min(width, natural) * image.height / image.width
            return (ceil(min(fitted, context.dp(MAX_IMAGE_HEIGHT))) + margin).toInt()
        }
        val lines = preview(block).size
        val body = if (lines > 0) context.dp(GAP) + lines * context.lineHeightOf(previewFont(block, context)) else 0f
        return (ceil(context.dp(PADDING) * 2 + context.lineHeightOf(context.small) + body) + margin).toInt()
    }

    /** The height a hosted view's card line takes, its margins included. */
    fun hostedHeight(height: Int, context: StyleContext): Int = ceil(height + context.dp(MARGIN) * 2).toInt()

    fun label(block: DrawnBlock, resources: Resources): String = when (val kind = block.kind) {
        is BlockKind.Math -> resources.getString(R.string.quietmark_card_math)
        is BlockKind.Image -> kind.alt.ifEmpty { resources.getString(R.string.quietmark_card_image) }
        is BlockKind.Callout -> kind.kind.replaceFirstChar { it.uppercase() }
        is BlockKind.Html -> "HTML"
        is BlockKind.Fence -> kind.info.ifEmpty { resources.getString(R.string.quietmark_card_code) }
        is BlockKind.Directive -> kind.name
    }

    /**
     * What a screen reader says for a card: the label of the listener's
     * view, or the card's own label and the lines it shows.
     */
    fun spoken(card: CardMark, resources: Resources): String {
        card.hosted?.contentDescription?.let { return it.toString() }
        val kind = card.block.kind
        if (kind is BlockKind.Image) {
            val image = resources.getString(R.string.quietmark_card_image)
            return if (kind.alt.isEmpty()) image else "$image, ${kind.alt}"
        }
        return (listOf(label(card.block, resources)) + preview(card.block)).joinToString("\n")
    }

    fun preview(block: DrawnBlock): List<String> {
        var lines = block.source.split("\n")
        if (block.kind is BlockKind.Callout) lines = calloutBody(lines)
        var from = 0
        var to = lines.size
        while (to > from && lines[to - 1].isBlank()) to--
        while (from < to && lines[from].isBlank()) from++
        return lines.subList(from, to).take(MAX_PREVIEW_LINES)
    }

    /**
     * A callout's lines without their `>` and its `[!kind]` mark, which the
     * card's label already says. A title after the mark stays.
     */
    private fun calloutBody(lines: List<String>): List<String> {
        val body = lines.map { line ->
            var rest = line.trimStart(' ', '\t')
            if (!rest.startsWith(">")) return@map rest
            rest = rest.substring(1)
            if (rest.startsWith(" ")) rest = rest.substring(1)
            rest
        }.toMutableList()
        val first = body.firstOrNull() ?: return body
        val close = first.indexOf(']')
        if (first.startsWith("[!") && close >= 0) {
            val title = first.substring(close + 1).trimStart('+', '-').trim(' ', '\t')
            if (title.isEmpty()) body.removeAt(0) else body[0] = title
        }
        return body
    }

    fun previewFont(block: DrawnBlock, context: StyleContext): Font = when (block.kind) {
        is BlockKind.Callout, is BlockKind.Directive -> context.small
        is BlockKind.Math -> context.smallMono.copy(face = context.smallMono.face.copy(italic = true))
        else -> context.smallMono
    }

    fun tint(block: DrawnBlock, context: StyleContext): Int? =
        (block.kind as? BlockKind.Callout)?.let { context.palette.calloutTint(it.kind) }

    private val shape = Path()
    private val bounds = RectF()

    /** Draws a card in [rect], the line's box less its margins. */
    fun draw(canvas: Canvas, card: CardMark, rect: RectF, context: StyleContext) {
        val palette = context.palette
        val radius = context.dp(RADIUS)
        val padding = context.dp(PADDING)
        val paint = context.fill
        paint.reset()
        paint.isAntiAlias = true
        val kind = card.block.kind
        if (kind is BlockKind.Image) {
            val image = card.image
            if (image != null && image.width > 0) {
                val width = min(rect.width(), image.width * context.density)
                val height = min(rect.height(), width * image.height / image.width)
                bounds.set(rect.left, rect.top, rect.left + width, rect.top + height)
                shape.rewind()
                shape.addRoundRect(bounds, radius, radius, Path.Direction.CW)
                canvas.save()
                canvas.clipPath(shape)
                paint.isFilterBitmap = true
                canvas.drawBitmap(image, null, bounds, paint)
                canvas.restore()
                return
            }
            paint.color = palette.cardBackground
            canvas.drawRoundRect(rect, radius, radius, paint)
            val text = context.textPaint(context.small, palette.secondaryText)
            val shown = TextUtils.ellipsize(label(card.block, context.resources), text, rect.width() - padding * 2, TextUtils.TruncateAt.END)
            val fm = context.fontMetrics(context.small)
            canvas.drawText(shown, 0, shown.length, rect.left + padding, rect.centerY() - (fm.ascent + fm.descent) / 2f, text)
            return
        }

        val tint = tint(card.block, context)
        if (tint != null) {
            paint.color = StyleContext.withAlpha(tint, 0.1f)
            canvas.drawRoundRect(rect, radius, radius, paint)
            shape.rewind()
            shape.addRoundRect(rect, radius, radius, Path.Direction.CW)
            canvas.save()
            canvas.clipPath(shape)
            paint.color = tint
            canvas.drawRect(rect.left, rect.top, rect.left + context.dp(3f), rect.bottom, paint)
            canvas.restore()
        } else {
            paint.color = palette.cardBackground
            canvas.drawRoundRect(rect, radius, radius, paint)
            val line = context.hairline
            bounds.set(rect)
            bounds.inset(line / 2, line / 2)
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = line
            paint.color = palette.cardBorder
            canvas.drawRoundRect(bounds, radius, radius, paint)
        }

        val inner = rect.width() - padding * 2
        if (inner <= 0f) return
        var y = rect.top + padding
        val labelFont = Font(context.small.face.copy(weight = 700), context.small.size)
        drawLine(canvas, label(card.block, context.resources), labelFont, tint ?: palette.secondaryText, rect.left + padding, y, inner, context)
        y += context.lineHeightOf(context.small) + context.dp(GAP)
        val font = previewFont(card.block, context)
        val lineHeight = context.lineHeightOf(font)
        for (line in preview(card.block)) {
            drawLine(canvas, line, font, palette.text, rect.left + padding, y, inner, context)
            y += lineHeight
        }
    }

    /** One line of text whose top is at [y], cut short with an ellipsis. */
    private fun drawLine(canvas: Canvas, line: String, font: Font, color: Int, x: Float, y: Float, width: Float, context: StyleContext) {
        val paint = context.textPaint(font, color)
        val shown = TextUtils.ellipsize(line.replace('\t', ' '), paint, width, TextUtils.TruncateAt.END)
        canvas.drawText(shown, 0, shown.length, x, y + context.metrics(font).ascent, paint)
    }
}

/**
 * Loads pictures for image cards: over https, or from a file the app
 * allows. Each is decoded and scaled down off the main thread, and kept
 * while the cache has room.
 */
internal class ImageLoader {
    private val cache = object : LruCache<String, Bitmap>(CACHE_BYTES) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.allocationByteCount
    }
    private val loading = HashSet<String>()
    private val failed = HashSet<String>()
    private val main = Handler(Looper.getMainLooper())

    /** Called on the main thread once a picture is ready. */
    var onLoad: ((String) -> Unit)? = null

    /** The picture if it's ready; otherwise it starts loading and is null. */
    fun image(url: String): Bitmap? {
        cache.get(url)?.let { return it }
        if (url in loading || url in failed) return null
        loading.add(url)
        executor.execute {
            val image = try {
                read(url)?.let(::decode)
            } catch (_: Exception) {
                null
            } catch (_: OutOfMemoryError) {
                null
            }
            main.post {
                loading.remove(url)
                if (image == null) {
                    failed.add(url)
                } else {
                    cache.put(url, image)
                    onLoad?.invoke(url)
                }
            }
        }
        return null
    }

    fun forgetFailures() {
        failed.clear()
    }

    private fun read(url: String): ByteArray? {
        val uri = URI(url)
        if (uri.scheme.equals("file", ignoreCase = true)) return File(uri).inputStream().use(::readLimited)
        val connection = uri.toURL().openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = TIMEOUT
            connection.readTimeout = TIMEOUT
            connection.instanceFollowRedirects = true
            if (connection.responseCode !in 200 until 300) return null
            return connection.inputStream.use(::readLimited)
        } finally {
            connection.disconnect()
        }
    }

    private fun readLimited(input: InputStream): ByteArray? {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            out.write(buffer, 0, count)
            if (out.size() > MAX_BYTES) return null
        }
        return out.toByteArray()
    }

    companion object {
        private const val CACHE_BYTES = 48 * 1024 * 1024
        private const val MAX_BYTES = 40 * 1024 * 1024
        private const val TIMEOUT = 20_000
        private const val LONGEST = 1600

        private val executor: ExecutorService = Executors.newFixedThreadPool(2) { runnable ->
            Thread(runnable, "quietmark-images").apply { isDaemon = true }
        }

        /**
         * Scales a picture down to at most 1600 pixels on its long side,
         * which is more than a card shows, so a camera photo doesn't sit in
         * memory whole.
         */
        fun decode(data: ByteArray): Bitmap? {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
            val longest = max(bounds.outWidth, bounds.outHeight)
            if (longest <= 0) return null
            var sample = 1
            while (longest / (sample * 2) >= LONGEST) sample *= 2
            val options = BitmapFactory.Options().apply { inSampleSize = sample }
            val bitmap = BitmapFactory.decodeByteArray(data, 0, data.size, options) ?: return null
            val side = max(bitmap.width, bitmap.height)
            if (side <= LONGEST) return bitmap
            val factor = LONGEST.toFloat() / side
            val scaled = Bitmap.createScaledBitmap(
                bitmap, max(1, (bitmap.width * factor).toInt()), max(1, (bitmap.height * factor).toInt()), true,
            )
            if (scaled !== bitmap) bitmap.recycle()
            return scaled
        }
    }
}
