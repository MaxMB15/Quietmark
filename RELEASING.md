# Releasing

Three packages go to npm, always with the same version:

- `quietmark`, the core compiled to WebAssembly;
- `quietmark-prosemirror`, which depends on `quietmark`;
- `expo-quietmark`, the iOS and Android editors as an Expo module.

The version also appears in `Cargo.toml`, `Cargo.lock`, the Android
library's `build.gradle`, `apple/build.sh`, and the address `Package.swift`
downloads the iOS core from. `node scripts/version.mjs` prints it, and
fails if any of those files says something else.

## What a build needs

The packages build on macOS only, because the iOS core needs Xcode. You
also need the Android SDK with an NDK, which cargo-ndk finds through
`ANDROID_NDK_HOME` or `ANDROID_HOME`, plus Node 24, pnpm and these Rust
tools:

```sh
rustup toolchain install 1.100.0
rustup +1.100.0 target add wasm32-unknown-unknown \
  aarch64-apple-ios aarch64-apple-ios-sim \
  aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
cargo install wasm-bindgen-cli --version 0.2.130 --locked
cargo install wasm-opt --version 0.133.0 --locked
cargo install cargo-ndk --locked
```

To check a release without an npm account, run:

```sh
scripts/publish.sh --dry-run
```

It installs, builds and tests everything, packs the three tarballs into
`packs/`, which git ignores, and runs `npm publish --dry-run` on each. The
expo-quietmark tarball holds the iOS framework and the Android libraries,
and building them takes a few minutes.

## Setting up npm

Do this once:

1. Sign up at [npmjs.com](https://www.npmjs.com/signup).
2. Open the link in the email npm sends to verify the address.
3. Turn on two-factor authentication in the account settings. Publishing
   and approving staged versions both ask for it.

## The first release

A workflow can only be trusted with a package that already exists on
npm, so the first version goes up by hand from a Mac.

1. Check out the release commit with no local changes. The script refuses
   to publish from a working tree that differs from the commit.
2. Run `npm login` right before publishing.
3. Run `scripts/publish.sh`. It builds and tests everything again, then
   publishes `quietmark`, `quietmark-prosemirror` and `expo-quietmark` in
   that order. npm asks for a 2FA code for each.

If the script stops part way, fix the cause and run it again. It skips any
package whose version is already on npm.

You can tag the commit, `v0.1.0` for the first version, and push the tag.
The release workflow then finds all three versions on npm, stages
nothing and says so.

## Trusted publishing

From the second release on, the release workflow uploads the packages, so
no npm token has to live in GitHub. npm checks the workflow's identity
instead of a token.

Set this up when the next release is ready to tag. npm removes a trusted
publisher that goes unused for 2 days after you add it.

For each of the three packages on npmjs.com, open Settings, then Trusted
publishing, choose GitHub Actions and fill in:

- Organization or user: `MaxMB15`
- Repository: `Quietmark`
- Workflow filename: `release.yml`
- Environment: leave it empty

Keep the default that lets the workflow stage versions but not publish
them. A staged version stays private until you approve it.

With npm 11.21 or later, this loop does the same from a terminal, and asks
for 2FA:

```sh
for pkg in quietmark quietmark-prosemirror expo-quietmark; do
  npm trust github "$pkg" --file release.yml --repo MaxMB15/Quietmark --allow-stage-publish
done
```

Then, on each package's Settings page under Publishing access, select
"Require two-factor authentication and disallow tokens". The workflow can
still stage, and nobody can publish with a token.

## Each release after that

`scripts/release.sh 0.2.0` runs every step below from a clean `dev`: it
sets the version, builds the iOS core for the Swift package, waits for CI,
merges into `main`, tags, attaches the core to a GitHub release, waits for
the release workflow and then approves the staged versions in order. npm
asks for 2FA on each approval through a link to open in a browser. If an
approval fails or its link expires, `scripts/release.sh --approve 0.2.0`
tries again.

A pre-release such as `scripts/release.sh 0.2.0-next.0` goes the same way,
except that the tag sits on `dev` and `main` stays at the last release. npm
gets it under the `next` tag, so `npm install quietmark` still gives the
latest release and `quietmark@next` gives the pre-release. Its GitHub
release is marked as a pre-release.

By hand, the steps are:

1. Write the new version into every file, build the iOS core and write
   its checksum into `Package.swift`, and commit:

   ```sh
   node scripts/version.mjs set 0.2.0
   apple/package.sh 0.2.0
   ```

2. Run `scripts/publish.sh --dry-run` to check that everything builds and
   packs.
3. Merge to `main`, then tag the merge commit and push the tag:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

4. Attach the core to a GitHub release for the tag, as
   [the Swift package](#the-swift-package) describes.
5. The Release workflow checks that the tag matches every version, builds
   the three packages on macOS and stages each one on npm.
6. Approve the staged versions, either on npmjs.com from each package's
   staged versions or with `npm stage list` and `npm stage approve <id>`.
   Approve `quietmark` first, then `quietmark-prosemirror`, then
   `expo-quietmark`, so no package goes out before the one it depends
   on. npm asks for 2FA for each.

A version with a pre-release part, such as `0.2.0-beta.1`, goes on npm's
`next` tag, so `npm install quietmark` still gets the latest stable
version.

If a staged version turns out wrong, `npm stage reject <id>` drops it and
frees its version number. If the workflow stops after staging some
packages, approve or reject those before running it again, since npm won't
stage a version that is already staged.

If the workflow can't run at all, `scripts/publish.sh` from a clean
checkout of the tag publishes the same tarballs, as in the first release.

## The Swift package

An app adds the iOS editor with SwiftPM by this repository's address and
a version, which SwiftPM reads from the `v0.2.0` tag. The Swift code comes
from the tag. The Rust core comes from `QuietmarkFFI.xcframework.zip` on
the tag's GitHub release, and SwiftPM refuses it unless its checksum is
the one in the tagged `Package.swift`.

So the zip is made before the version is committed. `apple/package.sh
0.2.0` makes the release build, zips it into
`apple/build/QuietmarkFFI.xcframework.zip` and writes its address and
checksum into `Package.swift`, which the `chore: 0.2.0` commit takes.
Once the tag is pushed, that same file goes up:

```sh
gh release create v0.2.0 apple/build/QuietmarkFFI.xcframework.zip \
  --verify-tag --title "Quietmark 0.2.0" --generate-notes
```

Add `--prerelease` for a version such as `0.2.0-next.0`. The release has to
be published, not a draft, for SwiftPM to download from it. Edit its notes
afterwards as you like.

`scripts/release.sh` does both. If the upload fails,
`scripts/release.sh --attach 0.2.0` tries again: it checks the zip against
the tagged `Package.swift`, then makes the release or adds the zip to the
one there is. Keep `apple/build/` until the zip is up. Another build may
not zip to the same bytes, and then the tag would need a new version.

## What isn't on a registry

The Android library in `android/` is used from a checkout of this
repository, as its README describes. `expo-quietmark` carries its own
built copy of both cores.

The Rust crates aren't on crates.io, and each sets `publish = false`, so
`cargo publish` refuses them. The workspace swaps in a patched markdown
1.0.0 from `vendor/` through `[patch.crates-io]`, and Cargo applies that
patch only inside this workspace. A published `quietmark` crate would
build against the unpatched markdown, which lacks the directives and the
three fixes that `vendor/README.md` describes, and wouldn't compile.
