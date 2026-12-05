// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import androidx.annotation.ColorInt

/**
 * How a kind of mark draws: a rounded fill behind its text and the
 * text's own color. Neither changes the text's size, so a mark wraps and
 * moves as plain text would. `null` leaves that part as the text has it.
 */
data class MarkStyle(
    @param:ColorInt val background: Int? = null,
    @param:ColorInt val foreground: Int? = null,
    /** In pixels. */
    val cornerRadius: Float = 0f,
)
