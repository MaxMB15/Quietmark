// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Foundation

/// Something whose text an edit can change in place: a text view's
/// storage, or a plain string in tests.
public protocol TextReplacing: AnyObject {
    func replaceCharacters(in range: NSRange, with string: String)
}

extension NSMutableString: TextReplacing {}

public extension Edit {
    /// Applies the changes back to front, so each one's range, counted in
    /// the text before the edit, still points at the same text.
    func apply(to text: TextReplacing) {
        for change in changes.reversed() {
            text.replaceCharacters(in: change.range.nsRange, with: change.insert)
        }
    }

    /// Where the selection goes once the edit is applied.
    var selectedRange: NSRange { selection.nsRange }
}
