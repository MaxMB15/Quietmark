// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark

import android.view.View
import dev.quietmark.core.EditorModel
import dev.quietmark.core.HidePlan
import dev.quietmark.core.Utf16Range
import dev.quietmark.core.absolute
import dev.quietmark.core.at
import dev.quietmark.core.utf16
import dev.quietmark.ffi.Align
import dev.quietmark.ffi.CodeLine
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.LinkTarget
import dev.quietmark.ffi.Look
import dev.quietmark.ffi.SpanStyle
import dev.quietmark.ffi.Table
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Turns the core's looks into spans for whole paragraphs, the way the iOS
 * styler turns them into attributes, in the same passes and order.
 *
 * It works on a model of each character's font, color and marks first, so
 * later passes see what earlier ones set, then hands out spans per
 * paragraph. Syntax that hides, or gives way to a glyph, takes on the
 * attributes of the text beside it, so no font or color change falls
 * inside it: Android measures a replaced run once per such change.
 */
internal class Styler(
    private val context: StyleContext,
    private val model: EditorModel,
    private val text: CharSequence,
    /** Whole paragraphs. */
    private val range: Utf16Range,
    /** `null` is a view that isn't being edited. */
    private val selection: Utf16Range?,
    /** Measuring a table's cells: no tables, paragraphs or spans. */
    private val measuring: Boolean = false,
    /** The card a block draws as. */
    private val card: (DrawnBlock) -> CardMark = { CardMark(it, 0, null) },
    /** The line of the paragraph holding a character outside [range], as styled before. */
    private val lineAt: (Int) -> LineMark? = { null },
    /** The listener's view for an inline item, if it draws one. */
    private val atom: (InlineAtom) -> HostedAtom? = { null },
    /** How each kind of mark draws. A kind with none draws as plain text. */
    private val markStyles: Map<String, MarkStyle> = emptyMap(),
) {
    private class LineInfo {
        var heading: Int? = null
        var quote = 0
        var code: CodeLine? = null
        var callout: String? = null
        var table: TableRowMark? = null
    }

    private class GlyphRun(
        val start: Int,
        val end: Int,
        val glyph: Glyph,
        val font: Font,
        val width: Float,
        val hosted: View?,
        val height: Int,
    ) {
        var lead = 0f
        var trail = 0f
    }

    private class LinkRun(val target: LinkTarget, val tappable: Boolean)

    private val origin = range.start
    private val size = range.length
    private val fonts = arrayOfNulls<Font>(size)
    private val colors = IntArray(size) { context.palette.text }
    private val flags = IntArray(size)
    private val shifts = IntArray(size)
    private val linkIds = IntArray(size) { -1 }
    private val glyphAt = IntArray(size) { -1 }
    private val markAt = IntArray(size) { -1 }
    private val markRuns = ArrayList<MarkStyle>()
    private val linkRuns = ArrayList<LinkRun>()
    private val glyphRuns = ArrayList<GlyphRun>()

    /** Where the glyphs drawn by the listener's views start, whose lines may grow to fit them. */
    private val hostedStarts = java.util.TreeSet<Int>()
    private val runEnds = HashMap<Int, Int>()
    private val lines = HashMap<Int, LineInfo>()
    private val folds = ArrayList<Utf16Range>()
    private val cards = ArrayList<DrawnBlock>()
    private val kernAfter = HashMap<Int, Float>()
    private var styled = false

    /**
     * Styles the range and hands each span to [sink] with where it goes in
     * the text.
     */
    fun style(sink: (Any, Int, Int) -> Unit) {
        build()
        if (measuring || size == 0) return
        paragraphs(sink)
    }

    private fun build() {
        if (styled) return
        styled = true
        if (size == 0) return
        val plans = model.blocksTouching(range).map { index ->
            val base = model.base(index)
            val look = model.look(index, withTables(model.look(index, range), base))
            Triple(look, base, HidePlan.of(look, base, selection, model.blocks[index].line.toInt()))
        }
        for ((look, base) in plans) lineStyles(look, base)
        for ((look, base) in plans) spans(look, base)
        for ((look, base) in plans) links(look, base)
        for ((_, _, plan) in plans) hide(plan)
        if (measuring) return
        marks()
        for ((look, base) in plans) tables(look, base)
        assignKerns()
    }

    // MARK: The character model

    private fun local(range: Utf16Range): IntRange {
        val clipped = range.clip(this.range)
        return (clipped.start - origin) until (clipped.end - origin)
    }

    private fun setFont(range: Utf16Range, font: Font) {
        for (i in local(range)) fonts[i] = font
    }

    private fun modifyFont(range: Utf16Range, change: (Font) -> Font) {
        for (i in local(range)) fonts[i] = change(fonts[i] ?: context.body)
    }

    private fun setColor(range: Utf16Range, color: Int) {
        for (i in local(range)) colors[i] = color
    }

    private fun addFlags(range: Utf16Range, bits: Int) {
        for (i in local(range)) flags[i] = flags[i] or bits
    }

    private fun bold(font: Font) = font.copy(face = font.face.copy(weight = max(font.face.weight, 700)))

    private fun italic(font: Font) = font.copy(face = font.face.copy(italic = true))

    private fun monospaced(font: Font) =
        Font(Face(mono = true, weight = if (font.face.bold) 700 else 400, italic = font.face.italic), font.size * 0.9f)

    private fun scaled(font: Font, factor: Float) = font.copy(size = font.size * factor)

    // MARK: Lines

    private fun lineStyles(look: Look, base: Int) {
        for (line in look.lines) {
            val content = line.range.absolute(base)
            if (content.start < range.start || content.start > range.end) continue
            val info = lines.getOrPut(content.start) { LineInfo() }
            line.heading?.let { level ->
                info.heading = level.toInt()
                setFont(content, context.heading(level.toInt()))
            }
            line.code?.let { code ->
                info.code = code
                setFont(content, context.mono)
            }
            if (line.quote.toInt() > 0) {
                info.quote = line.quote.toInt()
                setColor(content, context.palette.secondaryText)
            }
            info.callout = line.callout
        }
        // A table's header row reads bold, which its columns are measured
        // with.
        for (table in look.tables) {
            val header = table.rows.firstOrNull() ?: continue
            modifyFont(header.range.absolute(base), ::bold)
        }
    }

    // MARK: Spans

    private fun spans(look: Look, base: Int) {
        val palette = context.palette
        for (span in look.spans) {
            val clipped = span.range.absolute(base).clip(range)
            if (clipped.isEmpty) continue
            when (val style = span.style) {
                is SpanStyle.Strong -> modifyFont(clipped, ::bold)
                is SpanStyle.Emphasis -> modifyFont(clipped, ::italic)
                is SpanStyle.Strike -> addFlags(clipped, STRIKE)
                is SpanStyle.Code -> {
                    modifyFont(clipped, ::monospaced)
                    addFlags(clipped, CODE)
                }
                is SpanStyle.Link -> setColor(clipped, palette.link)
                is SpanStyle.Done -> {
                    setColor(clipped, palette.secondaryText)
                    addFlags(clipped, STRIKE)
                }
                is SpanStyle.Comment -> setColor(clipped, palette.syntax)
                is SpanStyle.Tag -> tag(style.name.lowercase(), clipped)
            }
        }
    }

    private fun tag(name: String, range: Utf16Range) {
        when (name) {
            "kbd" -> {
                modifyFont(range, ::monospaced)
                addFlags(range, KEY)
            }
            "code", "samp", "tt" -> modifyFont(range, ::monospaced)
            "mark" -> addFlags(range, HIGHLIGHT)
            "sup", "sub" -> {
                modifyFont(range) { scaled(it, 0.75f) }
                val rise = (context.bodySize * if (name == "sup") 0.35f else -0.15f).roundToInt()
                for (i in local(range)) shifts[i] += rise
            }
            "u", "ins" -> addFlags(range, UNDERLINE)
            "s", "del", "strike" -> addFlags(range, STRIKE)
            "b", "strong" -> modifyFont(range, ::bold)
            "i", "em", "cite", "var", "dfn" -> modifyFont(range, ::italic)
            "small" -> modifyFont(range) { scaled(it, 0.85f) }
        }
    }

    private fun links(look: Look, base: Int) {
        for (link in look.links) {
            val whole = link.range.absolute(base)
            val clipped = whole.clip(range)
            if (clipped.isEmpty) continue
            val tappable = selection?.let { !whole.touches(it) } ?: true
            val id = linkRuns.size
            linkRuns.add(LinkRun(link.target, tappable))
            for (i in local(clipped)) linkIds[i] = id
        }
    }

    // MARK: Marks

    /**
     * Each styled mark's color, and the fill the view draws behind it,
     * after syntax so a mark's color wins over what the text would have.
     */
    private fun marks() {
        if (markStyles.isEmpty()) return
        val marks = model.marks
        // The first mark that ends after the range starts.
        var low = 0
        var high = marks.size
        while (low < high) {
            val middle = (low + high) / 2
            if (marks[middle].range.to.toInt() <= range.start) low = middle + 1 else high = middle
        }
        for (index in low until marks.size) {
            val mark = marks[index]
            if (mark.range.from.toInt() >= range.end) break
            val style = markStyles[mark.kind] ?: continue
            val local = local(mark.range.utf16)
            if (local.isEmpty()) continue
            style.foreground?.let { color -> for (i in local) colors[i] = color }
            if (style.background == null) continue
            markRuns += style
            for (i in local) markAt[i] = markRuns.size - 1
        }
    }

    // MARK: Syntax

    private fun hide(plan: HidePlan) {
        for (run in plan.runs) {
            val clipped = run.range.clip(range)
            if (clipped.isEmpty) continue
            runEnds[clipped.start] = max(runEnds[clipped.start] ?: 0, clipped.end)
            when (val mode = run.mode) {
                is HidePlan.Mode.Syntax -> setColor(clipped, context.palette.syntax)
                is HidePlan.Mode.Hidden -> hideCharacters(clipped)
                is HidePlan.Mode.Glyph -> {
                    // A glyph takes its run whole; a run cut by the range,
                    // or one that crosses a line break, only hides.
                    if (clipped != run.range || crossesLine(clipped) || local(clipped).any { glyphAt[it] >= 0 }) {
                        hideCharacters(clipped)
                        continue
                    }
                    keepGlyphSpace(mode.glyph, clipped)
                }
            }
        }
        folds += plan.folds.filter { !it.clip(range).isEmpty || it.start in range }
        cards += plan.cards.filter { it.range.utf16.touches(range) }
    }

    private fun crossesLine(range: Utf16Range): Boolean {
        for (i in range.start until range.end) if (text[i] == '\n' || text[i] == '\r') return true
        return false
    }

    private fun hideCharacters(range: Utf16Range) {
        for (i in local(range)) {
            if (glyphAt[i] >= 0) continue
            flags[i] = HIDDEN
            shifts[i] = 0
        }
    }

    private fun keepGlyphSpace(glyph: Glyph, range: Utf16Range) {
        // The glyph is sized by the font its last character has, as the
        // line around it set it.
        val font = fonts[range.end - 1 - origin] ?: context.body
        val hosted = when (glyph) {
            is Glyph.Formula -> atom(InlineAtom(InlineAtom.Kind.Formula(glyph.source), range.start, range.end))
            is Glyph.Directive -> atom(InlineAtom(InlineAtom.Kind.Directive(glyph.directive.at(range.start)), range.start, range.end))
            else -> null
        }
        // A view not yet sized keeps the room the item would take, a
        // directive's its label's, so the line doesn't jump when it shows.
        val width = hosted?.width?.takeIf { it > 0f } ?: when (glyph) {
            is Glyph.Directive -> if (hosted == null) 0f else context.measure(glyph.directive.label?.text ?: glyph.directive.name, font)
            else -> context.glyphWidth(glyph, font.size, context.width)
        }
        val id = glyphRuns.size
        glyphRuns.add(GlyphRun(range.start, range.end, glyph, font, width, hosted?.view, hosted?.height ?: 0))
        if (hosted != null) hostedStarts.add(range.start)
        for (i in local(range)) {
            glyphAt[i] = id
            flags[i] = GLYPH
            shifts[i] = 0
        }
    }

    /**
     * The width the characters from [from] to [to] take, as laid out: text
     * in its fonts, glyphs whole, hidden syntax nothing.
     */
    fun width(from: Int, to: Int): Float {
        build()
        var total = 0f
        var i = max(from, range.start)
        val stop = minOf(to, range.end)
        while (i < stop) {
            val k = i - origin
            val glyph = glyphAt[k]
            if (glyph >= 0) {
                val run = glyphRuns[glyph]
                if (run.start >= from && run.end <= to) total += run.width
                i = minOf(run.end, stop)
                continue
            }
            if (flags[k] and HIDDEN != 0 || text[i] == '\n') {
                i++
                continue
            }
            val font = fonts[k]
            var j = i + 1
            while (j < stop && fonts[j - origin] == font && flags[j - origin] and (HIDDEN or GLYPH) == 0 && text[j] != '\n') j++
            total += context.textPaint(font ?: context.body).measureText(text, i, j)
            i = j
        }
        return total
    }

    // MARK: Tables

    /**
     * [range] grown to the whole of each table in [look] it meets: a table's
     * columns line up from the borders of all its rows.
     */
    private fun withTables(look: Look, base: Int): Utf16Range {
        var grown = range
        for (table in look.tables) {
            val whole = table.range.absolute(base)
            if (whole.clip(range).isEmpty && whole.start !in range) continue
            grown = grown.covering(whole)
        }
        return grown
    }

    private fun tables(look: Look, base: Int) {
        for (table in look.tables) {
            val whole = table.range.absolute(base)
            if (whole.clip(range).isEmpty && whole.start !in range) continue
            layOut(table, look, base)
        }
    }

    private class Segment(val range: Utf16Range, val leftBorder: Int?, val rightBorder: Int?)

    /**
     * Lines a table's columns up. Each column is as wide as its widest cell
     * at rest, with every border hidden, so the grid doesn't move as the
     * caret goes from row to row. A row being edited shows its `|` and
     * stays as typed.
     */
    private fun layOut(table: Table, look: Look, base: Int) {
        val borders = look.markers
            .filter { it.glyph is Glyph.CellBorder }
            .map { it.range.absolute(base).start }
            .sorted()
        val rows = table.rows.map { row ->
            val range = row.range.absolute(base)
            range to segments(range, borders)
        }
        val lineRange = Paragraphs.covering(text, table.range.absolute(base))
        // A hosted item takes the same width while measuring.
        val measure = Styler(context, model, text, lineRange, null, measuring = true, atom = atom)
        val widths = rows.map { (_, segments) -> segments.map { measure.width(it.range.start, it.range.end) } }
        val columns = widths.maxOfOrNull { it.size } ?: 0
        val column = FloatArray(columns)
        for (row in widths) {
            for ((index, width) in row.withIndex()) column[index] = max(column[index], width)
        }
        val gutter = context.gutter
        for ((index, entry) in rows.withIndex()) {
            val (rowRange, segments) = entry
            val editing = selection?.let { rowRange.touches(it) } ?: false
            if (editing) continue
            for ((cell, segment) in segments.withIndex()) {
                val extra = column[cell] - widths[index][cell]
                if (extra <= 0.5f) continue
                val align = table.align.getOrNull(cell) ?: Align.NONE
                val last = if (segment.range.length > 0) segment.range.end - 1 else segment.leftBorder
                when (align) {
                    Align.RIGHT -> addKern(extra, segment.leftBorder ?: last)
                    Align.CENTER -> {
                        val half = (extra / 2).roundToInt().toFloat()
                        addKern(half, segment.leftBorder ?: last)
                        addKern(extra - half, last)
                    }
                    Align.LEFT, Align.NONE -> addKern(extra, last)
                }
            }
            val opens = segments.firstOrNull()?.leftBorder != null
            val closes = segments.lastOrNull()?.rightBorder != null
            var right = if (opens) gutter else 0f
            for ((cell, segment) in segments.withIndex()) {
                right += column[cell] + if (segment.rightBorder != null) gutter else 0f
            }
            val info = lines.getOrPut(rowRange.start) { LineInfo() }
            info.table = TableRowMark(
                header = index == 0, first = index == 0, last = index == rows.size - 1,
                start = if (opens) gutter / 2 else 0f, end = if (closes) right - gutter / 2 else right,
            )
        }
    }

    private fun segments(row: Utf16Range, borders: List<Int>): List<Segment> {
        val segments = ArrayList<Segment>()
        var cursor = row.start
        var left: Int? = null
        for (border in borders) {
            if (border < row.start || border >= row.end) continue
            val before = Utf16Range(cursor, border)
            if (!(left == null && segments.isEmpty() && isBlank(before))) {
                segments.add(Segment(before, left, border))
            }
            left = border
            cursor = border + 1
        }
        val tail = Utf16Range(cursor, max(row.end, cursor))
        if (tail.length > 0 && !isBlank(tail)) segments.add(Segment(tail, left, null))
        return segments
    }

    private fun isBlank(range: Utf16Range): Boolean {
        for (i in range.start until range.end) if (!text[i].isWhitespace()) return false
        return true
    }

    private fun addKern(extra: Float, index: Int?) {
        if (index == null || index !in range) return
        kernAfter[index] = (kernAfter[index] ?: 0f) + extra
    }

    /**
     * A table's extra space goes beside the glyph next to it, as space
     * before or after the border: Android has no kerning to add to a
     * single character.
     */
    private fun assignKerns() {
        for ((index, extra) in kernAfter) {
            val next = index + 1
            val ending = if (index in range) glyphAt[index - origin] else -1
            if (ending >= 0 && glyphRuns[ending].end == next) {
                glyphRuns[ending].trail += extra
                continue
            }
            val starting = if (next in range) glyphAt[next - origin] else -1
            if (starting >= 0 && glyphRuns[starting].start == next) glyphRuns[starting].lead += extra
        }
    }

    // MARK: Paragraphs

    private sealed class LineState {
        object Normal : LineState()
        object Folded : LineState()
        class Card(val block: DrawnBlock) : LineState()
    }

    private fun paragraphs(sink: (Any, Int, Int) -> Unit) {
        val paragraphs = ArrayList<Pair<Utf16Range, LineState>>()
        var location = range.start
        while (location < range.end) {
            val paragraph = Paragraphs.at(text, location)
            paragraphs.add(paragraph to state(paragraph))
            if (paragraph.end <= location) break
            location = paragraph.end
        }
        for ((index, entry) in paragraphs.withIndex()) {
            val (paragraph, state) = entry
            val content = Paragraphs.content(text, paragraph)
            when (state) {
                is LineState.Folded -> {
                    if (!content.isEmpty) sink(HiddenSpan(), content.start, content.end)
                    sink(LineSpan(LineMark(height = 0, folded = true)), paragraph.start, paragraph.end)
                }
                is LineState.Card -> {
                    val mark = card(state.block)
                    if (!content.isEmpty) sink(HiddenSpan(), content.start, content.end)
                    sink(LineSpan(LineMark(height = mark.height, card = mark)), paragraph.start, paragraph.end)
                }
                is LineState.Normal -> {
                    val before = if (index > 0) paragraphs[index - 1].second !is LineState.Normal else foldedBefore(paragraph)
                    val after = if (index + 1 < paragraphs.size) {
                        paragraphs[index + 1].second !is LineState.Normal
                    } else {
                        foldedAfter(paragraph)
                    }
                    decorate(paragraph, content, before, after, sink)
                    characters(content, sink)
                }
            }
        }
    }

    private fun state(paragraph: Utf16Range): LineState {
        cards.firstOrNull { !it.range.utf16.clip(paragraph).isEmpty }?.let { block ->
            return if (block.range.from.toInt() in paragraph) LineState.Card(block) else LineState.Folded
        }
        val content = Paragraphs.content(text, paragraph)
        for (fold in folds) {
            if (!fold.clip(content).isEmpty || (fold.start == content.start && content.isEmpty)) return LineState.Folded
        }
        return LineState.Normal
    }

    // A paragraph outside the range keeps the line it was given, which says
    // whether it folded.
    private fun foldedBefore(paragraph: Utf16Range): Boolean =
        paragraph.start > 0 && lineAt(paragraph.start - 1)?.hidesLines == true

    private fun foldedAfter(paragraph: Utf16Range): Boolean =
        paragraph.end < text.length && lineAt(paragraph.end)?.hidesLines == true

    private fun decorate(
        paragraph: Utf16Range, content: Utf16Range, foldedBefore: Boolean, foldedAfter: Boolean,
        sink: (Any, Int, Int) -> Unit,
    ) {
        if (paragraph.isEmpty) return
        val info = lines[paragraph.start] ?: LineInfo()
        val heading = info.heading
        val font = heading?.let(context::heading) ?: context.body
        val lineHeight = context.lineHeight(font).roundToInt()
        val spacingBefore = if (heading != null && heading <= 2) (lineHeight * 0.3f).roundToInt() else 0
        val quoteIndent = info.quote * context.quoteStep +
            if (info.callout != null && info.quote == 0) context.quoteStep else 0f
        val code = info.code
        val indent = quoteIndent + if (code != null) context.codeInset else 0f
        val prefix = if (code == null && info.table == null && heading == null) prefixWidth(content) else 0f
        val mark = LineMark(
            height = lineHeight,
            above = context.above(font, lineHeight),
            spacingBefore = spacingBefore,
            firstIndent = indent.roundToInt(),
            restIndent = (indent + prefix).roundToInt(),
            quote = info.quote,
            callout = info.callout,
            heading = heading ?: 0,
            indent = quoteIndent,
            code = code != null,
            roundTop = code != null && (code.first || foldedBefore),
            roundBottom = code != null && (code.last || foldedAfter),
            table = info.table,
            hostsViews = !hostedStarts.subSet(content.start, content.end).isEmpty(),
        )
        sink(LineSpan(mark), paragraph.start, paragraph.end)
    }

    /**
     * How far a list item's text starts in from its line's start: past the
     * indent, the bullet or number, a task box and the spaces between, so
     * its wrapped lines line up with its first.
     */
    private fun prefixWidth(content: Utf16Range): Float {
        var cursor = content.start
        var marked = false
        fun skipSpaces() {
            while (cursor < content.end && (text[cursor] == ' ' || text[cursor] == '\t')) cursor++
        }
        skipSpaces()
        // Only syntax followed by a space leads a line: a bullet, a task's
        // box or a quote's `>`, not the `**` that opens bold words.
        while (true) {
            val end = runEnds[cursor] ?: break
            if (end <= cursor || end >= content.end || (text[end] != ' ' && text[end] != '\t')) break
            cursor = end
            marked = true
            skipSpaces()
        }
        // A list marker that always shows, such as a number, is text.
        if (!marked) {
            var digits = cursor
            while (digits < content.end && text[digits] in '0'..'9') digits++
            if (digits == cursor || digits >= content.end || (text[digits] != '.' && text[digits] != ')')) return 0f
            cursor = digits + 1
            skipSpaces()
        }
        if (cursor <= content.start || cursor >= content.end) return 0f
        return ceil(width(content.start, cursor))
    }

    // MARK: Character spans

    /**
     * The spans of one paragraph's text, past its line break. Each run of
     * hidden syntax or glyph takes the attributes of the text before it in
     * the paragraph, or after it at the paragraph's start.
     */
    private fun characters(content: Utf16Range, sink: (Any, Int, Int) -> Unit) {
        if (content.isEmpty) return
        val from = content.start - origin
        val to = content.end - origin
        // The character whose attributes each one takes.
        val source = IntArray(to - from)
        var previous = -1
        for (k in from until to) {
            source[k - from] = if (covered(k)) previous else k.also { previous = it }
        }
        var next = -1
        for (k in to - 1 downTo from) {
            if (!covered(k)) next = k else if (source[k - from] < 0) source[k - from] = next
        }
        val body = context.body
        val ink = context.palette.text
        runs(from, to, { s -> source[s - from].let { if (it < 0) null else fonts[it]?.takeIf { f -> f != body } } }) { font, a, b ->
            if (font != null) sink(FontSpan(context, font), a, b)
        }
        runs(from, to, { s -> source[s - from].let { if (it < 0) ink else colors[it] } }) { color, a, b ->
            if (color != ink) sink(ColorSpan(color), a, b)
        }
        runs(from, to, { s -> source[s - from].let { if (it < 0) 0 else flags[it] and (STRIKE or UNDERLINE or HIGHLIGHT) } }) { bits, a, b ->
            if (bits and STRIKE != 0) sink(StrikeSpan(), a, b)
            if (bits and UNDERLINE != 0) sink(UnderlineSpan(), a, b)
            if (bits and HIGHLIGHT != 0) sink(HighlightSpan(context.palette.highlight), a, b)
        }
        runs(from, to, { s -> source[s - from].let { if (it < 0) 0 else shifts[it] } }) { shift, a, b ->
            if (shift != 0) sink(ShiftSpan(shift), a, b)
        }
        runs(from, to, { s -> linkIds[s] }) { id, a, b ->
            if (id >= 0) sink(LinkSpan(linkRuns[id].target, linkRuns[id].tappable), a, b)
        }
        if (markRuns.isNotEmpty()) {
            runs(from, to, { s -> markAt[s] }) { id, a, b ->
                if (id >= 0) sink(MarkSpan(markRuns[id]), a, b)
            }
        }
        runs(from, to, { s ->
            val bits = flags[s]
            when {
                bits and (HIDDEN or GLYPH) != 0 -> 0
                bits and KEY != 0 -> 2
                bits and CODE != 0 -> 1
                else -> 0
            }
        }) { kind, a, b ->
            if (kind != 0) sink(InlineSpan(key = kind == 2), a, b)
        }
        runs(from, to, { s -> flags[s] and (HIDDEN or GLYPH) == HIDDEN }) { hidden, a, b ->
            if (hidden) sink(HiddenSpan(), a, b)
        }
        var k = from
        while (k < to) {
            val id = glyphAt[k]
            if (id < 0) {
                k++
                continue
            }
            val run = glyphRuns[id]
            sink(
                GlyphSpan(run.glyph, context, run.font, run.width, run.lead, run.trail, run.hosted, run.height),
                run.start, run.end,
            )
            k = run.end - origin
        }
    }

    private fun covered(k: Int): Boolean = flags[k] and (HIDDEN or GLYPH) != 0

    /** Hands out each run of equal values from local index [from] to [to] as text offsets. */
    private inline fun <T> runs(from: Int, to: Int, value: (Int) -> T, emit: (T, Int, Int) -> Unit) {
        var start = from
        var current = value(from)
        for (k in from + 1 until to) {
            val next = value(k)
            if (next == current) continue
            emit(current, start + origin, k + origin)
            start = k
            current = next
        }
        emit(current, start + origin, to + origin)
    }

    companion object {
        private const val STRIKE = 1
        private const val UNDERLINE = 2
        private const val HIGHLIGHT = 4
        private const val CODE = 8
        private const val KEY = 16
        private const val HIDDEN = 32
        private const val GLYPH = 64
    }
}
