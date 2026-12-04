// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
// A separate module in the Swift package; the same module when a pod
// compiles the core and the view together.
#if canImport(QuietmarkCore)
import QuietmarkCore
#endif
import UIKit

/// What a `QuietmarkTextView` tells its app. Every method has a default.
public protocol QuietmarkTextViewDelegate: AnyObject {
    func quietmarkTextViewDidChange(_ textView: QuietmarkTextView)
    func quietmarkTextViewDidChangeSelection(_ textView: QuietmarkTextView)
    func quietmarkTextViewDidBeginEditing(_ textView: QuietmarkTextView)
    func quietmarkTextViewDidEndEditing(_ textView: QuietmarkTextView)
    /// A tap on a link whose syntax is hidden. The default opens it when
    /// it's a web or mail address.
    func quietmarkTextView(_ textView: QuietmarkTextView, didPressLink url: String)
    /// A tap on a block drawn whole. Return true to put the caret in it and
    /// edit its source, which is the default.
    func quietmarkTextView(_ textView: QuietmarkTextView, didPressBlock block: DrawnBlock) -> Bool
    /// A view of the app's own to draw a block with, laid over its card.
    /// Its height is its fitting height at the card's width.
    func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView?
    /// Whether an image card may read a picture from this file. Only
    /// https pictures load otherwise; the default allows none.
    func quietmarkTextView(_ textView: QuietmarkTextView, allowsFileURL url: URL) -> Bool
}

public extension QuietmarkTextViewDelegate {
    func quietmarkTextViewDidChange(_ textView: QuietmarkTextView) {}
    func quietmarkTextViewDidChangeSelection(_ textView: QuietmarkTextView) {}
    func quietmarkTextViewDidBeginEditing(_ textView: QuietmarkTextView) {}
    func quietmarkTextViewDidEndEditing(_ textView: QuietmarkTextView) {}
    func quietmarkTextView(_ textView: QuietmarkTextView, didPressLink url: String) {
        guard let url = URL(string: url), ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "")
        else { return }
        UIApplication.shared.open(url)
    }
    func quietmarkTextView(_ textView: QuietmarkTextView, didPressBlock block: DrawnBlock) -> Bool { true }
    func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView? { nil }
    func quietmarkTextView(_ textView: QuietmarkTextView, allowsFileURL url: URL) -> Bool { false }
}

/// A text view that edits Markdown in place. The text is always the
/// Markdown, byte for byte: syntax hides while the caret is away from it
/// and shows as the caret reaches it, and blocks draw as they will read.
///
/// Set `editorDelegate` rather than `delegate`, which the view uses itself.
open class QuietmarkTextView: UITextView {
    public weak var editorDelegate: QuietmarkTextViewDelegate?

    /// The Markdown. Setting it replaces the text and clears undo.
    public var markdown: String {
        get { pendingText ?? textStorage.string }
        set { setMarkdown(newValue) }
    }

    public var options: Options {
        get { model.options }
        set {
            model.setOptions(newValue)
            restyleAll()
        }
    }

    public var theme: QuietmarkTheme {
        didSet { refreshContext() }
    }

    public var placeholder: String? {
        get { placeholderLabel.text }
        set {
            placeholderLabel.text = newValue
            updatePlaceholder()
        }
    }

    /// Where relative image addresses resolve from.
    public var baseURL: URL? {
        didSet { imageLoader.forgetFailures() }
    }

    /// Texts longer than this, in UTF-16 units, are read off the main
    /// thread when set.
    public static var backgroundReadThreshold = 100_000

    /// An edit that restyles more than this, in UTF-16 units, restyles
    /// the text near the caret and the text on screen at once, and the
    /// rest a piece at a time.
    static var restyleLaterThreshold = 8_192
    /// About how much text restyles at once around the caret, and in each
    /// piece after.
    static var restyleStep = 1_024

