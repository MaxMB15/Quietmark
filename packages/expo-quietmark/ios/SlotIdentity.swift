// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation

// Experimental: the app's React views laid inside the editor's text. The
// shapes here are private and will change.

/// One item the editor may host, in text order.
struct SlotItem: Equatable {
    var id: String
    var inline: Bool
    var name: String
    var attributes: String
    var source: String
    /// Where its source starts in the text, in UTF-16 units.
    var location: Int
    var length: Int

    var payload: [String: Any] {
        [
            "id": id, "kind": inline ? "inline" : "block", "name": name, "attributes": attributes,
            "source": source,
        ]
    }

    /// The same as `other` for the app, which doesn't see where it is.
    func reads(as other: SlotItem) -> Bool {
        id == other.id && inline == other.inline && name == other.name && attributes == other.attributes
            && source == other.source
    }
}

/// Gives each hosted item an identity that lasts while the text around it
/// changes. An item keeps the id of the view the editor holds at its place,
/// as the editor moves those views with their items on every edit. Many
/// items may read the same, as notes with the same text do, so content
/// alone can't tell them apart. An item the editor holds no view for, as
/// one being edited, keeps an id while one with the same name and content
/// is still there, then while one with the same name is, in text order.
struct SlotIdentity {
    private(set) var items: [SlotItem] = []
    private var next = 0

    struct Found {
        var inline: Bool
        var name: String
        var attributes: String
        var source: String
        var location: Int
        var length: Int
    }

    struct Place: Hashable {
        var location: Int
        var inline: Bool
    }

    /// Matches what the text holds now with what it held. `held` is the id
    /// of the view the editor holds at each place. Returns whether the
    /// app's view of the items changed.
    mutating func update(_ found: [Found], held: [Place: String] = [:]) -> Bool {
        var used = [Bool](repeating: false, count: items.count)
        var ids = [String?](repeating: nil, count: found.count)
        let index = Dictionary(items.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
        for (position, item) in found.enumerated() {
            guard let id = held[Place(location: item.location, inline: item.inline)], let old = index[id],
                  !used[old], items[old].inline == item.inline, items[old].name == item.name
            else { continue }
            used[old] = true
            ids[position] = id
        }
        for (position, item) in found.enumerated() where ids[position] == nil {
            if let match = items.indices.first(where: { old in
                !used[old] && items[old].inline == item.inline && items[old].name == item.name
                    && items[old].attributes == item.attributes && items[old].source == item.source
            }) {
                used[match] = true
                ids[position] = items[match].id
            }
        }
        for (position, item) in found.enumerated() where ids[position] == nil {
            if let match = items.indices.first(where: { old in
                !used[old] && items[old].inline == item.inline && items[old].name == item.name
            }) {
                used[match] = true
                ids[position] = items[match].id
            }
        }
        let fresh = found.enumerated().map { index, item -> SlotItem in
            let id = ids[index] ?? {
                next += 1
                return "s\(next)"
            }()
            return SlotItem(
                id: id, inline: item.inline, name: item.name, attributes: item.attributes, source: item.source,
                location: item.location, length: item.length)
        }
        let changed = fresh.count != items.count || zip(fresh, items).contains { !$0.reads(as: $1) }
        items = fresh
        return changed
    }

    func item(at location: Int, inline: Bool) -> SlotItem? {
        items.first { $0.location == location && $0.inline == inline }
    }
}
