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

    /// Props from the latest batch that apply together.
    struct PendingProps {
        var defaultValue: String?
        var value: ValueRecord?
        var valueChanged = false
        var options: OptionsRecord?
        var optionsChanged = false
        var theme: ThemeRecord?
        var themeChanged = false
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
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        editor.frame = bounds
        fitToText()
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
        if props.valueChanged, let value = props.value {
            startedText = true
            if value.eventCount >= eventCount, value.text != editor.markdown {
                editor.setMarkdown(value.text)
                sendSelectionIfMoved()
            }
        } else if !startedText {
            startedText = true
            if let text = props.defaultValue, !text.isEmpty { editor.setMarkdown(text) }
        }
        fitToText()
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
    }

    /// Inserts at the selection as typing would, so it undoes.
    func insertText(_ text: String) {
        let before = eventCount
        editor.insertMarkdown(text)
        // The text view may already have reported the change.
        if eventCount == before { sendChange() }
        sendSelectionIfMoved()
        fitToText()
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
}
