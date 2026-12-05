// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

import android.annotation.SuppressLint
import android.content.Context
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference
import kotlin.math.abs

/**
 * The React view the app renders for one directive. React Native creates
 * it as the editor's child; the editor moves it into a [DirectiveHost] in
 * the text, where it keeps the size React gives it.
 */
class QuietmarkDirectiveView(context: Context, appContext: AppContext) :
    ExpoView(context, appContext),
    ReactPointerEventsView {

    var directiveId = 0L
    private var ownerRef: WeakReference<QuietmarkEditorView>? = null
    var owner: QuietmarkEditorView?
        get() = ownerRef?.get()
        set(value) {
            ownerRef = value?.let { WeakReference(it) }
        }

    /** `auto` for a widget, whose controls take presses, and `none` otherwise. */
    override var pointerEvents: PointerEvents = PointerEvents.AUTO

    // React Native sets this view's size and its children's places, as it
    // does for its own views.
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {}

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        owner?.directiveViewDidResize(this)
    }

    /**
     * Tells React Native where the view sits in the editor, in dp, so
     * `measure` and a pressable's press area see the place the text gave
     * it rather than its layout's.
     */
    fun publishContentOrigin(x: Double, y: Double) {
        shadowNodeProxy.setContentOrigin(x, y)
    }

    fun clearContentOrigin() {
        shadowNodeProxy.clearContentOrigin()
    }
}

/**
 * The view the editor lays in its text for one directive. It holds the
 * directive's React view at its top left and takes that view's size. A
 * widget's view takes the touches on it. Otherwise a tap puts the caret
 * in the directive's source.
 */
@SuppressLint("ViewConstructor")
class DirectiveHost(context: Context, val id: Long) :
    ViewGroup(context),
    ReactPointerEventsView {
    var child: QuietmarkDirectiveView? = null
        private set
    private var ownerRef: WeakReference<QuietmarkEditorView>? = null
    var owner: QuietmarkEditorView?
        get() = ownerRef?.get()
        set(value) {
            ownerRef = value?.let { WeakReference(it) }
        }

    /** A container or a leaf, drawn as a block across the text. */
    var block = false

    /** The height in pixels a block keeps before React sizes its view, or 0 for a line's height. */
    var estimatedHeight = 0
    var editsSource = true

    /** Where React Native last heard the view is, in dp. */
    var publishedX = Double.NaN
    var publishedY = Double.NaN

    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var downX = 0f
    private var downY = 0f
    private var downTime = 0L
    private var tapping = false

    init {
        clipChildren = false
    }

    // React Native finds a touch's React view by walking the views itself
    // and doesn't skip hidden ones. The editor hides a host out of sight
    // where it last placed it, often where another one shows now.
    override val pointerEvents: PointerEvents
        get() = if (visibility == VISIBLE) PointerEvents.BOX_NONE else PointerEvents.NONE

    fun mount(child: QuietmarkDirectiveView) {
        val old = this.child
        if (old != null && old !== child) removeView(old)
        this.child = child
        if (child.parent !== this) {
            (child.parent as? ViewGroup)?.removeView(child)
            addView(child)
        }
    }

    fun unmount(child: QuietmarkDirectiveView) {
        if (this.child !== child) return
        removeView(child)
        this.child = null
    }

    // The editor measures the host at the text's width for a block, and
    // freely for one in a sentence. Until React sizes the view, a block
    // keeps its estimated height, and a size of 0 leaves the editor a
    // line's height for a block and the label's width in a sentence.
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val child = child
        fun size(spec: Int, own: Int) =
            if (MeasureSpec.getMode(spec) == MeasureSpec.EXACTLY) MeasureSpec.getSize(spec) else own
        val height = child?.height?.takeIf { it > 0 } ?: if (block) estimatedHeight else 0
        setMeasuredDimension(size(widthMeasureSpec, child?.width ?: 0), size(heightMeasureSpec, height))
    }

    // React Native lays the view out.
    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {}

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (child == null) return false
        if (!editsSource) {
            super.dispatchTouchEvent(event)
            // The text under it doesn't take the touch, whether or not a
            // native view in the widget did.
            return true
        }
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x
                downY = event.y
                downTime = event.eventTime
                tapping = true
            }
            MotionEvent.ACTION_MOVE ->
                if (abs(event.x - downX) > touchSlop || abs(event.y - downY) > touchSlop) tapping = false
            MotionEvent.ACTION_UP -> {
                if (tapping && event.eventTime - downTime < ViewConfiguration.getLongPressTimeout()) {
                    owner?.editSource(id)
                }
                tapping = false
            }
            MotionEvent.ACTION_CANCEL -> tapping = false
        }
        return true
    }
}

/** Frame times while it runs, for measuring scrolling and typing. */
class FrameMonitor : Choreographer.FrameCallback {
    private var running = false
    private var last = 0L
    private val intervals = ArrayList<Double>()
    private val work = ArrayList<Double>()

    fun start() {
        stop()
        intervals.clear()
        work.clear()
        last = 0
        running = true
        Choreographer.getInstance().postFrameCallback(this)
    }

    fun stop() {
        if (!running) return
        running = false
        Choreographer.getInstance().removeFrameCallback(this)
    }

    /**
     * Records main-thread work outside the frame clock, such as the time
     * one keystroke takes.
     */
    fun record(milliseconds: Double) {
        if (running) work.add(milliseconds)
    }

    override fun doFrame(frameTimeNanos: Long) {
        if (!running) return
        if (last > 0) intervals.add((frameTimeNanos - last) / 1_000_000.0)
        last = frameTimeNanos
        Choreographer.getInstance().postFrameCallback(this)
    }

    fun report(view: View): MutableMap<String, Any> {
        val rate = view.display?.refreshRate?.takeIf { it > 0 } ?: 60f
        val target = 1000.0 / rate
        fun stats(values: List<Double>): MutableMap<String, Any> {
            if (values.isEmpty()) return mutableMapOf("count" to 0)
            val sorted = values.sorted()
            fun p(q: Double) = sorted[minOf(((sorted.size - 1) * q).toInt(), sorted.size - 1)]
            return mutableMapOf(
                "count" to values.size, "mean" to values.sum() / values.size, "p50" to p(0.5), "p95" to p(0.95),
                "p99" to p(0.99), "max" to sorted.last(),
            )
        }
        val frames = stats(intervals)
        frames["targetMs"] = target
        frames["long"] = intervals.count { it > target * 1.5 }
        return mutableMapOf("frames" to frames, "work" to stats(work))
    }
}
