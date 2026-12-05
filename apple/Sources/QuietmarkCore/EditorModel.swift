// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation

/// A view's side of a `Document`: the block list, each block's look once a
/// view asked for it, and what a change or a selection move redraws.
///
/// Every offset is in UTF-16 code units. A block's look counts from the
/// block's start, so a look stays right while text before it changes, and
/// only the blocks a change names are read again.
public final class EditorModel {
    public let document: Document
    public private(set) var blocks: [BlockInfo]
    private var looks: [Look?]
    public private(set) var length: Int
    /// The marks, in text order, where edits have moved them. They're
    /// kept here, so a text without marks asks the document nothing.
    public private(set) var marks: [Mark]
    /// The part of a long block's look read last: the block, the part's
    /// range from the block's start, and the look.
    private var part: (index: Int, range: NSRange, look: Look)?
    /// What the last change did to the blocks, or nil after one that read
    /// the whole text again, as a new text or new options do.
    public private(set) var lastChange: BlockChange?

    /// A block longer than this reads only the part of its look a caller
    /// needs. A quarter of it more either side comes along, for the calls
    /// that follow nearby.
    public static var partLookThreshold = 8_192

    public init(document: Document) {
        self.document = document
        blocks = document.blocks()
        looks = Array(repeating: nil, count: blocks.count)
        length = Int(document.utf16Len())
        marks = document.marks()
    }

    public convenience init(text: String, options: Options) {
        self.init(document: Document(text: text, options: options))
    }

    /// A model for `text` with `marks`, read once.
    public convenience init(text: String, options: Options, marks: [Mark]) {
        self.init(document: marks.isEmpty
            ? Document(text: text, options: options)
            : Document.withMarks(text: text, options: options, marks: marks))
    }

    public var options: Options { document.options() }

    // MARK: Marks

    /// Replaces every mark. A mark that is empty, off the text, or overlaps
    /// an earlier one is left out. Returns the ranges whose look may
    /// differ: the blocks the marks changed.
    @discardableResult
    public func setMarks(_ marks: [Mark]) -> [NSRange] {
        let dirty = absorb(document.setMarks(marks: marks), dirty: .blocks)
        self.marks = marks.isEmpty ? [] : document.marks()
        return dirty
    }

    /// Mirrors a replacement the view made in its own text as a mark of
    /// `id` and `kind` over what it inserted. The view widened `range`
    /// first. Returns the ranges whose look may differ.
    @discardableResult
    public func insertMark(_ range: NSRange, id: String, kind: String, text: String) -> [NSRange] {
        let changed = document.insertMark(selection: TextRange(range), id: id, kind: kind, text: text)
        let inserted = NSRange(location: range.location, length: (text as NSString).length)
        marks = document.marks()
        return absorb(changed, dirty: .around(inserted), removed: range.length)
    }

    /// The selection with each end inside a mark moved to its nearer edge.
    public func snap(_ selection: NSRange) -> NSRange {
        marks.isEmpty ? selection : document.snap(selection: TextRange(selection)).nsRange
    }

    /// `range` widened over each mark whose inside it touches: what an edit
    /// of `range` takes. A caret inside a mark widens to the whole mark.
    public func widen(_ range: NSRange) -> NSRange {
        marks.isEmpty ? range : document.widen(range: TextRange(range)).nsRange
    }

    /// Block `index`'s look, counted from the block's start. It's read
    /// from the document the first time and kept until a change names the
    /// block.
    public func look(ofBlock index: Int) -> Look {
        if let look = looks[index] { return look }
        let look = document.blockLook(index: UInt32(index)) ?? .empty
        looks[index] = look
        return look
    }

    /// Block `index`'s look, or of a long block at least what meets
    /// `range`, ends included, with each part whole: all that styling or
    /// reading `range` needs. A fence that took in the rest of a long text
    /// is one long block, and a keystroke near it reads only the part of
    /// its look around the lines it styles.
    public func look(ofBlock index: Int, in range: NSRange) -> Look {
        if let look = looks[index] { return look }
        let block = blocks[index].range.nsRange
        guard block.length > Self.partLookThreshold else { return look(ofBlock: index) }
        let from = min(max(range.location - block.location, 0), block.length)
        let to = min(max(range.end - block.location, from), block.length)
        if let part, part.index == index, part.range.location <= from, to <= part.range.end { return part.look }
        let margin = Self.partLookThreshold / 4
        let wide = TextRange(from: UInt32(max(from - margin, 0)), to: UInt32(min(to + margin, block.length)))
        let look = document.blockLookIn(index: UInt32(index), range: wide) ?? .empty
        part = (index, wide.nsRange, look)
        return look
    }

    /// Where block `index` starts in the text.
    public func base(ofBlock index: Int) -> Int { blocks[index].range.location }

