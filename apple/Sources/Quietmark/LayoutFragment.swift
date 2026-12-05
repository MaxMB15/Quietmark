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

/// Lays out one paragraph, one line of the Markdown, and draws what the
/// styler left on it: block backgrounds under the text, glyphs over the
/// space their syntax keeps, and cards in place of the lines they cover.
final class QuietmarkLayoutFragment: NSTextLayoutFragment {
    private var paragraph: NSAttributedString? {
        (textElement as? NSTextParagraph)?.attributedString
    }

    private var lineMark: LineMark? {
        guard let paragraph, paragraph.length > 0 else { return nil }
        return paragraph.attribute(.quietmarkLine, at: 0, effectiveRange: nil) as? LineMark
    }

    private var containerWidth: CGFloat {
        textLayoutManager?.textContainer?.size.width ?? layoutFragmentFrame.width
    }

    private var padding: CGFloat {
        textLayoutManager?.textContainer?.lineFragmentPadding ?? 0
    }

    /// The height of the paragraph's own lines. When the text ends in a line
    /// break, the last paragraph also lays out the empty line after it, and
    /// a background or grid drawn over that line would hang below the block.
    private var linesHeight: CGFloat {
        guard textLineFragments.count > 1, let last = textLineFragments.last, last.characterRange.length == 0,
            let own = textLineFragments.last(where: { $0.characterRange.length > 0 })
        else { return layoutFragmentFrame.height }
        return own.typographicBounds.maxY
    }

    // Backgrounds and rules reach across the container, past the text, so
    // the surface the fragment draws on grows to the container's width.
    override var renderingSurfaceBounds: CGRect {
        let base = super.renderingSurfaceBounds
        let full = CGRect(
            x: -layoutFragmentFrame.minX, y: -2, width: containerWidth,
            height: layoutFragmentFrame.height + 4)
        return base.union(full)
    }

    override func draw(at point: CGPoint, in context: CGContext) {
        guard let paragraph else {
            super.draw(at: point, in: context)
            return
        }
        UIGraphicsPushContext(context)
        defer { UIGraphicsPopContext() }
        let line = lineMark
        if let line, let card = line.card {
            // The card's own text is hidden, and an app's view covers a
            // hosted card.
            guard !card.hosted else { return }
            let left = point.x - layoutFragmentFrame.minX + padding + line.indent
            let rect = CGRect(
                x: left, y: point.y + Cards.margin, width: containerWidth - padding * 2 - line.indent,
                height: linesHeight - Cards.margin * 2)
            Cards.draw(card, in: rect, context: line.context)
            return
        }
        if let line { drawBackground(line, at: point) }
        drawMarks(paragraph, at: point)
        drawInline(paragraph, at: point)
        super.draw(at: point, in: context)
        drawGlyphs(paragraph, at: point)
    }

    // MARK: Block backgrounds

    private func drawBackground(_ line: LineMark, at point: CGPoint) {
        let context = line.context
        let theme = context.theme
        let left = point.x - layoutFragmentFrame.minX + padding
        let width = containerWidth - padding * 2
        // Lines of a block meet edge to edge. The fills are translucent, so
        // they mustn't overlap, or each seam shows darker.
        let top = point.y
        let height = linesHeight

        if let tint = line.callout.map(theme.calloutTint).map(context.resolve) {
            tint.withAlphaComponent(0.1).setFill()
            UIRectFillUsingBlendMode(CGRect(x: left, y: top, width: width, height: height), .normal)
        }
        for depth in 0..<line.quote {
            let tint = depth == 0 ? line.callout.map(theme.calloutTint) : nil
            let color = context.resolve(tint ?? theme.quoteBar)
            color.setFill()
            UIRectFill(CGRect(x: left + CGFloat(depth) * Styler.quoteStep + 2, y: top, width: 3, height: height))
        }
        if line.code != nil {
            let rect = CGRect(x: left + line.indent, y: top, width: width - line.indent, height: height)
            var corners: UIRectCorner = []
            if line.roundTop { corners.formUnion([.topLeft, .topRight]) }
            if line.roundBottom { corners.formUnion([.bottomLeft, .bottomRight]) }
            context.resolve(theme.codeBackground).setFill()
            UIBezierPath(roundedRect: rect, byRoundingCorners: corners, cornerRadii: CGSize(width: 6, height: 6)).fill()
        }
        if let row = line.table {
            // The grid runs from the first border's line to the last's,
            // which sit in the middle of the space their `|` keep.
            let x = left + line.indent
            let from = (x + row.start).rounded() - 0.5
            let to = (x + row.end).rounded() + 0.5
            let frame = CGRect(x: from, y: top, width: max(to - from, 0), height: height)
            if row.header {
                context.resolve(theme.tableHeaderBackground).setFill()
                UIRectFillUsingBlendMode(frame, .normal)
            }
            context.resolve(theme.tableGrid).setFill()
            if row.first { UIRectFill(CGRect(x: frame.minX, y: frame.minY, width: frame.width, height: 1)) }
            UIRectFill(CGRect(x: frame.minX, y: frame.maxY - 1, width: frame.width, height: 1))
        }
    }

