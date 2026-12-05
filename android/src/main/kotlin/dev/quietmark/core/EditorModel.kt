// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.BlockInfo
import dev.quietmark.ffi.Changed
import dev.quietmark.ffi.Directive
import dev.quietmark.ffi.Document
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Edit
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.LinkTarget
import dev.quietmark.ffi.Look
import dev.quietmark.ffi.Mark
import dev.quietmark.ffi.Marker
import dev.quietmark.ffi.Options

/**
 * A view's side of a [Document]: the block list, each block's look once a
 * view asked for it, and what a change or a selection move redraws.
 *
 * Every offset is in UTF-16 code units. A block's look counts from the
 * block's start, so a look stays right while text before it changes, and
 * only the blocks a change names are read again.
 */
class EditorModel(val document: Document) : AutoCloseable {
    private var list: ArrayList<BlockInfo> = ArrayList(document.blocks())

    /**
     * Where each block is, in text order. The list and its entries follow
     * every change, so a caller that keeps an entry past one copies it.
     */
    val blocks: List<BlockInfo> get() = list
    private var looks: MutableList<Look?> = MutableList(list.size) { null }
    var length: Int = document.utf16Len().toInt()
        private set

    /** The part of a long block's look read last. */
    private var part: Part? = null

    private class Part(val index: Int, val range: Utf16Range, val look: Look)

    constructor(text: String, options: Options) : this(Document(text, options))

    /** A model for [text] with [marks], read once. */
    constructor(text: String, options: Options, marks: List<Mark>) :
        this(if (marks.isEmpty()) Document(text, options) else Document.withMarks(text, options, marks))

    /**
     * What the last change did to the blocks, or null after one that read
     * the whole text again, as a new text or new options do.
     */
    var lastChange: BlockChange? = null
        private set

    val options: Options get() = document.options()

    /**
     * The marks, in text order, where edits have moved them. They're kept
     * here, so a text without marks asks the document nothing.
     */
    var marks: List<Mark> = document.marks()
        private set

    /**
     * Replaces every mark. A mark that is empty, off the text, or overlaps
     * an earlier one is left out. Returns the ranges whose look may differ:
     * the blocks the marks changed.
     */
    fun setMarks(marks: List<Mark>): List<Utf16Range> {
        val dirty = absorb(document.setMarks(marks), Dirty.Blocks)
        this.marks = if (marks.isEmpty()) emptyList() else document.marks()
        return dirty
    }

    /**
     * Mirrors a replacement the view made in its own text as a mark of [id]
     * and [kind] over what it inserted. The view widened [range] first.
     * Returns the ranges whose look may differ.
     */
    fun insertMark(range: Utf16Range, id: String, kind: String, text: String): List<Utf16Range> {
        val changed = document.insertMark(range.toTextRange(), id, kind, text)
        marks = document.marks()
        return absorb(changed, Dirty.Around(Utf16Range(range.start, range.start + text.length)), range.length)
    }

    /** The selection with each end inside a mark moved to its nearer edge. */
    fun snap(selection: Utf16Range): Utf16Range =
        if (marks.isEmpty()) selection else document.snap(selection.toTextRange()).utf16

    /**
     * [range] widened over each mark whose inside it touches: what an edit
     * of [range] takes. A caret inside a mark widens to the whole mark.
     */
    fun widen(range: Utf16Range): Utf16Range =
        if (marks.isEmpty()) range else document.widen(range.toTextRange()).utf16

    /**
     * Block [index]'s look, counted from the block's start. It's read from
     * the document the first time and kept until a change names the block.
     */
    fun look(index: Int): Look {
        looks[index]?.let { return it }
        val look = document.blockLook(index.toUInt()) ?: EMPTY_LOOK
        looks[index] = look
        return look
    }

    /**
     * Block [index]'s look, or of a long block at least what meets [range],
     * ends included, with each part whole: all that styling or reading
     * [range] needs. A fence that took in the rest of a long text is one
     * long block, and a keystroke near it reads only the part of its look
     * around the lines it styles.
     */
    fun look(index: Int, range: Utf16Range): Look {
        looks[index]?.let { return it }
        val block = blocks[index].range.utf16
        if (block.length <= partLookThreshold) return look(index)
        val from = (range.start - block.start).coerceIn(0, block.length)
        val to = (range.end - block.start).coerceIn(from, block.length)
        part?.let { if (it.index == index && it.range.start <= from && to <= it.range.end) return it.look }
        val margin = partLookThreshold / 4
        val wide = Utf16Range(maxOf(from - margin, 0), minOf(to + margin, block.length))
        val look = document.blockLookIn(index.toUInt(), wide.toTextRange()) ?: EMPTY_LOOK
        part = Part(index, wide, look)
        return look
    }

    /** Where block [index] starts in the text. */
    fun base(index: Int): Int = blocks[index].range.from.toInt()