    public private(set) var model: EditorModel
    private let contentStorage: NSTextContentStorage
    private let coordinator = Coordinator()
    private var styleContext: StyleContext
    private let placeholderLabel = UILabel()
    private let imageLoader = ImageLoader()
    private lazy var tapRecognizer = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))

    /// The selection the text was last styled for.
    private var styledSelection: NSRange?
    /// While the view sets its own text, the model already holds it.
    private var installing = false
    /// While a key's edit applies, its pieces restyle once at the end.
    private var applying = false
    /// While marked text is being composed nothing restyles, which would
    /// end the composition.
    private var composing = false
    /// What changed while restyling waited, as where it starts and how far
    /// from the text's end it stops, which edits after it don't move.
    private var pending: (start: Int, tail: Int)?
    private var pendingText: String?
    private var generation = 0
    private var lastWidth: CGFloat = 0
    private var hosted: [HostKey: UIView] = [:]
    /// Text styled for what it was before an edit, still to restyle: in
    /// order, apart, and moved along by edits as the text is.
    private(set) var stale: [NSRange] = []
    private var restyleScheduled = false

    private struct HostKey: Hashable {
        var location: Int
        var kind: BlockKind
        var source: String
    }

    public init(markdown: String = "", options: Options = noteOptions(), theme: QuietmarkTheme = QuietmarkTheme()) {
        // TextKit 2 by hand: the layout manager's delegate supplies the
        // fragments that draw glyphs, and the content storage is kept here
        // because the layout manager only holds it weakly.
        let contentStorage = NSTextContentStorage()
        let layoutManager = NSTextLayoutManager()
        contentStorage.addTextLayoutManager(layoutManager)
        let container = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layoutManager.textContainer = container
        self.contentStorage = contentStorage
        self.theme = theme
        model = EditorModel(text: "", options: options)
        styleContext = StyleContext(theme: theme, traits: UITraitCollection.current)
        super.init(frame: .zero, textContainer: container)
        setUp(layoutManager)
        if !markdown.isEmpty { setMarkdown(markdown) }
    }

    public required init?(coder: NSCoder) {
        let contentStorage = NSTextContentStorage()
        let layoutManager = NSTextLayoutManager()
        contentStorage.addTextLayoutManager(layoutManager)
        let container = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layoutManager.textContainer = container
        self.contentStorage = contentStorage
        theme = QuietmarkTheme()
        model = EditorModel(text: "", options: noteOptions())
        styleContext = StyleContext(theme: theme, traits: UITraitCollection.current)
        super.init(frame: .zero, textContainer: container)
        setUp(layoutManager)
    }

    private func setUp(_ layoutManager: NSTextLayoutManager) {
        coordinator.view = self
        layoutManager.delegate = coordinator
        textStorage.delegate = coordinator
        delegate = coordinator
        // Markdown is typed as written: no curly quotes or long dashes the
        // writer didn't type.
        smartQuotesType = .no
        smartDashesType = .no
        smartInsertDeleteType = .no
        allowsEditingTextAttributes = false
        dataDetectorTypes = []
        alwaysBounceVertical = true
        keyboardDismissMode = .interactive
        styleContext = StyleContext(theme: theme, traits: traitCollection)
        typingAttributes = baseAttributes

        placeholderLabel.numberOfLines = 0
        placeholderLabel.isUserInteractionEnabled = false
        addSubview(placeholderLabel)
        updatePlaceholder()

        tapRecognizer.delegate = coordinator
        addGestureRecognizer(tapRecognizer)
        imageLoader.onLoad = { [weak self] url in self?.imageLoaded(url) }
        restyleAll()
    }

    /// What typed text takes until it's styled, which is also what the
    /// empty line at the text's end is measured with. It carries the rise
    /// a line of text gets, so an empty view or a last empty line is as
    /// tall as one with text in it.
    private var baseAttributes: [NSAttributedString.Key: Any] {
        [
            .font: styleContext.body,
            .foregroundColor: theme.text,
            .baselineOffset: styleContext.rise(of: styleContext.body, in: styleContext.lineHeight),
            .paragraphStyle: {
                let style = NSMutableParagraphStyle()
                style.minimumLineHeight = styleContext.lineHeight
                style.maximumLineHeight = styleContext.lineHeight
                return style
            }(),
        ]
    }

    // MARK: Text

    /// Replaces the text. A long one is read off the main thread, and the
    /// view shows it once it's ready; `markdown` returns it meanwhile.
    public func setMarkdown(_ text: String) {
        generation += 1
        let length = (text as NSString).length
        guard length >= Self.backgroundReadThreshold else {
            pendingText = nil
            install(EditorModel(text: text, options: model.options), text: text)
            return
        }
        pendingText = text
        let options = model.options
        let current = generation
        DispatchQueue.global(qos: .userInitiated).async {
            let model = EditorModel(text: text, options: options)
            for index in model.blocks.indices { _ = model.look(ofBlock: index) }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == current else { return }
                self.pendingText = nil
                self.install(model, text: text)
            }
        }
    }

    private func install(_ model: EditorModel, text: String) {
        self.model = model
        stale.removeAll()
        installing = true
        let caret = min(selectedRange.location, (text as NSString).length)
        textStorage.beginEditing()
        textStorage.replaceCharacters(in: NSRange(location: 0, length: textStorage.length), with: text)
        textStorage.endEditing()
        installing = false
        selectedRange = NSRange(location: caret, length: 0)
        undoManager?.removeAllActions()
        removeHostedViews()
        restyleAll()
        updatePlaceholder()
    }

    /// Inserts Markdown at the selection, as typing it would, so it undoes.
    public func insertMarkdown(_ text: String) {
        let range = selectedTextRange ?? textRange(from: endOfDocument, to: endOfDocument)
        guard let range else { return }
        replace(range, withText: text)
    }

    // MARK: Syncing and restyling

    /// Mirrors a change to the characters in the model and restyles what
    /// it names. It runs inside the storage's edit, where attributes may
    /// still change and the change lays out once.
    fileprivate func storageWillProcess(_ storage: NSTextStorage, edited: NSRange, delta: Int) {
        guard !installing else { return }
        let old = NSRange(location: edited.location, length: edited.length - delta)
        let inserted = (storage.string as NSString).substring(with: edited)
        let dirty = model.replace(old, with: inserted)
        moveHostedViews(after: old, by: delta)
        moveStale(replacing: old, with: edited.length)
        if applying || composing || markedTextRange != nil {
            remember(dirty)
            return
        }
        // The selection hasn't moved yet; after typing or deleting it will
        // be at the change's end.
        let selection = isFirstResponder ? NSRange(location: edited.end, length: 0) : nil
        styleSoon(dirty, selection: selection, around: edited.end, in: storage)
        styledSelection = selection
    }

    private func remember(_ ranges: [NSRange]) {
        let length = textStorage.length
        for range in ranges {
            let tail = length - min(range.end, length)
            if let current = pending {
                pending = (min(current.start, range.location), min(current.tail, tail))
            } else {
                pending = (range.location, tail)
            }
        }
    }

    /// Restyles what changed while restyling waited.
    private func flush() {
        guard let waiting = pending else { return }
        pending = nil
        let length = textStorage.length
        let start = min(waiting.start, length)
        let range = NSRange(location: start, length: max(length - waiting.tail - start, 0))
        restyle([range], selection: currentSelection, soon: true)
    }

    private var currentSelection: NSRange? {
        isFirstResponder ? selectedRange : nil
    }

    public func restyleAll() {
        restyle([NSRange(location: 0, length: textStorage.length)], selection: currentSelection)
    }

    /// Restyles `ranges`, or with `soon` only what's near the caret if
    /// they're long, and the rest a piece at a time.
    private func restyle(_ ranges: [NSRange], selection: NSRange?, wholeLines: Bool = false, soon: Bool = false) {
        guard !composing, markedTextRange == nil else {
            remember(ranges)
            return
        }
        textStorage.beginEditing()
        if soon {
            styleSoon(ranges, selection: selection, around: selectedRange.location, in: textStorage)
        } else {
            style(ranges, selection: selection, in: textStorage, wholeLines: wholeLines)
        }
        textStorage.endEditing()
        styledSelection = selection
    }

    private func style(_ ranges: [NSRange], selection: NSRange?, in storage: NSTextStorage, wholeLines: Bool = false) {
        let text = storage.mutableString
        let width = max(textContainer.size.width - textContainer.lineFragmentPadding * 2, 0)
        for range in Self.paragraphs(ranges, in: text, neighbours: wholeLines) {
            Styler(
                context: styleContext, model: model, text: text, target: storage, width: width,
                card: { [unowned self] in self.cardMark(for: $0, width: width) }
            ).style(range, selection: selection)
            markFresh(range)
        }
        typingAttributes = baseAttributes
    }

    // MARK: Restyling a piece at a time

    /// Styles `ranges` at once if they're short. Otherwise only the part
    /// within half a step of `caret` styles now, and the rest is left
    /// stale, to style a piece at a time, or at once as it comes into
    /// view.
    private func styleSoon(_ ranges: [NSRange], selection: NSRange?, around caret: Int, in storage: NSTextStorage) {
        let text = storage.mutableString
        let whole = Self.paragraphs(ranges, in: text, neighbours: false)
        guard whole.reduce(0, { $0 + $1.length }) > Self.restyleLaterThreshold else {
            style(whole, selection: selection, in: storage)
            return
        }
        let near = NSRange(location: max(caret - Self.restyleStep / 2, 0), length: Self.restyleStep)
        var now: [NSRange] = []
        for range in whole {
            markStale(range)
            let inside = NSIntersectionRange(range, near)
            guard inside.length > 0 else { continue }
            let start = cut(at: inside.location, forward: false, within: range, in: text)
            let end = cut(at: inside.end, forward: true, within: range, in: text)
            now.append(NSRange(location: start, length: end - start))
        }
        style(now, selection: selection, in: storage)
        // Layout restyles what's left on screen before it's drawn.
        setNeedsLayout()
        scheduleRestyle()
    }

    /// A place at or next to `location`, within `range`, where styling can
    /// start or stop: the start of a line no syntax runs across, other
    /// than a block drawn whole, which hides whole and folds its lines
    /// either way, and no table, which lays out all its rows together. It
    /// goes back from `location`, or on with `forward`.
    private func cut(at location: Int, forward: Bool, within range: NSRange, in text: NSString) -> Int {
        var at = location
        while at > range.location, at < range.end {
            let line = text.paragraphRange(for: NSRange(location: at, length: 0))
            if line.location == at, canCut(at: at) { return at }
            at = forward ? line.end : (line.location == at ? text.paragraphRange(for: NSRange(location: at - 1, length: 0)).location : line.location)
        }
        return min(max(at, range.location), range.end)
    }

    private func canCut(at location: Int) -> Bool {
        for index in model.blocks(touching: NSRange(location: location, length: 0)) {
            let base = model.base(ofBlock: index)
            guard base < location, location < model.blocks[index].range.end else { continue }
            let look = model.look(ofBlock: index, in: NSRange(location: location, length: 0))
            let across = { (range: NSRange) -> Bool in range.location < location && location < range.end }
            if look.markers.contains(where: { marker in
                if case .block? = marker.glyph { return false }
                return across(marker.range.absolute(base))
            }) || look.tables.contains(where: { across($0.range.absolute(base)) }) {
                return false
            }
        }
        return true
    }

    private func markStale(_ range: NSRange) {
        guard range.length > 0 else { return }
        var merged = range
        var kept: [NSRange] = []
        for other in stale {
            if other.end < merged.location || other.location > merged.end {
                kept.append(other)
            } else {
                merged = merged.covering(other)
            }
        }
        kept.append(merged)
        kept.sort { $0.location < $1.location }
        stale = kept
    }

    private func markFresh(_ range: NSRange) {
        guard !stale.isEmpty else { return }
        let length = textStorage.length
        stale = stale.flatMap { other -> [NSRange] in
            guard NSIntersectionRange(other, range).length > 0 else { return [other] }
            var left: [NSRange] = []
            if other.location < range.location {
                left.append(NSRange(location: other.location, length: range.location - other.location))
            }
            if other.end > range.end {
                left.append(NSRange(location: range.end, length: other.end - range.end))
            }
            return left
        }
        .compactMap { $0.location < length ? $0.clamped(to: length) : nil }
        .filter { $0.length > 0 }
    }

    private func isStale(_ location: Int) -> Bool {
        stale.contains { $0.location <= location && location < $0.end }
    }

    /// Moves what's stale along with an edit that replaced `old` with
    /// `added` units. What the edit touched restyles with the edit. A
    /// stale range the edit takes in grows with what it added; one it
    /// deleted whole goes, and ranges that come to meet merge.
    private func moveStale(replacing old: NSRange, with added: Int) {
        guard !stale.isEmpty else { return }
        let delta = added - old.length
        var moved: [NSRange] = []
        for range in stale {
            let next: NSRange
            if range.end <= old.location {
                next = range
            } else if range.location >= old.end {
                next = NSRange(location: range.location + delta, length: range.length)
            } else {
                let start = min(range.location, old.location)
                let end = max(range.end, old.end) + delta
                next = NSRange(location: start, length: max(end - start, 0))
            }
            guard next.length > 0 else { continue }
            if let last = moved.last, next.location <= last.end {
                moved[moved.count - 1] = last.covering(next)
            } else {
                moved.append(next)
            }
        }
        stale = moved
    }

    private func scheduleRestyle(after delay: TimeInterval = 0) {
        guard !restyleScheduled, !stale.isEmpty else { return }
        restyleScheduled = true
        let timer = Timer(timeInterval: delay, repeats: false) { [weak self] _ in
            guard let self else { return }
            self.restyleScheduled = false
            self.restyleSomeStale()
        }
        RunLoop.main.add(timer, forMode: .common)
    }

    /// Restyles stale pieces for a few milliseconds, nearest the caret
    /// first, and comes back for the rest after the run loop's other work.
    private func restyleSomeStale() {
        guard !stale.isEmpty else { return }
        guard !applying, !installing, !composing, markedTextRange == nil else {
            scheduleRestyle(after: 0.1)
            return
        }
        let start = DispatchTime.now().uptimeNanoseconds
        while restyleStalePiece(), DispatchTime.now().uptimeNanoseconds - start < 6_000_000 {}
        scheduleRestyle()
    }

    /// Restyles up to `pieces` of the stale text at once, as the view
    /// does a few at a time while the run loop has nothing else to do.
    func restyleStale(pieces: Int = .max) {
        var left = pieces
        while left > 0, restyleStalePiece() { left -= 1 }
    }

    /// Restyles about a step of the stale text nearest the caret, from the
    /// side nearest it, and the lines either side of what it restyled,
    /// whose look follows from it. Returns whether it restyled any.
    ///
    /// The storage fixes the attributes of what it restyled, such as a
    /// font for characters the styled one lacks, before it returns. The
    /// storage would otherwise leave that until they're next read, which
    /// is the next keystroke, and that would pay for every piece.
    private func restyleStalePiece() -> Bool {
        guard !stale.isEmpty else { return false }
        textStorage.beginEditing()
        let restyled = restyleNearestStale()
        textStorage.endEditing()
        textStorage.ensureAttributesAreFixed(in: restyled)
        return true
    }

    /// Restyles the piece of stale text nearest the caret, and returns
    /// the range it restyled, seams included.
    private func restyleNearestStale() -> NSRange {
        let text = textStorage.mutableString
        let caret = min(selectedRange.location, text.length)
        func distance(_ range: NSRange) -> Int {
            range.end <= caret ? caret - range.end : max(range.location - caret, 0)
        }
        guard let range = stale.min(by: { distance($0) < distance($1) }) else { return NSRange(location: caret, length: 0) }
        let step = max(Self.restyleStep, 1)
        let piece: NSRange
        if range.location >= caret {
            let end = cut(at: range.location + step, forward: true, within: range, in: text)
            piece = NSRange(location: range.location, length: end - range.location)
        } else if range.end <= caret {
            let start = cut(at: range.end - step, forward: false, within: range, in: text)
            piece = NSRange(location: start, length: range.end - start)
        } else {
            let start = cut(at: caret - step / 2, forward: false, within: range, in: text)
            let end = cut(at: caret + step / 2, forward: true, within: range, in: text)
            piece = NSRange(location: start, length: end - start)
        }
        let before = stale
        let restyled = restyleFreshening(piece, in: text)
        guard stale == before else { return restyled }
        // A piece always freshens some of the range; if it didn't, the
        // range restyles whole rather than come up again.
        style([range], selection: styledSelection, in: textStorage)
        markFresh(range)
        return restyled.covering(range)
    }

    /// Restyles `piece`, then the line before it and the line after it if
    /// they're fresh: a code line's corners follow from whether the line
    /// next to it folds, which they read before `piece` was restyled.
    /// Returns the range it restyled.
    @discardableResult
    private func restyleFreshening(_ piece: NSRange, in text: NSString) -> NSRange {
        let selection = styledSelection
        let whole = Self.paragraphs([piece], in: text, neighbours: false)
        style(whole, selection: selection, in: textStorage)
        guard let first = whole.first, let last = whole.last else { return piece }
        var seams: [NSRange] = []
        if first.location > 0, !isStale(first.location - 1) {
            let line = text.paragraphRange(for: NSRange(location: first.location - 1, length: 0))
            let bounds = NSRange(location: 0, length: first.location)
            let start = cut(at: line.location, forward: false, within: bounds, in: text)
            seams.append(NSRange(location: start, length: first.location - start))
        }
        if last.end < text.length, !isStale(last.end) {
            let line = text.paragraphRange(for: NSRange(location: last.end, length: 0))
            let bounds = NSRange(location: last.end, length: text.length - last.end)
            let end = cut(at: line.end, forward: true, within: bounds, in: text)
            seams.append(NSRange(location: last.end, length: end - last.end))
        }
        if !seams.isEmpty { style(seams, selection: selection, in: textStorage) }
        return seams.reduce(first.covering(last)) { $0.covering($1) }
    }

    /// The text the view last laid out to show, and a little either side.
    var viewportRange: NSRange? {
        guard let layout = textLayoutManager, let viewport = layout.textViewportLayoutController.viewportRange
        else { return nil }
        let start = layout.offset(from: layout.documentRange.location, to: viewport.location)
        let end = layout.offset(from: layout.documentRange.location, to: viewport.endLocation)
        guard start != NSNotFound, end != NSNotFound else { return nil }
        return NSRange(location: start, length: max(end - start, 0)).clamped(to: textStorage.length)
    }

    /// Restyles the stale text the view shows, before it draws. The text
    /// is laid out first to know what it shows, and again after it
    /// restyles: lines that take less room once restyled bring more of
    /// the text on screen.
    private func restyleVisibleStale() {
        let text = textStorage.mutableString
        for _ in 0..<8 {
            guard !stale.isEmpty, !applying, !installing, !composing, markedTextRange == nil else { return }
            textLayoutManager?.textViewportLayoutController.layoutViewport()
            guard let visible = viewportRange else { return }
            let pieces = stale.compactMap { range -> NSRange? in
                let inside = NSIntersectionRange(range, visible)
                guard inside.length > 0 else { return nil }
                let start = cut(at: inside.location, forward: false, within: range, in: text)
                let end = cut(at: inside.end, forward: true, within: range, in: text)
                return NSRange(location: start, length: end - start)
            }
            guard !pieces.isEmpty else { return }
            textStorage.beginEditing()
            for piece in pieces { restyleFreshening(piece, in: text) }
            textStorage.endEditing()
        }
    }

    /// The ranges grown to whole lines and merged, and with `neighbours`
    /// one line more on each side, whose look can follow from a line that
    /// folds or unfolds.
    static func paragraphs(_ ranges: [NSRange], in text: NSString, neighbours: Bool) -> [NSRange] {
        let length = text.length
        var grown = ranges.map { range -> NSRange in
            var whole = text.paragraphRange(for: range.clamped(to: length))
            if neighbours {
                if whole.location > 0 {
                    whole = whole.covering(text.paragraphRange(for: NSRange(location: whole.location - 1, length: 0)))
                }
                if whole.end < length {
                    whole = whole.covering(text.paragraphRange(for: NSRange(location: whole.end, length: 0)))
                }
            }
            return whole
        }
        grown.sort { $0.location < $1.location }
        var merged: [NSRange] = []
        for range in grown {
            if let last = merged.last, range.location <= last.end {
                merged[merged.count - 1] = last.covering(range)
            } else {
                merged.append(range)
            }
        }
        return merged
    }

    /// Restyles the markers that show or hide as the selection moves.
    fileprivate func selectionMoved() {
        guard !applying, !installing else { return }
        if composing, markedTextRange == nil {
            composing = false
            flush()
        }
        guard !composing, markedTextRange == nil else { return }
        let selection = currentSelection
        if selection != styledSelection {
            let flips = model.flips(from: styledSelection, to: selection)
            let lines = flips.filter(\.wholeLines).map(\.range)
            let spans = flips.filter { !$0.wholeLines }.map(\.range)
            textStorage.beginEditing()
            if !spans.isEmpty { style(spans, selection: selection, in: textStorage) }
            if !lines.isEmpty { style(lines, selection: selection, in: textStorage, wholeLines: true) }
            textStorage.endEditing()
            styledSelection = selection
        }
        // The view takes typing attributes from the character before the
        // caret, which may be hidden syntax.
        typingAttributes = baseAttributes
    }

    private func refreshContext() {
        styleContext = StyleContext(theme: theme, traits: traitCollection)
        placeholderLabel.font = styleContext.body
        placeholderLabel.textColor = theme.placeholder
        restyleAll()
        setNeedsLayout()
    }

    open override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        guard let previous else { return }
        if previous.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory
            || previous.hasDifferentColorAppearance(comparedTo: traitCollection)
            || previous.legibilityWeight != traitCollection.legibilityWeight
        {
            refreshContext()
        }
    }

    // MARK: Keys

    open override func insertText(_ text: String) {
        if markedTextRange == nil, !applying {
            let key: Key? = text == "\n" ? .enter : text == "\t" ? .tab : nil
            if let key, let edit = model.document.key(selection: TextRange(selectedRange), key: key) {
                apply(edit)
                return
            }
        }
        let wasComposing = markedTextRange != nil
        super.insertText(text)
        if wasComposing, markedTextRange == nil { endComposing() }
    }

    open override func deleteBackward() {
        if markedTextRange == nil, !applying,
           let edit = model.document.key(selection: TextRange(selectedRange), key: .backspace)
        {
            apply(edit)
            return
        }
        super.deleteBackward()
    }

    open override func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
        composing = true
        super.setMarkedText(markedText, selectedRange: selectedRange)
        if markedTextRange == nil { endComposing() }
    }

    open override func unmarkText() {
        super.unmarkText()
        endComposing()
    }

    private func endComposing() {
        guard composing else { return }
        composing = false
        flush()
        selectionMoved()
    }

    open override var keyCommands: [UIKeyCommand]? {
        guard isEditable, isFirstResponder else { return super.keyCommands }
        let tab = UIKeyCommand(input: "\t", modifierFlags: [], action: #selector(tabKey))
        let back = UIKeyCommand(input: "\t", modifierFlags: .shift, action: #selector(shiftTabKey))
        tab.wantsPriorityOverSystemBehavior = true
        back.wantsPriorityOverSystemBehavior = true
        return (super.keyCommands ?? []) + [tab, back]
    }

    @objc private func tabKey() {
        guard markedTextRange == nil else { return }
        if let edit = model.document.key(selection: TextRange(selectedRange), key: .tab) {
            apply(edit)
        } else if let range = selectedTextRange {
            replace(range, withText: "\t")
        }
    }

    @objc private func shiftTabKey() {
        guard markedTextRange == nil,
              let edit = model.document.key(selection: TextRange(selectedRange), key: .shiftTab)
        else { return }
        apply(edit)
    }

    /// Applies an edit from the core as one undoable step: each change
    /// goes through the text input system, back to front, and the text
    /// restyles once at the end.
    public func apply(_ edit: Edit, keepingSelection: Bool = false) {
        let before = selectedRange
        applying = true
        let undo = undoManager
        undo?.beginUndoGrouping()
        for change in edit.changes.reversed() {
            let range = change.range.nsRange
            guard let start = position(from: beginningOfDocument, offset: range.location),
                  let end = position(from: start, offset: range.length),
                  let textRange = textRange(from: start, to: end)
            else { continue }
            replace(textRange, withText: change.insert)
        }
        undo?.endUndoGrouping()
        selectedRange = keepingSelection ? before.clamped(to: textStorage.length) : edit.selectedRange
        applying = false
        flush()
        selectionMoved()
        updatePlaceholder()
        editorDelegate?.quietmarkTextViewDidChange(self)
    }

    // MARK: Taps

    private enum Target {
        case task(Int)
        case block(DrawnBlock)
        case link(LinkTarget)
    }

    private func target(at point: CGPoint) -> Target? {
        guard let layout = textLayoutManager else { return nil }
        let inContainer = CGPoint(x: point.x - textContainerInset.left, y: point.y - textContainerInset.top)
        guard let fragment = layout.textLayoutFragment(for: inContainer),
              let paragraph = (fragment.textElement as? NSTextParagraph)?.attributedString,
              paragraph.length > 0
        else { return nil }
        let frame = fragment.layoutFragmentFrame
        guard inContainer.y >= frame.minY, inContainer.y <= frame.maxY else { return nil }
        let start = layout.offset(from: layout.documentRange.location, to: fragment.rangeInElement.location)
        // A card spans the container, but its fragment is only as wide as
        // the hidden text under it, so only the height decides a card.
        if (paragraph.attribute(.quietmarkLine, at: 0, effectiveRange: nil) as? LineMark)?.card != nil {
            // The card keeps the block as it was when it was styled, and
            // text typed above it since moved it, so the model says where
            // it is now.
            return model.drawnBlock(startingAt: start).map { .block($0) }
        }
        guard frame.contains(inContainer) else { return nil }
        let local = CGPoint(x: inContainer.x - frame.minX, y: inContainer.y - frame.minY)
        for line in fragment.textLineFragments {
            let bounds = line.typographicBounds
            guard local.y >= bounds.minY, local.y <= bounds.maxY else { continue }
            var found: Target?
            if isEditable {
                paragraph.enumerateAttribute(.quietmarkGlyph, in: line.characterRange) { value, run, stop in
                    guard let mark = value as? GlyphMark, case .taskBox = mark.glyph else { return }
                    let x = bounds.minX + (line.glyphStarts([run.location])[run.location] ?? 0)
                    if local.x >= x - 8, local.x <= x + mark.width + 8 {
                        found = .task(start + run.location)
                        stop.pointee = true
                    }
                }
            }
            if let found { return found }
            let index = line.characterIndex(for: CGPoint(x: local.x - bounds.minX, y: local.y - bounds.minY))
            for candidate in [index, index - 1] where candidate >= 0 && candidate < paragraph.length {
                if let link = paragraph.attribute(.quietmarkLink, at: candidate, effectiveRange: nil) as? LinkMark,
                   link.tappable
                {
                    return .link(link.target)
                }
            }
        }
        return nil
    }

    fileprivate func canTap(_ recognizer: UIGestureRecognizer) -> Bool {
        target(at: recognizer.location(in: self)) != nil
    }

    open override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        // A tap on a task box, a card or a link is ours, and doesn't also
        // place the caret.
        if recognizer !== tapRecognizer, recognizer is UITapGestureRecognizer, canTap(recognizer) {
            return false
        }
        return super.gestureRecognizerShouldBegin(recognizer)
    }

    @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
        guard recognizer.state == .ended, let target = target(at: recognizer.location(in: self)) else { return }
        switch target {
        case .task(let at):
            guard let edit = model.document.toggleTask(at: UInt32(at)) else { return }
            apply(edit, keepingSelection: true)
        case .block(let block):
            guard editorDelegate?.quietmarkTextView(self, didPressBlock: block) ?? true, isEditable else { return }
            if !isFirstResponder { becomeFirstResponder() }
            selectedRange = NSRange(location: Int(block.caret), length: 0)
        case .link(let link):
            guard let url = model.url(for: link) else { return }
            if let editorDelegate {
                editorDelegate.quietmarkTextView(self, didPressLink: url)
            } else if let address = URL(string: url),
                      ["http", "https", "mailto"].contains(address.scheme?.lowercased() ?? "")
            {
                UIApplication.shared.open(address)
            }
        }
    }

    // MARK: Cards

    private func cardMark(for block: DrawnBlock, width: CGFloat) -> CardMark {
        if let view = hostedView(for: block) {
            let size = view.systemLayoutSizeFitting(
                CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
                withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel)
            let height = Cards.height(for: block, width: width, context: styleContext, image: nil, hostedHeight: size.height)
            return CardMark(block: block, height: height, image: nil, hosted: true)
        }
        var image: UIImage?
        if case .image(let address, _) = block.kind, let url = resolveImage(address) {
            image = imageLoader.image(for: url)
        }
        let height = Cards.height(for: block, width: width, context: styleContext, image: image, hostedHeight: nil)
        return CardMark(block: block, height: height, image: image, hosted: false)
    }

    /// Where a card's block is now. A card sits on its block's first line,
    /// and an edit restyles only the blocks it touches, so text typed above
    /// a card moves its line without restyling it.
    private static func range(of card: CardMark, lineAt start: Int) -> NSRange {
        card.block.moved(by: start - card.block.range.location).range.nsRange
    }

    /// Keeps the hosted views keyed by where their blocks are after an edit
    /// that replaced `old` and moved the text after it by `delta`. A view
    /// whose block's first line the edit replaced goes; restyling that
    /// block asks for a new one.
    private func moveHostedViews(after old: NSRange, by delta: Int) {
        guard !hosted.isEmpty, old.length > 0 || delta != 0 else { return }
        var moved: [HostKey: UIView] = [:]
        for (key, view) in hosted {
            var key = key
            if key.location >= old.end {
                key.location += delta
            } else if key.location >= old.location {
                view.removeFromSuperview()
                continue
            }
            moved[key]?.removeFromSuperview()
            moved[key] = view
        }
        hosted = moved
    }

    private func hostedView(for block: DrawnBlock) -> UIView? {
        let key = HostKey(location: block.range.location, kind: block.kind, source: block.source)
        if let view = hosted[key] { return view }
        guard let view = editorDelegate?.quietmarkTextView(self, viewFor: block) else { return nil }
        hosted[key] = view
        addSubview(view)
        setNeedsLayout()
        return view
    }

    private func removeHostedViews() {
        for view in hosted.values { view.removeFromSuperview() }
        hosted.removeAll()
    }

    /// An image's address as a URL it may load from: https, or a file the
    /// delegate allows. A relative address resolves against `baseURL`.
    func resolveImage(_ address: String) -> URL? {
        let trimmed = address.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return nil }
        let encoded = trimmed.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed.union(["%", "#"]))
        let parsed = URL(string: trimmed) ?? encoded.flatMap { URL(string: $0) }
        guard let parsed else { return nil }
        let url = parsed.scheme == nil ? baseURL.flatMap { URL(string: parsed.relativeString, relativeTo: $0)?.absoluteURL } : parsed
        guard let url else { return nil }
        switch url.scheme?.lowercased() {
        case "https": return url
        case "file": return editorDelegate?.quietmarkTextView(self, allowsFileURL: url) == true ? url : nil
        default: return nil
        }
    }

    private func imageLoaded(_ url: URL) {
        restyleCards { block in
            guard case .image(let address, _) = block.kind else { return false }
            return resolveImage(address) == url
        }
    }

    /// Restyles the blocks drawn as cards that `matching` picks.
    private func restyleCards(_ matching: (DrawnBlock) -> Bool) {
        var ranges: [NSRange] = []
        textStorage.enumerateAttribute(.quietmarkLine, in: NSRange(location: 0, length: textStorage.length)) {
            value, run, _ in
            guard let card = (value as? LineMark)?.card, matching(card.block) else { return }
            ranges.append(Self.range(of: card, lineAt: run.location))
        }
        guard !ranges.isEmpty else { return }
        restyle(ranges, selection: currentSelection, wholeLines: true)
    }

    /// Restyles the lines whose look follows from the text's width: cards
    /// are as wide as the text and pictures as tall as that makes them,
    /// and a long formula's pill is cut to the width.
    private func restyleWidthBound() {
        var ranges: [NSRange] = []
        let whole = NSRange(location: 0, length: textStorage.length)
        textStorage.enumerateAttribute(.quietmarkLine, in: whole) { value, run, _ in
            if let card = (value as? LineMark)?.card { ranges.append(Self.range(of: card, lineAt: run.location)) }
        }
        textStorage.enumerateAttribute(.quietmarkGlyph, in: whole) { value, range, _ in
            if let mark = value as? GlyphMark, case .formula = mark.glyph { ranges.append(range) }
        }
        guard !ranges.isEmpty else { return }
        restyle(ranges, selection: currentSelection, wholeLines: true)
    }

    // MARK: Layout

    open override func layoutSubviews() {
        super.layoutSubviews()
        let width = textContainer.size.width
        if width != lastWidth {
            lastWidth = width
            restyleWidthBound()
        }
        restyleVisibleStale()
        let padding = textContainer.lineFragmentPadding
        placeholderLabel.frame = CGRect(
            x: textContainerInset.left + padding, y: textContainerInset.top + (styleContext.lineHeight - styleContext.body.lineHeight) / 2,
            width: max(bounds.width - textContainerInset.left - textContainerInset.right - padding * 2, 0),
            height: styleContext.body.lineHeight * 3)
        placeholderLabel.sizeToFit()
        layoutHostedViews()
    }

    private func layoutHostedViews() {
        guard !hosted.isEmpty, let layout = textLayoutManager else { return }
        let padding = textContainer.lineFragmentPadding
        let length = textStorage.length
        for (key, view) in hosted {
            // A hosted view stays while its block is still drawn whole at
            // the same place.
            let card = key.location < length
                ? (textStorage.attribute(.quietmarkLine, at: key.location, effectiveRange: nil) as? LineMark)?.card
                : nil
            guard let card, card.hosted, card.block.kind == key.kind, card.block.source == key.source,
                  let location = layout.location(layout.documentRange.location, offsetBy: key.location),
                  let fragment = layout.textLayoutFragment(for: location)
            else {
                view.removeFromSuperview()
                hosted[key] = nil
                continue
            }
            let frame = fragment.layoutFragmentFrame
            view.frame = CGRect(
                x: textContainerInset.left + padding, y: textContainerInset.top + frame.minY + Cards.margin,
                width: textContainer.size.width - padding * 2, height: frame.height - Cards.margin * 2)
        }
    }

    private func updatePlaceholder() {
        placeholderLabel.font = styleContext.body
        placeholderLabel.textColor = theme.placeholder
        placeholderLabel.isHidden = textStorage.length > 0 || pendingText?.isEmpty == false
    }

    // MARK: Delegate callbacks

    fileprivate func didChange() {
        guard !applying, !installing else { return }
        if composing, markedTextRange == nil { endComposing() }
        updatePlaceholder()
        editorDelegate?.quietmarkTextViewDidChange(self)
    }

    fileprivate func didChangeSelection() {
        selectionMoved()
        guard !applying, !installing else { return }
        editorDelegate?.quietmarkTextViewDidChangeSelection(self)
    }

    fileprivate func didBeginEditing() {
        selectionMoved()
        editorDelegate?.quietmarkTextViewDidBeginEditing(self)
    }

    fileprivate func didEndEditing() {
        selectionMoved()
        editorDelegate?.quietmarkTextViewDidEndEditing(self)
    }
}

