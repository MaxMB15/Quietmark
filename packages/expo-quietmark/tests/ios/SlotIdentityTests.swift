// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Checks how hosted items keep their ids as the text changes. It runs
// without the app: `npm run test:ios-identity` in this package.

import Foundation

@main
enum SlotIdentityTests {
    static var failures = 0

    static func check(_ condition: Bool, _ what: String) {
        print(condition ? "ok: \(what)" : "FAIL: \(what)")
        if !condition { failures += 1 }
    }

    static func note(_ location: Int, _ text: String = "Tap this note") -> SlotIdentity.Found {
        .init(inline: false, name: "note", attributes: "", source: text, location: location, length: 10)
    }

    static func formula(_ location: Int, _ source: String) -> SlotIdentity.Found {
        .init(inline: true, name: "formula", attributes: "", source: source, location: location, length: source.count + 2)
    }

    /// The editor's views after an edit: each item's view moves with it,
    /// and the items at `except` have none, as the edit changed them.
    static func held(
        _ identity: SlotIdentity, except: Set<Int> = [], moved: (Int) -> Int = { $0 }
    ) -> [SlotIdentity.Place: String] {
        var map: [SlotIdentity.Place: String] = [:]
        for (index, item) in identity.items.enumerated() where !except.contains(index) {
            map[.init(location: moved(item.location), inline: item.inline)] = item.id
        }
        return map
    }

    static func main() {
        do {
            // Notes that read the same; the caret is in the middle one, so
            // the editor holds no view for it, and typing changes its text.
            var identity = SlotIdentity()
            _ = identity.update([note(0), note(20), note(40)])
            let before = identity.items.map(\.id)
            let changed = identity.update(
                [note(0), note(20, "Edited Tap this note"), note(47)],
                held: held(identity, except: [1], moved: { $0 >= 40 ? $0 + 7 : $0 }))
            check(changed, "an edited note changes what the app sees")
            check(identity.items.map(\.id) == before, "each note keeps its id when the middle one's text changes")
        }
        do {
            // A note that reads the same as its neighbours goes in between.
            var identity = SlotIdentity()
            _ = identity.update([note(0), note(20), note(40)])
            let before = identity.items.map(\.id)
            _ = identity.update(
                [note(0), note(20), note(40), note(60)], held: held(identity, moved: { $0 >= 20 ? $0 + 20 : $0 }))
            let after = identity.items.map(\.id)
            check(
                after[0] == before[0] && after[2] == before[1] && after[3] == before[2],
                "the notes around a new one keep their ids")
            check(!before.contains(after[1]), "the new note gets a new id")
        }
        do {
            var identity = SlotIdentity()
            _ = identity.update([note(0), note(20), note(40)])
            let before = identity.items.map(\.id)
            _ = identity.update([note(0), note(20)], held: held(identity, except: [0], moved: { $0 - 20 }))
            check(identity.items.map(\.id) == [before[1], before[2]], "deleting the first note keeps the others' ids")
        }
        do {
            // With no views held, as after the text is replaced, items
            // match by content in order.
            var identity = SlotIdentity()
            _ = identity.update([note(0), formula(15, "x^2"), note(20)])
            let before = identity.items.map(\.id)
            let changed = identity.update([note(0), formula(15, "x^2"), note(20)])
            check(!changed, "the same items again change nothing")
            check(identity.items.map(\.id) == before, "the same items keep their ids")
        }
        do {
            var identity = SlotIdentity()
            _ = identity.update([formula(5, "x^2"), formula(30, "x^2")])
            let before = identity.items.map(\.id)
            _ = identity.update(
                [formula(5, "x^23"), formula(31, "x^2")],
                held: held(identity, except: [0], moved: { $0 >= 10 ? $0 + 1 : $0 }))
            check(identity.items.map(\.id) == before, "a formula edited in place keeps its id, and the next keeps its own")
        }
        do {
            var identity = SlotIdentity()
            _ = identity.update([note(0)])
            let before = identity.items[0].id
            _ = identity.update(
                [.init(inline: false, name: "counter", attributes: "", source: "", location: 0, length: 10)],
                held: held(identity))
            check(identity.items[0].id != before, "a block whose name changed gets a new id")
        }
        print(failures == 0 ? "all passed" : "\(failures) failed")
        exit(failures == 0 ? 0 : 1)
    }
}
