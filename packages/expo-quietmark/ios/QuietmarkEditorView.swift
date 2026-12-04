// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import ExpoModulesCore
import UIKit

/// The editor as a React Native view: a `QuietmarkTextView` that fills it,
/// with the text view's callbacks sent on as events.
final class QuietmarkEditorView: ExpoView, QuietmarkTextViewDelegate {
    let editor = QuietmarkTextView()

    // Expo finds these by their names, so they're declared on this class
    // itself.
    let onNativeChange = EventDispatcher()
    let onNativeSelection = EventDispatcher()
    let onNativeBlockPress = EventDispatcher()
    let onNativeLinkPress = EventDispatcher()
    let onNativeFocus = EventDispatcher()
    let onNativeBlur = EventDispatcher()
    let onNativeContentSize = EventDispatcher()
    let onNativeSlots = EventDispatcher()

    /// Props from the latest batch that apply together.
    struct PendingProps {
        var defaultValue: String?
        var value: ValueRecord?
        var valueChanged = false
        var options: OptionsRecord?
        var optionsChanged = false
        var theme: ThemeRecord?
        var themeChanged = false
        var slotsChanged = false
    }

    var props = PendingProps()
    var autoFocus = false
    var openLinks = true
    var editBlockOnPress = true

    /// How many changes the view has sent. A `value` carries the count the
    /// app had seen, and one older than the latest change is dropped: the
    /// app hasn't seen the typing yet, and setting it would undo it.
    private var eventCount = 0
    private var startedText = false
    private var focusedOnce = false
    private var sentSelection: NSRange?
    private var sentContentSize: CGSize = .zero
    private var sizesToContent = false
    private var fittedHeight: CGFloat = 0
    private var allowedImageDirectories: [String] = []
    private var contentSizeObservation: NSKeyValueObservation?

    // Experimental slots: the app's React views laid in the text.
    /// The directives whose blocks the app draws with a slot.
    private var slotNames: Set<String> = []
    /// Whether the app draws each `$formula$` with a slot.
    private var inlineSlots = false
    private var identity = SlotIdentity()
    private var hosts: [String: SlotHost] = [:]
    private var sentSlotWidth: CGFloat = -1
    private var offsetObservation: NSKeyValueObservation?
    let frames = FrameMonitor()

