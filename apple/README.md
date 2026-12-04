# Quietmark for iOS

`QuietmarkTextView` is a UIKit text view that edits Markdown in place. Its
text is always the Markdown that was typed, byte for byte. Syntax hides
while the caret is away from it and shows again when the caret reaches it,
and tables, formulas and pictures draw as they will read.

The Swift package has two libraries:

- `Quietmark` is the editor view. It needs UIKit.
- `QuietmarkCore` holds the Rust core's Swift bindings and the model the
  view runs on: options, block kinds, and which markers hide. It also
  builds for macOS, which is where `swift test` runs.

## Building the core

The core is Rust, compiled into `QuietmarkFFI.xcframework`. Git keeps
neither the framework nor its Swift bindings, so build them once after
cloning and again after changing anything under `crates/`.

You need Xcode, and rustup with Rust 1.100.0 and three targets:

```sh
rustup toolchain install 1.100.0
rustup +1.100.0 target add aarch64-apple-ios aarch64-apple-ios-sim aarch64-apple-darwin
```

Then, from the repository root:

```sh
apple/build.sh            # release build for device, simulator and macOS
apple/build.sh --debug    # unoptimized, quicker to build
```

The script writes `apple/build/QuietmarkFFI.xcframework` and
`apple/Sources/QuietmarkCore/Generated/quietmark_ffi.swift`. The two have
to come from the same build. On first use the bindings compare a checksum
for every function with the library's and stop the app if one differs.

`QUIETMARK_TOOLCHAIN` picks another toolchain, as in
`QUIETMARK_TOOLCHAIN=+stable apple/build.sh`. Cargo runs 3 jobs unless
`CARGO_BUILD_JOBS` says otherwise.

The framework is a dynamic one. Linked statically into an app that already
links another Rust library, it would bring a second copy of the Rust
standard library, and the linker would either refuse the duplicate symbols
or keep one copy without saying so. A dynamic library exports only its own
C functions, so its Rust stays private to it.

The simulator slice is built for arm64 only, so the editor runs in the
simulator on an Apple silicon Mac and not on an Intel one.

## Testing

```sh
cd apple && swift test
```

The tests run on macOS. They run every case in `corpus/` through the
bindings and the model the view keeps, with offsets in UTF-16 units, and
skip a case whose `Pending:` line names `apple`. Set `QUIETMARK_CASE` to
part of a case's name to run only the cases that match it.

## Adding it to an app

The package points at the framework that `build.sh` makes, so an app adds
it from a checkout rather than by URL.

In Xcode, choose File > Add Package Dependencies, then Add Local, and pick
the `apple` folder. Add the `Quietmark` and `QuietmarkCore` libraries to the
app's target.

In a `Package.swift`, a local package goes by its folder's name:

```swift
dependencies: [
    .package(path: "../Quietmark/apple"),
],
targets: [
    .target(
        name: "Notes",
        dependencies: [
            .product(name: "Quietmark", package: "apple"),
            .product(name: "QuietmarkCore", package: "apple"),
        ]
    ),
]
```

The view needs iOS 16 or later. Options, presets and block kinds come from
`QuietmarkCore`, so a file that uses them imports both modules.

## Using the view

```swift
import Quietmark
import QuietmarkCore
import UIKit

final class NoteViewController: UIViewController, QuietmarkTextViewDelegate {
    private let editor = QuietmarkTextView(markdown: "# Groceries\n\n- [ ] milk\n")
    private(set) var saved = ""

    override func viewDidLoad() {
        super.viewDidLoad()
        editor.editorDelegate = self
        editor.placeholder = "Write something"
        editor.frame = view.bounds
        editor.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(editor)
    }

    func quietmarkTextViewDidChange(_ textView: QuietmarkTextView) {
        saved = textView.markdown
    }
}
```

Set `editorDelegate`, not `delegate`. The view is its own `UITextView`
delegate. Every method of `QuietmarkTextViewDelegate` has a default, so an
app implements only the ones it needs:

