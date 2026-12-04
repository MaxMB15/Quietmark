// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
// A separate module in the Swift package; the same module when a pod
// compiles the core and the view together.
#if canImport(QuietmarkCore)
import QuietmarkCore
#endif
import UIKit

/// How a block drawn whole looks while the caret is off it: a card that
/// names its kind and shows the start of its source, or a picture.
enum Cards {
    /// Space between a card and the lines above and below it.
    static let margin: CGFloat = 4
    static let padding: CGFloat = 10
    static let gap: CGFloat = 4
    static let maxPreviewLines = 6
    static let maxImageHeight: CGFloat = 320
    static let imagePlaceholderHeight: CGFloat = 72

    /// The height the card's line takes, its margins included.
    static func height(
        for block: DrawnBlock, width: CGFloat, context: StyleContext, image: UIImage?, hostedHeight: CGFloat?
    ) -> CGFloat {
        if let hostedHeight { return ceil(hostedHeight) + margin * 2 }
        if case .image = block.kind {
            guard let image, image.size.width > 0, width > 0 else { return imagePlaceholderHeight + margin * 2 }
            let fitted = min(width, image.size.width) * image.size.height / image.size.width
            return ceil(min(fitted, maxImageHeight)) + margin * 2
        }
        let lines = preview(block).count
        let body = lines > 0 ? gap + CGFloat(lines) * previewFont(block, context).lineHeight : 0
        return ceil(padding * 2 + context.small.lineHeight + body) + margin * 2
    }

    static func label(_ block: DrawnBlock) -> String {
        switch block.kind {
        case .math: return "Math"
        case .image(_, let alt): return alt.isEmpty ? "Image" : alt
        case .callout(let kind): return kind.prefix(1).uppercased() + kind.dropFirst()
        case .html: return "HTML"
        case .fence(let info): return info.isEmpty ? "Code" : info
        case .directive(let name, _, _): return name
        }
    }

    static func preview(_ block: DrawnBlock) -> [String] {
        var lines = block.source.components(separatedBy: "\n")
        if case .callout = block.kind { lines = calloutBody(lines) }
        while let last = lines.last, last.trimmingCharacters(in: .whitespaces).isEmpty { lines.removeLast() }
        while let first = lines.first, first.trimmingCharacters(in: .whitespaces).isEmpty { lines.removeFirst() }
        return Array(lines.prefix(maxPreviewLines))
    }

    /// A callout's lines without their `>` and its `[!kind]` mark, which
    /// the card's label already says. A title after the mark stays.
    private static func calloutBody(_ lines: [String]) -> [String] {
        var body = lines.map { line -> String in
            var rest = Substring(line).drop { $0 == " " || $0 == "\t" }
            guard rest.first == ">" else { return String(rest) }
            rest = rest.dropFirst()
            if rest.first == " " { rest = rest.dropFirst() }
            return String(rest)
        }
        if let first = body.first, first.hasPrefix("[!"), let close = first.firstIndex(of: "]") {
            let title = first[first.index(after: close)...].drop { $0 == "+" || $0 == "-" }
            let trimmed = title.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty { body.removeFirst() } else { body[0] = trimmed }
        }
        return body
    }

    static func previewFont(_ block: DrawnBlock, _ context: StyleContext) -> UIFont {
        switch block.kind {
        case .callout, .directive: return context.small
        case .math: return context.smallMono.adding(.traitItalic)
        default: return context.smallMono
        }
    }

    static func tint(_ block: DrawnBlock, _ context: StyleContext) -> UIColor? {
        if case .callout(let kind) = block.kind { return context.theme.calloutTint(kind) }
        return nil
    }

