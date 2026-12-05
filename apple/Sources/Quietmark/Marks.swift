// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
// A separate module in the Swift package; the same module when a pod
// compiles the core and the view together.
#if canImport(QuietmarkCore)
import QuietmarkCore
#endif
import UIKit

// What the styler leaves on the text for the layout fragments to draw. Each
// is an object attribute, read back from the paragraph a fragment lays out,
// so drawing needs nothing but the text.
extension NSAttributedString.Key {
    /// On a glyph's last character, which keeps the glyph's space.
    static let quietmarkGlyph = NSAttributedString.Key("quietmark.glyph")
    /// On a whole line: its block decorations.
    static let quietmarkLine = NSAttributedString.Key("quietmark.line")
    /// Inline code and keyboard keys, drawn on a rounded background.
    static let quietmarkInline = NSAttributedString.Key("quietmark.inline")
    /// A link's text.
    static let quietmarkLink = NSAttributedString.Key("quietmark.link")
    /// A mark's text, drawn on its kind's background.
    static let quietmarkMark = NSAttributedString.Key("quietmark.mark")
}

/// The background one mark draws on. Each mark has its own, so marks side
/// by side draw apart.
final class MarkLook: NSObject {
    let background: UIColor
    let cornerRadius: CGFloat
    let context: StyleContext

    init(background: UIColor, cornerRadius: CGFloat, context: StyleContext) {
        self.background = background
        self.cornerRadius = cornerRadius
        self.context = context
    }
}

final class GlyphMark: NSObject {
    let glyph: Glyph
    /// The space the glyph takes.
    let width: CGFloat
    /// The font of the text around it, which sizes the glyph.
    let font: UIFont
    let context: StyleContext
    /// An app's view is laid over the glyph's space, so nothing is drawn.
    let hosted: Bool
    /// How tall the app's view is, or 0 while it isn't sized.
    let height: CGFloat
    /// How far the line's text is raised, on a line that may grow to fit
    /// an app's view. Such a line's text sits on the line's own baseline,
    /// raised by this, rather than in the middle of its box.
    var rise: CGFloat?

    init(glyph: Glyph, width: CGFloat, font: UIFont, context: StyleContext, hosted: Bool = false, height: CGFloat = 0) {
        self.glyph = glyph
        self.width = width
        self.font = font
        self.context = context
        self.hosted = hosted
        self.height = height
    }

    /// Where the text this glyph sits in has its baseline, in the layout
    /// fragment, on `line`.
    func baseline(on line: NSTextLineFragment) -> CGFloat {
        let bounds = line.typographicBounds
        if let rise { return bounds.minY + line.glyphOrigin.y - rise }
        return bounds.midY + (font.ascender + font.descender) / 2
    }
}

final class InlineMark: NSObject {
    enum Kind { case code, key }
    let kind: Kind
    let context: StyleContext

    init(kind: Kind, context: StyleContext) {
        self.kind = kind
        self.context = context
    }
}

final class LinkMark: NSObject {
    let target: LinkTarget
    /// The link's syntax hides, so a tap opens it rather than placing the
    /// caret.
    let tappable: Bool

    init(target: LinkTarget, tappable: Bool) {
        self.target = target
        self.tappable = tappable
    }
}

/// A table row's part of the grid.
struct TableRowMark {
    var header: Bool
    var first: Bool
    var last: Bool
    /// Where the grid's left and right edges are, from the line's start.
    var start: CGFloat
    var end: CGFloat
}

/// A block drawn whole in place of its lines.
struct CardMark {
    var block: DrawnBlock
    var height: CGFloat
    var image: UIImage?
    /// The app draws it with a view of its own laid over the card.
    var hosted: Bool
}

final class LineMark: NSObject {
    let context: StyleContext
    var quote = 0
    var code: CodeLine?
    /// The code background's top or bottom corners round, which differs
    /// from the core's first and last while a fence's own lines fold.
    var roundTop = false
    var roundBottom = false
    var callout: String?
    var table: TableRowMark?
    var card: CardMark?
    /// Where quote bars and code backgrounds start.
    var indent: CGFloat = 0

    init(context: StyleContext) {
        self.context = context
    }

    var drawsSomething: Bool {
        quote > 0 || code != nil || callout != nil || table != nil || card != nil
    }
}
#endif
