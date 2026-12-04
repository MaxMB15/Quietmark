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
    /// Its height is its fitting height at the card's width. The editor
    /// sets the view's frame, and hides it while its line isn't laid out.
    func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView?
    /// A view of the app's own to draw an inline item with, laid over its
    /// place in the line. The line keeps the view's fitting width for it.
    ///
    /// Experimental: its shape may change in a minor version.
    func quietmarkTextView(_ textView: QuietmarkTextView, viewFor atom: InlineAtom) -> UIView?
    /// Whether an image card may read a picture from this file. Only
    /// https pictures load otherwise; the default allows none.
    func quietmarkTextView(_ textView: QuietmarkTextView, allowsFileURL url: URL) -> Bool
}

/// An item drawn whole inside a line, such as a `$formula$`.
///
/// Experimental: its shape may change in a minor version.
public struct InlineAtom: Hashable {
    public enum Kind: Hashable {
        case formula(source: String)
    }

    public var kind: Kind
    /// Its source in the text, syntax included.
    public var range: NSRange
}

/// A block or an inline item the delegate may draw with a view.
///
/// Experimental: its shape may change in a minor version.
public enum HostedItem {
    case block(DrawnBlock)
    case atom(InlineAtom)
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
    func quietmarkTextView(_ textView: QuietmarkTextView, viewFor atom: InlineAtom) -> UIView? { nil }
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
    private var hostedAtoms: [AtomKey: UIView] = [:]
    /// The hosted views in the view tree, by identity.
    private var hostedSubviews: Set<ObjectIdentifier> = []
    /// Each inline item view's height when it was last measured.
    private var atomHeights: [ObjectIdentifier: CGFloat] = [:]
    /// Where each inline item's view sits in its laid-out line, which
    /// holds while that line's layout does.
    private var atomPlaces: [AtomKey: AtomPlace] = [:]

    private final class AtomPlace {
        weak var line: NSTextLineFragment?
        /// From the layout fragment's origin.
        let rect: CGRect

        init(line: NSTextLineFragment, rect: CGRect) {
            self.line = line
            self.rect = rect
        }
    }

    private struct HostKey: Hashable {
        var location: Int
        var kind: BlockKind
        var source: String
    }

    private struct AtomKey: Hashable {
        var location: Int
        var length: Int
        var kind: InlineAtom.Kind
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
        if applying || composing || markedTextRange != nil {
            remember(dirty)
            return
        }
        // The selection hasn't moved yet; after typing or deleting it will
        // be at the change's end.
        let selection = isFirstResponder ? NSRange(location: edited.end, length: 0) : nil
        style(dirty, selection: selection, in: storage)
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
        restyle([range], selection: currentSelection)
    }

    private var currentSelection: NSRange? {
        isFirstResponder ? selectedRange : nil
    }

    public func restyleAll() {
        restyle([NSRange(location: 0, length: textStorage.length)], selection: currentSelection)
    }

    private func restyle(_ ranges: [NSRange], selection: NSRange?, wholeLines: Bool = false) {
        guard !composing, markedTextRange == nil else {
            remember(ranges)
            return
        }
        textStorage.beginEditing()
        style(ranges, selection: selection, in: textStorage, wholeLines: wholeLines)
        textStorage.endEditing()
        styledSelection = selection
    }

    private func style(_ ranges: [NSRange], selection: NSRange?, in storage: NSTextStorage, wholeLines: Bool = false) {
        let text = storage.mutableString
        let width = max(textContainer.size.width - textContainer.lineFragmentPadding * 2, 0)
        for range in Self.paragraphs(ranges, in: text, neighbours: wholeLines) {
            Styler(
                context: styleContext, model: model, text: text, target: storage, width: width,
                card: { [unowned self] in self.cardMark(for: $0, width: width) },
                atom: { [unowned self] in self.hostedAtomSize(for: $0, width: width) }
            ).style(range, selection: selection)
        }
        typingAttributes = baseAttributes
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
        let point = recognizer.location(in: self)
        return !hostedViewTakesTouch(at: point) && target(at: point) != nil
    }