    /// Draws a card in `rect`, the line's box less its margins, into the
    /// current UIKit context.
    static func draw(_ card: CardMark, in rect: CGRect, context: StyleContext) {
        let theme = context.theme
        let shape = UIBezierPath(roundedRect: rect, cornerRadius: 8)
        if case .image(_, let alt) = card.block.kind {
            if let image = card.image, image.size.width > 0 {
                let width = min(rect.width, image.size.width)
                let height = min(rect.height, width * image.size.height / image.size.width)
                let frame = CGRect(x: rect.minX, y: rect.minY, width: width, height: height)
                UIGraphicsGetCurrentContext()?.saveGState()
                UIBezierPath(roundedRect: frame, cornerRadius: 8).addClip()
                image.draw(in: frame)
                UIGraphicsGetCurrentContext()?.restoreGState()
                return
            }
            context.resolve(theme.cardBackground).setFill()
            shape.fill()
            let text = alt.isEmpty ? "Image" : alt
            let attributes: [NSAttributedString.Key: Any] = [
                .font: context.small, .foregroundColor: context.resolve(theme.secondaryText),
            ]
            let size = (text as NSString).size(withAttributes: attributes)
            (text as NSString).draw(
                in: CGRect(
                    x: rect.minX + padding, y: rect.midY - size.height / 2, width: rect.width - padding * 2,
                    height: size.height),
                withAttributes: attributes)
            return
        }

        let tint = tint(card.block, context).map(context.resolve)
        if let tint {
            tint.withAlphaComponent(0.1).setFill()
            shape.fill()
            let bar = CGRect(x: rect.minX, y: rect.minY, width: 3, height: rect.height)
            UIGraphicsGetCurrentContext()?.saveGState()
            shape.addClip()
            tint.setFill()
            UIRectFill(bar)
            UIGraphicsGetCurrentContext()?.restoreGState()
        } else {
            context.resolve(theme.cardBackground).setFill()
            shape.fill()
            context.resolve(theme.cardBorder).setStroke()
            let border = UIBezierPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 8)
            border.lineWidth = 1
            border.stroke()
        }

        let truncating = NSMutableParagraphStyle()
        truncating.lineBreakMode = .byTruncatingTail
        let labelFont = context.small.adding(.traitBold)
        let labelColor = tint ?? context.resolve(theme.secondaryText)
        var y = rect.minY + padding
        let inner = rect.width - padding * 2
        (label(card.block) as NSString).draw(
            in: CGRect(x: rect.minX + padding, y: y, width: inner, height: labelFont.lineHeight),
            withAttributes: [.font: labelFont, .foregroundColor: labelColor, .paragraphStyle: truncating])
        y += context.small.lineHeight + gap
        let font = previewFont(card.block, context)
        let attributes: [NSAttributedString.Key: Any] = [
            .font: font, .foregroundColor: context.resolve(theme.text), .paragraphStyle: truncating,
        ]
        for line in preview(card.block) {
            (line as NSString).draw(
                in: CGRect(x: rect.minX + padding, y: y, width: inner, height: font.lineHeight),
                withAttributes: attributes)
            y += font.lineHeight
        }
    }
}

/// Loads pictures for image cards: over https, or from a file the app
/// allows. Each is decoded and scaled down off the main thread, and kept
/// while memory allows.
final class ImageLoader {
    private let cache = NSCache<NSURL, UIImage>()
    private var loading: Set<URL> = []
    private var failed: Set<URL> = []
    /// Called on the main thread once a picture is ready.
    var onLoad: ((URL) -> Void)?

    /// The picture if it's ready; otherwise it starts loading and is nil.
    func image(for url: URL) -> UIImage? {
        if let image = cache.object(forKey: url as NSURL) { return image }
        guard !loading.contains(url), !failed.contains(url) else { return nil }
        loading.insert(url)
        let finish: (Data?) -> Void = { [weak self] data in
            let image = data.flatMap(Self.decode)
            DispatchQueue.main.async {
                guard let self else { return }
                self.loading.remove(url)
                guard let image else {
                    self.failed.insert(url)
                    return
                }
                self.cache.setObject(image, forKey: url as NSURL)
                self.onLoad?(url)
            }
        }
        if url.isFileURL {
            DispatchQueue.global(qos: .utility).async {
                finish(try? Data(contentsOf: url, options: .mappedIfSafe))
            }
        } else {
            URLSession.shared.dataTask(with: url) { data, response, _ in
                let ok = (response as? HTTPURLResponse).map { (200..<300).contains($0.statusCode) } ?? false
                finish(ok ? data : nil)
            }.resume()
        }
        return nil
    }

    func forgetFailures() {
        failed.removeAll()
    }

    /// Scales a picture down to at most 1600 pixels on its long side, which
    /// is more than a card shows, so a camera photo doesn't sit in memory
    /// whole.
    private static func decode(_ data: Data) -> UIImage? {
        guard let image = UIImage(data: data) else { return nil }
        let longest = max(image.size.width * image.scale, image.size.height * image.scale)
        guard longest > 1600 else { return image.preparingForDisplay() ?? image }
        let factor = 1600 / longest
        let size = CGSize(width: image.size.width * image.scale * factor, height: image.size.height * image.scale * factor)
        return image.preparingThumbnail(of: size) ?? image
    }
}
#endif
