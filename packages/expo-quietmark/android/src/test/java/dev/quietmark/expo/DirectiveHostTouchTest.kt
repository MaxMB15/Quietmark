// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

import android.view.View
import android.widget.FrameLayout
import com.facebook.react.uimanager.TouchTargetHelper
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Which React view a touch reaches. React Native finds it by walking the
 * views itself, last child first, and doesn't skip hidden ones. The editor
 * hides a host that is out of sight where it last placed it, and a new
 * host until it places it, so a hidden host often lies over a shown one.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DirectiveHostTouchTest {
    private val context = RuntimeEnvironment.getApplication()

    // The editor's view: its text fills it and the hosts lie over the text.
    private val editor = FrameLayout(context).apply {
        id = EDITOR
        addView(View(context))
        getChildAt(0).layout(0, 0, 400, 800)
        layout(0, 0, 400, 800)
    }

    /** A host at [y] holding a React view with [tag], as the editor placed it. */
    private fun host(tag: Int, y: Float, visibility: Int = View.VISIBLE): DirectiveHost {
        val host = DirectiveHost(context, tag.toLong())
        val content = View(context).apply { id = tag }
        host.addView(content)
        editor.addView(host)
        host.layout(0, 0, 400, 100)
        content.layout(0, 0, 400, 100)
        host.translationY = y
        host.visibility = visibility
        return host
    }

    private fun target(x: Float, y: Float) = TouchTargetHelper.findTargetTagForTouch(x, y, editor)

    @Test
    fun aTapOnAShownViewReachesItOverAHiddenOne() {
        host(SHOWN, 300f)
        // Scrolled out of sight from where the shown one is now.
        host(HIDDEN, 300f, View.INVISIBLE)
        assertEquals(SHOWN, target(50f, 350f))
    }

    @Test
    fun aHostWaitingToBePlacedTakesNoTap() {
        // A new host waits at the top until the editor places it.
        val waiting = host(HIDDEN, 0f, View.INVISIBLE)
        assertEquals(EDITOR, target(50f, 50f))
        waiting.visibility = View.VISIBLE
        assertEquals(HIDDEN, target(50f, 50f))
    }

    @Test
    fun aTapBesideTheViewsReachesTheText() {
        host(SHOWN, 300f)
        assertEquals(EDITOR, target(50f, 500f))
    }

    private companion object {
        const val EDITOR = 1
        const val SHOWN = 10
        const val HIDDEN = 20
    }
}
