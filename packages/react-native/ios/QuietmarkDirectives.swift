// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import ExpoModulesCore
import ObjectiveC
import QuartzCore
import UIKit

/// The React view the app renders for one directive. React Native creates
/// it as the editor's child; the editor moves it into a `DirectiveHost` in
/// the text, where it keeps the size React gives it.
final class QuietmarkDirectiveView: ExpoView {
    var directiveId = 0
    weak var owner: QuietmarkEditorView?
    /// Read and written by the borrowed content origin methods below.
    @objc var publishedContentOriginTag: Int = 0
    private var reportedSize: CGSize = .zero

    // React Native sets the bounds and the center, but UIKit may change
    // the bounds through the frame.
    override var bounds: CGRect {
        didSet { sizeMayHaveChanged() }
    }

    override var frame: CGRect {
        didSet { sizeMayHaveChanged() }
    }

    private func sizeMayHaveChanged() {
        let size = bounds.size
        guard size != reportedSize else { return }
        reportedSize = size
        owner?.directiveViewDidResize(self)
    }

    /// Tells React Native where the view's content is on screen, relative
    /// to the editor, so `measure` and a pressable's press area see the
    /// place the text gave it rather than its layout's.
    func publishContentOrigin(_ origin: CGPoint) {
        ContentOrigin.set?(self, ContentOrigin.setSelector, origin)
    }

    func clearContentOrigin() {
        ContentOrigin.clear?(self, ContentOrigin.clearSelector)
    }
}

/// Expo 58 keeps its content origin registry to SwiftUI views: the C++
/// registry is header-only inside a prebuilt framework, so a copy compiled
/// here wouldn't be the one Expo's shadow nodes read. The view borrows the
/// SwiftUI views' Objective-C methods, which in the releases
/// `CheckedExpoCore` names only read `tag` and `publishedContentOriginTag`
/// from the receiver through messages. In any other release, or without
/// the methods, presses still work, but `measure` reports the layout's
/// place.
private enum ContentOrigin {
    typealias Set = @convention(c) (AnyObject, Selector, CGPoint) -> Void
    typealias Clear = @convention(c) (AnyObject, Selector) -> Void

    static let setSelector = NSSelectorFromString("setContentOrigin:")
    static let clearSelector = NSSelectorFromString("clearContentOrigin")
    private static let source: AnyClass? =
        NSClassFromString("SwiftUIVirtualViewObjC") ?? NSClassFromString("SwiftUIVirtualViewObjCDev")

    static let set: Set? = implementation(setSelector)
    static let clear: Clear? = implementation(clearSelector)

    /// The version of the ExpoModulesCore the app runs, as its binary
    /// reports it. Looked up by name, so a release without the helper
    /// reads as unknown rather than failing to build.
    static let coreVersion: String? = {
        guard let helper = NSClassFromString("CoreModuleHelper") else { return nil }
        let selector = NSSelectorFromString("getVersion")
        let object = helper as AnyObject
        guard object.responds(to: selector) else { return nil }
        return object.perform(selector)?.takeUnretainedValue() as? String
    }()

    private static let checked: Bool = {
        if let coreVersion, CheckedExpoCore.contains(coreVersion) { return true }
        NSLog(
            "@quietmark/react-native: ExpoModulesCore %@ isn't a release checked for content origin, "
                + "so measure inside a directive view reports its layout's place.",
            coreVersion ?? "of unknown version")
        return false
    }()

    private static func implementation<T>(_ selector: Selector) -> T? {
        guard checked, let source, let method = class_getInstanceMethod(source, selector) else { return nil }
        return unsafeBitCast(method_getImplementation(method), to: T.self)
    }
}

/// The view the editor lays in its text for one directive. It holds the
/// directive's React view at its top left and takes that view's size.
/// A directive that shows its source when pressed takes every touch on it;
/// one whose view takes presses lets through the touches the view doesn't
/// want.
final class DirectiveHost: UIView {
    let id: Int
    weak var owner: QuietmarkEditorView?
    private(set) var child: QuietmarkDirectiveView?
    /// A container or a leaf, drawn as a block across the text.
    var block = false
    /// The height a block keeps before React sizes its view, or 0 for a
    /// line's height.
    var estimatedHeight: CGFloat = 0
    var editsSource = true

    init(id: Int) {
        self.id = id
        super.init(frame: .zero)
        clipsToBounds = false
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(pressed)))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func mount(_ child: QuietmarkDirectiveView) {
        if let old = self.child, old !== child { old.removeFromSuperview() }
        self.child = child
        addSubview(child)
    }

    func unmount(_ child: QuietmarkDirectiveView) {
        guard self.child === child else { return }
        child.removeFromSuperview()
        self.child = nil
    }

    /// The React view's size, or the room the directive keeps until React
    /// sizes it: a block's estimated height, and otherwise none, which the
    /// editor reads as a line's height for a block and the label's width
    /// for a directive in a sentence.
    var contentSize: CGSize {
        let size = child?.bounds.size ?? .zero
        if block, size.height <= 0 { return CGSize(width: size.width, height: estimatedHeight) }
        return size
    }

    override func systemLayoutSizeFitting(_ targetSize: CGSize) -> CGSize { contentSize }

    override func systemLayoutSizeFitting(
        _ targetSize: CGSize, withHorizontalFittingPriority horizontal: UILayoutPriority,
        verticalFittingPriority vertical: UILayoutPriority
    ) -> CGSize {
        contentSize
    }

    override var frame: CGRect {
        didSet {
            guard frame.origin != oldValue.origin else { return }
            owner?.publishOrigin(of: self)
        }
    }

    override func didMoveToSuperview() {
        super.didMoveToSuperview()
        owner?.publishOrigin(of: self)
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        if editsSource { return hit == nil ? nil : self }
        return hit === self ? nil : hit
    }

    @objc private func pressed(_ recognizer: UITapGestureRecognizer) {
        guard recognizer.state == .ended, editsSource else { return }
        owner?.editSource(of: id)
    }
}

/// Frame times while it runs, for measuring scrolling and typing.
final class FrameMonitor: NSObject {
    private var link: CADisplayLink?
    private var last: CFTimeInterval = 0
    private var intervals: [Double] = []
    private(set) var work: [Double] = []

    func start() {
        stop()
        intervals.removeAll()
        work.removeAll()
        last = 0
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    func stop() {
        link?.invalidate()
        link = nil
    }

    /// Records main-thread work outside the frame clock, such as the time
    /// one keystroke takes.
    func record(work milliseconds: Double) {
        guard link != nil else { return }
        work.append(milliseconds)
    }

    @objc private func tick(_ link: CADisplayLink) {
        if last > 0 { intervals.append((link.timestamp - last) * 1000) }
        last = link.timestamp
    }

    func report() -> [String: Any] {
        let target = 1000.0 / Double(max(UIScreen.main.maximumFramesPerSecond, 1))
        func stats(_ values: [Double]) -> [String: Any] {
            guard !values.isEmpty else { return ["count": 0] }
            let sorted = values.sorted()
            let p = { (q: Double) in sorted[min(Int(Double(sorted.count - 1) * q), sorted.count - 1)] }
            return [
                "count": values.count, "mean": values.reduce(0, +) / Double(values.count), "p50": p(0.5),
                "p95": p(0.95), "p99": p(0.99), "max": sorted.last ?? 0,
            ]
        }
        var frames = stats(intervals)
        frames["targetMs"] = target
        frames["long"] = intervals.filter { $0 > target * 1.5 }.count
        return ["frames": frames, "work": stats(work)]
    }
}
