# Releasing

Five packages go to npm under the `@quietmark` organization, always with
the same version:

- `@quietmark/core`, the core compiled to WebAssembly;
- `@quietmark/prosemirror`, the ProseMirror plugin, which takes the core
  as a peer;
- `@quietmark/tiptap`, the TipTap extension, which depends on the plugin;
- `@quietmark/react`, the React component, which depends on the plugin;
- `@quietmark/react-native`, the iOS and Android editors as an Expo
  module.

The version also appears in `Cargo.toml`, `Cargo.lock`, the Android
library's `build.gradle` and `apple/build.sh`. `node scripts/version.mjs`
prints it, and fails if any of those files says something else.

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

It installs, builds and tests everything, packs the tarballs into
`packs/`, which git ignores, and runs `npm publish --dry-run` on each. The
`@quietmark/react-native` tarball holds the iOS framework and the Android
libraries, and building them takes a few minutes.

## Setting up npm

Do this once:

1. Sign up at [npmjs.com](https://www.npmjs.com/signup).
2. Open the link in the email npm sends to verify the address.
3. Turn on two-factor authentication in the account settings. Publishing
   and approving staged versions both ask for it.
4. Create the `quietmark` organization: on npmjs.com, open the account
   menu, choose Add Organization, name it `quietmark` and pick the free
   plan, which publishes public packages. The packages' names start with
   `@quietmark/`, so only its members can publish them.

## The first release

A workflow can only be trusted with a package that already exists on
npm, so the first version of a new package goes up by hand from a Mac.
That was 0.1.0 for the names before `@quietmark`, and it's the first
`@quietmark` release for the five packages now. A package added later
goes up by hand the same way once.

1. Check out the release commit with no local changes. The script refuses
   to publish from a working tree that differs from the commit.
2. Run `npm login` right before publishing.
3. Run `scripts/publish.sh`. It builds and tests everything again, then
   publishes `@quietmark/core`, `@quietmark/prosemirror`,
   `@quietmark/tiptap`, `@quietmark/react` and `@quietmark/react-native` in
   that order. npm asks for a 2FA code for each.

If the script stops part way, fix the cause and run it again. It skips any
package whose version is already on npm.

You can tag the commit, `v0.3.0` for the first `@quietmark` version, and
push the tag. The release workflow then finds every version on npm,
stages nothing and says so.

### Retiring the old names

Up to 0.2.0 the packages were `quietmark`, `quietmark-prosemirror` and
`expo-quietmark`. Once the `@quietmark` packages are on npm, mark the old
names so npm tells anyone who installs them where to go:

```sh
npm deprecate quietmark "Renamed to @quietmark/core. See https://github.com/MaxMB15/Quietmark#older-package-names"
npm deprecate quietmark-prosemirror "Renamed to @quietmark/prosemirror, and its TipTap extension to @quietmark/tiptap. See https://github.com/MaxMB15/Quietmark#older-package-names"
npm deprecate expo-quietmark "Renamed to @quietmark/react-native. See https://github.com/MaxMB15/Quietmark#older-package-names"
```

The old versions still install. Their trusted publishers can go, from
each old package's Settings page.

## Trusted publishing

From the second release on, the release workflow uploads the packages, so
no npm token has to live in GitHub. npm checks the workflow's identity
instead of a token.

Set this up when the next release is ready to tag. npm removes a trusted
publisher that goes unused for 2 days after you add it.

For each of the five packages on npmjs.com, open Settings, then Trusted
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
for pkg in @quietmark/core @quietmark/prosemirror @quietmark/tiptap @quietmark/react @quietmark/react-native; do
  npm trust github "$pkg" --file release.yml --repo MaxMB15/Quietmark --allow-stage-publish
done
```

Then, on each package's Settings page under Publishing access, select
"Require two-factor authentication and disallow tokens". The workflow can
still stage, and nobody can publish with a token.

## Each release after that

`scripts/release.sh 0.2.0` runs every step below from a clean `dev`: it
sets the version, waits for CI, merges into `main`, tags, waits for the
release workflow and then approves the staged versions in order. npm asks
for 2FA on each approval through a link to open in a browser. If an
approval fails or its link expires, `scripts/release.sh --approve 0.2.0`
tries again.

A pre-release such as `scripts/release.sh 0.2.0-next.0` goes the same way,
except that the tag sits on `dev` and `main` stays at the last release. npm
gets it under the `next` tag, so `npm install @quietmark/core` still
gives the latest release and `@quietmark/core@next` gives the
pre-release.

By hand, the steps are:

1. Write the new version into every file, and commit:

   ```sh
   node scripts/version.mjs set 0.2.0
   ```

2. Run `scripts/publish.sh --dry-run` to check that everything builds and
   packs.
3. Merge to `main`, then tag the merge commit and push the tag:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

4. The Release workflow checks that the tag matches every version, builds
   the npm packages on macOS and stages each one on npm.
5. Approve the staged versions, either on npmjs.com from each package's
   staged versions or with `npm stage list` and `npm stage approve <id>`.
   Approve them in the order `scripts/publish.sh` lists them,
   `@quietmark/core` first, so no package goes out before the one it
   depends on. npm asks for 2FA for each.

A version with a pre-release part, such as `0.2.0-beta.1`, goes on npm's
`next` tag, so `npm install @quietmark/core` still gets the latest stable
version.

If a staged version turns out wrong, `npm stage reject <id>` drops it and
frees its version number. If the workflow stops after staging some
packages, approve or reject those before running it again, since npm won't
stage a version that is already staged.

If the workflow can't run at all, `scripts/publish.sh` from a clean
checkout of the tag publishes the same tarballs, as in the first release.

## What isn't on a registry

The Swift package in `apple/` and the Android library in `android/` are
used from a checkout of this repository, as their READMEs describe.
`@quietmark/react-native` carries its own built copy of both cores.

The Rust crates aren't on crates.io, and each sets `publish = false`, so
`cargo publish` refuses them. The workspace swaps in a patched markdown
1.0.0 from `vendor/` through `[patch.crates-io]`, and Cargo applies that
patch only inside this workspace. A published `quietmark` crate would
build against the unpatched markdown, which lacks the directives and the
three fixes that `vendor/README.md` describes, and wouldn't compile.
