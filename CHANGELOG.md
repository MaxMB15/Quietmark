# Changelog

What changed for an app that uses Quietmark. Every package has the same
version, so one list covers the npm packages, the Swift package and the
Android libraries. Before 1.0, a new minor version can break an app, and
the entry says how to move.

## Unreleased

## 0.4.0 (2026-12-17)

### Added

- Web: `followLink`, a command that opens the link the caret is in, for a
  key or a button.
- Web: Escape, then Tab within two seconds, moves the focus out of the
  editor instead of indenting.
- iOS: VoiceOver and Switch Control can tick a task, open a link and edit a
  card from the actions menu, and step through headings, links, tasks and
  blocks with the rotor. An app translates the words with a strings table
  named `Quietmark`.
- Android: TalkBack and Switch Access can tick the caret's task and open its
  link from the actions menu, and TalkBack lists a note's links. An app
  translates the words with string resources, whose names start with
  `quietmark_`.
- [Documentation](https://maxmb15.github.io/Quietmark/docs/) with a search,
  and every piece of syntax in an editor to type in.
- Examples in plain JavaScript, Vue, Svelte, SwiftUI and Jetpack Compose.

### Changed

- Web: the editor has the role `textbox` and `aria-multiline` by itself, and
  `aria-readonly` while it's read-only. Attributes the app sets win.
- iOS: the text view's `accessibilityValue` is what VoiceOver says, not the
  Markdown. A UI test that reads the Markdown from it needs `text` instead.

### Fixed

- A screen reader no longer reads hidden markers, and is told which lines
  are headings and what is a link.
- Web: a task's box is named by its task, rather than "Done" or "Not done".
- Web: Space ticks a task's box that has the focus, and the box keeps it.
- Web: a right click on a task's box no longer ticks it.
- React Native: on iOS, `accessibilityLabel` and `accessibilityHint` reach
  the text VoiceOver reads, and VoiceOver reaches the views directives draw.
- Android: a read-only editor no longer offers edits to an accessibility
  service. One that set the text anyway emptied the note, and now does
  nothing.
- Android: TalkBack no longer gets stuck at a pill's edge when it moves by
  character.

## 0.3.1 (2026-12-14)

### Added

- Android: `quietmark-android` and `quietmark-compose` are on Maven
  Central, under the group `io.github.maxmb15`. The Kotlin packages are
  still named `dev.quietmark`.

### Fixed

- `@quietmark/prosemirror` no longer carries a TipTap file left over from
  an older build.

## 0.3.0 (2026-12-14)

### Breaking

- The npm packages have new names. The old ones still install at 0.2.0 and
  get no new releases.

  | Up to 0.2.0 | From 0.3.0 |
  | --- | --- |
  | `quietmark` | `@quietmark/core` |
  | `quietmark-prosemirror` | `@quietmark/prosemirror` |
  | `quietmark-prosemirror/tiptap` | `@quietmark/tiptap` |
  | `expo-quietmark` | `@quietmark/react-native` |

  Change the names in `package.json` and in imports.
- Web: the core is now a peer, so install `@quietmark/core` beside the
  package you use.
- Web: a plain click on a link opens it. Command-click, or Control-click
  off a Mac, puts the caret in it. Set `linkClick: "edit"` to keep the old
  way round.
- Web: in a read-only editor, a plain click opens a link with either
  setting.

### Added

- `@quietmark/react`, a React component with the same props as the React
  Native editor.
- iOS: the Swift package installs by this repository's address, with the
  core already built, so an app needs no Rust.
- iOS: `QuietmarkEditor`, a SwiftUI view.
- Android: `QuietmarkEditor`, a Jetpack Compose wrapper.
- Web: the classes `qm-links-open`, `qm-linking` and `qm-link-editing`, for
  styling the cursor over a link.

## 0.2.0 (2026-12-05)

The [release notes](https://github.com/MaxMB15/Quietmark/releases/tag/v0.2.0)
have more on directives and marks.

### Added

- Directives, on every platform. Register a name, and a directive draws as
  the app's own view, as `:name[label]{attributes}` in a sentence, `::name`
  on a line of its own or `:::name` around lines.
- Marks, on every platform. A mark holds a range of text as one piece, such
  as a pill for a person. The file keeps only the text.
- Web: `pressKey` takes `"Delete"`, `"Left"` and `"Right"`.

### Faster

- The WebAssembly module is 591 KB, down from 900 KB.
- Opening or closing a code fence near the top of a long note no longer
  reads the whole note again.
- A change that restyles many lines draws the ones near the caret first.
- Android: a keystroke lays out only the paragraph it changed.

### Fixed

- Web: a link shows the pointer while the key that opens it is down.
- Expo: the text starts at the edge of `contentInset`.
- Expo: a picture refused before loads once its folder is in
  `allowedImageDirectories`.
- Expo on iOS: the editor uses Expo's private content origin methods only
  in releases of ExpoModulesCore it was checked against.
- Android: a fling no longer stops to scroll back to the caret, the text on
  screen holds still when a picture above it loads, and hidden views no
  longer take taps.

## 0.1.2 (2026-12-03)

### Added

- `maxBlock`, the longest block in characters that reads as Markdown. It's
  50,000 by default. A longer block stays plain text.
- A registered directive with attributes and no body draws.
- Web: an app's own inline node reads as one character, so offsets stay in
  step around it.

### Changed

- Enter on an empty item ends the list and leaves a blank line before the
  caret, so what you type next is a paragraph of its own.

## 0.1.1 (2026-12-03)

Nothing changed for an app. It was the first release the workflow made.

## 0.1.0 (2026-12-03)

The first release, as `quietmark`, `quietmark-prosemirror` and
`expo-quietmark`.
