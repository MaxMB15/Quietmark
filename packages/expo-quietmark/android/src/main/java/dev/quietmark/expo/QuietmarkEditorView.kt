// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

import android.content.Context
import android.content.res.Configuration
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.ViewTreeObserver
import com.facebook.react.bridge.ColorPropConverter
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.uimanager.events.NativeGestureUtil
import dev.quietmark.HostedItem
import dev.quietmark.InlineAtom
import dev.quietmark.MarkStyle
import dev.quietmark.QuietmarkEditText
import dev.quietmark.QuietmarkPalette
import dev.quietmark.QuietmarkTheme
import dev.quietmark.ffi.BlockKind
import dev.quietmark.core.DirectiveIndex
import dev.quietmark.ffi.BlockRule
import dev.quietmark.ffi.DirectiveRule
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Form
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.Options
import dev.quietmark.ffi.TextRange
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
    private val onNativeDirectives by EventDispatcher()

    /** Props from the latest batch that apply together. */
    class PendingProps {
        var defaultValue: String? = null
        var defaultMarks: List<MarkRecord>? = null
        var value: ValueRecord? = null
        var valueChanged = false
        var markStyles: Map<String, MarkStyleRecord>? = null
        var markStylesChanged = false
        var options: OptionsRecord? = null
        var optionsChanged = false
        var theme: ThemeRecord? = null
        var themeChanged = false
        var directives: List<DirectiveSpecRecord> = emptyList()
        var directivesChanged = false
    }

    var props = PendingProps()
    var autoFocus = false
    var openLinks = true
    var editBlockOnPress = true

    /** The text and marks in step with the app's, and the events that tell it of them. */
    private val sync = TextSync(editor, { onNativeChange(it) }, { onNativeSelection(it) })
    private var focusedOnce = false
    private var sentContentSize: Pair<Double, Double>? = null
    private var sizesToContent = false
    private var fittedHeight = 0.0
    private var allowedImageDirectories: List<String> = emptyList()

    /** The theme as the app gave it, kept to resolve again in the other appearance. */
    private var themeRecord: ThemeRecord? = null
    private var themeNight: Boolean? = null

    /** The mark styles as the app gave them, kept for the same reason. */
    private var markStylesRecord: Map<String, MarkStyleRecord>? = null
    private var markStylesNight: Boolean? = null

    /** The options as the app last gave them, before its directives join. */
    private var optionsRecord: OptionsRecord? = null

    /** The directives the app draws, by name. */
    private var specs: Map<String, DirectiveSpecRecord> = emptyMap()
    private val hosts = HashMap<Long, DirectiveHost>()
    private var sentWidth = -1.0

    /**
     * The views React Native gave this view, in its order. The editor
     * holds the directives' views among them in their hosts, so React
     * Native counts its children here rather than in the view itself.
     */
    private val reactChildren = ArrayList<View>()
    val frames = FrameMonitor()

    /** A press that started on a directive's view, until it scrolls the text. */
    private var hostDown: MotionEvent? = null
    private var draggingText = false
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

    // Scrolling and edits move the hosts without React Native knowing.
    // Before each frame draws, it hears where they are now.
    private val originPublisher = ViewTreeObserver.OnPreDrawListener {
        publishOrigins()
        true
    }

    // React Native lays out its own views only. The editor changes its
    // layout as it styles, which needs Android's layout to run.
    override val shouldUseAndroidLayout = true

    private val density get() = resources.displayMetrics.density.toDouble()

    init {
        clipChildren = true
        editor.listener = this
        setContentInset(null)
        addView(editor, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        // The editor lays its hosted views in this view, over itself.
        editor.hostLayer = this
    }

    // This view lays out the editor only: the editor places the
    // directives' hosts, and React Native lays out their views.
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val height = MeasureSpec.getSize(heightMeasureSpec)
        editor.measure(
            MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
        )
        setMeasuredDimension(width, height)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        editor.layout(0, 0, r - l, b - t)
        sendDirectivesIfWider()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        viewTreeObserver.addOnPreDrawListener(originPublisher)
        if (!autoFocus || focusedOnce) return
        focusedOnce = true
        // Focus and the keyboard take once the view is in a window that
        // has laid it out.
        post { if (isAttachedToWindow) editor.beginEditing() }
    }

    override fun onDetachedFromWindow() {
        viewTreeObserver.removeOnPreDrawListener(originPublisher)
        super.onDetachedFromWindow()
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
        if (markStylesRecord != null && night() != markStylesNight) applyMarkStyles(markStylesRecord)
    }

    // MARK: Props

    /**
     * Applies what the batch changed: options and theme first, since both
     * restyle the text, then the text, which styles once with both.
     */
    fun applyProps() {
        val props = this.props
        this.props = PendingProps()
        if (props.optionsChanged) optionsRecord = props.options
        if (props.directivesChanged) setSpecs(props.directives)
        if (props.optionsChanged || props.directivesChanged) {
            val options = options(optionsRecord)
            options.directives = rules(specs)
            if (options != editor.options) editor.options = options
        }
        if (props.themeChanged) applyTheme(props.theme)
        if (props.markStylesChanged) applyMarkStyles(props.markStyles)
        sync.apply(
            if (props.valueChanged) props.value?.let(::value) else null,
            props.defaultValue,
            props.defaultMarks.orEmpty().map(::mark),
        )
        fitToText()
    }

    private fun applyTheme(record: ThemeRecord?) {
        themeRecord = record
        themeNight = night()
        editor.theme = theme(record)
    }

    private fun applyMarkStyles(records: Map<String, MarkStyleRecord>?) {
        markStylesRecord = records
        markStylesNight = night()
        editor.markStyles = records.orEmpty().mapValues { (_, record) ->
            MarkStyle(
                background = color(record.background),
                foreground = color(record.foreground),
                cornerRadius = ((record.radius ?: 0.0).coerceAtLeast(0.0) * density).toFloat(),
            )
        }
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
     * Space around the text, which starts at its edge as on iOS. The
     * default matches the iOS view's.
     */
    fun setContentInset(inset: InsetRecord?) {
        fun px(dp: Double) = (dp * density).roundToInt()
        if (inset == null) {
            editor.setPadding(0, px(8.0), 0, px(8.0))
        } else {
            editor.setPadding(px(inset.left), px(inset.top), px(inset.right), px(inset.bottom))
        }
        fitToText()
    }

    fun setAllowedImageDirectories(paths: List<String>) {
        val allowed = paths.mapNotNull { path ->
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
        if (allowed == allowedImageDirectories) return
        allowedImageDirectories = allowed
        // A picture refused before may load now.
        editor.reloadImages()
    }

    // MARK: Methods

    /** Replaces the text, as the app asked, and tells it the text changed. */
    fun setText(text: String) {
        sync.setText(text)
        fitToText()
    }

    /** Inserts at the selection as typing would, so it undoes. */
    fun insertText(text: String) {
        sync.insertText(text)
        fitToText()
    }

    /** Puts a mark's text in place of the selection, as one undo step. */
    fun insertMark(id: String, kind: String, text: String) {
        sync.insertMark(id, kind, text)
        fitToText()
    }

    /**
     * Replaces the marks and tells nothing. A directive a mark covers
     * reads as plain text, so the height can change.
     */
    fun setMarks(marks: List<MarkRecord>) {
        sync.setMarks(marks.map(::mark))
        fitToText()
    }

    fun setSelection(start: Int, end: Int) = sync.setSelection(start, end)

    // MARK: Events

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
        sync.textChanged()
        fitToText()
    }

    override fun onSelectionChanged(view: QuietmarkEditText) = sync.selectionChanged()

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
        val kind = block.kind
        if (kind is BlockKind.Directive) {
            val entry = editor.directive(block.range.from.toInt(), kind.directive.form)
            val spec = entry?.let(::spec)
            if (entry != null && spec != null) {
                // The card around the app's view: a press there does what
                // one on the view does.
                if (spec.press != "widget") editSource(entry.id)
                return false
            }
        }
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

    // MARK: Directives

    private fun setSpecs(records: List<DirectiveSpecRecord>) {
        // A name given twice takes the later one, as a map would.
        specs = records.associateBy { it.name }
        for (host in hosts.values) {
            val entry = editor.directives.firstOrNull { it.id == host.id } ?: continue
            configure(host, entry, spec(entry) ?: continue)
        }
    }

    private fun spec(entry: DirectiveIndex.Entry): DirectiveSpecRecord? =
        specs[entry.name]?.takeIf { name(entry.form) in it.forms }

    override fun onDirectivesChanged(view: QuietmarkEditText) {
        sendDirectives()
    }

    private val textWidth: Double
        get() = maxOf(editor.width - editor.totalPaddingLeft - editor.totalPaddingRight, 0) / density

    /** A block's view is as wide as the text, so the app hears a new width. */
    private fun sendDirectivesIfWider() {
        if (textWidth == sentWidth || (editor.directives.isEmpty() && sentWidth < 0)) return
        sendDirectives()
    }

    /** Tells the app which directives the text holds and what each reads. */
    private fun sendDirectives() {
        val entries = editor.directives
        sentWidth = textWidth
        val ids = entries.mapTo(HashSet()) { it.id }
        hosts.entries.removeAll { (id, host) -> id !in ids && host.child == null }
        onNativeDirectives(
            mapOf("width" to sentWidth, "directives" to entries.map { mapOf("id" to it.id, "data" to data(it)) }),
        )
    }

    /**
     * Puts the caret where the directive's source is edited from, as a
     * press on its view or the app's `editSource` asks.
     */
    fun editSource(id: Long) {
        if (!editor.editDirectiveSource(id)) return
        sync.selectionChanged()
    }

    override fun viewForBlock(view: QuietmarkEditText, block: DrawnBlock): View? {
        val kind = block.kind as? BlockKind.Directive ?: return null
        return host(block.range.from.toInt(), kind.directive.form)
    }

    override fun viewForAtom(view: QuietmarkEditText, atom: InlineAtom): View? {
        val kind = atom.kind as? InlineAtom.Kind.Directive ?: return null
        return host(atom.start, kind.directive.form)
    }

    /** The host for the directive in [form] whose first character is at [location], if the app draws it. */
    private fun host(location: Int, form: Form): DirectiveHost? {
        val entry = editor.directive(location, form) ?: return null
        val spec = spec(entry) ?: return null
        val host = host(entry.id)
        configure(host, entry, spec)
        return host
    }

    private fun configure(host: DirectiveHost, entry: DirectiveIndex.Entry, spec: DirectiveSpecRecord) {
        host.block = entry.form != Form.TEXT
        host.estimatedHeight = ((spec.estimatedHeight ?: 0.0).coerceAtLeast(0.0) * density).roundToInt()
        host.editsSource = spec.press != "widget"
    }

    private fun host(id: Long): DirectiveHost = hosts.getOrPut(id) {
        DirectiveHost(context, id).also { it.owner = this }
    }

    val reactChildCount: Int get() = reactChildren.size

    fun reactChild(index: Int): View? = reactChildren.getOrNull(index)

    fun addReactChild(child: View, index: Int) {
        reactChildren.add(index.coerceIn(0, reactChildren.size), child)
        if (child is QuietmarkDirectiveView) {
            child.owner = this
            val host = host(child.directiveId)
            host.mount(child)
            host.publishedX = Double.NaN
            host.publishedY = Double.NaN
            publishOrigins()
            reload(child.directiveId)
        } else {
            addView(child)
        }
    }

    fun removeReactChildAt(index: Int) {
        val child = reactChildren.getOrNull(index) ?: return
        removeReactChild(child)
    }

    fun removeReactChild(child: View) {
        reactChildren.remove(child)
        if (child is QuietmarkDirectiveView) {
            child.clearContentOrigin()
            child.owner = null
            val host = hosts[child.directiveId]
            if (host != null) {
                host.unmount(child)
                if (editor.directives.none { it.id == host.id }) hosts.remove(host.id)
            } else {
                (child.parent as? ViewGroup)?.removeView(child)
            }
        } else {
            removeView(child)
        }
    }

    /** React gave the directive's view a new size: lay the text out around it. */
    fun directiveViewDidResize(child: QuietmarkDirectiveView) {
        if (hosts[child.directiveId]?.child === child) reload(child.directiveId)
    }

    /** Lays the text out again around the directive's view at its current size. */
    private fun reload(id: Long) {
        val entry = editor.directives.firstOrNull { it.id == id } ?: return
        val inline = entry.form == Form.TEXT
        editor.reloadHostedViews {
            when (it) {
                is HostedItem.Block -> !inline && it.block.range.from.toInt() == entry.location
                is HostedItem.Atom -> inline && it.atom.start == entry.location
            }
        }
        fitToText()
    }

    /**
     * Tells React Native where each directive's view is now, so a press
     * lands on the view where the text shows it.
     */
    private fun publishOrigins() {
        for (host in hosts.values) {
            val child = host.child ?: continue
            if (host.parent !== this) continue
            val x = (host.left + host.translationX) / density
            val y = (host.top + host.translationY) / density
            if (x == host.publishedX && y == host.publishedY) continue
            host.publishedX = x
            host.publishedY = y
            child.publishContentOrigin(x, y)
        }
    }

    // A drag that starts on a directive's view scrolls the text, as on
    // iOS: the press on the view is cancelled and the editor takes the
    // touch from its start.
    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                hostDown?.recycle()
                hostDown = if (overHost(event.x, event.y)) MotionEvent.obtain(event) else null
                draggingText = false
            }
            MotionEvent.ACTION_MOVE -> {
                val down = hostDown ?: return false
                val dx = event.x - down.x
                val dy = event.y - down.y
                if (abs(dy) > touchSlop && abs(dy) > abs(dx)) {
                    NativeGestureUtil.notifyNativeGestureStarted(this, event)
                    draggingText = true
                    forward(down)
                    forward(event)
                    down.recycle()
                    hostDown = null
                    return true
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                hostDown?.recycle()
                hostDown = null
            }
        }
        return false
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (!draggingText) return super.onTouchEvent(event)
        forward(event)
        if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) {
            draggingText = false
            NativeGestureUtil.notifyNativeGestureEnded(this, event)
        }
        return true
    }

    private fun forward(event: MotionEvent) {
        val copy = MotionEvent.obtain(event)
        copy.offsetLocation(-editor.left.toFloat(), -editor.top.toFloat())
        editor.dispatchTouchEvent(copy)
        copy.recycle()
    }

    private fun overHost(x: Float, y: Float): Boolean = hosts.values.any { host ->
        if (host.parent !== this || host.visibility != View.VISIBLE || host.child == null) return@any false
        val left = host.left + host.translationX
        val top = host.top + host.translationY
        x >= left && x < left + host.width && y >= top && y < top + host.height
    }

    // MARK: Benchmark

    /**
     * Measures frames while the text scrolls end to end and back, or while
     * keys type into the middle of it, and reports the frame times.
     */
    fun benchmark(kind: String, seconds: Double, completion: (Map<String, Any>) -> Unit) {
        val duration = (seconds.coerceIn(0.5, 60.0) * 1_000_000_000).toLong()
        val choreographer = Choreographer.getInstance()
        val phrase = "the quick brown fox \$x^2\$ jumps "
        var typed = 0
        var start = 0L
        var lastKey = 0L
        if (kind == "type") {
            editor.beginEditing()
            val middle = editor.length() / 2
            editor.setSelection(middle)
            editor.text?.replace(middle, middle, "\n\n")
            editor.setSelection(minOf(editor.length() / 2 + 1, editor.length()))
        } else {
            editor.scrollTo(0, 0)
        }
        frames.start()
        val step = object : Choreographer.FrameCallback {
            override fun doFrame(now: Long) {
                if (start == 0L) start = now
                val elapsed = now - start
                if (elapsed >= duration) {
                    frames.stop()
                    val report = frames.report(this@QuietmarkEditorView)
                    report["kind"] = kind
                    report["typed"] = typed
                    completion(report)
                    return
                }
                if (kind == "type") {
                    if (now - lastKey >= 60_000_000L) {
                        lastKey = now
                        val editable = editor.text
                        if (editable != null) {
                            val letter = phrase[typed % phrase.length].toString()
                            val began = System.nanoTime()
                            val from = minOf(editor.selectionStart, editor.selectionEnd).coerceAtLeast(0)
                            val to = maxOf(editor.selectionStart, editor.selectionEnd).coerceAtLeast(0)
                            editable.replace(from, to, letter)
                            frames.record((System.nanoTime() - began) / 1_000_000.0)
                            typed += 1
                        }
                    }
                } else {
                    val layout = editor.layout
                    val range = if (layout == null) 0 else maxOf(
                        layout.height + editor.totalPaddingTop + editor.totalPaddingBottom - editor.height, 0,
                    )
                    val half = duration / 2.0
                    val progress = if (elapsed < half) elapsed / half else 2 - elapsed / half
                    val began = System.nanoTime()
                    editor.scrollTo(0, (range * progress).roundToInt())
                    frames.record((System.nanoTime() - began) / 1_000_000.0)
                }
                choreographer.postFrameCallback(this)
            }
        }
        choreographer.postFrameCallback(step)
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
        fun value(record: ValueRecord) = AppValue(record.text, record.marks?.map(::mark), record.eventCount)

        fun mark(record: MarkRecord): Mark {
            // A negative offset lands past the text, so the editor leaves
            // the mark out.
            fun offset(value: Int) = if (value < 0) UInt.MAX_VALUE else value.toUInt()
            return Mark(record.id, TextRange(offset(record.range.from), offset(record.range.to)), record.kind)
        }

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

        fun rules(specs: Map<String, DirectiveSpecRecord>): List<DirectiveRule> =
            specs.keys.sorted().map { name -> DirectiveRule(name, specs.getValue(name).forms.mapNotNull(::form)) }

        fun form(name: String): Form? = when (name) {
            "container" -> Form.CONTAINER
            "leaf" -> Form.LEAF
            "text" -> Form.TEXT
            else -> null
        }

        fun name(form: Form): String = when (form) {
            Form.CONTAINER -> "container"
            Form.LEAF -> "leaf"
            Form.TEXT -> "text"
        }

        /**
         * A directive as the app reads it, with offsets in UTF-16 units
         * from its first character.
         */
        fun data(entry: DirectiveIndex.Entry): Map<String, Any?> {
            val directive = entry.directive
            fun range(range: TextRange) = mapOf("from" to range.from.toInt(), "to" to range.to.toInt())
            val attributes = directive.attributes
            return mapOf(
                "name" to directive.name,
                "form" to name(directive.form),
                "range" to range(directive.range),
                "label" to directive.label?.let { mapOf("text" to it.text, "range" to range(it.range)) },
                "attributes" to mapOf(
                    "id" to attributes.id,
                    "classes" to attributes.classes,
                    "pairs" to attributes.pairs.map { listOf(it.key, it.value) },
                ),
                "rawAttributes" to directive.rawAttributes,
                "body" to directive.body?.let(::range),
                "caret" to directive.caret.toInt(),
                "source" to entry.source,
                "content" to entry.content,
            )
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
