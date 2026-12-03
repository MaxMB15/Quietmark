// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

import android.content.Context
import android.content.res.Configuration
import com.facebook.react.bridge.ColorPropConverter
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import dev.quietmark.QuietmarkEditText
import dev.quietmark.QuietmarkPalette
import dev.quietmark.QuietmarkTheme
import dev.quietmark.ffi.BlockKind
import dev.quietmark.ffi.BlockRule
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.messageOptions
import dev.quietmark.ffi.noteOptions
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.types.ColorCompat
import expo.modules.kotlin.types.ColorTypeConverter
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.net.URI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.roundToInt

/**
 * The editor as a React Native view: a [QuietmarkEditText] that fills it,
 * with the editor's callbacks sent on as events.
 */
class QuietmarkEditorView(context: Context, appContext: AppContext) :
    ExpoView(context, appContext),
    QuietmarkEditText.Listener {

    val editor = QuietmarkEditText(context)

    // Expo finds these by their names.
    private val onNativeChange by EventDispatcher()
    private val onNativeSelection by EventDispatcher()
    private val onNativeBlockPress by EventDispatcher()
    private val onNativeLinkPress by EventDispatcher()
    private val onNativeFocus by EventDispatcher()
    private val onNativeBlur by EventDispatcher()
    private val onNativeContentSize by EventDispatcher()

    /** Props from the latest batch that apply together. */
    class PendingProps {
        var defaultValue: String? = null
        var value: ValueRecord? = null
        var valueChanged = false
        var options: OptionsRecord? = null
        var optionsChanged = false
        var theme: ThemeRecord? = null
        var themeChanged = false
    }

    var props = PendingProps()
    var autoFocus = false
    var openLinks = true
    var editBlockOnPress = true

    /**
     * How many changes the view has sent. A `value` carries the count the
     * app had seen, and one older than the latest change is dropped: the
     * app hasn't seen the typing yet, and setting it would undo it.
     */
    private var eventCount = 0
    private var startedText = false
    private var focusedOnce = false
    private var sentSelection: Pair<Int, Int>? = null
    private var sentContentSize: Pair<Double, Double>? = null
    private var sizesToContent = false
    private var fittedHeight = 0.0
    private var allowedImageDirectories: List<String> = emptyList()

    /** The theme as the app gave it, kept to resolve again in the other appearance. */
    private var themeRecord: ThemeRecord? = null
    private var themeNight: Boolean? = null

    // React Native lays out its own views only. The editor changes its
    // layout as it styles, which needs Android's layout to run.
    override val shouldUseAndroidLayout = true

    private val density get() = resources.displayMetrics.density.toDouble()

    init {
        clipChildren = true
        editor.listener = this
        setContentInset(null)
        addView(editor, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (!autoFocus || focusedOnce) return
        focusedOnce = true
        // Focus and the keyboard take once the view is in a window that
        // has laid it out.
        post { if (isAttachedToWindow) editor.beginEditing() }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        sendContentSize()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // A PlatformColor resolves for one appearance at a time. This runs
        // before the editor hears of the change, so the editor restyles
        // once, with the new colors.
        if (themeRecord != null && night() != themeNight) applyTheme(themeRecord)
    }

    // MARK: Props

    /**
     * Applies what the batch changed: options and theme first, since both
     * restyle the text, then the text, which styles once with both.
     */
    fun applyProps() {
        val props = this.props
        this.props = PendingProps()
        if (props.optionsChanged) {
            val options = options(props.options)
            if (options != editor.options) editor.options = options
        }
        if (props.themeChanged) applyTheme(props.theme)
        val value = props.value
        if (props.valueChanged && value != null) {
            startedText = true
            if (value.eventCount >= eventCount && value.text != editor.markdown) {
                editor.markdown = value.text
                sendSelectionIfMoved()
            }
        } else if (!startedText) {
            startedText = true
            props.defaultValue?.takeIf { it.isNotEmpty() }?.let { editor.markdown = it }
        }
        fitToText()
    }

    private fun applyTheme(record: ThemeRecord?) {
        themeRecord = record
        themeNight = night()
        editor.theme = theme(record)
    }

    private fun night(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    fun setScrollEnabled(enabled: Boolean) {
        // A view that doesn't scroll grows with its text instead.
        sizesToContent = !enabled
        fittedHeight = 0.0
        editor.isVerticalScrollBarEnabled = enabled
        fitToText()
    }

    /**
     * Space around the text. The default and the extra 5 at each side
     * match the iOS view, whose text container has its own padding.
     */
    fun setContentInset(inset: InsetRecord?) {
        fun px(dp: Double) = (dp * density).roundToInt()
        if (inset == null) {
            editor.setPadding(px(5.0), px(8.0), px(5.0), px(8.0))
        } else {
            editor.setPadding(px(inset.left + 5), px(inset.top), px(inset.right + 5), px(inset.bottom))
        }
        fitToText()
    }

    fun setAllowedImageDirectories(paths: List<String>) {
        allowedImageDirectories = paths.mapNotNull { path ->
            val file = try {
                if (path.startsWith("file:")) File(URI(path)) else File(path)
            } catch (_: Exception) {
                return@mapNotNull null
            }
            val resolved = try {
                file.canonicalPath
            } catch (_: Exception) {
                return@mapNotNull null
            }
            if (resolved.endsWith("/")) resolved else "$resolved/"
        }
    }

    // MARK: Methods

    /** Replaces the text, as the app asked, and tells it the text changed. */
    fun setText(text: String) {
        startedText = true
        editor.markdown = text
        sendChange()
        sendSelectionIfMoved()
        fitToText()
    }

    /** Inserts at the selection as typing would, so it undoes. */
    fun insertText(text: String) {
        val before = eventCount
        editor.insertMarkdown(text)
        // The editor may already have reported the change.
        if (eventCount == before) sendChange()
        sendSelectionIfMoved()
        fitToText()
    }

    fun setSelection(start: Int, end: Int) {
        val length = editor.length()
        val from = minOf(start, end).coerceIn(0, length)
        val to = maxOf(start, end).coerceIn(0, length)
        editor.setSelection(from, to)
        sendSelectionIfMoved()
    }

    // MARK: Events

    private fun sendChange() {
        eventCount += 1
        onNativeChange(mapOf("text" to editor.markdown, "eventCount" to eventCount))
    }

    private fun sendSelectionIfMoved() {
        val start = minOf(editor.selectionStart, editor.selectionEnd)
        val end = maxOf(editor.selectionStart, editor.selectionEnd)
        if (start < 0) return
        val range = start to end
        if (range == sentSelection) return
        sentSelection = range
        onNativeSelection(mapOf("start" to start, "end" to end))
    }

    private fun sendContentSize() {
        val height = editor.contentHeight
        if (height < 0 || width <= 0) return
        val size = width / density to height / density
        if (size == sentContentSize) return
        sentContentSize = size
        onNativeContentSize(mapOf("width" to size.first, "height" to size.second))
    }

    /**
     * Without scrolling the view is as tall as its text, and the width
     * stays the layout's.
     */
    private fun fitToText() {
        if (!sizesToContent || width <= 0) return
        val content = editor.contentHeight
        if (content < 0) return
        val height = ceil(content / density)
        if (abs(height - fittedHeight) < 0.5) return
        fittedHeight = height
        // NaN leaves the width to the layout.
        shadowNodeProxy.setViewSize(Double.NaN, height)
    }

    override fun onMarkdownChanged(view: QuietmarkEditText) {
        sendChange()
        sendSelectionIfMoved()
        fitToText()
    }

    override fun onSelectionChanged(view: QuietmarkEditText) {
        sendSelectionIfMoved()
    }

    override fun onEditingChanged(view: QuietmarkEditText, editing: Boolean) {
        if (editing) onNativeFocus(emptyMap()) else onNativeBlur(emptyMap())
    }

    override fun onContentHeightChanged(view: QuietmarkEditText, height: Int) {
        // Syntax that shows or hides with the caret can change the height.
        sendContentSize()
        fitToText()
    }

    override fun onLinkPressed(view: QuietmarkEditText, url: String) {
        onNativeLinkPress(mapOf("url" to url))
        if (openLinks) QuietmarkEditText.openLink(context, url)
    }

    override fun onBlockPressed(view: QuietmarkEditText, block: DrawnBlock): Boolean {
        onNativeBlockPress(payload(block))
        return editBlockOnPress
    }

    override fun allowsFileUrl(view: QuietmarkEditText, url: String): Boolean {
        val path = try {
            File(URI(url)).canonicalPath
        } catch (_: Exception) {
            return false
        }
        return allowedImageDirectories.any { path.startsWith(it) }
    }

    // MARK: Conversions

    private fun theme(record: ThemeRecord?): QuietmarkTheme {
        val theme = QuietmarkTheme()
        record ?: return theme
        var light = theme.light
        var dark = theme.dark
        fun set(value: Any?, change: (QuietmarkPalette, Int) -> QuietmarkPalette) {
            val color = color(value) ?: return
            light = change(light, color)
            dark = change(dark, color)
        }
        set(record.text) { p, c -> p.copy(text = c) }
        set(record.syntax) { p, c -> p.copy(syntax = c) }
        set(record.secondaryText) { p, c -> p.copy(secondaryText = c) }
        set(record.placeholder) { p, c -> p.copy(placeholder = c) }
        set(record.link) { p, c -> p.copy(link = c) }
        set(record.accent) { p, c -> p.copy(accent = c) }
        set(record.codeBackground) { p, c -> p.copy(codeBackground = c) }
        set(record.inlineCodeBackground) { p, c -> p.copy(inlineCodeBackground = c) }
        set(record.quoteBar) { p, c -> p.copy(quoteBar = c) }
        set(record.rule) { p, c -> p.copy(rule = c) }
        set(record.tableGrid) { p, c -> p.copy(tableGrid = c) }
        set(record.tableHeaderBackground) { p, c -> p.copy(tableHeaderBackground = c) }
        set(record.cardBackground) { p, c -> p.copy(cardBackground = c) }
        set(record.cardBorder) { p, c -> p.copy(cardBorder = c) }
        set(record.highlight) { p, c -> p.copy(highlight = c) }
        for ((kind, value) in record.calloutTints.orEmpty()) {
            set(value) { p, c -> p.copy(calloutTints = p.calloutTints + (kind.lowercase() to c)) }
        }
        return theme.copy(
            baseFontSize = record.baseFontSize?.takeIf { it > 0 }?.toFloat() ?: theme.baseFontSize,
            lineHeightMultiple = record.lineHeightMultiple?.takeIf { it > 0 }?.toFloat() ?: theme.lineHeightMultiple,
            light = light,
            dark = dark,
        )
    }

    /**
     * A color as React Native sends it. A `PlatformColor` resolves against
     * this view's context, in the appearance it has now; the rest are the
     * same in light and dark. One that doesn't resolve keeps the default.
     */
    private fun color(value: Any?): Int? = try {
        when (value) {
            null -> null
            // processColor gives ARGB as an unsigned number.
            is Number -> value.toLong().toInt()
            is String -> ColorCompat.toArgb(ColorTypeConverter().convert(value, appContext))
            is ReadableMap -> resourceColor(value.getArray("resource_paths")?.toArrayList())
            is Map<*, *> -> resourceColor(value["resource_paths"] as? List<*>)
            else -> null
        }
    } catch (_: Exception) {
        null
    }

    private fun resourceColor(paths: List<*>?): Int? =
        paths?.firstNotNullOfOrNull { ColorPropConverter.resolveResourcePath(context, it as? String) }

    companion object {
        fun options(record: OptionsRecord?): Options {
            record ?: return noteOptions()
            val options = if (record.preset == "message") messageOptions() else noteOptions()
            record.foldLines?.let { options.foldLines = it }
            record.bullets?.let { options.bullets = it }
            record.tasks?.let { options.tasks = it }
            record.math?.let { options.math = it }
            record.images?.let { options.images = it }
            record.html?.let { options.html = it }
            record.blocks?.let { blocks ->
                options.blocks = blocks.mapNotNull { rule ->
                    rule.fence?.let { BlockRule.Fence(it) } ?: rule.directive?.let { BlockRule.Directive(it) }
                }
            }
            return options
        }

        /**
         * A pressed block as the app reads it, with offsets in UTF-16 units
         * as JavaScript counts them.
         */
        fun payload(block: DrawnBlock): Map<String, Any> {
            val payload = mutableMapOf<String, Any>(
                "source" to block.source,
                "range" to mapOf("start" to block.range.from.toInt(), "end" to block.range.to.toInt()),
                "first" to block.firstLine.toInt(),
                "last" to block.lastLine.toInt(),
                "caret" to block.caret.toInt(),
            )
            when (val kind = block.kind) {
                is BlockKind.Math -> payload["kind"] = "math"
                is BlockKind.Image -> {
                    payload["kind"] = "image"
                    payload["url"] = kind.url
                    payload["alt"] = kind.alt
                }
                is BlockKind.Callout -> {
                    payload["kind"] = "callout"
                    payload["callout"] = kind.kind
                }
                is BlockKind.Html -> payload["kind"] = "html"
                is BlockKind.Fence -> {
                    payload["kind"] = "fence"
                    payload["info"] = kind.info
                }
                is BlockKind.Directive -> {
                    payload["kind"] = "directive"
                    payload["name"] = kind.name
                    payload["attributes"] = kind.attributes
                }
            }
            return payload
        }
    }
}
