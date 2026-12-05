// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
import CoreText
// A separate module in the Swift package; the same module when a pod
// compiles the core and the view together.
#if canImport(QuietmarkCore)
import QuietmarkCore
#endif
import UIKit

/// Turns the looks of the blocks in a run of whole lines into attributes.
///
/// It writes to `target`, whose characters are the text's from `offset`
/// on: the editor's storage, with an offset of zero, or a copy of a table's
/// lines, styled at rest to measure its columns.
///
/// Hidden syntax takes a font too small to see and no color, so it keeps
/// its place in the text and the caret walks through it. A glyph's syntax
/// keeps its last character at the line's font, kerned to the glyph's
/// width, and the layout fragment draws the glyph there.
final class Styler {
    let context: StyleContext
    let model: EditorModel
    let text: NSString
    let target: NSMutableAttributedString
    let offset: Int
    /// The width lines lay out in, for cards and long formulas.
    let width: CGFloat
    /// A copy styled only to measure a table's columns: characters only,
    /// no tables, cards or line decorations.
    let measuring: Bool
    let card: (DrawnBlock) -> CardMark
    /// The size of an app's view drawn over an inline item, or nil to
    /// draw the item itself.
    let atom: (InlineAtom) -> CGSize?
    /// How each kind of mark draws.
    let markStyles: [String: QuietmarkMarkStyle]

    private struct LineInfo {
        var heading: Int?
        var quote = 0
        var code: CodeLine?
        var callout: String?
        var table: TableRowMark?
    }

    private var lines: [Int: LineInfo] = [:]
    /// Where each run of syntax ends, by where it starts, which tells a
    /// list item's marks from its text.
    private var runEnds: [Int: Int] = [:]
    private var folds: [NSRange] = []
    private var cards: [DrawnBlock] = []
    /// Where the glyphs an app's views draw keep their space, whose lines
    /// may grow to fit them.
    private var hostedGlyphs: [Int] = []

    init(
        context: StyleContext, model: EditorModel, text: NSString, target: NSMutableAttributedString,
        offset: Int = 0, width: CGFloat, measuring: Bool = false,
        card: @escaping (DrawnBlock) -> CardMark,
        atom: @escaping (InlineAtom) -> CGSize? = { _ in nil },
        markStyles: [String: QuietmarkMarkStyle] = [:]
    ) {
        self.context = context
        self.model = model
        self.text = text
        self.target = target
        self.offset = offset
        self.width = width
        self.measuring = measuring
        self.card = card
        self.atom = atom
        self.markStyles = markStyles
    }

    private var theme: QuietmarkTheme { context.theme }

    /// The target's range for a range of the text.
    private func t(_ range: NSRange) -> NSRange {
        NSRange(location: range.location - offset, length: range.length)
    }

    /// Styles `range`, which starts and ends on line boundaries, for a
    /// selection; `nil` is a view that isn't being edited.
    func style(_ range: NSRange, selection: NSRange?) {
        guard range.length > 0 || text.length == 0 else { return }
        let range = measuring ? range : wholeTables(range)
        target.setAttributes(baseAttributes(), range: t(range))
        var plans: [(look: Look, base: Int, plan: HidePlan)] = []
        for index in model.blocks(touching: range) {
            let look = model.look(ofBlock: index, in: range)
            let base = model.base(ofBlock: index)
            let line = Int(model.blocks[index].line)
            plans.append((look, base, HidePlan(look: look, base: base, line: line, selection: selection)))
        }
        for (look, base, _) in plans { lineStyles(look, base: base, in: range) }
        for (look, base, _) in plans { spans(look, base: base, in: range) }
        for (look, base, _) in plans { links(look, base: base, in: range, selection: selection) }
        for (_, _, plan) in plans { hide(plan, in: range) }
        guard !measuring else { return }
        marks(in: range)
        for (look, base, _) in plans { tables(look, base: base, in: range, selection: selection) }
        paragraphs(range)
    }

    /// The range grown to the whole lines of each table it meets. A table
    /// lays out all its rows at once, adding space to what each row has, so
    /// a row styled again must start over with the rest.
    private func wholeTables(_ range: NSRange) -> NSRange {
        var grown = range
        for index in model.blocks(touching: range) {
            let base = model.base(ofBlock: index)
            for table in model.look(ofBlock: index, in: range).tables {
                let whole = table.range.absolute(base)
                guard NSIntersectionRange(whole, range).length > 0 || range.contains(whole.location) else { continue }
                grown = grown.covering(text.lineRange(for: whole))
            }
        }
        return grown
    }