    /// The directives the app registered that block `index` holds, in text
    /// order, counted from the block's start. Unlike its look, this costs
    /// little for a long block.
    public func directives(ofBlock index: Int) -> [Directive] {
        document.blockDirectives(index: UInt32(index))
    }

    /// The blocks whose range meets `range`, ends included.
    public func blocks(touching range: NSRange) -> Range<Int> {
        // Blocks are in text order and don't overlap, so two searches find
        // the run.
        var low = 0, high = blocks.count
        while low < high {
            let mid = (low + high) / 2
            if blocks[mid].range.end < range.location { low = mid + 1 } else { high = mid }
        }
        var upper = low
        while upper < blocks.count, blocks[upper].range.location <= range.end { upper += 1 }
        return low..<upper
    }

    /// Mirrors a replacement the view made in its own text. Returns the
    /// ranges of the text after it whose look may differ.
    @discardableResult
    public func replace(_ range: NSRange, with string: String) -> [NSRange] {
        let changed = document.replace(range: TextRange(range), insert: string)
        let inserted = NSRange(location: range.location, length: (string as NSString).length)
        // An edit moves marks or takes them, and never adds one.
        if !marks.isEmpty { marks = document.marks() }
        return absorb(changed, dirty: .around(inserted), removed: range.length)
    }

    /// Replaces the whole text. Everything draws again.
    @discardableResult
    public func setText(_ text: String) -> [NSRange] {
        marks = []
        return absorb(document.setText(text: text), dirty: .all)
    }

    @discardableResult
    public func setOptions(_ options: Options) -> [NSRange] {
        absorb(document.setOptions(options: options), dirty: .all)
    }

    /// Applies an edit to the document alone, for a view that keeps no
    /// text of its own.
    @discardableResult
    public func apply(_ edit: Edit) -> [NSRange] {
        let changed = document.apply(edit: edit)
        if !marks.isEmpty { marks = document.marks() }
        return absorb(changed, dirty: .all)
    }

    /// What a change says may look different.
    private enum Dirty {
        /// The new blocks and the text an edit inserted.
        case around(NSRange)
        /// The new blocks alone.
        case blocks
        /// The whole text.
        case all
    }

    /// Follows a change in the model's blocks and looks. Returns the ranges
    /// whose look may differ, as `dirty` says, and the blocks it rereads.
    /// An edit of the text took `units` from where its range starts.
    private func absorb(_ changed: Changed, dirty kind: Dirty, removed units: Int = 0) -> [NSRange] {
        let before = length
        length = Int(document.utf16Len())
        part = nil
        let at = Int(changed.at), removed = Int(changed.removed), added = Int(changed.added)
        let followed = follow(at: at, removed: removed, added: added, moved: length - before)
        if !followed {
            blocks = document.blocks()
            looks = Array(repeating: nil, count: blocks.count)
        }
        for index in changed.reread where Int(index) < looks.count {
            looks[Int(index)] = nil
        }
        let edited: NSRange?
        switch kind {
        case .all:
            lastChange = nil
            return [NSRange(location: 0, length: length)]
        case .blocks:
            guard followed else {
                lastChange = nil
                return [NSRange(location: 0, length: length)]
            }
            edited = nil
        case .around(let range): edited = range
        }
        // What lies between the blocks either side of the new ones, which
        // covers what the old blocks held and any blank lines that took
        // their place.
        let start = at > 0 ? blocks[at - 1].range.end : 0
        let stop = at + added < blocks.count ? blocks[at + added].range.location : length
        // Marks set over the text change how blocks read and no text.
        let edit = edited ?? NSRange(location: start, length: 0)
        lastChange = followed ? BlockChange(
            at: at, added: added, start: start,
            oldStop: max(stop, start) - (length - before), stop: max(stop, start),
            edit: NSRange(location: edit.location, length: units), inserted: edit.length,
            reread: changed.reread.map { Int($0) }.filter { $0 < blocks.count }
        ) : nil
        var dirty = [NSRange(location: start, length: max(stop - start, 0))]
        if let edited { dirty[0] = dirty[0].covering(edited) }
        dirty += changed.reread.compactMap { index in
            Int(index) < blocks.count ? blocks[Int(index)].range.nsRange : nil
        }
        return dirty
    }

