// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import UIKit

// The pod builds the editor into this module. The tests build this file
// on its own, beside the editor's package.
#if canImport(Quietmark)
import Quietmark
import QuietmarkCore
#endif

/// The text and marks an app controls, with the number of the latest
/// change it had heard of. A part left nil is the editor's own.
struct AppValue {
    var text: String?
    var marks: [Mark]?
    var eventCount: Int
}

/// Keeps the editor's text and marks and the app's in step. It applies
/// what the app gives, and tells the app of each change, numbered, then of
/// the selection. A value older than the latest change is dropped: the app
/// hadn't heard of the typing since, and setting it would undo it.
///
/// It knows nothing of Expo, so tests drive it with an editor alone.
@MainActor
final class TextSync {
    private let editor: QuietmarkTextView
    private let onChange: ([String: Any]) -> Void
    private let onSelection: ([String: Any]) -> Void
    /// How many changes it has told of.
    private(set) var eventCount = 0
    private var started = false
    private var sentSelection: NSRange?

    init(
        editor: QuietmarkTextView,
        onChange: @escaping ([String: Any]) -> Void,
        onSelection: @escaping ([String: Any]) -> Void
    ) {
        self.editor = editor
        self.onChange = onChange
        self.onSelection = onSelection
    }

    /// Applies a batch of props. The first sets the starting text and
    /// marks: what `value` holds, and the defaults for what it leaves to
    /// the editor. A later one sets what `value` holds that differs from
    /// the editor's, and is nil when the batch didn't change it. A new
    /// text tells of the selection if it moved. New marks alone tell
    /// nothing.
    func apply(_ value: AppValue?, defaultText: String?, defaultMarks: [Mark]) {
        if !started {
            started = true
            let text = value?.text ?? defaultText ?? ""
            let marks = Self.inTextOrder(value?.marks ?? defaultMarks)
            if text != editor.markdown || marks != editor.marks {
                editor.setMarkdown(text, marks: marks)
                if value?.text != nil { sendSelectionIfMoved() }
            }
            return
        }
        guard let value, value.eventCount >= eventCount else { return }
        let marks = value.marks.map(Self.inTextOrder)
        if let text = value.text, text != editor.markdown {
            editor.setMarkdown(text, marks: marks ?? [])
            sendSelectionIfMoved()
        } else if let marks, marks != editor.marks {
            editor.marks = marks
        }
    }

    /// Replaces the text, as the app asked, and tells it the text changed.
    func setText(_ text: String) {
        started = true
        editor.setMarkdown(text)
        sendChange()
        sendSelectionIfMoved()
    }

    /// Inserts at the selection as typing would, so it undoes.
    func insertText(_ text: String) {
        let before = eventCount
        editor.insertMarkdown(text)
        // The editor may already have told of the change.
        if eventCount == before { sendChange() }
        sendSelectionIfMoved()
    }

    /// Puts `text` in place of the selection as one mark, as one undo
    /// step. The editor tells of the change, then of the selection.
    func insertMark(id: String, kind: String, text: String) {
        editor.insertMark(id: id, kind: kind, text: text)
    }

    /// Replaces the marks, keeping the text and undo, and tells nothing.
    func setMarks(_ marks: [Mark]) {
        editor.marks = Self.inTextOrder(marks)
    }

    func setSelection(start: Int, end: Int) {
        let length = (editor.markdown as NSString).length
        let from = min(max(min(start, end), 0), length)
        let to = min(max(max(start, end), 0), length)
        editor.selectedRange = NSRange(location: from, length: to - from)
        sendSelectionIfMoved()
    }

    /// The editor's text changed.
    func textChanged() {
        sendChange()
        sendSelectionIfMoved()
    }

    func selectionChanged() {
        sendSelectionIfMoved()
    }

    private func sendChange() {
        eventCount += 1
        onChange(["text": editor.markdown, "marks": editor.marks.map(Self.payload), "eventCount": eventCount])
    }

    private func sendSelectionIfMoved() {
        let range = editor.selectedRange
        guard range != sentSelection else { return }
        sentSelection = range
        onSelection(["start": range.location, "end": range.location + range.length])
    }

    static func payload(_ mark: Mark) -> [String: Any] {
        ["id": mark.id, "kind": mark.kind, "range": ["from": Int(mark.range.from), "to": Int(mark.range.to)]]
    }

    /// The editor keeps marks in text order, so the app's read in that
    /// order compare equal to the same marks the editor holds.
    static func inTextOrder(_ marks: [Mark]) -> [Mark] {
        marks.sorted { ($0.range.from, $0.range.to) < ($1.range.from, $1.range.to) }
    }
}
