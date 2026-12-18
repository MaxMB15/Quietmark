// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

import Quietmark
import SwiftUI

/// One note in Quietmark's editor, and a sheet with the Markdown it holds.
struct NoteView: View {
    @State private var text = """
    # Shopping

    - [ ] milk
    - [x] **eggs**

    Type `- [ ] ` for another task, or [read about Quietmark](https://github.com/MaxMB15/Quietmark).

    """
    @State private var showsMarkdown = false

    var body: some View {
        NavigationStack {
            QuietmarkEditor(text: $text)
                .placeholder("Write something")
                .accessibilityLabel("Note")
                .padding(.horizontal)
                .navigationTitle("Note")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    Button("Markdown") { showsMarkdown = true }
                }
                .sheet(isPresented: $showsMarkdown) {
                    MarkdownSheet(text: $text)
                }
        }
    }
}

/// It takes the binding rather than the text: nothing in `NoteView`'s body
/// reads the text, so SwiftUI would hand the sheet an old copy.
private struct MarkdownSheet: View {
    @Binding var text: String

    var body: some View {
        ScrollView {
            Text(verbatim: text)
                .font(.body.monospaced())
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
        }
    }
}