    /// Splices the blocks a change added into the list, and moves the ones
    /// after them by what the text moved, rather than reading every block
    /// across the boundary on each keystroke. Returns false where the
    /// change doesn't fit the list, which is then read whole.
    private func follow(at: Int, removed: Int, added: Int, moved: Int) -> Bool {
        guard at + removed <= blocks.count else { return false }
        let count = blocks.count - removed + added
        // One more than the change added: the block after them says how
        // far the rest moved, in units and in lines.
        let fresh = document.blocksIn(from: UInt32(at), to: UInt32(at + added + 1))
        guard fresh.count == min(added + 1, count - at) else { return false }
        if fresh.count > added {
            let old = blocks[at + removed], new = fresh[added]
            guard Int(new.range.from) - Int(old.range.from) == moved else { return false }
            let lines = Int64(new.line) - Int64(old.line)
            for index in at + removed..<blocks.count {
                blocks[index].range.from = UInt32(Int(blocks[index].range.from) + moved)
                blocks[index].range.to = UInt32(Int(blocks[index].range.to) + moved)
                blocks[index].line = UInt32(Int64(blocks[index].line) + lines)
            }
        }
        blocks.replaceSubrange(at..<at + removed, with: fresh.prefix(added))
        looks.replaceSubrange(at..<at + removed, with: repeatElement(nil, count: added))
        return true
    }

    /// The markers that show for one selection and hide for the other, or
    /// the other way round, as the ranges a view styles again. A `nil`
    /// selection is a view that isn't being edited.
    public func flips(from old: NSRange?, to new: NSRange?) -> [Flip] {
        // A marker shows only while a selection touches what reveals it,
        // which lies in its block, so only the blocks either selection
        // touches can flip, going in or out of editing too.
        let selections = [old, new].compactMap { $0 }
        var indexes = IndexSet()
        for selection in selections {
            let touching = blocks(touching: selection)
            indexes.insert(integersIn: touching)
        }
        var flips: [Flip] = []
        for index in indexes {
            let base = base(ofBlock: index)
            // So the markers that can flip are those whose reveal meets a
            // selection, and a long block reads its look around each.
            var seen = Set<Marker>()
            for selection in selections {
                for marker in look(ofBlock: index, in: selection).markers where marker.reveal != nil {
                    guard marker.shows(base: base, selection: old) != marker.shows(base: base, selection: new),
                          seen.insert(marker).inserted
                    else { continue }
                    let around = look(ofBlock: index, in: marker.range.absolute(base))
                    flips.append(Flip(marker: marker, look: around, base: base))
                }
            }
        }
        return flips
    }

    /// The block drawn whole from the line that starts at `start`, as a
    /// fresh read gives it, with offsets and lines from the text's start.
    public func drawnBlock(startingAt start: Int) -> DrawnBlock? {
        for index in blocks(touching: NSRange(location: start, length: 0)) {
            let base = base(ofBlock: index)
            for marker in look(ofBlock: index, in: NSRange(location: start, length: 0)).markers {
                guard case .block(let block)? = marker.glyph, base + block.range.location == start else { continue }
                return block.absolute(base: base, line: Int(blocks[index].line))
            }
        }
        return nil
    }

    /// The address a link points at, following a reference link to its
    /// definition.
    public func url(for target: LinkTarget) -> String? {
        switch target {
        case .url(let url): return url
        case .ref(let id): return document.linkUrl(id: id)
        }
    }
}

/// What a change did to the blocks. Blocks `at` up to `at + added` are new,
/// and lie between `start` and `stop` in the text, which held what lies
/// between `start` and `oldStop` in the text before. Everything after moved
/// by `stop - oldStop`. The change replaced `edit`, counted in the text
/// before, with `inserted` units. The blocks in `reread` kept their text
/// but read differently.
public struct BlockChange: Equatable {
    public var at: Int
    public var added: Int
    public var start: Int
    public var oldStop: Int
    public var stop: Int
    public var edit: NSRange
    public var inserted: Int
    public var reread: [Int]

    /// How far the text after the change moved.
    public var moved: Int { stop - oldStop }

    /// Where `offset` in the text before the change is after it, or nil
    /// where the change took that character away.
    public func map(_ offset: Int) -> Int? {
        if offset < edit.location { return offset }
        if offset >= edit.end { return offset + inserted - edit.length }
        return nil
    }
}

/// A marker that changed between shown and hidden, and how much of the
/// text that redraws.
public struct Flip: Equatable {
    public var range: NSRange
    /// The change moves lines, so whole lines redraw.
    public var wholeLines: Bool

    init(marker: Marker, look: Look, base: Int) {
        let range = marker.range.absolute(base)
        // A table's columns line up across its rows, so a row whose borders
        // show or hide redraws the table.
        if let table = look.tables.first(where: { $0.range.absolute(base).touches(range) }) {
            self.range = table.range.absolute(base)
            wholeLines = true
            return
        }
        if case .block(let block) = marker.glyph {
            self.range = block.range.absolute(base).covering(range)
            wholeLines = true
            return
        }
        self.range = range
        wholeLines = marker.fold
    }

    public init(range: NSRange, wholeLines: Bool) {
        self.range = range
        self.wholeLines = wholeLines
    }
}
