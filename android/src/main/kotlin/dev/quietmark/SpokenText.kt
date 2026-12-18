// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.content.res.Resources
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ReplacementSpan
import android.text.style.TtsSpan
import dev.quietmark.core.Utf16Range
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.LinkTarget
import kotlin.math.max
import kotlin.math.min

/**
 * The styled text as a screen reader should say it. It keeps every
 * character, since a service moves the caret and reads by offsets into
 * it, and puts speech spans over what draws as something else: nothing for
 * a hidden marker, the state for a task's box, the level for a heading's
 * `#`. TalkBack says a speech span's words in place of the text under it.
 *
 * Only a service that's on asks for it.
 */
internal class SpokenText(private val resources: Resources) {
    /**
     * All of [text] as an accessibility node holds it, as far as a node can
     * carry, with each link whose syntax hides to click, which calls
     * [openLink].
     */
    fun node(text: Spanned, openLink: (LinkTarget) -> Unit): CharSequence {
        // Past this the platform cuts a node's text too.
        var length = min(text.length, MAX_LENGTH)
        if (length < text.length && Character.isHighSurrogate(text[length - 1])) length -= 1
        val spoken = SpannableString(text.subSequence(0, length).toString())
        // A piece at a time, so a long note costs no more than what it can
        // carry.
        var spans = MAX_SPANS
        var links = MAX_LINKS
        var start = 0
        while (start < length && (spans > 0 || links > 0)) {
            val piece = Utf16Range(start, min(Paragraphs.end(text, min(start + PIECE, length) - 1), length))
            if (spans > 0) spans -= speak(text, piece, spoken, spans)
            if (links > 0) links -= link(text, piece, spoken, links, openLink)
            start = piece.end
        }
        return spoken
    }