    func baseAttributes() -> [NSAttributedString.Key: Any] {
        [
            .font: context.body,
            .foregroundColor: theme.text,
            .paragraphStyle: paragraphStyle(lineHeight: context.lineHeight),
        ]
    }

    private func paragraphStyle(lineHeight: CGFloat) -> NSParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = lineHeight
        style.maximumLineHeight = lineHeight
        return style
    }

    // MARK: Lines

    private func lineStyles(_ look: Look, base: Int, in range: NSRange) {
        for line in look.lines {
            let content = line.range.absolute(base)
            // The line after the range is outside it, and keeps its fonts:
            // only an empty text's range holds the line that starts at its
            // end.
            guard content.location >= range.location,
                  content.location < range.end || range.length == 0
            else { continue }
            var info = lines[content.location] ?? LineInfo()
            if let level = line.heading {
                info.heading = Int(level)
                target.addAttribute(.font, value: context.heading(Int(level)), range: t(content))
            }
            if let code = line.code {
                info.code = code
                target.addAttribute(.font, value: context.mono, range: t(content))
            }
            if line.quote > 0 {
                info.quote = Int(line.quote)
                target.addAttribute(.foregroundColor, value: theme.secondaryText, range: t(content))
            }
            info.callout = line.callout
            lines[content.location] = info
        }
        // A table's header row reads bold, which its columns are measured
        // with.
        for table in look.tables {
            guard let header = table.rows.first else { continue }
            let row = header.range.absolute(base)
            let clipped = NSIntersectionRange(row, range)
            if clipped.length > 0 { modifyFont(clipped) { $0.adding(.traitBold) } }
        }
    }

    // MARK: Spans

    private func spans(_ look: Look, base: Int, in range: NSRange) {
        for span in look.spans {
            let clipped = NSIntersectionRange(span.range.absolute(base), range)
            guard clipped.length > 0 else { continue }
            let r = t(clipped)
            switch span.style {
            case .strong:
                modifyFont(clipped) { $0.adding(.traitBold) }
            case .emphasis:
                modifyFont(clipped) { $0.adding(.traitItalic) }
            case .strike:
                target.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: r)
            case .code:
                modifyFont(clipped) { $0.monospaced() }
                target.addAttribute(.quietmarkInline, value: InlineMark(kind: .code, context: context), range: r)
            case .link:
                target.addAttribute(.foregroundColor, value: theme.link, range: r)
            case .done:
                target.addAttributes(
                    [
                        .foregroundColor: theme.secondaryText,
                        .strikethroughStyle: NSUnderlineStyle.single.rawValue,
                        .strikethroughColor: theme.secondaryText,
                    ], range: r)
            case .comment:
                target.addAttribute(.foregroundColor, value: theme.syntax, range: r)
            case .tag(let name):
                tag(name.lowercased(), clipped)
            }
        }
    }

    private func tag(_ name: String, _ range: NSRange) {
        let r = t(range)
        switch name {
        case "kbd":
            modifyFont(range) { $0.monospaced() }
            target.addAttribute(.quietmarkInline, value: InlineMark(kind: .key, context: context), range: r)
        case "code", "samp", "tt":
            modifyFont(range) { $0.monospaced() }
        case "mark":
            target.addAttribute(.backgroundColor, value: theme.highlight, range: r)
        case "sup", "sub":
            modifyFont(range) { $0.withSize($0.pointSize * 0.75) }
            let rise = context.body.pointSize * (name == "sup" ? 0.35 : -0.15)
            target.addAttribute(.baselineOffset, value: rise, range: r)
        case "u", "ins":
            target.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: r)
        case "s", "del", "strike":
            target.addAttribute(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, range: r)
        case "b", "strong":
            modifyFont(range) { $0.adding(.traitBold) }
        case "i", "em", "cite", "var", "dfn":
            modifyFont(range) { $0.adding(.traitItalic) }
        case "small":
            modifyFont(range) { $0.withSize($0.pointSize * 0.85) }
        default:
            break
        }
    }

    private func modifyFont(_ range: NSRange, _ change: (UIFont) -> UIFont) {
        let r = t(range)
        target.enumerateAttribute(.font, in: r) { value, sub, _ in
            let font = (value as? UIFont) ?? context.body
            target.addAttribute(.font, value: change(font), range: sub)
        }
    }

    private func links(_ look: Look, base: Int, in range: NSRange, selection: NSRange?) {
        for link in look.links {
            let whole = link.range.absolute(base)
            let clipped = NSIntersectionRange(whole, range)
            guard clipped.length > 0 else { continue }
            let tappable = selection.map { !whole.touches($0) } ?? true
            target.addAttribute(
                .quietmarkLink, value: LinkMark(target: link.target, tappable: tappable), range: t(clipped))
        }
    }

    // MARK: Syntax

    private func hide(_ plan: HidePlan, in range: NSRange) {
        for run in plan.runs {
            let clipped = NSIntersectionRange(run.range, range)
            guard clipped.length > 0 else { continue }
            runEnds[clipped.location] = max(runEnds[clipped.location] ?? 0, clipped.end)
            switch run.mode {
            case .syntax:
                target.addAttribute(.foregroundColor, value: theme.syntax, range: t(clipped))
            case .hidden:
                hideCharacters(clipped)
            case .glyph(let glyph):
                // The glyph sits on the run's last character, so a run cut
                // short by the range only hides.
                guard clipped.end == run.range.end else {
                    hideCharacters(clipped)
                    continue
                }
                let last = clipped.end - 1
                if clipped.length > 1 {
                    hideCharacters(NSRange(location: clipped.location, length: clipped.length - 1))
                }
                keepGlyphSpace(glyph, at: last, run: run.range)
            }
        }
        folds += plan.folds.filter { NSIntersectionRange($0, range).length > 0 || range.contains($0.location) }
        cards += plan.cards.filter { $0.range.nsRange.touches(range) }
    }

    private func hideCharacters(_ range: NSRange) {
        let r = t(range)
        target.addAttributes([.font: context.hidden, .foregroundColor: UIColor.clear], range: r)
        for key in [NSAttributedString.Key.kern, .quietmarkGlyph, .strikethroughStyle, .underlineStyle,
                    .backgroundColor, .quietmarkInline, .baselineOffset, .quietmarkMark]
        {
            target.removeAttribute(key, range: r)
        }
    }

    private func keepGlyphSpace(_ glyph: Glyph, at index: Int, run: NSRange) {
        let at = index - offset
        let font = (target.attribute(.font, at: at, effectiveRange: nil) as? UIFont) ?? context.body
        let advance = Self.advance(of: text.character(at: index), in: font)
        // An app's view drawn over the item takes its own width. One not
        // yet sized keeps the room the item would take, a directive its
        // label's, so the line doesn't jump when the view shows.
        let hosted = inlineAtom(glyph, run: run).flatMap(atom)
        let width: CGFloat
        if let hosted, hosted.width > 0 {
            width = ceil(hosted.width)
        } else if case .directive(let directive) = glyph {
            let label = directive.label?.text ?? directive.name
            width = hosted == nil ? 0 : ceil((label as NSString).size(withAttributes: [.font: font]).width)
        } else {
            width = glyphWidth(glyph, font: font)
        }
        if hosted != nil { hostedGlyphs.append(index) }
        let mark = GlyphMark(
            glyph: glyph, width: width, font: font, context: context, hosted: hosted != nil, height: hosted?.height ?? 0)
        target.addAttributes(
            [.foregroundColor: UIColor.clear, .kern: width - advance, .quietmarkGlyph: mark],
            range: NSRange(location: at, length: 1))
        for key in [NSAttributedString.Key.strikethroughStyle, .underlineStyle, .backgroundColor, .quietmarkInline] {
            target.removeAttribute(key, range: NSRange(location: at, length: 1))
        }
    }

    private func inlineAtom(_ glyph: Glyph, run: NSRange) -> InlineAtom? {
        InlineAtom.Kind(local: glyph).map { InlineAtom(kind: $0.moved(by: run.location), range: run) }
    }

    private struct AdvanceKey: Hashable {
        var unit: unichar
        var font: UIFont
    }

    /// How wide a character is in a font. Syntax drawn as a glyph is a few
    /// characters in a few fonts, measured over and over.
    private static var advances: [AdvanceKey: CGFloat] = [:]

    private static func advance(of unit: unichar, in font: UIFont) -> CGFloat {
        let key = AdvanceKey(unit: unit, font: font)
        if let advance = advances[key] { return advance }
        let advance = (String(utf16CodeUnits: [unit], count: 1) as NSString).size(withAttributes: [.font: font]).width
        if advances.count >= 512 { advances.removeAll() }
        advances[key] = advance
        return advance
    }

    func glyphWidth(_ glyph: Glyph, font: UIFont) -> CGFloat {
        func measure(_ string: String, _ font: UIFont) -> CGFloat {
            ceil((string as NSString).size(withAttributes: [.font: font]).width)
        }
        switch glyph {
        case .bullet: return (font.pointSize * 0.6).rounded()
        case .taskBox: return (font.pointSize * 1.1).rounded()
        case .rule, .block, .directive: return 0
        case .cellBorder: return Self.gutter(context)
        case .lineBreak: return measure("↵", context.small) + 2
        case .footnote(_, let number): return measure(String(number), context.small) + 3
        case .formula(let source):
            return min(measure(source, Self.formulaFont(context)) + 14, max(width * 0.9, 40))
        }
    }

    static func gutter(_ context: StyleContext) -> CGFloat { (context.body.pointSize * 1.1).rounded() }

    static func formulaFont(_ context: StyleContext) -> UIFont {
        UIFont.monospacedSystemFont(ofSize: context.body.pointSize * 0.82, weight: .regular).adding(.traitItalic)
    }

    // MARK: Tables

    private func tables(_ look: Look, base: Int, in range: NSRange, selection: NSRange?) {
        for table in look.tables {
            let whole = table.range.absolute(base)
            guard NSIntersectionRange(whole, range).length > 0 || range.contains(whole.location) else { continue }
            layOut(table, look: look, base: base, selection: selection)
        }
    }

    private struct Segment {
        var range: NSRange
        /// The `|` before it, if it has one.
        var leftBorder: Int?
        var rightBorder: Int?
    }

    /// Lines a table's columns up. Each column is as wide as its widest
    /// cell at rest, with every border hidden, so the grid doesn't move as
    /// the caret goes from row to row. A row being edited shows its `|`
    /// and stays as typed.
    private func layOut(_ table: Table, look: Look, base: Int, selection: NSRange?) {
        let borders = look.markers
            .filter { $0.glyph == .cellBorder }
            .map { $0.range.absolute(base).location }
            .sorted()
        let rows: [(range: NSRange, segments: [Segment])] = table.rows.map { row in
            let range = row.range.absolute(base)
            return (range, segments(of: range, borders: borders))
        }
        let lineRange = text.lineRange(for: table.range.absolute(base))
        let rest = NSMutableAttributedString(string: text.substring(with: lineRange))
        Styler(
            context: context, model: model, text: text, target: rest, offset: lineRange.location,
            width: width, measuring: true, card: card, atom: atom
        ).style(lineRange, selection: nil)
        func measure(_ range: NSRange) -> CGFloat {
            guard range.length > 0 else { return 0 }
            let part = rest.attributedSubstring(from: NSRange(location: range.location - lineRange.location, length: range.length))
            let line = CTLineCreateWithAttributedString(part)
            return CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
        }
        let widths = rows.map { $0.segments.map { measure($0.range) } }
        let columns = widths.map(\.count).max() ?? 0
        var column = [CGFloat](repeating: 0, count: columns)
        for row in widths {
            for (index, width) in row.enumerated() { column[index] = max(column[index], width) }
        }
        let gutter = Self.gutter(context)
        for (index, row) in rows.enumerated() {
            let editing = selection.map { row.range.touches($0) } ?? false
            guard !editing else { continue }
            for (cell, segment) in row.segments.enumerated() {
                let extra = column[cell] - widths[index][cell]
                guard extra > 0.5 else { continue }
                let align = cell < table.align.count ? table.align[cell] : .none
                let last = segment.range.length > 0 ? segment.range.end - 1 : segment.leftBorder
                switch align {
                case .right:
                    addKern(extra, at: segment.leftBorder ?? last)
                case .center:
                    addKern((extra / 2).rounded(), at: segment.leftBorder ?? last)
                    addKern(extra - (extra / 2).rounded(), at: last)
                case .left, .none:
                    addKern(extra, at: last)
                }
            }
            let opens = row.segments.first?.leftBorder != nil
            let closes = row.segments.last?.rightBorder != nil
            var right: CGFloat = opens ? gutter : 0
            for (cell, segment) in row.segments.enumerated() {
                right += column[cell] + (segment.rightBorder != nil ? gutter : 0)
            }
            var info = lines[row.range.location] ?? LineInfo()
            info.table = TableRowMark(
                header: index == 0, first: index == 0, last: index == rows.count - 1,
                start: opens ? gutter / 2 : 0, end: closes ? right - gutter / 2 : right)
            lines[row.range.location] = info
        }
    }

    private func segments(of row: NSRange, borders: [Int]) -> [Segment] {
        let inRow = borders.filter { $0 >= row.location && $0 < row.end }
        var segments: [Segment] = []
        var cursor = row.location
        var left: Int?
        for border in inRow {
            let before = NSRange(location: cursor, length: border - cursor)
            let blank = text.substring(with: before).allSatisfy(\.isWhitespace)
            if !(left == nil && segments.isEmpty && blank) {
                segments.append(Segment(range: before, leftBorder: left, rightBorder: border))
            }
            left = border
            cursor = border + 1
        }
        let tail = NSRange(location: cursor, length: max(row.end - cursor, 0))
        if tail.length > 0, !text.substring(with: tail).allSatisfy(\.isWhitespace) {
            segments.append(Segment(range: tail, leftBorder: left, rightBorder: nil))
        }
        return segments
    }

    private func addKern(_ extra: CGFloat, at index: Int?) {
        guard let index, index >= offset, index - offset < target.length else { return }
        let at = index - offset
        let kern = (target.attribute(.kern, at: at, effectiveRange: nil) as? CGFloat) ?? 0
        target.addAttribute(.kern, value: kern + extra, range: NSRange(location: at, length: 1))
    }

    // MARK: Paragraphs

    private enum LineState { case normal, folded, card(DrawnBlock) }

    private func paragraphs(_ range: NSRange) {
        var paragraphs: [(range: NSRange, state: LineState)] = []
        var location = range.location
        while location < range.end || (location == range.location && text.length == 0) {
            let paragraph = text.paragraphRange(for: NSRange(location: location, length: 0))
            paragraphs.append((paragraph, state(of: paragraph)))
            if paragraph.end <= location { break }
            location = paragraph.end
        }
        for (index, entry) in paragraphs.enumerated() {
            let paragraph = entry.range
            switch entry.state {
            case .folded:
                fold(paragraph, style: Self.foldedStyle)
            case .card(let block):
                let mark = card(block)
                let style = NSMutableParagraphStyle()
                style.minimumLineHeight = mark.height
                style.maximumLineHeight = mark.height
                fold(paragraph, style: style)
                let line = LineMark(context: context)
                line.card = mark
                target.addAttribute(.quietmarkLine, value: line, range: t(paragraph))
            case .normal:
                let before = index > 0 ? isFolded(paragraphs[index - 1].state) : foldedBefore(paragraph)
                let after = index + 1 < paragraphs.count
                    ? isFolded(paragraphs[index + 1].state) : foldedAfter(paragraph)
                decorate(paragraph, foldedBefore: before, foldedAfter: after)
            }
        }
    }

    private func isFolded(_ state: LineState) -> Bool {
        if case .normal = state { return false }
        return true
    }

    private func state(of paragraph: NSRange) -> LineState {
        if let block = cards.first(where: { NSIntersectionRange($0.range.nsRange, paragraph).length > 0 }) {
            return paragraph.contains(block.range.location) ? .card(block) : .folded
        }
        let content = contentRange(paragraph)
        for fold in folds where NSIntersectionRange(fold, content).length > 0
            || (fold.location == content.location && content.length == 0)
        {
            return .folded
        }
        return .normal
    }

    private func contentRange(_ paragraph: NSRange) -> NSRange {
        var end = paragraph.end
        while end > paragraph.location {
            let unit = text.character(at: end - 1)
            guard unit == 0x0A || unit == 0x0D else { break }
            end -= 1
        }
        return NSRange(location: paragraph.location, length: end - paragraph.location)
    }

    static let foldedStyle: NSParagraphStyle = {
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = 0
        style.maximumLineHeight = 0.01
        return style
    }()

    private func fold(_ paragraph: NSRange, style: NSParagraphStyle) {
        let r = t(paragraph)
        target.addAttributes(
            [.font: context.hidden, .foregroundColor: UIColor.clear, .paragraphStyle: style], range: r)
        for key in [NSAttributedString.Key.kern, .quietmarkGlyph, .quietmarkLine, .strikethroughStyle,
                    .underlineStyle, .backgroundColor, .quietmarkInline, .baselineOffset, .quietmarkLink,
                    .quietmarkMark]
        {
            target.removeAttribute(key, range: r)
        }
    }

    // MARK: Marks

    /// Colors the text of each mark in `range` whose kind has a style, and
    /// leaves its background for the layout fragment to draw. A mark's
    /// bytes are plain text to the looks, so this is all it gets.
    private func marks(in range: NSRange) {
        guard !markStyles.isEmpty else { return }
        let marks = model.marks
        // The first mark that ends after the range starts.
        var low = 0
        var high = marks.count
        while low < high {
            let middle = (low + high) / 2
            if Int(marks[middle].range.to) <= range.location { low = middle + 1 } else { high = middle }
        }
        for mark in marks[low...] {
            let whole = mark.range.nsRange
            guard whole.location < range.end else { break }
            guard let style = markStyles[mark.kind] else { continue }
            let clipped = NSIntersectionRange(whole, range)
            guard clipped.length > 0 else { continue }
            let r = t(clipped)
            if let foreground = style.foreground {
                // Hidden characters, if any, stay clear.
                target.enumerateAttribute(.font, in: r) { value, run, _ in
                    guard ((value as? UIFont)?.pointSize ?? 1) >= 1 else { return }
                    target.addAttribute(.foregroundColor, value: foreground, range: run)
                }
            }
            if let background = style.background {
                let look = MarkLook(background: background, cornerRadius: style.cornerRadius, context: context)
                target.addAttribute(.quietmarkMark, value: look, range: r)
            }
        }
    }

    // A paragraph outside the range keeps the style it was given, which
    // says whether it folded.
    private func foldedBefore(_ paragraph: NSRange) -> Bool {
        guard paragraph.location > 0, paragraph.location - 1 >= offset else { return false }
        return folded(at: paragraph.location - 1)
    }

    private func foldedAfter(_ paragraph: NSRange) -> Bool {
        guard paragraph.end < text.length, paragraph.end - offset < target.length else { return false }
        return folded(at: paragraph.end)
    }

    private func folded(at index: Int) -> Bool {
        // A folded line's height is all but none; one with none at all
        // grows to fit an app's view.
        let style = target.attribute(.paragraphStyle, at: index - offset, effectiveRange: nil) as? NSParagraphStyle
        let most = style?.maximumLineHeight ?? 1
        return (most > 0 && most < 1) || target.attribute(.quietmarkLine, at: index - offset, effectiveRange: nil)
            .map { ($0 as? LineMark)?.card != nil } ?? false
    }

    private func decorate(_ paragraph: NSRange, foldedBefore: Bool, foldedAfter: Bool) {
        let content = contentRange(paragraph)
        let info = lines[paragraph.location] ?? LineInfo()
        let font: UIFont
        if let level = info.heading {
            font = context.heading(level)
        } else {
            font = context.body
        }
        let lineHeight = context.lineHeight(for: font)
        let rise = context.rise(of: font, in: lineHeight)
        let tall = tallGlyphs(in: paragraph, taller: lineHeight - rise)
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = lineHeight
        // A line that holds an app's view taller than itself grows to fit
        // it; the paragraph's other lines keep their height.
        style.maximumLineHeight = tall.isEmpty ? lineHeight : 0
        if let level = info.heading, level <= 2 {
            style.paragraphSpacingBefore = (lineHeight * 0.3).rounded()
        }
        let quoteIndent = CGFloat(info.quote) * Self.quoteStep + (info.callout != nil && info.quote == 0 ? Self.quoteStep : 0)
        var indent = quoteIndent
        if info.code != nil {
            indent += Self.codeInset
            style.tailIndent = -Self.codeInset
        }
        style.firstLineHeadIndent = indent
        style.headIndent = indent + (info.code == nil && info.table == nil && info.heading == nil ? prefixWidth(content) : 0)
        target.addAttribute(.paragraphStyle, value: style, range: t(paragraph))

        // A line taller than its font puts the extra space above the text,
        // so the text is raised by half of it to sit in the middle. The
        // line break is raised too: the text system measures a line by what
        // it holds, so an empty line, or the one after the text's last
        // line break, would otherwise be taller than a line with text, and
        // typing its first letter would move every line below it.
        if rise > 0 {
            target.enumerateAttribute(.baselineOffset, in: t(paragraph)) { value, sub, _ in
                let current = (value as? CGFloat) ?? 0
                target.addAttribute(.baselineOffset, value: current + rise, range: sub)
            }
        }
        if !tall.isEmpty { grow(paragraph, around: tall, rise: rise) }

        let line = LineMark(context: context)
        line.quote = info.quote
        line.callout = info.callout
        line.indent = quoteIndent
        if let code = info.code {
            line.code = code
            line.roundTop = code.first || foldedBefore
            line.roundBottom = code.last || foldedAfter
        }
        line.table = info.table
        if line.drawsSomething {
            target.addAttribute(.quietmarkLine, value: line, range: t(paragraph))
        }
    }

    /// The glyphs in `paragraph` drawn by an app's views taller than
    /// `height`, by where their space is kept.
    private func tallGlyphs(in paragraph: NSRange, taller height: CGFloat) -> [(index: Int, mark: GlyphMark)] {
        hostedGlyphs.compactMap { index in
            guard paragraph.contains(index),
                  let mark = target.attribute(.quietmarkGlyph, at: index - offset, effectiveRange: nil) as? GlyphMark,
                  mark.height > height
            else { return nil }
            return (index, mark)
        }
    }

    /// Grows the lines that hold `tall` views to fit them. The text system
    /// makes a line as tall as its characters reach, raised or lowered
    /// ones included: the character that keeps a view's space is raised
    /// to reach as far above the text's middle as the view does, and the
    /// hidden one before it lowered to reach as far below. The view sits on
    /// that middle, as a formula's pill does.
    private func grow(_ paragraph: NSRange, around tall: [(index: Int, mark: GlyphMark)], rise: CGFloat) {
        target.enumerateAttribute(.quietmarkGlyph, in: t(paragraph)) { value, _, _ in
            (value as? GlyphMark)?.rise = rise
        }
        for (index, mark) in tall {
            // The text system rounds a line's reach down to whole points,
            // so each reaches a whole point past the view's edge.
            let middle = rise + mark.font.xHeight / 2
            let above = ceil(middle + mark.height / 2)
            let below = ceil(mark.height / 2 - middle)
            target.addAttribute(.baselineOffset, value: max(above - mark.font.ascender, rise), range: t(NSRange(location: index, length: 1)))
            if index > paragraph.location, below > 0 {
                target.addAttribute(.baselineOffset, value: -below, range: t(NSRange(location: index - 1, length: 1)))
            }
        }
    }

    static let quoteStep: CGFloat = 16
    static let codeInset: CGFloat = 12

    /// How far a list item's text starts in from its line's start: past
    /// the indent, the bullet or number, a task box and the spaces between,
    /// so its wrapped lines line up with its first.
    private func prefixWidth(_ content: NSRange) -> CGFloat {
        var cursor = content.location
        var marked = false
        func skipSpaces() {
            while cursor < content.end, let scalar = Unicode.Scalar(text.character(at: cursor)),
                  scalar == " " || scalar == "\t"
            {
                cursor += 1
            }
        }
        skipSpaces()
        // Only syntax followed by a space leads a line: a bullet, a task's
        // box or a quote's `>`, not the `**` that opens bold words.
        while let end = runEnds[cursor], end > cursor, end < content.end,
              [0x20, 0x09].contains(text.character(at: end))
        {
            cursor = end
            marked = true
            skipSpaces()
        }
        // A list marker that always shows, such as a number, is text.
        if !marked {
            var digits = cursor
            while digits < content.end, let scalar = Unicode.Scalar(text.character(at: digits)),
                  CharacterSet.decimalDigits.contains(scalar)
            {
                digits += 1
            }
            guard digits > cursor, digits < content.end,
                  [0x2E, 0x29].contains(text.character(at: digits))
            else { return 0 }
            cursor = digits + 1
            skipSpaces()
        }
        guard cursor > content.location, cursor < content.end else { return 0 }
        let prefix = target.attributedSubstring(from: t(NSRange(location: content.location, length: cursor - content.location)))
        let line = CTLineCreateWithAttributedString(prefix)
        return CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil)).rounded(.up)
    }
}
#endif
