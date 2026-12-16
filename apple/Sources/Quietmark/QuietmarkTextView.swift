// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
// A separate module in the Swift package; the same module when a pod
// compiles the core and the view together.
#if canImport(QuietmarkCore)
import QuietmarkCore
#endif
import UIKit
import UIKit.UIGestureRecognizerSubclass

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
    /// A directive the app registered came, went, or reads differently:
    /// its label, attributes or body changed. `directives` lists them.
    /// Text typed elsewhere, which only moves them, doesn't call this.
    ///
    /// Experimental: its shape may change in a minor version.
    func quietmarkTextViewDidChangeDirectives(_ textView: QuietmarkTextView)
}

/// An item drawn whole inside a line, such as a `$formula$` or a
/// `:name[label]` directive the app registered.
///
/// Experimental: its shape may change in a minor version.
public struct InlineAtom: Hashable {
    public enum Kind: Hashable {
        case formula(source: String)
        /// Its offsets count from the text's start.
        case directive(Directive)
    }

    public var kind: Kind
    /// Its source in the text, syntax included.
    public var range: NSRange
}

extension InlineAtom.Kind {
    /// The item `glyph` draws, a directive's offsets counted from its own
    /// first character, or nil for a glyph drawn otherwise.
    init?(local glyph: Glyph) {
        switch glyph {
        case .formula(let source): self = .formula(source: source)
        case .directive(let directive): self = .directive(directive.moved(by: -directive.range.location))
        default: return nil
        }
    }

    /// The kind with a directive's offsets moved by `delta`.
    func moved(by delta: Int) -> Self {
        guard case .directive(let directive) = self, delta != 0 else { return self }
        return .directive(directive.moved(by: delta))
    }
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
    func quietmarkTextViewDidChangeDirectives(_ textView: QuietmarkTextView) {}
}

/// A text view that edits Markdown in place. The text is always the
/// Markdown, byte for byte: syntax hides while the caret is away from it
/// and shows as the caret reaches it, and blocks draw as they will read.
///
/// Set `editorDelegate` rather than `delegate`, which the view uses itself.
open class QuietmarkTextView: UITextView {
    public weak var editorDelegate: QuietmarkTextViewDelegate?

    /// The Markdown. Setting it replaces the text, takes the marks and
    /// clears undo.
    public var markdown: String {
        get { pendingText ?? textStorage.string }
        set { setMarkdown(newValue) }
    }

    /// The marks, in text order: runs of text that stand for something of
    /// the app's, such as a mention or a file, and edit and select whole.
    /// Ranges are UTF-16 offsets into the Markdown. A mark's text reads as
    /// plain, so a directive under one isn't one. Setting them doesn't tell
    /// the delegate the text changed, only that the directives did if a
    /// mark covers or uncovers one, and a caret inside one goes to its
    /// nearer edge.
    public var marks: [Mark] {
        get { pendingText == nil ? model.marks : pendingMarks }
        set { setMarks(newValue) }
    }

    /// How each kind of mark draws, by kind. A kind missing here draws as
    /// plain text.
    public var markStyles: [String: QuietmarkMarkStyle] = [:] {
        didSet {
            guard markStyles != oldValue, !model.marks.isEmpty else { return }
            restyle(model.marks.map(\.range.nsRange), selection: currentSelection)
        }
    }

