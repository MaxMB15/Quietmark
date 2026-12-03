// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.BlockInfo
import dev.quietmark.ffi.Changed
import dev.quietmark.ffi.Document
import dev.quietmark.ffi.DrawnBlock
import dev.quietmark.ffi.Edit
import dev.quietmark.ffi.Glyph
import dev.quietmark.ffi.LinkTarget
import dev.quietmark.ffi.Look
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

    constructor(text: String, options: Options) : this(Document(text, options))

    val options: Options get() = document.options()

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

    /** Where block [index] starts in the text. */
    fun base(index: Int): Int = blocks[index].range.from.toInt()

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
        return absorb(changed, Utf16Range(range.start, range.start + insert.length))
    }

    /** Replaces the whole text. Everything draws again. */
    fun setText(text: String): List<Utf16Range> = absorb(document.setText(text), null)

    fun setOptions(options: Options): List<Utf16Range> = absorb(document.setOptions(options), null)

    /**
     * Applies an edit to the document alone, for a view that keeps no text
     * of its own.
     */
    fun apply(edit: Edit): List<Utf16Range> = absorb(document.apply(edit), null)

    private fun absorb(changed: Changed, edited: Utf16Range?): List<Utf16Range> {
        val before = length
        length = document.utf16Len().toInt()
        val at = changed.at.toInt()
        val removed = changed.removed.toInt()
        val added = changed.added.toInt()
        if (!follow(at, removed, added, moved = length - before)) {
            list = ArrayList(document.blocks())
            looks = MutableList(list.size) { null }
        }
        for (index in changed.reread) {
            if (index.toInt() < looks.size) looks[index.toInt()] = null
        }
        if (edited == null) return listOf(Utf16Range(0, length))
        // What lies between the blocks either side of the new ones, which
        // covers what the old blocks held and any blank lines that took
        // their place.
        val start = if (at > 0) blocks[at - 1].range.to.toInt() else 0
        val stop = if (at + added < blocks.size) blocks[at + added].range.from.toInt() else length
        val dirty = ArrayList<Utf16Range>()
        dirty.add(Utf16Range(start, maxOf(stop, start)).covering(edited))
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
        val indexes = sortedSetOf<Int>()
        for (selection in listOfNotNull(old, new)) indexes.addAll(blocksTouching(selection))
        val flips = ArrayList<Flip>()
        for (index in indexes) {
            val look = look(index)
            val base = base(index)
            for (marker in look.markers) {
                if (marker.reveal == null) continue
                if (marker.shows(base, old) == marker.shows(base, new)) continue
                flips.add(Flip.of(marker, look, base))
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
            for (marker in look(index).markers) {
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