    open override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        // A touch on an app's view that takes touches is the view's: only
        // scrolling still starts from it.
        if recognizer !== panGestureRecognizer, hostedViewTakesTouch(at: recognizer.location(in: self)) {
            return false
        }
        // A tap on a task box, a card or a link is ours, and doesn't also
        // place the caret.
        if recognizer !== tapRecognizer, recognizer is UITapGestureRecognizer, canTap(recognizer) {
            return false
        }
        return super.gestureRecognizerShouldBegin(recognizer)
    }

    /// Whether an app's view laid over a card or an inline item takes a
    /// touch at `point`. A view that lets touches through, as one that
    /// shows its block's source when pressed does, doesn't.
    private func hostedViewTakesTouch(at point: CGPoint) -> Bool {
        for view in Array(hosted.values) + Array(hostedAtoms.values) where view.superview === self && !view.isHidden {
            guard view.frame.contains(point) else { continue }
            if view.hitTest(convert(point, to: view), with: nil) != nil { return true }
        }
        return false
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
        guard old.length > 0 || delta != 0 else { return }
        if !hosted.isEmpty {
            var moved: [HostKey: UIView] = [:]
            for (key, view) in hosted {
                var key = key
                if key.location >= old.end {
                    key.location += delta
                } else if key.location >= old.location {
                    continue
                }
                moved[key] = view
            }
            hosted = moved
        }
        if !hostedAtoms.isEmpty {
            // An inline item the edit reached into goes, as its source
            // changed; restyling it asks for its view again.
            var moved: [AtomKey: UIView] = [:]
            for (key, view) in hostedAtoms {
                var key = key
                if key.location >= old.end {
                    key.location += delta
                } else if key.location + key.length > old.location {
                    continue
                }
                moved[key] = view
            }
            hostedAtoms = moved
        }
        removeOrphanedHostedViews()
    }

    /// Takes out the views no key holds any more. The delegate may hand
    /// back the same view for a block that moved or changed, so a view
    /// leaves only once no key keeps it.
    private func removeOrphanedHostedViews() {
        let kept = Set((Array(hosted.values) + Array(hostedAtoms.values)).map(ObjectIdentifier.init))
        for view in subviews where hostedSubviews.contains(ObjectIdentifier(view)) && !kept.contains(ObjectIdentifier(view)) {
            view.removeFromSuperview()
        }
        hostedSubviews = kept
    }

    private func hostedView(for block: DrawnBlock) -> UIView? {
        let key = HostKey(location: block.range.location, kind: block.kind, source: block.source)
        if let view = hosted[key] { return view }
        guard let view = editorDelegate?.quietmarkTextView(self, viewFor: block) else { return nil }
        hosted[key] = view
        host(view)
        return view
    }

    private func host(_ view: UIView) {
        hostedSubviews.insert(ObjectIdentifier(view))
        if view.superview !== self {
            // Out of sight until layout finds its place.
            view.isHidden = true
            addSubview(view)
        }
        setNeedsLayout()
    }

    private func removeHostedViews() {
        hosted.removeAll()
        hostedAtoms.removeAll()
        removeOrphanedHostedViews()
    }

    /// The size an app's view takes in a line for an inline item, or nil
    /// to draw the item itself.
    private func hostedAtomSize(for atom: InlineAtom, width: CGFloat) -> CGSize? {
        let key = AtomKey(location: atom.range.location, length: atom.range.length, kind: atom.kind)
        var view = hostedAtoms[key]
        if view == nil, let new = editorDelegate?.quietmarkTextView(self, viewFor: atom) {
            hostedAtoms[key] = new
            host(new)
            view = new
        }
        guard let view else { return nil }
        let size = view.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize)
        atomHeights[ObjectIdentifier(view)] = size.height
        return CGSize(width: min(max(size.width, 1), max(width, 1)), height: size.height)
    }

    /// Measures the app's views again and lays the text out around their
    /// new sizes, for the cards and inline items `matching` picks. A view
    /// calls for this when what it shows changes size.
    ///
    /// Experimental: its shape may change in a minor version.
    public func reloadHostedViews(where matching: (HostedItem) -> Bool) {
        var ranges: [NSRange] = []
        textStorage.enumerateAttribute(.quietmarkLine, in: NSRange(location: 0, length: textStorage.length)) {
            value, run, _ in
            guard let card = (value as? LineMark)?.card, card.hosted else { return }
            let range = Self.range(of: card, lineAt: run.location)
            guard matching(.block(card.block.moved(by: range.location - card.block.range.location))) else { return }
            ranges.append(range)
        }
        for key in hostedAtoms.keys {
            let range = NSRange(location: key.location, length: key.length)
            guard range.end <= textStorage.length, matching(.atom(InlineAtom(kind: key.kind, range: range))) else { continue }
            ranges.append(range)
        }
        guard !ranges.isEmpty else { return }
        restyle(ranges, selection: currentSelection, wholeLines: true)
        setNeedsLayout()
    }

    /// The views the delegate gave that the editor still holds, by where
    /// their items start in the text. An edit moves them with their items;
    /// an item the edit changed has none until it's restyled.
    ///
    /// Experimental: its shape may change in a minor version.
    public func hostedViews() -> [(location: Int, inline: Bool, view: UIView)] {
        hosted.map { (location: $0.key.location, inline: false, view: $0.value) }
            + hostedAtoms.map { (location: $0.key.location, inline: true, view: $0.value) }
    }

    /// Lets go of every view the delegate gave and asks for them again, as
    /// when which items it draws changed.
    ///
    /// Experimental: its shape may change in a minor version.
    public func reloadAllHostedViews() {
        removeHostedViews()
        restyleAll()
        setNeedsLayout()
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
        let padding = textContainer.lineFragmentPadding
        placeholderLabel.frame = CGRect(
            x: textContainerInset.left + padding, y: textContainerInset.top + (styleContext.lineHeight - styleContext.body.lineHeight) / 2,
            width: max(bounds.width - textContainerInset.left - textContainerInset.right - padding * 2, 0),
            height: styleContext.body.lineHeight * 3)
        placeholderLabel.sizeToFit()
        layoutHostedViews()
    }

    private func layoutHostedViews() {
        guard !hosted.isEmpty || !hostedAtoms.isEmpty, let layout = textLayoutManager else { return }
        // A card that changed height moves the lines after it, and the text
        // view may lay those out only once it draws them. Lay out the lines
        // on screen now, so the views go where the text will be.
        layout.ensureLayout(for: CGRect(
            x: 0, y: contentOffset.y - textContainerInset.top, width: textContainer.size.width,
            height: bounds.height))
        let padding = textContainer.lineFragmentPadding
        let length = textStorage.length
        var dropped = false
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
                hosted[key] = nil
                dropped = true
                continue
            }
            // A line off screen may not be laid out yet, and has no place
            // until it is.
            guard fragment.state == .layoutAvailable else {
                wait(view)
                continue
            }
            let frame = fragment.layoutFragmentFrame
            place(view, at: CGRect(
                x: textContainerInset.left + padding, y: textContainerInset.top + frame.minY + Cards.margin,
                width: textContainer.size.width - padding * 2, height: frame.height - Cards.margin * 2))
        }
        var places: [AtomKey: AtomPlace] = [:]
        for (key, view) in hostedAtoms {
            switch placement(of: key, view: view, in: layout, length: length) {
            case .gone:
                hostedAtoms[key] = nil
                dropped = true
            case .waiting:
                wait(view)
            case .placed(let frame, let place):
                places[key] = place
                self.place(view, at: frame)
            }
        }
        atomPlaces = places
        if dropped {
            removeOrphanedHostedViews()
            atomHeights = atomHeights.filter { hostedSubviews.contains($0.key) }
        }
    }

    private func place(_ view: UIView, at frame: CGRect) {
        if view.superview !== self { addSubview(view) }
        if view.frame != frame { view.frame = frame }
        if view.isHidden { view.isHidden = false }
    }

    /// Keeps a view out of sight until its line is laid out.
    private func wait(_ view: UIView) {
        if view.superview !== self { addSubview(view) }
        if !view.isHidden { view.isHidden = true }
    }

    private enum AtomPlacement {
        /// The item is no longer drawn whole where the key says.
        case gone
        /// Its line isn't laid out yet.
        case waiting
        case placed(CGRect, AtomPlace)
    }

    /// Where an inline item's view goes: over the space its line keeps
    /// for it, centred on the text's middle.
    private func placement(
        of key: AtomKey, view: UIView, in layout: NSTextLayoutManager, length: Int
    ) -> AtomPlacement {
        let last = key.location + key.length - 1
        guard key.length > 0, last < length,
              let mark = textStorage.attribute(.quietmarkGlyph, at: last, effectiveRange: nil) as? GlyphMark, mark.hosted,
              case .formula(let source) = mark.glyph, key.kind == .formula(source: source),
              let location = layout.location(layout.documentRange.location, offsetBy: last),
              let fragment = layout.textLayoutFragment(for: location),
              let paragraph = (fragment.textElement as? NSTextParagraph)
        else { return .gone }
        guard fragment.state == .layoutAvailable else { return .waiting }
        let origin = fragment.layoutFragmentFrame.origin
        func place(_ rect: CGRect) -> CGRect {
            rect.offsetBy(dx: textContainerInset.left + origin.x, dy: textContainerInset.top + origin.y).integral
        }
        // Scrolling lays the views out on every frame, and a line keeps
        // its layout until it changes.
        if let cached = atomPlaces[key], let line = cached.line,
           fragment.textLineFragments.contains(where: { $0 === line })
        {
            return .placed(place(cached.rect), cached)
        }
        let start = layout.offset(from: layout.documentRange.location, to: fragment.rangeInElement.location)
        let index = last - start
        guard let line = fragment.textLineFragments.first(where: { $0.characterRange.contains(index) }),
              paragraph.attributedString.length > index
        else { return .waiting }
        let x = line.glyphStarts([index])[index] ?? 0
        let bounds = line.typographicBounds
        let baseline = bounds.midY + (mark.font.ascender + mark.font.descender) / 2
        let middle = baseline - mark.font.xHeight / 2
        // A view taller than its line is cut to it for now.
        let height = min(atomHeights[ObjectIdentifier(view)] ?? bounds.height, bounds.height)
        let rect = CGRect(x: bounds.minX + x, y: middle - height / 2, width: mark.width, height: height)
        let cached = AtomPlace(line: line, rect: rect)
        return .placed(place(rect), cached)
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