    required init(appContext: AppContext? = nil) {
        super.init(appContext: appContext)
        clipsToBounds = true
        editor.editorDelegate = self
        editor.backgroundColor = .clear
        // Text starts at the content inset's edge, as a React Native text
        // does, so it lines up with a title above the editor whether the
        // caret is in it or not. UITextView keeps 5 points more by default.
        editor.textContainer.lineFragmentPadding = 0
        addSubview(editor)
        contentSizeObservation = editor.observe(\.contentSize, options: [.new]) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.contentSizeChanged() }
        }
        // Scrolling moves the slots on screen without moving them in the
        // text, so React Native hears where they are now.
        offsetObservation = editor.observe(\.contentOffset, options: [.new]) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.publishOrigins() }
        }
        editor.panGestureRecognizer.addTarget(self, action: #selector(editorPanned(_:)))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        editor.frame = bounds
        fitToText()
        sendSlotsIfChanged()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, autoFocus, !focusedOnce else { return }
        focusedOnce = true
        // Becoming first responder works once the view is on screen and
        // has its size.
        DispatchQueue.main.async { [weak self] in
            guard let self, self.window != nil else { return }
            self.editor.becomeFirstResponder()
        }
    }

    // MARK: Props

    /// Applies what the batch changed: options and theme first, since both
    /// restyle the text, then the text, which styles once with both.
    func applyProps() {
        let props = self.props
        self.props = PendingProps()
        if props.optionsChanged {
            let options = Self.options(props.options)
            if options != editor.options { editor.options = options }
        }
        if props.themeChanged {
            editor.theme = Self.theme(props.theme)
        }
        var installed = false
        if props.valueChanged, let value = props.value {
            startedText = true
            if value.eventCount >= eventCount, value.text != editor.markdown {
                editor.setMarkdown(value.text)
                installed = true
                sendSelectionIfMoved()
            }
        } else if !startedText {
            startedText = true
            if let text = props.defaultValue, !text.isEmpty {
                editor.setMarkdown(text)
                installed = true
            }
        }
        // New text asks for every view anyway.
        if props.slotsChanged, !installed { editor.reloadAllHostedViews() }
        fitToText()
        sendSlotsIfChanged()
    }

    static func options(_ record: OptionsRecord?) -> Options {
        guard let record else { return noteOptions() }
        var options = record.preset == "message" ? messageOptions() : noteOptions()
        if let on = record.foldLines { options.foldLines = on }
        if let on = record.bullets { options.bullets = on }
        if let on = record.tasks { options.tasks = on }
        if let on = record.math { options.math = on }
        if let on = record.images { options.images = on }
        if let on = record.html { options.html = on }
        if let blocks = record.blocks {
            options.blocks = blocks.compactMap { rule in
                if let info = rule.fence { return .fence(info: info) }
                if let name = rule.directive { return .directive(name: name) }
                return nil
            }
        }
        return options
    }

    static func theme(_ record: ThemeRecord?) -> QuietmarkTheme {
        var theme = QuietmarkTheme()
        guard let record else { return theme }
        if let size = record.baseFontSize, size > 0 { theme.baseFontSize = CGFloat(size) }
        if let multiple = record.lineHeightMultiple, multiple > 0 { theme.lineHeightMultiple = CGFloat(multiple) }
        let colors: [(WritableKeyPath<QuietmarkTheme, UIColor>, UIColor?)] = [
            (\.text, record.text), (\.syntax, record.syntax), (\.secondaryText, record.secondaryText),
            (\.placeholder, record.placeholder), (\.link, record.link), (\.accent, record.accent),
            (\.codeBackground, record.codeBackground), (\.inlineCodeBackground, record.inlineCodeBackground),
            (\.quoteBar, record.quoteBar), (\.rule, record.rule), (\.tableGrid, record.tableGrid),
            (\.tableHeaderBackground, record.tableHeaderBackground), (\.cardBackground, record.cardBackground),
            (\.cardBorder, record.cardBorder), (\.highlight, record.highlight),
        ]
        for (path, color) in colors {
            if let color { theme[keyPath: path] = color }
        }
        for (kind, color) in record.calloutTints ?? [:] {
            theme.calloutTints[kind.lowercased()] = color
        }
        return theme
    }

    func setScrollEnabled(_ enabled: Bool) {
        editor.isScrollEnabled = enabled
        // A view that doesn't scroll grows with its text instead.
        sizesToContent = !enabled
        fittedHeight = 0
        fitToText()
    }

    func setContentInset(_ inset: InsetRecord?) {
        let inset = inset.map {
            UIEdgeInsets(top: $0.top, left: $0.left, bottom: $0.bottom, right: $0.right)
        }
        // UITextView's own inset when none is given.
        editor.textContainerInset = inset ?? UIEdgeInsets(top: 8, left: 0, bottom: 8, right: 0)
        fitToText()
    }

    func setAllowedImageDirectories(_ paths: [String]) {
        allowedImageDirectories = paths.compactMap { path in
            let url = path.hasPrefix("file:") ? URL(string: path) : URL(fileURLWithPath: path)
            guard let url, url.isFileURL else { return nil }
            let resolved = url.standardizedFileURL.resolvingSymlinksInPath().path
            return resolved.hasSuffix("/") ? resolved : resolved + "/"
        }
    }

    // MARK: Methods

    func focus() {
        editor.becomeFirstResponder()
    }

    func blur() {
        editor.resignFirstResponder()
    }

    /// Replaces the text, as the app asked, and tells it the text changed.
    func setText(_ text: String) {
        startedText = true
        editor.setMarkdown(text)
        sendChange()
        sendSelectionIfMoved()
        fitToText()
        sendSlotsIfChanged()
    }

    /// Inserts at the selection as typing would, so it undoes.
    func insertText(_ text: String) {
        let before = eventCount
        editor.insertMarkdown(text)
        // The text view may already have reported the change.
        if eventCount == before { sendChange() }
        sendSelectionIfMoved()
        fitToText()
        sendSlotsIfChanged()
    }

    func setSelection(start: Int, end: Int) {
        let length = (editor.markdown as NSString).length
        let from = min(max(min(start, end), 0), length)
        let to = min(max(max(start, end), 0), length)
        editor.selectedRange = NSRange(location: from, length: to - from)
        sendSelectionIfMoved()
    }

    // MARK: Events

    private func sendChange() {
        eventCount += 1
        onNativeChange(["text": editor.markdown, "eventCount": eventCount])
    }

    private func sendSelectionIfMoved() {
        let range = editor.selectedRange
        guard range != sentSelection else { return }
        sentSelection = range
        onNativeSelection(["start": range.location, "end": range.location + range.length])
    }

    private func contentSizeChanged() {
        let size = editor.contentSize
        guard size != sentContentSize else { return }
        sentContentSize = size
        onNativeContentSize(["width": size.width, "height": size.height])
        fitToText()
    }

    /// Without scrolling the view is as tall as its text, and the width
    /// stays the layout's. It measures the text: a text view that doesn't
    /// scroll keeps its content size to its frame, so that never grows.
    private func fitToText() {
        guard sizesToContent, bounds.width > 0 else { return }
        let fits = editor.sizeThatFits(CGSize(width: bounds.width, height: .greatestFiniteMagnitude))
        let height = ceil(fits.height)
        guard abs(height - fittedHeight) >= 0.5 else { return }
        fittedHeight = height
        setViewSize(CGSize(width: -1, height: height))
    }

    func quietmarkTextViewDidChange(_ textView: QuietmarkTextView) {
        sendChange()
        sendSelectionIfMoved()
        fitToText()
        sendSlotsIfChanged()
    }

    func quietmarkTextViewDidChangeSelection(_ textView: QuietmarkTextView) {
        sendSelectionIfMoved()
        // Syntax that shows or hides with the caret can change the height.
        fitToText()
    }

    func quietmarkTextViewDidBeginEditing(_ textView: QuietmarkTextView) {
        onNativeFocus()
    }

    func quietmarkTextViewDidEndEditing(_ textView: QuietmarkTextView) {
        onNativeBlur()
    }

    func quietmarkTextView(_ textView: QuietmarkTextView, didPressLink url: String) {
        onNativeLinkPress(["url": url])
        guard openLinks, let address = URL(string: url),
            ["http", "https", "mailto"].contains(address.scheme?.lowercased() ?? "")
        else { return }
        UIApplication.shared.open(address)
    }

    func quietmarkTextView(_ textView: QuietmarkTextView, didPressBlock block: DrawnBlock) -> Bool {
        onNativeBlockPress(Self.payload(block))
        return editBlockOnPress
    }

    func quietmarkTextView(_ textView: QuietmarkTextView, allowsFileURL url: URL) -> Bool {
        let path = url.standardizedFileURL.resolvingSymlinksInPath().path
        return allowedImageDirectories.contains { path.hasPrefix($0) }
    }

    /// A pressed block as the app reads it, with offsets in UTF-16 units
    /// as JavaScript counts them.
    static func payload(_ block: DrawnBlock) -> [String: Any] {
        var payload: [String: Any] = [
            "source": block.source,
            "range": ["start": block.range.location, "end": block.range.end],
            "first": Int(block.firstLine),
            "last": Int(block.lastLine),
            "caret": Int(block.caret),
        ]
        switch block.kind {
        case .math:
            payload["kind"] = "math"
        case .image(let url, let alt):
            payload["kind"] = "image"
            payload["url"] = url
            payload["alt"] = alt
        case .callout(let kind):
            payload["kind"] = "callout"
            payload["callout"] = kind
        case .html:
            payload["kind"] = "html"
        case .fence(let info):
            payload["kind"] = "fence"
            payload["info"] = info
        case .directive(let name, let attributes, _):
            payload["kind"] = "directive"
            payload["name"] = name
            payload["attributes"] = attributes
        }
        return payload
    }

    // MARK: Slots (experimental)

    /// Takes effect with the batch's other props.
    func setSlots(names: [String], inline: Bool) {
        let names = Set(names)
        guard names != slotNames || inline != inlineSlots else { return }
        slotNames = names
        inlineSlots = inline
        props.slotsChanged = true
    }

    /// The items the text holds now that the app draws with slots.
    private func findSlots() -> [SlotIdentity.Found] {
        guard !slotNames.isEmpty || inlineSlots else { return [] }
        let model = editor.model
        var found: [SlotIdentity.Found] = []
        for index in model.blocks.indices {
            let base = model.base(ofBlock: index)
            for marker in model.look(ofBlock: index).markers {
                switch marker.glyph {
                case .block(let block)?:
                    guard case .directive(let name, let attributes, _) = block.kind, slotNames.contains(name) else { continue }
                    found.append(.init(
                        inline: false, name: name, attributes: attributes, source: block.source,
                        location: base + block.range.location, length: block.range.length))
                case .formula(let source)?:
                    guard inlineSlots else { continue }
                    found.append(.init(
                        inline: true, name: "formula", attributes: "", source: source,
                        location: base + marker.range.location, length: marker.range.length))
                default:
                    continue
                }
            }
        }
        return found
    }

    /// Matches the items with the ones before and tells the app when what
    /// it renders changed.
    private func sendSlotsIfChanged() {
        var held: [SlotIdentity.Place: String] = [:]
        for hosted in editor.hostedViews() {
            guard let host = hosted.view as? SlotHost else { continue }
            held[.init(location: hosted.location, inline: hosted.inline)] = host.id
        }
        let changed = identity.update(findSlots(), held: held)
        let width = editor.textContainer.size.width
        guard changed || width != sentSlotWidth else { return }
        sentSlotWidth = width
        let ids = Set(identity.items.map(\.id))
        for id in hosts.keys where !ids.contains(id) && hosts[id]?.slot == nil {
            hosts[id] = nil
        }
        onNativeSlots(["width": width, "slots": identity.items.map(\.payload)])
    }

    /// The host for the item at `location` that reads as `source`.
    private func host(at location: Int, inline: Bool, name: String, source: String) -> SlotHost? {
        var item = identity.item(at: location, inline: inline)
        if item?.name != name || item?.source != source {
            // Styling ran ahead of the change's callback.
            sendSlotsIfChanged()
            item = identity.item(at: location, inline: inline)
        }
        return item.map { host(for: $0.id) }
    }

    private func host(for id: String) -> SlotHost {
        if let host = hosts[id] { return host }
        let host = SlotHost(id: id)
        host.owner = self
        hosts[id] = host
        return host
    }

    func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView? {
        guard case .directive(let name, _, _) = block.kind, slotNames.contains(name) else { return nil }
        return host(at: block.range.location, inline: false, name: name, source: block.source)
    }

    func quietmarkTextView(_ textView: QuietmarkTextView, viewFor atom: InlineAtom) -> UIView? {
        guard inlineSlots, case .formula(let source) = atom.kind else { return nil }
        return host(at: atom.range.location, inline: true, name: "formula", source: source)
    }

    override func mountChildComponentView(_ childComponentView: UIView, index: Int) {
        guard let slot = childComponentView as? QuietmarkSlotView else {
            super.mountChildComponentView(childComponentView, index: index)
            return
        }
        slot.owner = self
        let host = host(for: slot.slotId)
        host.mount(slot)
        publishOrigin(of: host)
        reload(slotId: slot.slotId)
    }

    override func unmountChildComponentView(_ childComponentView: UIView, index: Int) {
        guard let slot = childComponentView as? QuietmarkSlotView else {
            super.unmountChildComponentView(childComponentView, index: index)
            return
        }
        slot.clearContentOrigin()
        slot.owner = nil
        if let host = hosts[slot.slotId] {
            host.unmount(slot)
            if !identity.items.contains(where: { $0.id == slot.slotId }) { hosts[slot.slotId] = nil }
        }
        slot.removeFromSuperview()
    }

    func slotDidResize(_ slot: QuietmarkSlotView) {
        guard hosts[slot.slotId]?.slot === slot else { return }
        reload(slotId: slot.slotId)
    }

    /// Lays the text out again around the slot's current size.
    private func reload(slotId: String) {
        guard let item = identity.items.first(where: { $0.id == slotId }) else { return }
        editor.reloadHostedViews { hosted in
            switch hosted {
            case .block(let block): return !item.inline && block.range.location == item.location
            case .atom(let atom): return item.inline && atom.range.location == item.location
            }
        }
        fitToText()
    }

    /// Tells React Native where the host's slot sits in this view, which
    /// is where its React parent lays it out from.
    func publishOrigin(of host: SlotHost) {
        guard let slot = host.slot else { return }
        guard host.superview === editor else { return }
        slot.publishContentOrigin(editor.convert(host.frame.origin, to: self))
    }

    private func publishOrigins() {
        for host in hosts.values where host.superview === editor { publishOrigin(of: host) }
    }

    /// Scrolling the text takes the touch from React Native, as a scroll
    /// view does, so a pressable the drag started on doesn't press.
    @objc private func editorPanned(_ pan: UIPanGestureRecognizer) {
        guard pan.state == .began, hosts.values.contains(where: { $0.slot != nil }) else { return }
        var view: UIView? = self
        while let current = view {
            for recognizer in current.gestureRecognizers ?? []
            where NSStringFromClass(type(of: recognizer)).hasSuffix("TouchHandler") {
                recognizer.isEnabled = false
                recognizer.isEnabled = true
            }
            view = current.superview
        }
    }

    // MARK: Measuring (experimental)

    /// Scrolls the text from top to bottom and back on the display's
    /// clock, or types into it, and reports frame times.
    func benchmark(kind: String, seconds: Double, completion: @escaping ([String: Any]) -> Void) {
        let runner = BenchmarkRunner(view: self, kind: kind, seconds: seconds, completion: completion)
        runner.start()
    }
}

