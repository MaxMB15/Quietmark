// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.core

import dev.quietmark.ffi.Directive
import dev.quietmark.ffi.Form

/**
 * The directives the app registered that a text holds, in text order, each
 * with an id that lasts. A directive stays the same one while its name, its
 * form and the place of its first character, moved along by every change,
 * stay the same, as on the web. After a change only the blocks the change
 * named are read again, so typing costs the same however many directives
 * the text holds elsewhere.
 */
class DirectiveIndex {
    /**
     * A directive in the text. Its [directive] counts from its own first
     * character, so it reads the same while the text before it changes.
     */
    class Entry internal constructor(
        val id: Long,
        location: Int,
        val directive: Directive,
        /** All of it, as written. */
        val source: String,
        /** A container's lines between its opening and closing ones, as written. */
        val content: String?,
    ) {
        /** Where its first character is in the text, in UTF-16 units. */
        var location: Int = location
            internal set

        val name: String get() = directive.name
        val form: Form get() = directive.form

        /** The directive counted from the text's start. */
        val absolute: Directive get() = directive.moved(location)

        /** Whether the app would read [other] as this one, wherever each is. */
        fun readsAs(other: Entry): Boolean =
            directive == other.directive && source == other.source && content == other.content
    }

    private var list = ArrayList<Entry>()
    private var next = 0L

    /** The directives, in text order. The entries move with every change. */
    val entries: List<Entry> get() = list

    /** The directive whose first character is at [location], in [form]. */
    fun at(location: Int, form: Form): Entry? {
        var low = 0
        var high = list.size
        while (low < high) {
            val mid = (low + high) / 2
            if (list[mid].location < location) low = mid + 1 else high = mid
        }
        while (low < list.size && list[low].location == location) {
            if (list[low].form == form) return list[low]
            low++
        }
        return null
    }

    /** Forgets every directive, as when the app draws none. Returns whether there were any. */
    fun clear(): Boolean {
        if (list.isEmpty()) return false
        list = ArrayList()
        return true
    }

    /**
     * Reads every block of [model] again, whose text is [text]. A directive
     * takes the id of one that was there before with the same name, form
     * and source, in text order. Returns whether what the app reads changed.
     */
    fun read(model: EditorModel, text: CharSequence): Boolean {
        val found = model.document.directives()
        val old = list
        val used = BooleanArray(old.size)
        val byContent = HashMap<Triple<String, Form, String>, ArrayDeque<Int>>()
        old.forEachIndexed { position, entry ->
            byContent.getOrPut(Triple(entry.name, entry.form, entry.source)) { ArrayDeque() }.addLast(position)
        }
        val fresh = ArrayList<Entry>(found.size)
        var changed = false
        for (directive in found) {
            val location = directive.range.from.toInt()
            val source = slice(text, directive.range.from.toInt(), directive.range.to.toInt())
            val match = byContent[Triple(directive.name, directive.form, source)]?.removeFirstOrNull()
            val entry = entry(match?.let { old[it].id }, location, directive, source, text)
            if (match == null) {
                changed = true
            } else {
                used[match] = true
                if (!entry.readsAs(old[match])) changed = true
            }
            fresh.add(entry)
        }
        if (used.any { !it }) changed = true
        list = fresh
        return changed
    }

    /**
     * Follows [model]'s last change, whose text is now [text], reading only
     * the blocks it named. Returns whether what the app reads changed.
     */
    fun follow(model: EditorModel, text: CharSequence): Boolean {
        val change = model.lastChange ?: return read(model, text)
        if (list.isEmpty() && change.added == 0 && change.reread.isEmpty()) return false
        // The directives the change's text held, offered back at where
        // their first characters are now. One whose first character went
        // is gone.
        val claims = HashMap<Claim, Entry>()
        var changed = false
        val kept = ArrayList<Entry>(list.size)
        for (entry in list) {
            when {
                entry.location < change.start -> kept.add(entry)
                entry.location >= change.oldStop -> {
                    entry.location += change.moved
                    kept.add(entry)
                }
                else -> {
                    val now = change.map(entry.location)
                    if (now == null) changed = true else claims[Claim(entry.name, entry.form, now)] = entry
                }
            }
        }
        // The blocks read again: the change's own, and those that kept
        // their text but read differently.
        val indexes = sortedSetOf<Int>()
        for (index in change.at until change.at + change.added) indexes.add(index)
        indexes.addAll(change.reread)
        val reread = change.reread.map { model.blocks[it].range.utf16 }
        if (reread.isNotEmpty()) {
            kept.removeAll { entry ->
                val inside = reread.any { entry.location >= it.start && entry.location < it.end }
                if (inside) claims[Claim(entry.name, entry.form, entry.location)] = entry
                inside
            }
        }
        val found = ArrayList<Entry>()
        for (index in indexes) {
            val base = model.base(index)
            for (local in model.directives(index)) {
                val directive = local.moved(base)
                val location = directive.range.from.toInt()
                val source = slice(text, location, directive.range.to.toInt())
                val old = claims.remove(Claim(directive.name, directive.form, location))
                val entry = entry(old?.id, location, directive, source, text)
                if (old == null || !entry.readsAs(old)) changed = true
                found.add(entry)
            }
        }
        if (claims.isNotEmpty()) changed = true
        if (found.isNotEmpty()) {
            kept.addAll(found)
            kept.sortBy { it.location }
        }
        list = kept
        return changed
    }

    private data class Claim(val name: String, val form: Form, val location: Int)

    private fun entry(id: Long?, location: Int, absolute: Directive, source: String, text: CharSequence): Entry {
        val body = absolute.body
        val content = body?.let { slice(text, it.from.toInt(), it.to.toInt()) }
        return Entry(id ?: ++next, location, absolute.moved(-location), source, content)
    }

    private fun slice(text: CharSequence, from: Int, to: Int): String {
        val start = from.coerceIn(0, text.length)
        return text.subSequence(start, to.coerceIn(start, text.length)).toString()
    }
}