    // MARK: Marks

    /// Each mark's background, a rounded rectangle a little wider than its
    /// text on each line it lies on.
    private func drawMarks(_ paragraph: NSAttributedString, at point: CGPoint) {
        for line in textLineFragments {
            let range = line.characterRange
            guard range.length > 0 else { continue }
            paragraph.enumerateAttribute(.quietmarkMark, in: range) { value, run, _ in
                guard let look = value as? MarkLook else { return }
                let start = line.locationForCharacter(at: run.location).x
                let end = run.end < range.end
                    ? line.locationForCharacter(at: run.end).x : line.typographicBounds.width
                guard end > start else { return }
                let bounds = line.typographicBounds
                let font = (paragraph.attribute(.font, at: run.location, effectiveRange: nil) as? UIFont)
                    ?? look.context.body
                let height = min(font.lineHeight + 2, bounds.height)
                let rect = CGRect(
                    x: point.x + bounds.minX + start - 2, y: point.y + bounds.midY - height / 2,
                    width: end - start + 4, height: height)
                look.context.resolve(look.background).setFill()
                UIBezierPath(roundedRect: rect, cornerRadius: look.cornerRadius).fill()
            }
        }
    }

    // MARK: Inline code and keys

    private func drawInline(_ paragraph: NSAttributedString, at point: CGPoint) {
        for line in textLineFragments {
            let range = line.characterRange
            guard range.length > 0 else { continue }
            paragraph.enumerateAttribute(.quietmarkInline, in: range) { value, run, _ in
                guard let mark = value as? InlineMark else { return }
                let start = line.locationForCharacter(at: run.location).x
                let end = run.end < range.end
                    ? line.locationForCharacter(at: run.end).x : line.typographicBounds.width
                guard end > start else { return }
                let bounds = line.typographicBounds
                let font = (paragraph.attribute(.font, at: run.location, effectiveRange: nil) as? UIFont)
                    ?? mark.context.mono
                let height = min(font.lineHeight + 2, bounds.height)
                // A line grown to fit an app's view keeps its text on its
                // own baseline, raised as the styler raised it, rather than
                // in its middle.
                var middle = bounds.midY
                if let style = paragraph.attribute(.paragraphStyle, at: run.location, effectiveRange: nil) as? NSParagraphStyle,
                   style.maximumLineHeight == 0
                {
                    let rise = (paragraph.attribute(.baselineOffset, at: run.location, effectiveRange: nil) as? CGFloat) ?? 0
                    middle = bounds.minY + line.glyphOrigin.y - rise - (font.ascender + font.descender) / 2
                }
                let rect = CGRect(
                    x: point.x + bounds.minX + start - 3, y: point.y + middle - height / 2,
                    width: end - start + 6, height: height)
                let theme = mark.context.theme
                let shape = UIBezierPath(roundedRect: rect, cornerRadius: 4)
                mark.context.resolve(theme.inlineCodeBackground).setFill()
                shape.fill()
                if mark.kind == .key {
                    mark.context.resolve(theme.cardBorder).setStroke()
                    let border = UIBezierPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 4)
                    border.lineWidth = 1
                    border.stroke()
                }
            }
        }
    }

    // MARK: Glyphs

    private func drawGlyphs(_ paragraph: NSAttributedString, at point: CGPoint) {
        for line in textLineFragments {
            let range = line.characterRange
            guard range.length > 0 else { continue }
            var marks: [(index: Int, mark: GlyphMark)] = []
            paragraph.enumerateAttribute(.quietmarkGlyph, in: range) { value, run, _ in
                if let mark = value as? GlyphMark, !mark.hosted { marks.append((run.location, mark)) }
            }
            guard !marks.isEmpty else { continue }
            let starts = line.glyphStarts(marks.map(\.index))
            let bounds = line.typographicBounds
            let lineBox = bounds.offsetBy(dx: point.x, dy: point.y)
            for (index, mark) in marks {
                draw(mark, x: point.x + bounds.minX + (starts[index] ?? 0), line: lineBox,
                     baseline: point.y + mark.baseline(on: line), at: point)
            }
        }
    }

    private func draw(_ mark: GlyphMark, x: CGFloat, line: CGRect, baseline: CGFloat, at point: CGPoint) {
        let context = mark.context
        let theme = context.theme
        let font = mark.font
        switch mark.glyph {
        case .bullet:
            let size = (font.pointSize * 0.3).rounded()
            let center = CGPoint(x: x + mark.width / 2, y: baseline - font.xHeight / 2)
            context.resolve(theme.text).setFill()
            UIBezierPath(ovalIn: CGRect(x: center.x - size / 2, y: center.y - size / 2, width: size, height: size)).fill()

        case .taskBox(let checked):
            let side = min(mark.width - 3, (font.capHeight * 1.4).rounded())
            let rect = CGRect(
                x: x + (mark.width - side) / 2, y: baseline - font.capHeight / 2 - side / 2, width: side, height: side)
            let box = UIBezierPath(roundedRect: rect, cornerRadius: side * 0.25)
            if checked {
                context.resolve(theme.accent).setFill()
                box.fill()
                let check = UIBezierPath()
                check.move(to: CGPoint(x: rect.minX + side * 0.25, y: rect.minY + side * 0.52))
                check.addLine(to: CGPoint(x: rect.minX + side * 0.43, y: rect.minY + side * 0.7))
                check.addLine(to: CGPoint(x: rect.minX + side * 0.76, y: rect.minY + side * 0.32))
                check.lineWidth = max(1.5, side * 0.12)
                check.lineCapStyle = .round
                check.lineJoinStyle = .round
                UIColor.white.setStroke()
                check.stroke()
            } else {
                let inset = UIBezierPath(roundedRect: rect.insetBy(dx: 0.75, dy: 0.75), cornerRadius: side * 0.22)
                inset.lineWidth = 1.5
                context.resolve(theme.secondaryText).setStroke()
                inset.stroke()
            }

        case .rule:
            let left = point.x - layoutFragmentFrame.minX + padding
            context.resolve(theme.rule).setFill()
            UIRectFill(CGRect(x: left, y: line.midY.rounded() - 0.5, width: containerWidth - padding * 2, height: 1))

        case .cellBorder:
            context.resolve(theme.tableGrid).setFill()
            UIRectFill(
                CGRect(x: (x + mark.width / 2).rounded() - 0.5, y: point.y, width: 1, height: linesHeight))

        case .lineBreak:
            let small = context.small
            ("↵" as NSString).draw(
                at: CGPoint(x: x + 1, y: baseline - small.ascender),
                withAttributes: [.font: small, .foregroundColor: context.resolve(theme.syntax)])

        case .footnote(_, let number):
            let small = context.small
            let raised = baseline - font.pointSize * 0.38
            (String(number) as NSString).draw(
                at: CGPoint(x: x + 1.5, y: raised - small.ascender),
                withAttributes: [.font: small, .foregroundColor: context.resolve(theme.link)])

        case .formula(let source):
            let formula = Styler.formulaFont(context)
            let height = (formula.lineHeight + 4).rounded()
            let rect = CGRect(
                x: x + 2, y: baseline - font.xHeight / 2 - height / 2, width: max(mark.width - 4, 0), height: height)
            let pill = UIBezierPath(roundedRect: rect, cornerRadius: height / 2)
            context.resolve(theme.inlineCodeBackground).setFill()
            pill.fill()
            UIGraphicsGetCurrentContext()?.saveGState()
            pill.addClip()
            let truncating = NSMutableParagraphStyle()
            truncating.lineBreakMode = .byTruncatingTail
            (source as NSString).draw(
                in: CGRect(x: rect.minX + 5, y: rect.midY - formula.lineHeight / 2, width: rect.width - 10, height: formula.lineHeight),
                withAttributes: [
                    .font: formula, .foregroundColor: context.resolve(theme.text), .paragraphStyle: truncating,
                ])
            UIGraphicsGetCurrentContext()?.restoreGState()

        case .block, .directive:
            break
        }
    }
}

