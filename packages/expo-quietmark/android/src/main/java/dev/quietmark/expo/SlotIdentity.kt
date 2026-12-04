// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

package dev.quietmark.expo

// Experimental: the app's React views laid inside the editor's text. The
// shapes here are private and will change.

/** One item the editor may host, in text order. */
data class SlotItem(
    val id: String,
    val inline: Boolean,
    val name: String,
    val attributes: String,
    val source: String,
    /** Where its source starts in the text, in UTF-16 units. */
    val location: Int,
    val length: Int,
) {
    val payload: Map<String, Any>
        get() = mapOf(
            "id" to id, "kind" to if (inline) "inline" else "block", "name" to name, "attributes" to attributes,
            "source" to source,
        )

    /** The same as [other] for the app, which doesn't see where it is. */
    fun readsAs(other: SlotItem): Boolean =
        id == other.id && inline == other.inline && name == other.name && attributes == other.attributes &&
            source == other.source
}

/**
 * Gives each hosted item an identity that lasts while the text around it
 * changes. An item keeps the id of the view the editor holds at its place,
 * as the editor moves those views with their items on every edit. Many
 * items may read the same, as notes with the same text do, so content
 * alone can't tell them apart. An item the editor holds no view for, as
 * one being edited, keeps an id while one with the same name and content
 * is still there, then while one with the same name is, in text order.
 */
class SlotIdentity {
    var items: List<SlotItem> = emptyList()
        private set
    private var next = 0

    data class Found(
        val inline: Boolean,
        val name: String,
        val attributes: String,
        val source: String,
        val location: Int,
        val length: Int,
    )

    data class Place(val location: Int, val inline: Boolean)

    /**
     * Matches what the text holds now with what it held. [held] is the id
     * of the view the editor holds at each place. Returns whether the
     * app's view of the items changed.
     */
    fun update(found: List<Found>, held: Map<Place, String> = emptyMap()): Boolean {
        val used = BooleanArray(items.size)
        val ids = arrayOfNulls<String>(found.size)
        val index = HashMap<String, Int>()
        items.forEachIndexed { position, item -> index.putIfAbsent(item.id, position) }
        found.forEachIndexed { position, item ->
            val id = held[Place(item.location, item.inline)] ?: return@forEachIndexed
            val old = index[id] ?: return@forEachIndexed
            if (used[old] || items[old].inline != item.inline || items[old].name != item.name) return@forEachIndexed
            used[old] = true
            ids[position] = id
        }
        found.forEachIndexed { position, item ->
            if (ids[position] != null) return@forEachIndexed
            val match = items.indices.firstOrNull { old ->
                !used[old] && items[old].inline == item.inline && items[old].name == item.name &&
                    items[old].attributes == item.attributes && items[old].source == item.source
            } ?: return@forEachIndexed
            used[match] = true
            ids[position] = items[match].id
        }
        found.forEachIndexed { position, item ->
            if (ids[position] != null) return@forEachIndexed
            val match = items.indices.firstOrNull { old ->
                !used[old] && items[old].inline == item.inline && items[old].name == item.name
            } ?: return@forEachIndexed
            used[match] = true
            ids[position] = items[match].id
        }
        val fresh = found.mapIndexed { position, item ->
            val id = ids[position] ?: run {
                next += 1
                "s$next"
            }
            SlotItem(id, item.inline, item.name, item.attributes, item.source, item.location, item.length)
        }
        val changed = fresh.size != items.size || fresh.zip(items).any { (now, before) -> !now.readsAs(before) }
        items = fresh
        return changed
    }

    fun item(location: Int, inline: Boolean): SlotItem? =
        items.firstOrNull { it.location == location && it.inline == inline }
}