    /**
     * The directives the app registered that block [index] holds, in text
     * order, counted from the block's start. Unlike its look, this costs
     * little for a long block.
     */
    fun directives(index: Int): List<Directive> = document.blockDirectives(index.toUInt())

    /** The blocks whose range meets [range], ends included. */
    fun blocksTouching(range: Utf16Range): IntRange {
        // Blocks are in text order and don't overlap, so two searches find
        // the run.
        var low = 0
        var high = blocks.size
        while (low < high) {
            val mid = (low + high) / 2
            if (blocks[mid].range.to.toInt() < range.start) low = mid + 1 else high = mid
        }
        var upper = low
        while (upper < blocks.size && blocks[upper].range.from.toInt() <= range.end) upper++
        return low until upper
    }

    /**
     * Mirrors a replacement the view made in its own text. Returns the
     * ranges of the text after it whose look may differ.
     */
    fun replace(range: Utf16Range, insert: String): List<Utf16Range> {
        val changed = document.replace(range.toTextRange(), insert)
        // An edit moves marks or takes them, and never adds one.
        if (marks.isNotEmpty()) marks = document.marks()
        return absorb(changed, Dirty.Around(Utf16Range(range.start, range.start + insert.length)), range.length)
    }

    /** Replaces the whole text. Everything draws again. */
    fun setText(text: String): List<Utf16Range> {
        marks = emptyList()
        return absorb(document.setText(text), Dirty.All)
    }

    fun setOptions(options: Options): List<Utf16Range> = absorb(document.setOptions(options), Dirty.All)

    /**
     * Applies an edit to the document alone, for a view that keeps no text
     * of its own.
     */
    fun apply(edit: Edit): List<Utf16Range> {
        val changed = document.apply(edit)
        if (marks.isNotEmpty()) marks = document.marks()
        return absorb(changed, Dirty.All)
    }

    /** What a change says may look different. */
    private sealed interface Dirty {
        /** The new blocks and the text an edit inserted. */
        class Around(val range: Utf16Range) : Dirty

        /** The new blocks alone. */
        object Blocks : Dirty

        /** The whole text. */
        object All : Dirty
    }

    /**
     * Follows a change in the model's blocks and looks. Returns the ranges
     * whose look may differ, as [kind] says, and the blocks it rereads. An
     * edit of the text took [removedUnits] from where its range starts.
     */
    private fun absorb(changed: Changed, kind: Dirty, removedUnits: Int = 0): List<Utf16Range> {
        val before = length
        length = document.utf16Len().toInt()
        part = null
        val at = changed.at.toInt()
        val removed = changed.removed.toInt()
        val added = changed.added.toInt()
        val followed = follow(at, removed, added, moved = length - before)
        if (!followed) {
            list = ArrayList(document.blocks())
            looks = MutableList(list.size) { null }
        }
        for (index in changed.reread) {
            if (index.toInt() < looks.size) looks[index.toInt()] = null
        }
        if (kind is Dirty.All || kind is Dirty.Blocks && !followed) {
            lastChange = null
            return listOf(Utf16Range(0, length))
        }
        val edited = (kind as? Dirty.Around)?.range
        // What lies between the blocks either side of the new ones, which
        // covers what the old blocks held and any blank lines that took
        // their place.
        val start = if (at > 0) blocks[at - 1].range.to.toInt() else 0
        val stop = if (at + added < blocks.size) blocks[at + added].range.from.toInt() else length
        lastChange = if (followed) {
            // Marks set over the text change how blocks read and no text.
            val edit = edited ?: Utf16Range(start, start)
            BlockChange(
                at, added, start, maxOf(stop, start) - (length - before), maxOf(stop, start),
                Utf16Range(edit.start, edit.start + removedUnits), edit.length,
                changed.reread.map { it.toInt() }.filter { it < blocks.size },
            )
        } else {
            null
        }
        val dirty = ArrayList<Utf16Range>()
        val between = Utf16Range(start, maxOf(stop, start))
        dirty.add(if (edited == null) between else between.covering(edited))
        for (index in changed.reread) {
            if (index.toInt() < blocks.size) dirty.add(blocks[index.toInt()].range.utf16)
        }
        return dirty
    }

