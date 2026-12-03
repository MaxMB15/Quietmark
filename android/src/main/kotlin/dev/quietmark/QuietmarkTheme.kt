// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import androidx.annotation.ColorInt

/**
 * The colors the editor draws with in one appearance.
 *
 * The defaults are the iOS system colors, so the editor reads the same on
 * both platforms; an app sets its own to match its design.
 */
data class QuietmarkPalette(
    @param:ColorInt val text: Int,
    /** Syntax that shows while the caret is on it, and list numbers. */
    @param:ColorInt val syntax: Int,
    @param:ColorInt val secondaryText: Int,
    @param:ColorInt val placeholder: Int,
    @param:ColorInt val link: Int,
    @param:ColorInt val accent: Int,
    @param:ColorInt val codeBackground: Int,
    @param:ColorInt val inlineCodeBackground: Int,
    @param:ColorInt val quoteBar: Int,
    @param:ColorInt val rule: Int,
    @param:ColorInt val tableGrid: Int,
    @param:ColorInt val tableHeaderBackground: Int,
    @param:ColorInt val cardBackground: Int,
    @param:ColorInt val cardBorder: Int,
    @param:ColorInt val highlight: Int,
    /**
     * Callout tints by kind, in lower case. A kind missing here uses the
     * accent.
     */
    val calloutTints: Map<String, Int>,
) {
    @ColorInt
    fun calloutTint(kind: String): Int = calloutTints[kind.lowercase()] ?: accent

    companion object {
        val LIGHT = QuietmarkPalette(
            text = argb(255, 0, 0, 0),
            syntax = argb(77, 60, 60, 67),
            secondaryText = argb(153, 60, 60, 67),
            placeholder = argb(77, 60, 60, 67),
            link = argb(255, 0, 122, 255),
            accent = argb(255, 0, 122, 255),
            codeBackground = argb(41, 120, 120, 128),
            inlineCodeBackground = argb(31, 118, 118, 128),
            quoteBar = argb(255, 199, 199, 204),
            rule = argb(74, 60, 60, 67),
            tableGrid = argb(74, 60, 60, 67),
            tableHeaderBackground = argb(20, 116, 116, 128),
            cardBackground = argb(255, 242, 242, 247),
            cardBorder = argb(74, 60, 60, 67),
            highlight = argb(89, 255, 204, 0),
            calloutTints = mapOf(
                "note" to argb(255, 0, 122, 255),
                "tip" to argb(255, 52, 199, 89),
                "important" to argb(255, 175, 82, 222),
                "warning" to argb(255, 255, 149, 0),
                "caution" to argb(255, 255, 59, 48),
            ),
        )

        val DARK = QuietmarkPalette(
            text = argb(255, 255, 255, 255),
            syntax = argb(77, 235, 235, 245),
            secondaryText = argb(153, 235, 235, 245),
            placeholder = argb(77, 235, 235, 245),
            link = argb(255, 9, 132, 255),
            accent = argb(255, 10, 132, 255),
            codeBackground = argb(82, 120, 120, 128),
            inlineCodeBackground = argb(61, 118, 118, 128),
            quoteBar = argb(255, 72, 72, 74),
            rule = argb(153, 84, 84, 88),
            tableGrid = argb(153, 84, 84, 88),
            tableHeaderBackground = argb(46, 118, 118, 128),
            cardBackground = argb(255, 28, 28, 30),
            cardBorder = argb(153, 84, 84, 88),
            highlight = argb(89, 255, 214, 10),
            calloutTints = mapOf(
                "note" to argb(255, 10, 132, 255),
                "tip" to argb(255, 48, 209, 88),
                "important" to argb(255, 191, 90, 242),
                "warning" to argb(255, 255, 159, 10),
                "caution" to argb(255, 255, 69, 58),
            ),
        )

        private fun argb(alpha: Int, red: Int, green: Int, blue: Int): Int =
            (alpha shl 24) or (red shl 16) or (green shl 8) or blue
    }
}

/**
 * Sizes and the colors for each appearance. The view picks the palette
 * that matches the system's night mode and draws again when it changes; an
 * app that wants one look sets the same palette for both.
 */
data class QuietmarkTheme(
    /** Body text size in sp, before the system's font scale. */
    val baseFontSize: Float = 17f,
    /** How much taller than the font a line is. */
    val lineHeightMultiple: Float = 1.3f,
    val headingScales: List<Float> = listOf(1.75f, 1.45f, 1.25f, 1.12f, 1.05f, 1f),
    val light: QuietmarkPalette = QuietmarkPalette.LIGHT,
    val dark: QuietmarkPalette = QuietmarkPalette.DARK,
) {
    fun palette(night: Boolean): QuietmarkPalette = if (night) dark else light
}
