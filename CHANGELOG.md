# Changelog

What changed for an app that uses Quietmark. Every package has the same
version, so one list covers the npm packages, the Swift package and the
Android libraries. Before 1.0, a new minor version can break an app, and
the entry says how to move.

## Unreleased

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
