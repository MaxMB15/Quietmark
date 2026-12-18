# Quietmark for iOS

Quietmark for iOS: a live-preview Markdown editor for SwiftUI and UIKit,
as a Swift package with its core prebuilt.

<!-- family -->
Quietmark is a live-preview Markdown editor that never rewrites your
text. It works like Obsidian's live preview, as a library for your own
app. While the caret is away, `**bold**` reads as bold and `- [ ] milk`
as a box to tick. When the caret reaches a token, its syntax shows again
so you can edit it. The text you save is the Markdown as it was typed.
One Rust core runs the editor on the web, in native iOS and Android
views, and in React Native.

Try it in your browser: <https://maxmb15.github.io/Quietmark/>

| Package | For |
| --- | --- |
| [`@quietmark/react`](https://www.npmjs.com/package/@quietmark/react) | React web apps |
| [`@quietmark/tiptap`](https://www.npmjs.com/package/@quietmark/tiptap) | Editors built on TipTap |
| [`@quietmark/prosemirror`](https://www.npmjs.com/package/@quietmark/prosemirror) | Editors built on ProseMirror, and web apps in Vue, Svelte, Angular or plain JavaScript |
| [`@quietmark/react-native`](https://www.npmjs.com/package/@quietmark/react-native) | React Native and Expo apps on iOS and Android |
| [Quietmark for iOS](https://github.com/MaxMB15/Quietmark/tree/main/apple#readme) | SwiftUI and UIKit apps, through Swift Package Manager |
| [Quietmark for Android](https://github.com/MaxMB15/Quietmark/tree/main/android#readme) | Jetpack Compose and Android View apps, from Maven Central |
| [`@quietmark/core`](https://www.npmjs.com/package/@quietmark/core) | The WebAssembly core the web packages run on, for a view of your own or tests |
<!-- /family -->

The Swift package has two libraries:

- `Quietmark` holds the editor: `QuietmarkEditor` for SwiftUI and
  `QuietmarkTextView` for UIKit. It needs iOS 16 or later.
- `QuietmarkCore` holds the Rust core's Swift bindings and the model the
  editor runs on: options, block kinds, and which markers hide. It also
  builds for macOS, which is where `swift test` runs.

Options, presets and block kinds come from `QuietmarkCore`, so a file that
uses them imports both modules.

## Adding it to an app

In Xcode, choose File > Add Package Dependencies, enter
`https://github.com/MaxMB15/Quietmark`, and pick 0.3.0 or a later version.
Add the `Quietmark` and `QuietmarkCore` libraries to the app's target.

In a `Package.swift`:

```swift
dependencies: [
    .package(url: "https://github.com/MaxMB15/Quietmark", from: "0.3.0"),
],
targets: [
    .target(
        name: "Notes",
        dependencies: [
            .product(name: "Quietmark", package: "Quietmark"),
            .product(name: "QuietmarkCore", package: "Quietmark"),
        ]
    ),
]
```

You don't need Rust. The Swift code comes from the version's tag, and the
Rust core, compiled into `QuietmarkFFI.xcframework`, comes from a zip on
the version's GitHub release. SwiftPM checks the zip against the checksum
in that version's `Package.swift`. Depend on a version, not a branch.
Between releases a branch's `Package.swift` points at the last release's
core, which may not match the branch's Swift code.

The framework has a slice for iOS devices, one for the simulator and one
for macOS. The simulator slice is built for arm64 only, so the editor runs
in the simulator on an Apple silicon Mac and not on an Intel one. A build
for any simulator, such as `xcodebuild -destination 'generic/platform=iOS
Simulator'`, also builds for x86_64 and fails to link. Build for a named
simulator instead, or add `EXCLUDED_ARCHS[sdk=iphonesimulator*] = x86_64`
to the app's build settings.

The framework is a dynamic one, which Xcode embeds in the app. Linked
statically into an app that already links another Rust library, it would
bring a second copy of the Rust standard library, and the linker would
either refuse the duplicate symbols or keep one copy without saying so. A
dynamic library exports only its own C functions, so its Rust stays
private to it.

## Using it in SwiftUI

```swift
import Quietmark
import QuietmarkCore
import SwiftUI

struct NoteView: View {
    @State private var text = "# Groceries\n\n- [ ] milk\n"

    var body: some View {
        QuietmarkEditor(text: $text)
            .placeholder("Write something")
    }
}
```

Typing sets the binding. Setting the binding yourself replaces the text,
which clears undo. The editor sets its text only when the binding holds
something else, so the text it just reported doesn't come back to move
the caret.

The editor's own settings are methods that return the editor, as
`Image`'s `resizable()` is, so they come before modifiers such as
`padding()`:

| Method | What it sets |
| --- | --- |
| `options(_:)` | What draws. `noteOptions()` is the default. See [Options](#options). |
| `theme(_:)` | Colors and sizes. See [Theming](#theming). |
| `placeholder(_:)` | The text shown while the editor is empty. |
| `editable(_:)` | Whether typing changes the text. A read-only editor still scrolls, selects and opens links. |
| `markStyles(_:)` | How each kind of mark draws, by kind. |
| `onDirectivesChange(_:)` | A closure that gets the directives the text holds when they change. Experimental. |

`QuietmarkEditor(text:marks:)` takes a binding to the marks as well, and
typing sets both.

The editor also follows its environment:

- `disabled(true)` makes it read-only.
- `scrollDisabled(true)` turns scrolling off, and the editor grows with its
  text.
- A tapped web or mail link goes to the `openURL` action, so
  `.environment(\.openURL, OpenURLAction { url in ... })` can handle it.

Setting a theme or options that differ from the last ones restyles the
whole text. A color made with `UIColor { traits in ... }` equals only
itself, so keep a theme that has one outside `body`, as in this message
box:

```swift
struct MessageBox: View {
    @Binding var message: String

    private static let theme: QuietmarkTheme = {
        var theme = QuietmarkTheme()
        theme.baseFontSize = 16
        return theme
    }()

    var body: some View {
        QuietmarkEditor(text: $message)
            .options(messageOptions())
            .theme(Self.theme)
            .placeholder("Message")
            .scrollDisabled(true)
            .padding(8)
    }
}
```

Cards drawn with your own views, `didPressBlock` and the other delegate
methods are UIKit only for now. For those, wrap `QuietmarkTextView` in a
`UIViewRepresentable` of your own.

## Using it in UIKit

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

The [custom rendering guide](https://github.com/MaxMB15/Quietmark/blob/main/guides/custom-rendering.md) compares what each
platform lets you draw.

## Accessibility

The editor is a text view to VoiceOver, and what VoiceOver reads is what's
drawn. Hidden syntax is silent. A task box says "to do" or "done", a link
says it's one, and a card says its kind and what it holds. Syntax that
shows at the caret is read as it's typed. An empty editor says its
placeholder. Give the editor a label, such as "Note", as you would any
text view: `accessibilityLabel` in UIKit, or `.accessibilityLabel("Note")`
on `QuietmarkEditor` in SwiftUI.

Actions cover what a tap does elsewhere, so they work with Switch Control
too:

| Where the caret is | Action |
| --- | --- |
| On a task's line | "Mark milk as done", or "as not done" |
| On a link | "Open" and the link's words, which calls `didPressLink` as a tap does |
| On a card | "Edit" and its kind, which calls `didPressBlock` as a tap does |

VoiceOver's rotor steps through headings, links, tasks and blocks, and the
actions then follow the item it stops at, without moving the caret. A
read-only editor offers links alone, and a double tap on one the rotor
found opens it.

To translate the words, add a strings table named `Quietmark` to the app,
with the English as its keys: `to do`, `done`, `link`, `Math`, `Image`,
`Code`, the callouts' names such as `Note`, `Tasks`, `Blocks`,
`Mark %@ as done`, `Mark %@ as not done`, `Open %@` and `Edit %@`. The
cards draw those names too.

```
/* Quietmark.strings (German) */
"to do" = "offen";
"Mark %@ as done" = "%@ abhaken";
```

Keep "to do" and "done" to five letters. What's read has to be as long as
the Markdown, or VoiceOver would read the wrong letters at the caret, so a
word takes the room of the syntax it stands for. One that doesn't fit
leaves the syntax to be read: in `1. [ ] milk` the box has room for three
letters, so VoiceOver reads its brackets.

What doesn't work yet:

- A text view is one element, so VoiceOver passes over the views you lay
  on cards with `viewFor`. Their labels are read in the text. If one has
  a button, list it beside the editor in the view that holds both:
  `container.accessibilityElements = [editor] + editor.hostedViews().map(\.view)`.
  `@quietmark/react-native` does this itself.
- A table is read row by row, with a pause between cells, and not as a
  table.
- Quotes and code don't say they're quotes or code.

## Working from a checkout

`Package.swift` sits at the repository's root and the Swift code in
`apple/`. When `apple/build/QuietmarkFFI.xcframework` exists, the package
uses it. Otherwise it downloads the core of the version that
`Package.swift` names, as an app does. Set `QUIETMARK_REMOTE_CORE=1` to
download it even when a local one exists.

### Building the core

Build the core once after cloning and again after changing anything
under `crates/`. You need Xcode, and rustup with Rust 1.100.0 and three
targets:

```sh
rustup toolchain install 1.100.0
rustup +1.100.0 target add aarch64-apple-ios aarch64-apple-ios-sim aarch64-apple-darwin
```

Then, from the repository root:

```sh
apple/build.sh            # release build for device, simulator and macOS
apple/build.sh --debug    # unoptimized, quicker to build
```

The script writes `apple/build/QuietmarkFFI.xcframework`, which git
ignores, and `apple/Sources/QuietmarkCore/Generated/quietmark_ffi.swift`,
which git keeps so that an app needs no Rust. The bindings depend only on
the core's interface, so every build of the same source writes the same
file. Commit them with any change to the interface. CI builds the core
and fails if the bindings it writes differ from the ones in git.

The framework and the bindings have to agree. On first use the bindings
compare a checksum for every function with the library's and stop the app
if one differs.

SwiftPM caches what `Package.swift` evaluates to, without noticing a
framework that appears or goes away. `build.sh` clears that cache for the
checkout, so the next build uses the framework it made. If you delete
`apple/build`, run `swift package purge-cache` or `apple/build.sh` before
building again.

`QUIETMARK_TOOLCHAIN` picks another toolchain, as in
`QUIETMARK_TOOLCHAIN=+stable apple/build.sh`. Cargo runs 3 jobs unless
`CARGO_BUILD_JOBS` says otherwise. `QUIETMARK_CATALYST=1` adds a Mac
Catalyst slice, which the view's tests need to run on a Mac.

`apple/package.sh` builds and zips the core for a release, and
[RELEASING.md](../RELEASING.md#the-swift-package) says how a release uses
it.

### Testing

From the repository root:

```sh
swift test
xcodebuild build -scheme Quietmark -destination 'generic/platform=iOS Simulator' -quiet
```

`swift test` runs on macOS. It runs every case in `corpus/` through the
bindings and the model the view keeps, with offsets in UTF-16 units, and
skips a case whose `Pending:` line names `apple`. Set `QUIETMARK_CASE` to
part of a case's name to run only the cases that match it. The
`xcodebuild` line builds the editor for iOS, which `swift test` leaves
out.

The editor's own tests need UIKit. They run on a simulator:

```sh
xcodebuild test -scheme Quietmark-Package -only-testing QuietmarkTests \
  -destination 'platform=iOS Simulator,name=iPhone 17'
```

or, after `QUIETMARK_CATALYST=1 apple/build.sh --debug`, under Mac
Catalyst with `-destination 'platform=macOS,variant=Mac Catalyst'`. Mac
Catalyst skips the one test that needs a window.

### Using a checkout in an app

In Xcode, choose File > Add Package Dependencies, then Add Local, and pick
the repository's folder. In a `Package.swift`, give the local package a
name, since it would otherwise go by its folder's:

```swift
dependencies: [
    .package(name: "Quietmark", path: "../Quietmark"),
],
```

The products are the same as above.