/// Drives one measured run.
private final class BenchmarkRunner: NSObject {
    private weak var view: QuietmarkEditorView?
    private let kind: String
    private let seconds: Double
    private let completion: ([String: Any]) -> Void
    private var link: CADisplayLink?
    private var started: CFTimeInterval = 0
    private var typed = 0
    private var retain: BenchmarkRunner?

    init(view: QuietmarkEditorView, kind: String, seconds: Double, completion: @escaping ([String: Any]) -> Void) {
        self.view = view
        self.kind = kind
        self.seconds = max(seconds, 0.5)
        self.completion = completion
    }

    func start() {
        guard let view else { return }
        retain = self
        if kind == "type" {
            // Type in the middle of the text, where slots sit after it.
            view.editor.becomeFirstResponder()
            let length = (view.editor.markdown as NSString).length
            view.editor.selectedRange = NSRange(location: length / 2, length: 0)
            view.editor.insertText("\n\n")
            view.editor.selectedRange = NSRange(location: length / 2 + 1, length: 0)
        } else {
            view.editor.setContentOffset(.zero, animated: false)
        }
        view.frames.start()
        let link = CADisplayLink(target: self, selector: #selector(step(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func step(_ link: CADisplayLink) {
        guard let view else { return finish() }
        if started == 0 { started = link.timestamp }
        let elapsed = link.timestamp - started
        guard elapsed < seconds else { return finish() }
        let editor = view.editor
        let begin = CACurrentMediaTime()
        if kind == "type" {
            // A key about every 60 ms, as fast typing goes.
            let due = Int(elapsed / 0.06)
            guard due > typed else { return }
            typed += 1
            let letters = Array("the quick brown fox $x^2$ jumps ")
            editor.insertText(String(letters[(typed - 1) % letters.count]))
        } else {
            let range = max(editor.contentSize.height - editor.bounds.height + editor.adjustedContentInset.bottom, 0)
            let half = seconds / 2
            let progress = elapsed < half ? elapsed / half : 2 - elapsed / half
            editor.contentOffset = CGPoint(x: 0, y: range * progress)
        }
        editor.layoutIfNeeded()
        view.frames.record(work: (CACurrentMediaTime() - begin) * 1000)
    }

    private func finish() {
        link?.invalidate()
        link = nil
        guard let view else {
            retain = nil
            return
        }
        view.frames.stop()
        var report = view.frames.report()
        report["kind"] = kind
        report["typed"] = typed
        completion(report)
        retain = nil
    }
}
