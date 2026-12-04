// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

import android.annotation.SuppressLint
import android.content.Context
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference

// Experimental: the app's React views laid inside the editor's text. The
// shapes here are private and will change.

/**
 * A React view the app renders for a hosted item. React Native creates it
 * as the editor's child; the editor moves it into a [SlotHost] in the
 * text, where it keeps the size React gives it.
 */
class QuietmarkSlotView(context: Context, appContext: AppContext) :
    ExpoView(context, appContext),
    ReactPointerEventsView {

    var slotId = ""
    private var ownerRef: WeakReference<QuietmarkEditorView>? = null
    var owner: QuietmarkEditorView?
        get() = ownerRef?.get()
        set(value) {
            ownerRef = value?.let { WeakReference(it) }
        }

    /** As the app set it: `none` lets taps through to the text. */
    override var pointerEvents: PointerEvents = PointerEvents.AUTO

    // React Native sets this view's size and its children's places, as it
    // does for its own views.
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {}

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        owner?.slotDidResize(this)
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
 * The view the editor lays in its text for one hosted item. It holds the
 * item's React view at its top left and takes that view's size. Touches go
 * through to the text unless the app made the view interactive.
 */
@SuppressLint("ViewConstructor")
class SlotHost(context: Context, val id: String) :
    ViewGroup(context),
    ReactPointerEventsView {
    var slot: QuietmarkSlotView? = null
        private set

    /** Where React Native last heard the slot is, in dp. */
    var publishedX = Double.NaN
    var publishedY = Double.NaN

    val interactive: Boolean
        get() = slot?.pointerEvents.let { it != null && it != PointerEvents.NONE }

    init {
        clipChildren = false
    }

    // React Native finds a touch's React view by walking the views itself
    // and doesn't skip hidden ones. The editor hides a host out of sight
    // where it last placed it, often where another one shows now.
    override val pointerEvents: PointerEvents
        get() = if (visibility == VISIBLE) PointerEvents.BOX_NONE else PointerEvents.NONE

    fun mount(slot: QuietmarkSlotView) {
        val old = this.slot
        if (old != null && old !== slot) removeView(old)
        this.slot = slot
        if (slot.parent !== this) {
            (slot.parent as? ViewGroup)?.removeView(slot)
            addView(slot)
        }
    }

    fun unmount(slot: QuietmarkSlotView) {
        if (this.slot !== slot) return
        removeView(slot)
        this.slot = null
    }

    // The editor measures the host at the text's width for a block, and
    // freely for an inline item; the slot's height, and width when free,
    // are what React gave it.
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val slot = slot
        fun size(spec: Int, own: Int) =
            if (MeasureSpec.getMode(spec) == MeasureSpec.EXACTLY) MeasureSpec.getSize(spec) else own
        setMeasuredDimension(size(widthMeasureSpec, slot?.width ?: 0), size(heightMeasureSpec, slot?.height ?: 0))
    }

    // React Native lays the slot out.
    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {}

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (!interactive) return false
        super.dispatchTouchEvent(event)
        // The text under it doesn't take the touch, whether or not a
        // native view in the slot did.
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