    /**
     * Splices the blocks a change added into the list, and moves the ones
     * after them by what the text moved, rather than reading every block
     * across the boundary on each keystroke. Returns false where the
     * change doesn't fit the list, which is then read whole.
     */
    private fun follow(at: Int, removed: Int, added: Int, moved: Int): Boolean {
        if (at + removed > list.size) return false
        val count = list.size - removed + added
        // One more than the change added: the block after them says how
        // far the rest moved, in units and in lines.
        val fresh = document.blocksIn(at.toUInt(), (at + added + 1).toUInt())
        if (fresh.size != minOf(added + 1, count - at)) return false
        if (fresh.size > added) {
            val old = list[at + removed]
            val new = fresh[added]
            if (new.range.from.toInt() - old.range.from.toInt() != moved) return false
            val lines = new.line.toLong() - old.line.toLong()
            // The entries are the model's own, so they move in place.
            for (index in at + removed until list.size) {
                val block = list[index]
                block.range.from = (block.range.from.toInt() + moved).toUInt()
                block.range.to = (block.range.to.toInt() + moved).toUInt()
                block.line = (block.line.toLong() + lines).toUInt()
            }
        }
        list.subList(at, at + removed).clear()
        list.addAll(at, fresh.subList(0, added))
        looks.subList(at, at + removed).clear()
        looks.addAll(at, List(added) { null })
        return true
    }

    /**
     * The markers that show for one selection and hide for the other, or the
     * other way round, as the ranges a view styles again. A `null` selection
     * is a view that isn't being edited.
     */
    fun flips(old: Utf16Range?, new: Utf16Range?): List<Flip> {
        // A marker shows only while a selection touches what reveals it,
        // which lies in its block, so only the blocks either selection
        // touches can flip, going in or out of editing too.
        val selections = listOfNotNull(old, new)
        val indexes = sortedSetOf<Int>()
        for (selection in selections) indexes.addAll(blocksTouching(selection))
        val flips = ArrayList<Flip>()
        for (index in indexes) {
            val base = base(index)
            // So the markers that can flip are those whose reveal meets a
            // selection, and a long block reads its look around each.
            val seen = HashSet<Marker>()
            for (selection in selections) {
                for (marker in look(index, selection).markers) {
                    if (marker.reveal == null) continue
                    if (marker.shows(base, old) == marker.shows(base, new)) continue
                    if (!seen.add(marker)) continue
                    flips.add(Flip.of(marker, look(index, marker.range.absolute(base)), base))
                }
            }
        }
        return flips
    }

    /**
     * The block drawn whole from the line that starts at [start], as a fresh
     * read gives it, with offsets and lines from the text's start.
     */
    fun drawnBlockStartingAt(start: Int): DrawnBlock? {
        for (index in blocksTouching(Utf16Range.caret(start))) {
            val base = base(index)
            for (marker in look(index, Utf16Range.caret(start)).markers) {
                val block = (marker.glyph as? Glyph.Block)?.block ?: continue
                if (base + block.range.from.toInt() == start) return block.absolute(base, blocks[index].line.toInt())
            }
        }
        return null
    }

    /**
     * The address a link points at, following a reference link to its
     * definition.
     */
    fun url(target: LinkTarget): String? = when (target) {
        is LinkTarget.Url -> target.url
        is LinkTarget.Ref -> document.linkUrl(target.id)
    }

    override fun close() = document.close()

    companion object {
        /**
         * A block longer than this reads only the part of its look a caller
         * needs. A quarter of it more either side comes along, for the calls
         * that follow nearby.
         */
        @JvmStatic
        var partLookThreshold = 8_192
    }
}

/**
 * What a change did to the blocks. Blocks [at] up to [at] + [added] are new,
 * and lie between [start] and [stop] in the text, which held what lies
 * between [start] and [oldStop] in the text before. Everything after moved
 * by `stop - oldStop`. The change replaced [edit], counted in the text
 * before, with [inserted] units. The blocks in [reread] kept their text
 * but read differently.
 */
class BlockChange(
    val at: Int,
    val added: Int,
    val start: Int,
    val oldStop: Int,
    val stop: Int,
    val edit: Utf16Range,
    val inserted: Int,
    val reread: List<Int>,
) {
    /** How far the text after the change moved. */
    val moved: Int get() = stop - oldStop

    /**
     * Where [offset] in the text before the change is after it, or null
     * where the change took that character away.
     */
    fun map(offset: Int): Int? = when {
        offset < edit.start -> offset
        offset >= edit.end -> offset + inserted - edit.length
        else -> null
    }
}

/**
 * A marker that changed between shown and hidden, and how much of the text
 * that redraws.
 */
data class Flip(
    val range: Utf16Range,
    /** The change moves lines, so whole lines redraw. */
    val wholeLines: Boolean,
) {
    companion object {
        fun of(marker: Marker, look: Look, base: Int): Flip {
            val range = marker.range.absolute(base)
            // A table's columns line up across its rows, so a row whose
            // borders show or hide redraws the table.
            val table = look.tables.firstOrNull { it.range.absolute(base).touches(range) }
            if (table != null) return Flip(table.range.absolute(base), true)
            val glyph = marker.glyph
            if (glyph is Glyph.Block) return Flip(glyph.block.range.absolute(base).covering(range), true)
            return Flip(range, marker.fold)
        }
    }
}
