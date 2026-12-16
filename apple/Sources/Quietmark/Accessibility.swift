// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

#if canImport(UIKit)
// A separate module in the Swift package; the same module when a pod
// compiles the core and the view together.
#if canImport(QuietmarkCore)
import QuietmarkCore
#endif
import UIKit

/// What VoiceOver, Switch Control and other assistive technologies read and
/// do. UIKit asks only while one of them runs, so nothing here runs while
/// someone types without one.
extension QuietmarkTextView {
    /// The text as it's said, for the selection it shows syntax for.
    var spoken: SpokenText {
        let selection = shownSelection
        // An app's views may say something else at any time, so a text with
        // any is read again.
        if let spokenCache, spokenCache.selection == selection, hostedViews().isEmpty { return spokenCache.text }
        let views = hostedViews()
        let text = SpokenText(textStorage.string, model: model, selection: selection) { location, inline in
            views.first { $0.location == location && $0.inline == inline }.flatMap { Self.label(of: $0.view) }
        }
        spokenCache = (selection, text)
        return text
    }

    /// What a view says, or what the views in it do.
    private static func label(of view: UIView) -> String? {
        if view.accessibilityElementsHidden { return nil }
        if let label = view.accessibilityLabel, !label.isEmpty { return label }
        if let label = view as? UILabel { return label.text }
        let labels = view.subviews.compactMap(label(of:))
        return labels.isEmpty ? nil : labels.joined(separator: ", ")
    }

    // MARK: Actions

    /// Where an assistive technology is in the text: the item a rotor last
    /// moved to, until the caret moves or the text changes, and otherwise
    /// the caret.
    private var place: NSRange { rotorPlace ?? selectedRange }

    /// The actions for what's at `place`: ticking a task, opening a link
    /// and editing a block.
    var placeActions: [UIAccessibilityCustomAction] {
        let place = place
        let line = textStorage.mutableString.lineRange(for: NSRange(location: place.location, length: 0))
        let spoken = spoken
        return spoken.items.compactMap { item in
            switch item.kind {
            case .task(let checked):
                guard isEditable, line.contains(item.range.location) || line == NSRange(location: item.range.location, length: 0)
                else { return nil }
                return action(Words.text(checked ? "Mark %@ as not done" : "Mark %@ as done", spoken.title(of: item))) {
                    $0.tick(item, checked: !checked)
                }
            case .link(let target):
                guard item.range.touches(place) else { return nil }
                return action(Words.text("Open %@", spoken.title(of: item))) { $0.press(target) }
            case .block(let block):
                guard isEditable, item.range.touches(place) else { return nil }
                return action(Words.text("Edit %@", spoken.title(of: item))) {
                    $0.press(block)
                    return true
                }
            case .heading:
                return nil
            }
        }
    }

    private func action(
        _ name: String, _ perform: @escaping (QuietmarkTextView) -> Bool
    ) -> UIAccessibilityCustomAction {
        UIAccessibilityCustomAction(name: name) { [weak self] _ in self.map(perform) ?? false }
    }

    private func tick(_ item: SpokenText.Item, checked: Bool) -> Bool {
        guard isEditable, tick(at: item.range.location) else { return false }
        let title = spoken.title(of: item)
        let state = Words.text(checked ? "done" : "to do")
        UIAccessibility.post(notification: .announcement, argument: "\(title), \(state)")
        return true
    }

    // MARK: Rotors

    /// Steps through the text's headings, links, tasks and cards, for the
    /// kinds it has.
    var placeRotors: [UIAccessibilityCustomRotor] {
        var kinds: Set<RotorKind> = []
        for item in spoken.items { kinds.insert(RotorKind(item.kind)) }
        return RotorKind.allCases.filter(kinds.contains).map { kind in
            let search: UIAccessibilityCustomRotor.Search = { [weak self] in self?.next(kind, $0) }
            switch kind {
            case .headings: return UIAccessibilityCustomRotor(systemType: .heading, itemSearch: search)
            case .links: return UIAccessibilityCustomRotor(systemType: .link, itemSearch: search)
            case .tasks: return UIAccessibilityCustomRotor(name: Words.text("Tasks"), itemSearch: search)
            case .blocks: return UIAccessibilityCustomRotor(name: Words.text("Blocks"), itemSearch: search)
            }
        }
    }

    private enum RotorKind: CaseIterable {
        case headings, links, tasks, blocks

        init(_ kind: SpokenText.Item.Kind) {
            switch kind {
            case .heading: self = .headings
            case .link: self = .links
            case .task: self = .tasks
            case .block: self = .blocks
            }
        }
    }

    private func next(
        _ kind: RotorKind, _ predicate: UIAccessibilityCustomRotorSearchPredicate
    ) -> UIAccessibilityCustomRotorItemResult? {
        let items = spoken.items.filter { RotorKind($0.kind) == kind }
        // From the item it's on, or from the caret the first time.
        let current = predicate.currentItem.targetRange.map { range in
            NSRange(
                location: offset(from: beginningOfDocument, to: range.start),
                length: offset(from: range.start, to: range.end))
        }
        let item: SpokenText.Item?
        if predicate.searchDirection == .next {
            let from = current?.location ?? place.location - 1
            item = items.first { $0.range.location > from }
        } else {
            let from = current?.location ?? place.location
            item = items.last { $0.range.location < from }
        }
        guard let item, let range = textRange(for: item.range) else { return nil }
        rotorPlace = item.range
        return UIAccessibilityCustomRotorItemResult(targetElement: self, targetRange: range)
    }
}
#endif