    public var options: Options {
        get { model.options }
        set {
            model.setOptions(newValue)
            forgetSpoken()
            readDirectives()
            restyleAll()
            reportDirectives()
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
        didSet { reloadImages() }
    }

    /// Tries every picture again, one that failed or was refused included,
    /// as when the files the delegate allows changed.
    public func reloadImages() {
        imageLoader.forgetFailures()
        restyleCards { block in
            if case .image = block.kind { return true }
            return false
        }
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
    /// The marks of the text being read, set since if the app set them.
    private var pendingMarks: [Mark] = []
    private var generation = 0
    private var lastWidth: CGFloat = 0
    private var hosted: [HostKey: UIView] = [:]
    /// Text styled for what it was before an edit, still to restyle: in
    /// order, apart, and moved along by edits as the text is.
    private(set) var stale: [NSRange] = []
    private var restyleScheduled = false
    private var hostedAtoms: [AtomKey: UIView] = [:]
    /// The hosted views in the view tree, by identity.
    private var hostedSubviews: Set<ObjectIdentifier> = []
    /// Each inline item view's height when it was last measured.
    private var atomHeights: [ObjectIdentifier: CGFloat] = [:]
    /// Where each inline item's view sits in its laid-out line, which
    /// holds while that line's layout does.
    private var atomPlaces: [AtomKey: AtomPlace] = [:]
    private let directiveIndex = DirectiveIndex()
    private var drawsDirectives = false
    private var directivesChanged = false
    /// An edit left pieces of a mark in the text that the model took, so
    /// the directives wait to be read again once they're gone.
    private var directivesStale = false

    // What the delegate hears: one change, then at most one selection
    // change, for each edit.

    /// The selection the delegate last heard of.
    private var reportedSelection = NSRange(location: 0, length: 0)
    /// The text changed and the delegate hasn't heard yet, so a selection
    /// change waits to follow it.
    private var changePending = false
    /// While the view moves the selection itself, for a reason the app
    /// already knows of.
    private var quiet = false

    // Keeping the selection out of marks.

    /// The selection before its latest change, which tells an arrow key's
    /// step into a mark from a tap inside it.
    private var lastSelection = NSRange(location: 0, length: 0)
    /// While the view moves a selection end out of a mark.
    private var settling = false
    private lazy var touchWatcher = TouchWatcher()

    // Marks in undo. The text view's own undo restores the text; the marks
    // an edit took or added ride in the same step.

    /// The marks and selection before the edit under way.
    private var editStart: MarksState?
    /// The mark the text going in becomes.
    private var insertingMark: (id: String, kind: String)?
    /// Pieces of marks an edit left behind, which the model already took,
    /// to take from the text too once the edit is done.
    private var remnants: [NSRange] = []
    private var repairing = false
    private var undoing = false
    /// What the undo step under way puts back.
    private var restoring: MarksState?
    private var changedWhileUndoing = false
    /// An undo step that has ended, whose events and selection wait until
    /// the text view has placed its own selection.
    private var undoEnd: (selection: NSRange?, changed: Bool)?

    // What assistive technologies read, kept until the text or the
    // selection changes.

    var spokenCache: (selection: NSRange?, text: SpokenText)?
    /// The item a rotor last moved to.
    var rotorPlace: NSRange?

    private struct MarksState {
        var marks: [Mark]
        var selection: NSRange
    }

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

    /// An inline item's view, by where the item is and what it is. A
    /// directive's offsets count from its first character, so the key
    /// still matches once text typed before it moves it.
    private struct AtomKey: Hashable {
        var location: Int
        var length: Int
        var kind: InlineAtom.Kind

        init(_ atom: InlineAtom) {
            location = atom.range.location
            length = atom.range.length
            kind = atom.kind.moved(by: -atom.range.location)
        }

        var atom: InlineAtom {
            InlineAtom(kind: kind.moved(by: location), range: NSRange(location: location, length: length))
        }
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
        addGestureRecognizer(touchWatcher)
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(undoWillChange(_:)), name: .NSUndoManagerWillUndoChange, object: nil)
        center.addObserver(self, selector: #selector(undoWillChange(_:)), name: .NSUndoManagerWillRedoChange, object: nil)
        center.addObserver(self, selector: #selector(undoDidChange(_:)), name: .NSUndoManagerDidUndoChange, object: nil)
        center.addObserver(self, selector: #selector(undoDidChange(_:)), name: .NSUndoManagerDidRedoChange, object: nil)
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

    /// Replaces the text and its marks, telling the delegate nothing. A
    /// long text is read off the main thread, and the view shows it once
    /// it's ready; `markdown` and `marks` return it meanwhile.
    public func setMarkdown(_ text: String, marks: [Mark] = []) {
        generation += 1
        let length = (text as NSString).length
        guard length >= Self.backgroundReadThreshold else {
            pendingText = nil
            pendingMarks = []
            install(EditorModel(text: text, options: model.options, marks: marks), text: text)
            return
        }
        pendingText = text
        pendingMarks = marks
        let options = model.options
        let current = generation
        DispatchQueue.global(qos: .userInitiated).async {
            let model = EditorModel(text: text, options: options, marks: marks)
            for index in model.blocks.indices { _ = model.look(ofBlock: index) }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.generation == current else { return }
                // The app may have set the marks again while the text was
                // read.
                let newer = self.pendingMarks
                self.pendingText = nil
                self.pendingMarks = []
                if newer != marks { model.setMarks(newer) }
                self.install(model, text: text)
            }
        }
    }

    private func install(_ model: EditorModel, text: String) {
        self.model = model
        forgetSpoken()
        stale.removeAll()
        installing = true
        let caret = min(selectedRange.location, (text as NSString).length)
        textStorage.beginEditing()
        textStorage.replaceCharacters(in: NSRange(location: 0, length: textStorage.length), with: text)
        textStorage.endEditing()
        selectedRange = model.snap(NSRange(location: caret, length: 0))
        installing = false
        reportedSelection = selectedRange
        lastSelection = selectedRange
        changePending = false
        editStart = nil
        remnants.removeAll()
        undoManager?.removeAllActions()
        removeHostedViews()
        readDirectives()
        restyleAll()
        updatePlaceholder()
        reportDirectives()
    }

    /// Sets the marks, telling the delegate only of the directives they
    /// cover or uncover, and moves a selection end inside one to its
    /// nearer edge.
    private func setMarks(_ marks: [Mark]) {
        if pendingText != nil {
            pendingMarks = marks
            return
        }
        if marks.isEmpty, model.marks.isEmpty { return }
        forgetSpoken()
        restyle(model.setMarks(marks), selection: currentSelection, soon: true)
        followDirectives(textStorage.mutableString)
        reportDirectives()
        guard !composing, markedTextRange == nil else { return }
        let snapped = model.snap(selectedRange)
        if snapped != selectedRange {
            quiet = true
            selectedRange = snapped
            quiet = false
        }
        reportedSelection = selectedRange
    }

    /// Puts a mark's text in place of the selection, widened over any mark
    /// it reaches into, as one undo step, and the caret after it. The
    /// delegate hears of the change, then of the selection.
    public func insertMark(id: String, kind: String, text: String) {
        guard !text.isEmpty, pendingText == nil else { return }
        if markedTextRange != nil { unmarkText() }
        let range = model.widen(selectedRange)
        guard let textRange = textRange(for: range) else { return }
        applying = true
        let undo = undoManager
        undo?.beginUndoGrouping()
        insertingMark = (id, kind)
        super.replace(textRange, withText: text)
        insertingMark = nil
        selectedRange = NSRange(location: range.location + (text as NSString).length, length: 0)
        closeEdit(insertedMark: true)
        undo?.endUndoGrouping()
        applying = false
        flush()
        selectionMoved()
        emitChange()
    }

    /// Inserts Markdown at the selection, as typing it would, so it undoes.
    public func insertMarkdown(_ text: String) {
        let range = selectedTextRange ?? textRange(from: endOfDocument, to: endOfDocument)
        guard let range else { return }
        replace(range, withText: text)
    }

    // MARK: Directives

    /// The directives the app registered in `options` that the text
    /// holds, in text order. Each keeps its id while its first character
    /// stays, and its offsets count from that character.
    ///
    /// Experimental: its shape may change in a minor version.
    public var directives: [DirectiveIndex.Entry] { directiveIndex.entries }

    /// The directive in `form` whose first character is at `location`, as
    /// a block or an inline item the delegate draws starts.
    ///
    /// Experimental: its shape may change in a minor version.
    public func directive(at location: Int, form: Form) -> DirectiveIndex.Entry? {
        directiveIndex.entry(at: location, form: form)
    }

    /// Puts the caret where the directive `id` says its source is edited
    /// from, which shows its source, as a tap that lets through does.
    /// Returns false if no directive has that id or the text can't change.
    ///
    /// Experimental: its shape may change in a minor version.
    @discardableResult
    public func editDirectiveSource(id: Int) -> Bool {
        guard isEditable, let entry = directiveIndex.entries.first(where: { $0.id == id }) else { return false }
        if !isFirstResponder { becomeFirstResponder() }
        selectedRange = NSRange(location: min(entry.location + Int(entry.directive.caret), textStorage.length), length: 0)
        return true
    }

    /// Reads the directives of the whole text again.
    private func readDirectives() {
        let options = model.options
        drawsDirectives = !options.directives.isEmpty || options.blocks.contains {
            if case .directive = $0 { return true }
            return false
        }
        directivesStale = false
        let changed = drawsDirectives ? directiveIndex.read(model, text: textStorage.mutableString) : directiveIndex.clear()
        if changed { directivesChanged = true }
    }

    /// Follows the model's last change in the directives, whose sources
    /// come from `text`. While the text still holds pieces of a mark the
    /// model took, the two disagree, and the directives wait.
    private func followDirectives(_ text: NSString) {
        guard drawsDirectives else { return }
        guard remnants.isEmpty else {
            directivesStale = true
            return
        }
        if directiveIndex.follow(model, text: text) { directivesChanged = true }
    }

    private func reportDirectives() {
        guard directivesChanged else { return }
        directivesChanged = false
        editorDelegate?.quietmarkTextViewDidChangeDirectives(self)
    }

    // MARK: Syncing and restyling

    /// Mirrors a change to the characters in the model and restyles what
    /// it names. It runs inside the storage's edit, where attributes may
    /// still change and the change lays out once.
    fileprivate func storageWillProcess(_ storage: NSTextStorage, edited: NSRange, delta: Int) {
        guard !installing else { return }
        forgetSpoken()
        let old = NSRange(location: edited.location, length: edited.length - delta)
        let inserted = (storage.string as NSString).substring(with: edited)
        if !undoing, !repairing {
            changePending = true
            if editStart == nil { editStart = MarksState(marks: model.marks, selection: selectedRange) }
        }
        var dirty: [NSRange] = []
        if repairing {
            // The model took these characters with the mark they were in.
            dirty = [NSRange(location: edited.location, length: 0)]
        } else if let mark = insertingMark {
            dirty = model.insertMark(old, id: mark.id, kind: mark.kind, text: inserted)
        } else {
            // An edit that reaches into a mark takes all of it. The model
            // widens it itself; what's left of the mark in the text goes
            // once the edit is done.
            let wide = model.widen(old)
            if wide != old, !undoing {
                let after = NSRange(location: edited.end, length: wide.end - old.end)
                let before = NSRange(location: wide.location, length: old.location - wide.location)
                remnants += [after, before].filter { $0.length > 0 }
            }
            dirty = model.replace(old, with: inserted)
        }
        if !repairing { followDirectives(storage.mutableString) }
        moveHostedViews(after: old, by: delta)
        moveStale(replacing: old, with: edited.length)
        if applying || composing || markedTextRange != nil || repairing || !remnants.isEmpty {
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

    /// The selection whose syntax shows, which marked text holds still.
    var shownSelection: NSRange? { composing ? styledSelection : currentSelection }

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
        for range in Self.paragraphs(ranges, in: text, neighbors: wholeLines) {
            Styler(
                context: styleContext, model: model, text: text, target: storage, width: width,
                card: { [unowned self] in self.cardMark(for: $0, width: width) },
                atom: { [unowned self] in self.hostedAtomSize(for: $0, width: width) },
                markStyles: markStyles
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
        let whole = Self.paragraphs(ranges, in: text, neighbors: false)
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
        // The piece may move or bring back an app's view, or change the
        // lines before others.
        if !hosted.isEmpty || !hostedAtoms.isEmpty { setNeedsLayout() }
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
        let whole = Self.paragraphs([piece], in: text, neighbors: false)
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

    /// The ranges grown to whole lines and merged, and with `neighbors`
    /// one line more on each side, whose look can follow from a line that
    /// folds or unfolds.
    static func paragraphs(_ ranges: [NSRange], in text: NSString, neighbors: Bool) -> [NSRange] {
        let length = text.length
        var grown = ranges.map { range -> NSRange in
            var whole = text.paragraphRange(for: range.clamped(to: length))
            if neighbors {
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

    open override func replace(_ range: UITextRange, withText text: String) {
        // An edit that reaches into a mark takes all of it.
        guard !model.marks.isEmpty, !undoing, markedTextRange == nil else {
            super.replace(range, withText: text)
            return
        }
        let start = offset(from: beginningOfDocument, to: range.start)
        let end = offset(from: beginningOfDocument, to: range.end)
        let asked = NSRange(location: start, length: end - start)
        let wide = model.widen(asked)
        guard wide != asked, let widened = textRange(for: wide) else {
            super.replace(range, withText: text)
            return
        }
        super.replace(widened, withText: text)
    }

    /// The text range for a range of UTF-16 units.
    func textRange(for range: NSRange) -> UITextRange? {
        guard let start = position(from: beginningOfDocument, offset: range.location),
              let end = position(from: start, offset: range.length)
        else { return nil }
        return textRange(from: start, to: end)
    }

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
        // Composition starts at the selection, which is never inside a
        // mark: the one before it, if any, is whole.
        if markedTextRange == nil, !model.marks.isEmpty {
            let wide = model.widen(self.selectedRange)
            if wide != self.selectedRange { self.selectedRange = wide }
        }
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

    @objc func tabKey() {
        guard markedTextRange == nil else { return }
        if let edit = model.document.key(selection: TextRange(selectedRange), key: .tab) {
            apply(edit)
        } else if let range = selectedTextRange {
            replace(range, withText: "\t")
        }
    }

    @objc func shiftTabKey() {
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
            guard let textRange = textRange(for: change.range.nsRange) else { continue }
            replace(textRange, withText: change.insert)
        }
        let after = keepingSelection ? before.clamped(to: textStorage.length) : edit.selectedRange
        selectedRange = model.snap(after.clamped(to: textStorage.length))
        closeEdit()
        undo?.endUndoGrouping()
        applying = false
        flush()
        selectionMoved()
        // A key the core takes may change nothing, as Tab on a list's first
        // item does.
        if changePending { emitChange() } else { reportSelection() }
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
        case .task(let at): tick(at: at)
        case .block(let block): press(block)
        case .link(let link): press(link)
        }
    }

    /// Ticks or clears the task on the line holding `at`.
    @discardableResult
    func tick(at: Int) -> Bool {
        guard let edit = model.document.toggleTask(at: UInt32(at)) else { return false }
        apply(edit, keepingSelection: true)
        return true
    }

    /// Does what a tap on a block drawn whole does.
    func press(_ block: DrawnBlock) {
        guard editorDelegate?.quietmarkTextView(self, didPressBlock: block) ?? true, isEditable else { return }
        if !isFirstResponder { becomeFirstResponder() }
        selectedRange = NSRange(location: Int(block.caret), length: 0)
    }

    /// Opens a link, as a tap on it does. Returns false for a reference
    /// with no definition.
    @discardableResult
    func press(_ link: LinkTarget) -> Bool {
        guard let url = model.url(for: link) else { return false }
        if let editorDelegate {
            editorDelegate.quietmarkTextView(self, didPressLink: url)
        } else if let address = URL(string: url),
                  ["http", "https", "mailto"].contains(address.scheme?.lowercased() ?? "")
        {
            UIApplication.shared.open(address)
        }
        return true
    }

    // MARK: Accessibility

    private func forgetSpoken() {
        spokenCache = nil
        rotorPlace = nil
    }

    /// The text as it's drawn, with a word for each task box and card. An
    /// empty editor says its placeholder.
    open override var accessibilityValue: String? {
        get { textStorage.length == 0 ? placeholder ?? "" : spoken.string }
        set {}
    }

    /// The same with its headings marked.
    open override var accessibilityAttributedValue: NSAttributedString? {
        get {
            guard textStorage.length > 0 else { return NSAttributedString(string: placeholder ?? "") }
            let spoken = spoken
            let text = NSMutableAttributedString(string: spoken.string)
            for item in spoken.items {
                guard case .heading(let level) = item.kind else { continue }
                text.addAttribute(.accessibilityTextHeadingLevel, value: level, range: item.range)
            }
            return text
        }
        set {}
    }

    open override var accessibilityCustomActions: [UIAccessibilityCustomAction]? {
        get { placeActions + (super.accessibilityCustomActions ?? []) }
        set { super.accessibilityCustomActions = newValue }
    }

    /// A double tap on a link a rotor moved to opens it in a read-only
    /// editor. In one that edits it starts editing, as anywhere else, and
    /// the link has an action.
    open override func accessibilityActivate() -> Bool {
        if !isEditable, let place = rotorPlace,
           let link = spoken.items.first(where: { $0.range == place }), case .link(let target) = link.kind
        {
            return press(target)
        }
        return super.accessibilityActivate()
    }

    open override var accessibilityCustomRotors: [UIAccessibilityCustomRotor]? {
        get { placeRotors + (super.accessibilityCustomRotors ?? []) }
        set { super.accessibilityCustomRotors = newValue }
    }

    // MARK: Cards

    private func cardMark(for block: DrawnBlock, width: CGFloat) -> CardMark {
        if let view = hostedView(for: block) {
            let size = view.systemLayoutSizeFitting(
                CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
                withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel)
            // A view not yet sized keeps a line's room, so the text below
            // moves less when it shows.
            let fitting = size.height > 0 ? size.height : styleContext.lineHeight
            let height = Cards.height(for: block, width: width, context: styleContext, image: nil, hostedHeight: fitting)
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
        let key = AtomKey(atom)
        var view = hostedAtoms[key]
        if view == nil, let new = editorDelegate?.quietmarkTextView(self, viewFor: atom) {
            hostedAtoms[key] = new
            host(new)
            view = new
        }
        guard let view else { return nil }
        let size = view.systemLayoutSizeFitting(UIView.layoutFittingCompressedSize)
        atomHeights[ObjectIdentifier(view)] = size.height
        // A view not yet sized has no width, and the line keeps the item's
        // own room for it meanwhile.
        return CGSize(width: min(size.width, max(width, 1)), height: size.height)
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
            let atom = key.atom
            guard atom.range.end <= textStorage.length, matching(.atom(atom)) else { continue }
            ranges.append(atom.range)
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
    /// and a long formula's pill or an app's inline view is cut to the
    /// width.
    private func restyleWidthBound() {
        var ranges: [NSRange] = []
        let whole = NSRange(location: 0, length: textStorage.length)
        textStorage.enumerateAttribute(.quietmarkLine, in: whole) { value, run, _ in
            if let card = (value as? LineMark)?.card { ranges.append(Self.range(of: card, lineAt: run.location)) }
        }
        textStorage.enumerateAttribute(.quietmarkGlyph, in: whole) { value, range, _ in
            guard let mark = value as? GlyphMark else { return }
            if mark.hosted {
                ranges.append(range)
            } else if case .formula = mark.glyph {
                ranges.append(range)
            }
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
            // Text still styled as it was before an edit may not be a card
            // any more, or may not be one there. Its view waits for the
            // piece that restyles it.
            if isStale(key.location) {
                wait(view)
                continue
            }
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
            let range = NSRange(location: key.location, length: key.length)
            if stale.contains(where: { NSIntersectionRange($0, range).length > 0 }) {
                wait(view)
                continue
            }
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
    /// for it, centered on the text's middle.
    private func placement(
        of key: AtomKey, view: UIView, in layout: NSTextLayoutManager, length: Int
    ) -> AtomPlacement {
        let last = key.location + key.length - 1
        guard key.length > 0, last < length,
              let mark = textStorage.attribute(.quietmarkGlyph, at: last, effectiveRange: nil) as? GlyphMark, mark.hosted,
              InlineAtom.Kind(local: mark.glyph) == key.kind,
              let location = layout.location(layout.documentRange.location, offsetBy: last),
              let fragment = layout.textLayoutFragment(for: location),
              let paragraph = (fragment.textElement as? NSTextParagraph)
        else { return .gone }
        guard fragment.state == .layoutAvailable else { return .waiting }
        let origin = fragment.layoutFragmentFrame.origin
        // On whole points, at the size the view asked for.
        func place(_ rect: CGRect) -> CGRect {
            let moved = rect.offsetBy(dx: textContainerInset.left + origin.x, dy: textContainerInset.top + origin.y)
            return CGRect(x: moved.minX.rounded(), y: moved.minY.rounded(), width: ceil(moved.width), height: ceil(moved.height))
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
        let middle = mark.baseline(on: line) - mark.font.xHeight / 2
        // A line that may grow fits its views whole. One that may not keeps
        // its height, and a view taller than it is cut to it.
        let natural = atomHeights[ObjectIdentifier(view)] ?? bounds.height
        let height = mark.rise == nil ? min(natural, bounds.height) : natural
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
        guard !applying, !installing, !repairing else { return }
        if undoing {
            changedWhileUndoing = true
            return
        }
        if composing, markedTextRange == nil { endComposing() }
        repairMarks()
        closeEdit()
        emitChange()
    }

    fileprivate func didChangeSelection() {
        rotorPlace = nil
        // Settling sets the selection again; the call that settled carries on.
        guard !settling else { return }
        settle()
        selectionMoved()
        if !quiet, !applying, !installing, !repairing, !undoing, undoEnd == nil, !changePending {
            reportSelection()
        }
        lastSelection = selectedRange
    }

    /// Tells the delegate the directives changed, if they did, then that
    /// the text changed, then the selection if it moved.
    private func emitChange() {
        changePending = false
        updatePlaceholder()
        reportDirectives()
        editorDelegate?.quietmarkTextViewDidChange(self)
        reportSelection()
    }

    private func reportSelection() {
        guard selectedRange != reportedSelection else { return }
        reportedSelection = selectedRange
        editorDelegate?.quietmarkTextViewDidChangeSelection(self)
    }

    // MARK: Marks

    /// Takes from the text what's left of the marks an edit reached into,
    /// in the same undo step, so it holds what the model does. The
    /// selection stays where the edit left it, less what goes.
    private func repairMarks() {
        guard !remnants.isEmpty else { return }
        let cuts = remnants.sorted { $0.location > $1.location }
        remnants.removeAll()
        repairing = true
        var selection = selectedRange
        for cut in cuts {
            guard let range = textRange(for: cut) else { continue }
            super.replace(range, withText: "")
            func moved(_ at: Int) -> Int {
                at >= cut.end ? at - cut.length : min(at, cut.location)
            }
            let start = moved(selection.location)
            selection = NSRange(location: start, length: moved(selection.end) - start)
        }
        if selectedRange != selection { selectedRange = selection.clamped(to: textStorage.length) }
        repairing = false
        if directivesStale { readDirectives() }
        flush()
        selectionMoved()
    }

    /// Ends the edit under way. If it took a mark or added one, rather than
    /// only moving them, its undo step puts the marks back as they were,
    /// with the selection, and its redo step as they are now.
    private func closeEdit(insertedMark: Bool = false) {
        guard let start = editStart else { return }
        editStart = nil
        let now = model.marks
        let moved = start.marks.count == now.count
            && zip(start.marks, now).allSatisfy { $0.id == $1.id && $0.kind == $1.kind }
        guard insertedMark || !moved else { return }
        registerMarks(undo: start, redo: MarksState(marks: now, selection: selectedRange))
    }

    private func registerMarks(undo: MarksState, redo: MarksState) {
        guard let manager = undoManager, manager.groupsByEvent || manager.groupingLevel > 0 else { return }
        manager.registerUndo(withTarget: self) { view in
            view.restoring = undo
            view.registerMarks(undo: redo, redo: undo)
        }
    }

    @objc private func undoWillChange(_ note: Notification) {
        guard let manager = undoManager, note.object as AnyObject === manager else { return }
        finishUndo()
        undoing = true
        restoring = nil
        changedWhileUndoing = false
    }

    /// The text view has put the text back. The marks go back now; the
    /// selection and the delegate wait for the text view to place its own
    /// selection, which it does once the undo step returns.
    @objc private func undoDidChange(_ note: Notification) {
        guard undoing, let manager = undoManager, note.object as AnyObject === manager else { return }
        undoing = false
        let restored = restoring
        restoring = nil
        if let restored {
            forgetSpoken()
            restyle(model.setMarks(restored.marks), selection: currentSelection, soon: true)
            followDirectives(textStorage.mutableString)
        }
        undoEnd = (restored?.selection, changedWhileUndoing || restored != nil)
        changedWhileUndoing = false
        DispatchQueue.main.async { [weak self] in self?.finishUndo() }
    }

    private func finishUndo() {
        guard let end = undoEnd else { return }
        if let selection = end.selection?.clamped(to: textStorage.length), selection != selectedRange {
            selectedRange = selection
        }
        undoEnd = nil
        settle()
        if end.changed {
            emitChange()
        } else {
            changePending = false
            reportSelection()
        }
    }

    /// Moves a selection end that lies inside a mark to one of its edges:
    /// an arrow key's step in from one edge goes on to the other, and a
    /// touch, or anything else, goes to the nearer.
    private func settle() {
        guard !applying, !installing, !repairing, !undoing, undoEnd == nil, !composing, markedTextRange == nil,
              remnants.isEmpty, !model.marks.isEmpty
        else { return }
        let selection = selectedRange
        let settled = Self.settle(selection, from: lastSelection, byTouch: touchWatcher.recent, model: model)
        guard settled != selection else { return }
        settling = true
        selectedRange = settled
        settling = false
    }

    static func settle(_ selection: NSRange, from last: NSRange, byTouch: Bool, model: EditorModel) -> NSRange {
        func end(_ at: Int, was: Int) -> Int {
            let mark = model.widen(NSRange(location: at, length: 0))
            guard mark.length > 0 else { return at }
            if !byTouch {
                if was == mark.location { return mark.end }
                if was == mark.end { return mark.location }
            }
            return model.snap(NSRange(location: at, length: 0)).location
        }
        let start = end(selection.location, was: last.location)
        guard selection.length > 0 else { return NSRange(location: start, length: 0) }
        let stop = end(selection.end, was: last.end)
        return NSRange(location: min(start, stop), length: abs(stop - start))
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
/// Notes touches on the view without taking part in them, so the view can
/// tell a selection a touch placed from one a key moved.
private final class TouchWatcher: UIGestureRecognizer {
    private var down = 0
    private var lifted: TimeInterval = -.infinity

    /// A touch is down, or lifted a moment ago, as a second tap's is
    /// before the selection it makes.
    var recent: Bool {
        down > 0 || ProcessInfo.processInfo.systemUptime - lifted < 0.5
    }

    init() {
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        down += touches.count
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        lift(touches)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        lift(touches)
    }

    private func lift(_ touches: Set<UITouch>) {
        down = max(down - touches.count, 0)
        lifted = ProcessInfo.processInfo.systemUptime
        if down == 0 { state = .failed }
    }

    override func reset() {
        down = 0
    }

    override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }
}
#endif