| Method | Called when | Default |
| --- | --- | --- |
| `quietmarkTextViewDidChange` | the text changed | nothing |
| `quietmarkTextViewDidChangeSelection` | the selection moved | nothing |
| `quietmarkTextViewDidBeginEditing` | the view took focus | nothing |
| `quietmarkTextViewDidEndEditing` | the view gave up focus | nothing |
| `didPressLink` | a link whose syntax is hidden was tapped | opens http, https and mailto links |
| `didPressBlock` | a card was tapped; see [Cards](#cards) | returns true, which puts the caret in the block |
| `viewFor` | a card could draw with the app's own view | returns nil, which draws the card |
| `allowsFileURL` | an image wants to load from a file | returns false |

`markdown` is the text. Setting it replaces the text and clears undo.
`insertMarkdown(_:)` inserts at the selection the way typing does, so it
undoes. Ranges, such as `selectedRange` and a block's `range`, count UTF-16
code units, as `NSString` does.

Enter, Tab and Backspace follow the core's rules for lists, tasks and
quotes. Tab and Shift-Tab from a hardware keyboard indent and outdent a
list item.

Setting `markdown` to a text of 100,000 UTF-16 units or more reads it off
the main thread. The view shows it when the read finishes, and `markdown`
returns the new text in the meantime. `QuietmarkTextView.backgroundReadThreshold`
moves that line.

### Options

`noteOptions()` draws everything and is the default. `messageOptions()`
keeps every line where it is and only hides markers: folding, bullets,
tasks, images and HTML are off, and math stays on. Both draw Mermaid fences
as cards.

```swift
var options = noteOptions()
options.foldLines = false
options.blocks.append(.directive(name: "cloze"))
editor.options = options
```

| Field | What it draws while the caret is off it |
| --- | --- |
| `foldLines` | A fence's own lines, a heading's underline and a table's delimiter row fold away. |
| `bullets` | A list's `-`, `*` or `+` draws as a bullet. |
| `tasks` | `[ ]` and `[x]` draw as boxes, which a tap ticks. |
| `math` | `$x$` in a sentence and `$$` blocks draw as formulas. |
| `images` | A picture on a line of its own draws. |
| `html` | `<kbd>` and other paired tags style what they hold, `<br>` breaks the line, a block such as `<details>` draws as a card, and a comment dims. |
| `blocks` | Fences and `:::` containers that match a rule draw as cards. |
| `maxBlock` | Nothing past it: a block longer than this many characters stays plain, all but a fence it starts with, which reads from its lines. A block reads again on every change in it, so this keeps typing quick in a very long one. Both presets set 50,000. |

### A message box

With scrolling off, the view takes its height from its text, so it grows as
lines are added:

```swift
var theme = QuietmarkTheme()
theme.baseFontSize = 16
let box = QuietmarkTextView(options: messageOptions(), theme: theme)
box.placeholder = "Message"
box.isScrollEnabled = false
box.textContainerInset = UIEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
```

An empty box is as tall as one holding a line of text, so typing the first
letter doesn't move anything below it.

## Theming

`QuietmarkTheme` holds every color and size. Its colors default to UIKit's
semantic colors, which follow light and dark mode. A color made with
`UIColor { traits in ... }` changes with the mode too, and a plain one
stays the same in both.

```swift
var theme = QuietmarkTheme()
theme.accent = .systemIndigo
theme.calloutTints["tip"] = .systemMint
editor.theme = theme
```

`baseFontSize` is 17 points, which Dynamic Type then scales.
`lineHeightMultiple` is 1.3, and `headingScales` sizes headings one to six
against the body. The colors are `text`, `syntax` for markers that show and
list numbers, `secondaryText`, `placeholder`, `link`, `accent` for ticked
boxes, `codeBackground`, `inlineCodeBackground`, `quoteBar`, `rule`,
`tableGrid`, `tableHeaderBackground`, `cardBackground`, `cardBorder` and
`highlight` for `<mark>`. `calloutTints` maps a callout's kind, in lower
case, to its tint. A kind missing from it uses `accent`.

Setting `theme` restyles the text at once.

## Cards

Some blocks draw whole while the caret is off them. A card names the
block's kind and shows up to six lines of its source, and a picture draws
itself. Only a block at the top level becomes a card. One inside a list or
a quote stays as text.

| Kind | Markdown | Draws when |
| --- | --- | --- |
| `.math` | a `$$` block | `math` is on |
| `.image(url:alt:)` | `![alt](url)` on a line of its own | `images` is on |
| `.callout(kind:)` | `> [!NOTE]`, `> [!TIP]` and the other alerts | always |
| `.html` | an HTML block such as `<details>` | `html` is on |
| `.fence(info:)` | a fence whose info string starts with a rule's words | a `.fence(info:)` rule in `blocks` |
| `.directive(name:attributes:)` | a `:::name` container | a `.directive(name:)` rule in `blocks` |

A tap on a card calls `didPressBlock` with a `DrawnBlock`: its kind, its
source, its range and where the caret goes to edit it. Returning true puts
the caret there and shows the Markdown. Return false to handle the tap
yourself, such as by opening the block in a sheet.

To draw a block with a view of your own, return one from `viewFor`. The
editor lays it over the card at the card's width and at the height Auto
Layout fits it to. The view stays while the block keeps its place and its
source. When either changes, the editor removes it and asks again.

```swift
func quietmarkTextView(_ textView: QuietmarkTextView, viewFor block: DrawnBlock) -> UIView? {
    guard case .fence(let info) = block.kind, info.hasPrefix("mermaid") else { return nil }
    let label = UILabel()
    label.numberOfLines = 0
    label.text = block.source
    return label
}
```

Pictures load from https addresses. A relative address resolves against
`baseURL`, and a `file:` address loads only when `allowsFileURL` returns
true for it.
