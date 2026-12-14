// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
import UIKit

/// Colors and sizes the editor draws with. The defaults are semantic
/// colors, so light and dark mode follow the system; an app sets its own
/// with colors that have both appearances, or plain ones for one.
public struct QuietmarkTheme: Equatable {
    /// Body text size before Dynamic Type scales it.
    public var baseFontSize: CGFloat = 17
    /// How much taller than the font a line is.
    public var lineHeightMultiple: CGFloat = 1.3
    public var headingScales: [CGFloat] = [1.75, 1.45, 1.25, 1.12, 1.05, 1.0]

    public var text: UIColor = .label
    /// Syntax that shows while the caret is on it, and list numbers.
    public var syntax: UIColor = .tertiaryLabel
    public var secondaryText: UIColor = .secondaryLabel
    public var placeholder: UIColor = .placeholderText
    public var link: UIColor = .link
    public var accent: UIColor = .systemBlue
    public var codeBackground: UIColor = .secondarySystemFill
    public var inlineCodeBackground: UIColor = .tertiarySystemFill
    public var quoteBar: UIColor = .systemGray3
    public var rule: UIColor = .separator
    public var tableGrid: UIColor = .separator
    public var tableHeaderBackground: UIColor = .quaternarySystemFill
    public var cardBackground: UIColor = .secondarySystemBackground
    public var cardBorder: UIColor = .separator
    public var highlight: UIColor = .systemYellow.withAlphaComponent(0.35)
    /// Callout tints by kind, in lower case. A kind missing here uses the
    /// accent.
    public var calloutTints: [String: UIColor] = [
        "note": .systemBlue,
        "tip": .systemGreen,
        "important": .systemPurple,
        "warning": .systemOrange,
        "caution": .systemRed,
    ]

    public init() {}

    func calloutTint(_ kind: String) -> UIColor {
        calloutTints[kind.lowercased()] ?? accent
    }
}

/// How a kind of mark draws: a background behind its text, its corners
/// rounded by `cornerRadius` points, and its text's color. Neither moves
/// nor resizes the text.
public struct QuietmarkMarkStyle: Equatable {
    public var background: UIColor?
    public var foreground: UIColor?
    public var cornerRadius: CGFloat

    public init(background: UIColor? = nil, foreground: UIColor? = nil, cornerRadius: CGFloat = 0) {
        self.background = background
        self.foreground = foreground
        self.cornerRadius = cornerRadius
    }
}

/// The fonts and colors of one styling pass: the theme at the current
/// Dynamic Type size and appearance. Marks hold it so the layout fragments
/// draw with the same values the text was styled with.
final class StyleContext {
    let theme: QuietmarkTheme
    let traits: UITraitCollection
    let body: UIFont
    let mono: UIFont
    let small: UIFont
    let smallMono: UIFont
    let lineHeight: CGFloat
    /// The font hidden syntax takes: small enough to take no visible space,
    /// big enough that the text system still lays it out.
    let hidden: UIFont
    private var headings: [UIFont] = []

    init(theme: QuietmarkTheme, traits: UITraitCollection) {
        self.theme = theme
        self.traits = traits
        let metrics = UIFontMetrics(forTextStyle: .body)
        let size = metrics.scaledValue(for: theme.baseFontSize, compatibleWith: traits)
        body = .systemFont(ofSize: size)
        mono = .monospacedSystemFont(ofSize: size * 0.9, weight: .regular)
        small = .systemFont(ofSize: size * 0.78)
        smallMono = .monospacedSystemFont(ofSize: size * 0.74, weight: .regular)
        hidden = .systemFont(ofSize: 0.01)
        lineHeight = (body.lineHeight * theme.lineHeightMultiple).rounded()
        headings = theme.headingScales.map { scale in
            .systemFont(ofSize: (size * scale).rounded(), weight: scale >= 1.25 ? .bold : .semibold)
        }
    }

    func heading(_ level: Int) -> UIFont {
        headings[min(max(level, 1), headings.count) - 1]
    }

    /// The height a line with `font` takes.
    func lineHeight(for font: UIFont) -> CGFloat {
        max(lineHeight, (font.lineHeight * theme.lineHeightMultiple).rounded())
    }

    /// How far text is raised in a line taller than its font: half the
    /// extra space, so the text sits in the middle.
    func rise(of font: UIFont, in lineHeight: CGFloat) -> CGFloat {
        ((lineHeight - font.lineHeight) / 2).rounded()
    }

    func resolve(_ color: UIColor) -> UIColor {
        color.resolvedColor(with: traits)
    }
}

extension UIFont {
    func adding(_ traits: UIFontDescriptor.SymbolicTraits) -> UIFont {
        let combined = fontDescriptor.symbolicTraits.union(traits)
        guard let descriptor = fontDescriptor.withSymbolicTraits(combined) else { return self }
        return UIFont(descriptor: descriptor, size: pointSize)
    }

    var isBold: Bool { fontDescriptor.symbolicTraits.contains(.traitBold) }
    var isItalic: Bool { fontDescriptor.symbolicTraits.contains(.traitItalic) }
    var isMono: Bool { fontDescriptor.symbolicTraits.contains(.traitMonoSpace) }

    func monospaced() -> UIFont {
        let weight: UIFont.Weight = isBold ? .bold : .regular
        let mono = UIFont.monospacedSystemFont(ofSize: pointSize * 0.9, weight: weight)
        return isItalic ? mono.adding(.traitItalic) : mono
    }
}
#endif
