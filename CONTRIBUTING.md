# Contributing to Quietmark

Bug reports, questions and pull requests are welcome, in
[issues](https://github.com/MaxMB15/Quietmark/issues). Report a security
problem privately instead, as [SECURITY.md](SECURITY.md) says.

For anything larger than a fix, open an issue first, so nobody writes code
that can't be merged.

## Reporting a bug

Most bugs come down to one piece of Markdown. The most useful report holds
the smallest text that goes wrong, where the caret was, what you did, and
what you saw. Try it in the [demo](https://maxmb15.github.io/Quietmark/)
too: if it goes wrong there, the bug is in the core or the web editor, and
if it doesn't, it's likely in the one you use.

## Changing the behavior

New behavior starts as a corpus case. Write the case in `corpus/`, watch
it fail in `cargo test`, then change the core until it passes. The web
packages and the iOS and Android tests then run the same case against
what they draw. The [corpus README](corpus/README.md) says how a case is
written.

## Sending a change

1. Branch from `dev`, and open the pull request against `dev`. `main`
   holds what's released.
2. Run the tests for what you touched. A change to the core can show on
   every platform, so run at least the Rust and web tests for it. CI runs
   all of them.
3. If an app would notice the change, add a line under Unreleased in
   [CHANGELOG.md](CHANGELOG.md), and update the README of each package it
   touches.
4. Write the commit's first line as the history does: the kind of change,
   where it is, and what's true now, such as
   `fix(android): keep the scroll when a picture loads`.

The openings of the package READMEs are the same text, which
`node scripts/family.mjs` writes and CI checks. Change it there.

## Building and testing

### Rust

```sh
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --all --check
```

Set `QUIETMARK_CASE` to part of a case's name to run only the corpus cases
that match it. The iOS and Android tests read it too.

### Web

The web packages need Node 20 or later, pnpm, the `wasm32-unknown-unknown`
Rust target, and wasm-bindgen's command-line tool at the version the crate
pins:

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
cargo install wasm-opt --version 0.133.0 --locked  # optional; shrinks the module
```

Then, from the repository root:

```sh
pnpm install
pnpm build        # the WebAssembly core, then the packages
pnpm test
pnpm typecheck
```

`pnpm build:wasm` builds only the WebAssembly core. The example page in
`examples/web` runs on what `pnpm build` made. It is also the demo that
GitHub Pages serves:

```sh
pnpm --filter quietmark-example-web dev
```

`pnpm --filter quietmark-example-web pages` builds the page as Pages
serves it, under `/Quietmark/`, and checks it in Chromium and WebKit:
the tour, a note of your own kept across a reload, opening, downloading
and copying a note, a browser that keeps nothing, and that the page asks
no other site for anything. It needs Playwright's Chromium and WebKit.

`pnpm --filter quietmark-example-web bench` opens a 100 KB note with 200
directives in a headless browser, times typing in it, and prints a table
in milliseconds. It needs Playwright's Chromium.

`pnpm --filter quietmark-example-web clip` records the page in a headless
browser and writes `.github/assets/demo.gif`, the clip at the top of this README.
It needs Playwright's Chromium and ffmpeg.

### Docs

<https://maxmb15.github.io/Quietmark/docs/> is built from the READMEs,
`guides/` and this file, so a change to one of those changes the site.
`site/` holds the rest: the settings, the Syntax and Keys pages, which show
the corpus's cases in live editors, and `site/.vitepress/pages.ts`, which
says where each file goes. After `pnpm build`:

```sh
pnpm --filter quietmark-site dev
pnpm --filter quietmark-site build    # fails on a link to no page
pnpm --filter quietmark-site check    # opens every page in Chromium and WebKit
```

Link to other files the way GitHub needs, and the site points the link at
its own page. A version tag publishes the site with the demo.

### iOS

On a Mac with Xcode, after the Rust setup in
[apple/README.md](apple/README.md#building-the-core):

```sh
apple/build.sh --debug
swift test
xcodebuild build -scheme Quietmark -destination 'generic/platform=iOS Simulator' -quiet
```

The Swift package's `Package.swift` is at the root, so these run from
there. It uses the core `apple/build.sh` made when there is one, and the
release's otherwise. `swift test` runs on macOS, which leaves out the
UIKit and SwiftUI views, so the `xcodebuild` line builds them for iOS.

### Android

With JDK 21, the Android SDK with an NDK, and the Rust setup in
[android/README.md](android/README.md#building-the-core):

```sh
android/build.sh --debug
cd android
./gradlew testDebugUnitTest assembleRelease
```

That runs the view's tests and the Compose wrapper's, and builds both
AARs. `./gradlew publishToMavenLocal` puts them in `~/.m2` as Maven
Central would get them.

### Expo

With the Rust setup for iOS and Android above, `pnpm vendor` builds the
cores it doesn't find and copies them into the package. Then run the
example app:

```sh
cd packages/react-native/example
pnpm install
pnpm vendor
pnpm ios          # or: pnpm android
pnpm typecheck
```
