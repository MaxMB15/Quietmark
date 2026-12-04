// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation

/// The directives the app registered that a text holds, in text order, each
/// with an id that lasts. A directive stays the same one while its name, its
/// form and the place of its first character, moved along by every change,
/// stay the same, as on the web. After a change only the blocks the change
/// named are read again, so typing costs the same however many directives
/// the text holds elsewhere.
public final class DirectiveIndex {
    /// A directive in the text. Its `directive` counts from its own first
    /// character, so it reads the same while the text before it changes.
    public struct Entry: Equatable {
        public let id: Int
        /// Where its first character is in the text, in UTF-16 units.
        public internal(set) var location: Int
        public let directive: Directive
        /// All of it, as written.
        public let source: String
        /// A container's lines between its opening and closing ones, as
        /// written.
        public let content: String?

        public var name: String { directive.name }
        public var form: Form { directive.form }

        /// The directive counted from the text's start.
        public var absolute: Directive { directive.moved(by: location) }

        /// Whether the app would read `other` as this one, wherever each is.
        public func readsAs(_ other: Entry) -> Bool {
            directive == other.directive && source == other.source && content == other.content
        }
    }

    public private(set) var entries: [Entry] = []
    private var next = 0

    public init() {}

    /// The directive whose first character is at `location`, in `form`.
    public func entry(at location: Int, form: Form) -> Entry? {
        var low = 0, high = entries.count
        while low < high {
            let mid = (low + high) / 2
            if entries[mid].location < location { low = mid + 1 } else { high = mid }
        }
        while low < entries.count, entries[low].location == location {
            if entries[low].form == form { return entries[low] }
            low += 1
        }
        return nil
    }

    /// Forgets every directive, as when the app draws none. Returns whether
    /// there were any.
    @discardableResult
    public func clear() -> Bool {
        guard !entries.isEmpty else { return false }
        entries = []
        return true
    }

    private struct Content: Hashable {
        let name: String
        let form: Form
        let source: String
    }

    private struct Claim: Hashable {
        let name: String
        let form: Form
        let location: Int
    }

    /// Reads every block of `model` again, whose text is `text`. A directive
    /// takes the id of one that was there before with the same name, form
    /// and source, in text order. Returns whether what the app reads
    /// changed.
    @discardableResult
    public func read(_ model: EditorModel, text: NSString) -> Bool {
        let found = model.document.directives()
        let old = entries
        var used = Array(repeating: false, count: old.count)
        var byContent: [Content: [Int]] = [:]
        for (position, entry) in old.enumerated() {
            byContent[Content(name: entry.name, form: entry.form, source: entry.source), default: []].append(position)
        }
        var fresh: [Entry] = []
        fresh.reserveCapacity(found.count)
        var changed = false
        for directive in found {
            let source = slice(text, directive.range.location, directive.range.end)
            let key = Content(name: directive.name, form: directive.form, source: source)
            var match: Int?
            if var waiting = byContent[key], !waiting.isEmpty {
                match = waiting.removeFirst()
                byContent[key] = waiting
            }
            let entry = makeEntry(match.map { old[$0].id }, directive, source: source, text: text)
            if let match {
                used[match] = true
                if !entry.readsAs(old[match]) { changed = true }
            } else {
                changed = true
            }
            fresh.append(entry)
        }
        if used.contains(false) { changed = true }
        entries = fresh
        return changed
    }

    /// Follows `model`'s last change, whose text is now `text`, reading only
    /// the blocks it named. Returns whether what the app reads changed.
    @discardableResult
    public func follow(_ model: EditorModel, text: NSString) -> Bool {
        guard let change = model.lastChange else { return read(model, text: text) }
        if entries.isEmpty, change.added == 0, change.reread.isEmpty { return false }
        // The directives the change's text held, offered back at where
        // their first characters are now. One whose first character went
        // is gone.
        var claims: [Claim: Entry] = [:]
        var changed = false
        var kept: [Entry] = []
        kept.reserveCapacity(entries.count)
        for var entry in entries {
            if entry.location < change.start {
                kept.append(entry)
            } else if entry.location >= change.oldStop {
                entry.location += change.moved
                kept.append(entry)
            } else if let now = change.map(entry.location) {
                claims[Claim(name: entry.name, form: entry.form, location: now)] = entry
            } else {
                changed = true
            }
        }
        // The blocks read again: the change's own, and those that kept
        // their text but read differently.
        var indexes = IndexSet(integersIn: change.at..<change.at + change.added)
        indexes.formUnion(IndexSet(change.reread))
        let reread = change.reread.map { model.blocks[$0].range.nsRange }
        if !reread.isEmpty {
            kept.removeAll { entry in
                let inside = reread.contains { entry.location >= $0.location && entry.location < $0.end }
                if inside { claims[Claim(name: entry.name, form: entry.form, location: entry.location)] = entry }
                return inside
            }
        }
        var found: [Entry] = []
        for index in indexes {
            let base = model.base(ofBlock: index)
            for local in model.directives(ofBlock: index) {
                let directive = local.moved(by: base)
                let location = directive.range.location
                let source = slice(text, location, directive.range.end)
                let old = claims.removeValue(forKey: Claim(name: directive.name, form: directive.form, location: location))
                let entry = makeEntry(old?.id, directive, source: source, text: text)
                if old.map({ !entry.readsAs($0) }) ?? true { changed = true }
                found.append(entry)
            }
        }
        if !claims.isEmpty { changed = true }
        if !found.isEmpty {
            kept += found
            kept.sort { $0.location < $1.location }
        }
        entries = kept
        return changed
    }

    private func makeEntry(_ id: Int?, _ absolute: Directive, source: String, text: NSString) -> Entry {
        let location = absolute.range.location
        let content = absolute.body.map { slice(text, $0.location, $0.end) }
        let id = id ?? {
            next += 1
            return next
        }()
        return Entry(id: id, location: location, directive: absolute.moved(by: -location), source: source, content: content)
    }

    private func slice(_ text: NSString, _ from: Int, _ to: Int) -> String {
        let start = min(max(from, 0), text.length)
        let end = min(max(to, start), text.length)
        return text.substring(with: NSRange(location: start, length: end - start))
    }
}
