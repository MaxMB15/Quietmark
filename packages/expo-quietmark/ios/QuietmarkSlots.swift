// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import ExpoModulesCore
import ObjectiveC
import QuartzCore
import UIKit

// Experimental: the app's React views laid inside the editor's text. The
// shapes here are private and will change.

/// A React view the app renders for a hosted item. React Native creates
/// it as the editor's child; the editor moves it into a `SlotHost` in the
/// text, where it keeps the size React gives it.
final class QuietmarkSlotView: ExpoView {
    var slotId = ""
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
        owner?.slotDidResize(self)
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

/// Expo keeps the content origin registry to its SwiftUI views and hides
/// the C++ registry's symbols, so the spike borrows those views' methods.
/// They only read `tag` and `publishedContentOriginTag` from the receiver.
private enum ContentOrigin {
    typealias Set = @convention(c) (AnyObject, Selector, CGPoint) -> Void
    typealias Clear = @convention(c) (AnyObject, Selector) -> Void

    static let setSelector = NSSelectorFromString("setContentOrigin:")
    static let clearSelector = NSSelectorFromString("clearContentOrigin")
    private static let source: AnyClass? =
        NSClassFromString("SwiftUIVirtualViewObjC") ?? NSClassFromString("SwiftUIVirtualViewObjCDev")

    static let set: Set? = implementation(setSelector)
    static let clear: Clear? = implementation(clearSelector)

    private static func implementation<T>(_ selector: Selector) -> T? {
        guard let source, let method = class_getInstanceMethod(source, selector) else { return nil }
        return unsafeBitCast(method_getImplementation(method), to: T.self)
    }
}

/// The view the editor lays in its text for one hosted item. It holds the
/// item's React view at its top left, takes that view's size, and lets
/// touches it doesn't want through to the text.
final class SlotHost: UIView {
    let id: String
    weak var owner: QuietmarkEditorView?
    private(set) var slot: QuietmarkSlotView?

    init(id: String) {
        self.id = id
        super.init(frame: .zero)
        clipsToBounds = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func mount(_ slot: QuietmarkSlotView) {
        if let old = self.slot, old !== slot { old.removeFromSuperview() }
        self.slot = slot
        addSubview(slot)
    }

    func unmount(_ slot: QuietmarkSlotView) {
        guard self.slot === slot else { return }
        slot.removeFromSuperview()
        self.slot = nil
    }

    var contentSize: CGSize { slot?.bounds.size ?? .zero }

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
        return hit === self ? nil : hit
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