/// The view's own delegate for the text view, its storage, its layout and
/// its tap, kept apart so they don't show on the view's API.
private final class Coordinator: NSObject, UITextViewDelegate, NSTextStorageDelegate, NSTextLayoutManagerDelegate,
    UIGestureRecognizerDelegate
{
    weak var view: QuietmarkTextView?

    func textStorage(
        _ textStorage: NSTextStorage, willProcessEditing editedMask: NSTextStorage.EditActions, range editedRange: NSRange,
        changeInLength delta: Int
    ) {
        guard editedMask.contains(.editedCharacters) else { return }
        view?.storageWillProcess(textStorage, edited: editedRange, delta: delta)
    }

    func textLayoutManager(
        _ textLayoutManager: NSTextLayoutManager, textLayoutFragmentFor location: NSTextLocation,
        in textElement: NSTextElement
    ) -> NSTextLayoutFragment {
        QuietmarkLayoutFragment(textElement: textElement, range: textElement.elementRange)
    }

    func textViewDidChange(_ textView: UITextView) { view?.didChange() }
    func textViewDidChangeSelection(_ textView: UITextView) { view?.didChangeSelection() }
    func textViewDidBeginEditing(_ textView: UITextView) { view?.didBeginEditing() }
    func textViewDidEndEditing(_ textView: UITextView) { view?.didEndEditing() }

    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        view?.canTap(recognizer) ?? false
    }

    func gestureRecognizer(
        _ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool {
        false
    }
}
#endif
