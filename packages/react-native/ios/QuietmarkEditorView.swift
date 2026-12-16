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
    let onNativeDirectives = EventDispatcher()

    /// Props from the latest batch that apply together.
    struct PendingProps {
        var defaultValue: String?
        var defaultMarks: [MarkRecord]?
        var value: ValueRecord?
        var valueChanged = false
        var markStyles: [String: MarkStyleRecord]?
        var markStylesChanged = false
        var options: OptionsRecord?
        var optionsChanged = false
        var theme: ThemeRecord?
        var themeChanged = false
        var directives: [DirectiveSpecRecord] = []
        var directivesChanged = false
    }

    var props = PendingProps()
    var autoFocus = false
    var openLinks = true
    var editBlockOnPress = true

    /// The text and marks in step with the app's, and the events that
    /// tell it of them.
    private(set) lazy var sync = TextSync(
        editor: editor,
        onChange: { [weak self] in self?.onNativeChange($0) },
        onSelection: { [weak self] in self?.onNativeSelection($0) }
    )
    private var focusedOnce = false
    private var sentContentSize: CGSize = .zero
    private var sizesToContent = false
    private var fittedHeight: CGFloat = 0
    private var allowedImageDirectories: [String] = []
    private var contentSizeObservation: NSKeyValueObservation?

    /// The options as the app last gave them, before its directives join.
    private var optionsRecord: OptionsRecord?
    /// The directives the app draws, by name.
    private var specs: [String: DirectiveSpecRecord] = [:]
    private var hosts: [Int: DirectiveHost] = [:]
    private var sentWidth: CGFloat = -1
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
        // Scrolling moves the directives' views on screen without moving
        // them in the text, so React Native hears where they are now.
        offsetObservation = editor.observe(\.contentOffset, options: [.new]) { [weak self] _, _ in
            MainActor.assumeIsolated { self?.publishOrigins() }
        }
        editor.panGestureRecognizer.addTarget(self, action: #selector(editorPanned(_:)))
    }

    // MARK: Accessibility

    // React Native sets the app's label and hint on this view, which only
    // holds the one VoiceOver reads.

    override var accessibilityLabel: String? {
        get { editor.accessibilityLabel }
        set { editor.accessibilityLabel = newValue }
    }

    override var accessibilityHint: String? {
        get { editor.accessibilityHint }
        set { editor.accessibilityHint = newValue }
    }

    /// The editor, then the app's views on screen in it, in text order. A
    /// text view is one element, so VoiceOver would pass over the views
    /// inside it, and a directive's buttons with them.
    override var accessibilityElements: [Any]? {
        get {
            let views = editor.hostedViews().filter { !$0.view.isHidden }.sorted { $0.location < $1.location }
            return [editor] + views.map(\.view)
        }
        set {}
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        editor.frame = bounds
        fitToText()
        sendDirectivesIfWider()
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
        if props.optionsChanged { optionsRecord = props.options }
        if props.directivesChanged { setSpecs(props.directives) }
        if props.optionsChanged || props.directivesChanged {
            var options = Self.options(optionsRecord)
            options.directives = Self.rules(specs)
            if options != editor.options { editor.options = options }
        }
        if props.themeChanged {
            editor.theme = Self.theme(props.theme)
        }
        if props.markStylesChanged {
            editor.markStyles = Self.markStyles(props.markStyles)
        }
        sync.apply(
            props.valueChanged ? props.value.map(Self.value) : nil,
            defaultText: props.defaultValue,
            defaultMarks: (props.defaultMarks ?? []).map(Self.mark)
        )
        fitToText()
    }

    static func value(_ record: ValueRecord) -> AppValue {
        AppValue(text: record.text, marks: record.marks?.map(mark), eventCount: record.eventCount)
    }

    static func mark(_ record: MarkRecord) -> Mark {
        // A negative offset lands past the text, so the editor leaves the
        // mark out.
        func offset(_ value: Int) -> UInt32 { UInt32(exactly: value) ?? .max }
        return Mark(
            id: record.id, range: TextRange(from: offset(record.range.from), to: offset(record.range.to)),
            kind: record.kind)
    }

    static func markStyles(_ records: [String: MarkStyleRecord]?) -> [String: QuietmarkMarkStyle] {
        (records ?? [:]).mapValues { record in
            QuietmarkMarkStyle(
                background: record.background, foreground: record.foreground,
                cornerRadius: CGFloat(max(record.radius ?? 0, 0)))
        }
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
        sendDirectivesIfWider()
    }

    func setAllowedImageDirectories(_ paths: [String]) {
        let allowed: [String] = paths.compactMap { path in
            let url = path.hasPrefix("file:") ? URL(string: path) : URL(fileURLWithPath: path)
            guard let url, url.isFileURL else { return nil }
            let resolved = url.standardizedFileURL.resolvingSymlinksInPath().path
            return resolved.hasSuffix("/") ? resolved : resolved + "/"
        }
        guard allowed != allowedImageDirectories else { return }
        allowedImageDirectories = allowed
        // A picture refused before may load now.
        editor.reloadImages()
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
        sync.setText(text)
        fitToText()
    }

    /// Inserts at the selection as typing would, so it undoes.
    func insertText(_ text: String) {
        sync.insertText(text)
        fitToText()
    }

    /// Puts a mark's text in place of the selection, as one undo step.
    func insertMark(id: String, kind: String, text: String) {
        sync.insertMark(id: id, kind: kind, text: text)
        fitToText()
    }

    /// Replaces the marks and tells nothing. A directive a mark covers
    /// reads as plain text, so the height can change.
    func setMarks(_ marks: [MarkRecord]) {
        sync.setMarks(marks.map(Self.mark))
        fitToText()
    }

    func setSelection(start: Int, end: Int) {
        sync.setSelection(start: start, end: end)
    }

    // MARK: Events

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
        sync.textChanged()
        fitToText()
    }

    func quietmarkTextViewDidChangeSelection(_ textView: QuietmarkTextView) {
        sync.selectionChanged()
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
        if case .directive(_, _, let directive) = block.kind,
           let entry = editor.directive(at: block.range.location, form: directive.form),
           let spec = spec(for: entry)
        {
            // The card around the app's view: a press there does what one
            // on the view does.
            if spec.press != "widget" { editSource(of: entry.id) }
            return false
        }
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

    // MARK: Directives

    /// Takes effect with the batch's other props.
    func setDirectives(_ specs: [DirectiveSpecRecord]) {
        props.directives = specs
        props.directivesChanged = true
    }

    private func setSpecs(_ records: [DirectiveSpecRecord]) {
        var specs: [String: DirectiveSpecRecord] = [:]
        // A name given twice takes the later one, as a map would.
        for record in records { specs[record.name] = record }
        self.specs = specs
        for host in hosts.values {
            guard let entry = editor.directives.first(where: { $0.id == host.id }), let spec = spec(for: entry) else { continue }
            configure(host, entry: entry, spec: spec)
        }
    }

    static func rules(_ specs: [String: DirectiveSpecRecord]) -> [DirectiveRule] {
        specs.keys.sorted().map { name in
            DirectiveRule(name: name, forms: specs[name]!.forms.compactMap(form(named:)))
        }
    }

    static func form(named name: String) -> Form? {
        switch name {
        case "container": return .container
        case "leaf": return .leaf
        case "text": return .text
        default: return nil
        }
    }

    static func name(of form: Form) -> String {
        switch form {
        case .container: return "container"
        case .leaf: return "leaf"
        case .text: return "text"
        }
    }

    private func spec(for entry: DirectiveIndex.Entry) -> DirectiveSpecRecord? {
        guard let spec = specs[entry.name], spec.forms.contains(Self.name(of: entry.form)) else { return nil }
        return spec
    }

    func quietmarkTextViewDidChangeDirectives(_ textView: QuietmarkTextView) {
        sendDirectives()
    }

    /// A block's view is as wide as the text, so the app hears a new width.
    private func sendDirectivesIfWider() {
        guard editor.textContainer.size.width != sentWidth, !editor.directives.isEmpty || sentWidth >= 0 else { return }
        sendDirectives()
    }

    /// Tells the app which directives the text holds and what each reads.
    private func sendDirectives() {
        let entries = editor.directives
        sentWidth = editor.textContainer.size.width
        let ids = Set(entries.map(\.id))
        for (id, host) in hosts where !ids.contains(id) && host.child == nil {
            hosts[id] = nil
        }
        onNativeDirectives([
            "width": sentWidth,
            "directives": entries.map { ["id": $0.id, "data": Self.data($0)] },
        ])
    }

    /// A directive as the app reads it, with offsets in UTF-16 units from
    /// its first character.
    static func data(_ entry: DirectiveIndex.Entry) -> [String: Any] {
        let directive = entry.directive
        func range(_ range: TextRange) -> [String: Int] { ["from": Int(range.from), "to": Int(range.to)] }
        let attributes = directive.attributes
        return [
            "name": directive.name,
            "form": name(of: directive.form),
            "range": range(directive.range),
            "label": directive.label.map { ["text": $0.text, "range": range($0.range)] as [String: Any] } ?? NSNull(),
            "attributes": [
                "id": attributes.id ?? NSNull(),
                "classes": attributes.classes,
                "pairs": attributes.pairs.map { [$0.key, $0.value] },
            ] as [String: Any],
            "rawAttributes": directive.rawAttributes,
            "body": directive.body.map(range) ?? NSNull(),
            "caret": Int(directive.caret),
            "source": entry.source,
            "content": entry.content ?? NSNull(),
        ]
    }

    /// Puts the caret where the directive's source is edited from, as a
    /// press on its view or the app's `editSource` asks.
    func editSource(of id: Int) {
        guard editor.editDirectiveSource(id: id) else { return }
        sync.selectionChanged()
    }

    func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView? {
        guard case .directive(_, _, let directive) = block.kind else { return nil }
        return host(at: block.range.location, form: directive.form)
    }

    func quietmarkTextView(_ textView: QuietmarkTextView, viewFor atom: InlineAtom) -> UIView? {
        guard case .directive(let directive) = atom.kind else { return nil }
        return host(at: atom.range.location, form: directive.form)
    }

    /// The host for the directive in `form` whose first character is at
    /// `location`, if the app draws it.
    private func host(at location: Int, form: Form) -> DirectiveHost? {
        guard let entry = editor.directive(at: location, form: form), let spec = spec(for: entry) else { return nil }
        let host = host(for: entry.id)
        configure(host, entry: entry, spec: spec)
        return host
    }

    private func configure(_ host: DirectiveHost, entry: DirectiveIndex.Entry, spec: DirectiveSpecRecord) {
        host.block = entry.form != .text
        host.estimatedHeight = CGFloat(max(spec.estimatedHeight ?? 0, 0))
        host.editsSource = spec.press != "widget"
    }

    private func host(for id: Int) -> DirectiveHost {
        if let host = hosts[id] { return host }
        let host = DirectiveHost(id: id)
        host.owner = self
        hosts[id] = host
        return host
    }

    override func mountChildComponentView(_ childComponentView: UIView, index: Int) {
        guard let child = childComponentView as? QuietmarkDirectiveView else {
            super.mountChildComponentView(childComponentView, index: index)
            return
        }
        child.owner = self
        let host = host(for: child.directiveId)
        host.mount(child)
        publishOrigin(of: host)
        reload(id: child.directiveId)
    }

    override func unmountChildComponentView(_ childComponentView: UIView, index: Int) {
        guard let child = childComponentView as? QuietmarkDirectiveView else {
            super.unmountChildComponentView(childComponentView, index: index)
            return
        }
        child.clearContentOrigin()
        child.owner = nil
        if let host = hosts[child.directiveId] {
            host.unmount(child)
            if !editor.directives.contains(where: { $0.id == child.directiveId }) { hosts[child.directiveId] = nil }
        }
        child.removeFromSuperview()
    }

    func directiveViewDidResize(_ child: QuietmarkDirectiveView) {
        guard hosts[child.directiveId]?.child === child else { return }
        reload(id: child.directiveId)
    }

    /// Lays the text out again around the directive's view at its current
    /// size.
    private func reload(id: Int) {
        guard let entry = editor.directives.first(where: { $0.id == id }) else { return }
        editor.reloadHostedViews { hosted in
            switch hosted {
            case .block(let block): return entry.form != .text && block.range.location == entry.location
            case .atom(let atom): return entry.form == .text && atom.range.location == entry.location
            }
        }
        fitToText()
    }

    /// Tells React Native where the host's view sits in this view, which
    /// is where its React parent lays it out from.
    func publishOrigin(of host: DirectiveHost) {
        guard let child = host.child else { return }
        guard host.superview === editor else { return }
        child.publishContentOrigin(editor.convert(host.frame.origin, to: self))
    }

    private func publishOrigins() {
        for host in hosts.values where host.superview === editor { publishOrigin(of: host) }
    }

    /// Scrolling the text takes the touch from React Native, as a scroll
    /// view does, so a pressable the drag started on doesn't press.
    @objc private func editorPanned(_ pan: UIPanGestureRecognizer) {
        guard pan.state == .began, hosts.values.contains(where: { $0.child != nil }) else { return }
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
            // Type in the middle of the text, where directives sit after it.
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