    /** Puts up to [most] of the links in [range] whose syntax hides on [into], to click, and returns how many. */
    private fun link(text: Spanned, range: Utf16Range, into: SpannableString, most: Int, openLink: (LinkTarget) -> Unit): Int {
        val links = text.getSpans(range.start, range.end, LinkSpan::class.java)
            .filter { it.tappable && text.getSpanEnd(it) > range.start }
            .sortedBy { text.getSpanStart(it) }
            .take(most)
        for (link in links) {
            val shown = shown(text, text.getSpanStart(link), min(text.getSpanEnd(link), range.end)) ?: continue
            into.setSpan(link.clickable(openLink), shown.start, shown.end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        return links.size
    }

    /**
     * [text] as an accessibility event holds it, with the speech of the
     * paragraphs near [caret]: an event is about the text the caret passed.
     * [atRest] is the caret's own paragraph as it draws with the caret
     * away, for a step that read it whole.
     */
    fun event(text: Spanned, caret: Int, atRest: Spanned?): CharSequence {
        val spoken = SpannableString(text.toString())
        val near = Paragraphs.covering(text, Utf16Range(max(caret - EVENT_REACH, 0), caret + EVENT_REACH))
        if (atRest == null) {
            speak(text, near, spoken)
        } else {
            val line = Paragraphs.at(text, caret)
            speak(text, Utf16Range(near.start, line.start), spoken)
            speak(atRest, line, spoken)
            speak(text, Utf16Range(line.end, max(near.end, line.end)), spoken)
        }
        return spoken
    }

    /** The words of [range] as they show, without hidden syntax or glyphs, cut short for a label. */
    fun label(text: Spanned, range: Utf16Range): String {
        val words = StringBuilder()
        var at = range.start
        for (span in replaced(text, range)) {
            val start = text.getSpanStart(span)
            if (start > at) words.append(text, at, start)
            at = max(at, text.getSpanEnd(span))
        }
        if (at < range.end) words.append(text, at, range.end)
        val label = words.trim()
        if (label.length <= MAX_LABEL) return label.toString()
        val cut = if (Character.isHighSurrogate(label[MAX_LABEL - 1])) MAX_LABEL - 1 else MAX_LABEL
        return label.substring(0, cut).trimEnd() + "…"
    }

    /** Puts the speech of up to [most] of the spans in [range] on [into], and returns how many. */
    private fun speak(text: Spanned, range: Utf16Range, into: SpannableString, most: Int = MAX_SPANS): Int {
        if (range.isEmpty) return 0
        // The heading whose level was said: its closing `#`s say nothing.
        var heading = -1
        val replaced = replaced(text, range).take(most)
        for (span in replaced) {
            val start = text.getSpanStart(span)
            val end = text.getSpanEnd(span)
            if (start < range.start || end > range.end) continue
            val words = if (span is GlyphSpan) {
                glyph(span, text, start, end)
            } else {
                val paragraph = Paragraphs.start(text, start)
                val mark = lineAt(text, start)
                val level = heading(text, start, end, mark)
                when {
                    mark?.card != null -> Cards.spoken(mark.card, resources)
                    level > 0 && heading != paragraph -> {
                        heading = paragraph
                        resources.getString(R.string.quietmark_heading, level) + " "
                    }
                    else -> NOTHING
                }
            }
            into.setSpan(TtsSpan.TextBuilder(words).build(), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        return replaced.size
    }

    private fun glyph(span: GlyphSpan, text: Spanned, start: Int, end: Int): String = when (val glyph = span.glyph) {
        is Glyph.TaskBox ->
            resources.getString(if (glyph.checked) R.string.quietmark_task_done else R.string.quietmark_task_not_done)
        is Glyph.Bullet -> "•"
        is Glyph.Rule -> resources.getString(R.string.quietmark_divider)
        is Glyph.LineBreak -> ", "
        // A pause between two cells, and nothing at the row's ends.
        is Glyph.CellBorder -> {
            val row = Paragraphs.content(text, Paragraphs.at(text, start))
            if (text.subSequence(row.start, start).isBlank() || text.subSequence(end, row.end).isBlank()) NOTHING else ", "
        }
        is Glyph.Footnote -> " " + resources.getString(R.string.quietmark_footnote, glyph.number.toInt()) + " "
        is Glyph.Formula -> span.hosted?.contentDescription?.toString() ?: glyph.source
        is Glyph.Directive ->
            span.hosted?.contentDescription?.toString() ?: glyph.directive.label?.text ?: glyph.directive.name
        is Glyph.Block -> NOTHING
    }

    /**
     * The level of the heading whose marker hides from [start] to [end]: its
     * `#`s, or the line under it, which folds. 0 is no heading's marker.
     */
    private fun heading(text: Spanned, start: Int, end: Int, mark: LineMark?): Int {
        val syntax = text.subSequence(start, end).trim { it == ' ' || it == '\t' || it == '>' }
        if (syntax.isEmpty()) return 0
        if (syntax.all { it == '#' }) return mark?.heading ?: 0
        if (mark?.folded != true || start == 0 || !(syntax.all { it == '=' } || syntax.all { it == '-' })) return 0
        return lineAt(text, start - 1)?.heading ?: 0
    }

    private fun lineAt(text: Spanned, index: Int): LineMark? =
        text.getSpans(index, index + 1, LineSpan::class.java).firstOrNull()?.mark

    /** The spans in [range] that hide their text or draw it as something else, in text order. */
    private fun replaced(text: Spanned, range: Utf16Range): List<ReplacementSpan> =
        text.getSpans(range.start, range.end, ReplacementSpan::class.java)
            .filter { it is QuietmarkSpan && text.getSpanEnd(it) > range.start && text.getSpanStart(it) < range.end }
            .sortedBy { text.getSpanStart(it) }

    /** From the first character that shows between [start] and [end] to the last. Null if none does. */
    private fun shown(text: Spanned, start: Int, end: Int): Utf16Range? {
        var from = start
        var to = end
        val hidden = replaced(text, Utf16Range(start, end)).filterIsInstance<HiddenSpan>()
        for (span in hidden) if (text.getSpanStart(span) <= from) from = max(from, text.getSpanEnd(span))
        for (span in hidden.asReversed()) if (text.getSpanEnd(span) >= to) to = min(to, text.getSpanStart(span))
        return if (from < to) Utf16Range(from, to) else null
    }

    private companion object {
        /** What a hidden marker says. An engine may read the text itself under a span with no words at all. */
        const val NOTHING = " "

        /** How much text the platform lets a node carry, in UTF-16 units. */
        const val MAX_LENGTH = 100_000

        /**
         * How many spans a node carries, from the text's start: a service gets
         * it in one transaction, which a megabyte fails. Past it, syntax is
         * read as typed, until the caret's steps get there.
         */
        const val MAX_SPANS = 1_000

        /** How many links a node carries, from the text's start. The platform swaps each for one that can cross. */
        const val MAX_LINKS = 200

        /** How much text the node's speech is read from at once. */
        const val PIECE = 4_000

        /** How far from the caret an event's speech reaches, which covers the longest step but a page. */
        const val EVENT_REACH = 2_000

        const val MAX_LABEL = 60
    }
}