extension NSTextLineFragment {
    /// Where the glyphs of the characters at `indexes` start on this line,
    /// from CoreText's layout of it. `locationForCharacter(at:)` answers a
    /// caret position, which sits half the previous character's kern
    /// early, so glyphs drawn from it drift off the space kept for them.
    func glyphStarts(_ indexes: [Int]) -> [Int: CGFloat] {
        let range = characterRange
        let wanted = Set(indexes.map { $0 - range.location })
        var starts: [Int: CGFloat] = [:]
        let line = CTLineCreateWithAttributedString(attributedString.attributedSubstring(from: range))
        for case let run as CTRun in CTLineGetGlyphRuns(line) as NSArray {
            let count = CTRunGetGlyphCount(run)
            guard count > 0 else { continue }
            var characters = [CFIndex](repeating: 0, count: count)
            var positions = [CGPoint](repeating: .zero, count: count)
            CTRunGetStringIndices(run, CFRange(location: 0, length: 0), &characters)
            CTRunGetPositions(run, CFRange(location: 0, length: 0), &positions)
            for glyph in 0..<count where wanted.contains(characters[glyph]) {
                let index = characters[glyph] + range.location
                starts[index] = min(starts[index] ?? .greatestFiniteMagnitude, positions[glyph].x)
            }
        }
        for index in indexes where starts[index] == nil {
            starts[index] = locationForCharacter(at: index).x
        }
        return starts
    }
}
#endif
