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

The Swift package goes out by its Git tag, with the iOS core attached to
the tag's GitHub release (see [The Swift package](#the-swift-package)).
The Android library and its Compose wrapper go to Maven Central (see
[Maven Central](#maven-central)). Both have the same version as the npm
packages.

The version also appears in `Cargo.toml`, `Cargo.lock`, the Expo module's
`build.gradle`, `android/gradle.properties`, `apple/build.sh`, the address
`Package.swift` downloads the iOS core from, and the install lines in the
root README and `android/README.md`. `node scripts/version.mjs` prints it,
and fails if any of those files says something else.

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

Write what changed for an app under Unreleased in `CHANGELOG.md` as the
work lands, not at the release. The release names that section for its
version and uses it as the GitHub release's notes, and stops if it's empty.

`scripts/release.sh 0.2.0` runs every step below from a clean `dev`: it
sets the version, names the changelog's section, builds the iOS core for the Swift package, waits for CI,
merges into `main`, tags, attaches the core to a GitHub release, waits for
the release workflow and then approves the staged versions in order. npm
asks for 2FA on each approval through a link to open in a browser. If an
approval fails or its link expires, `scripts/release.sh --approve 0.2.0`
tries again.

A pre-release such as `scripts/release.sh 0.2.0-next.0` goes the same way,
except that the tag sits on `dev`, `main` stays at the last release, and
the changelog's section stays Unreleased, which its notes come from. npm
gets it under the `next` tag, so `npm install @quietmark/core` still
gives the latest release and `@quietmark/core@next` gives the
pre-release. Its GitHub release is marked as a pre-release.

By hand, the steps are:

1. Write the new version into every file, name the changelog's section for
   it, build the iOS core and write its checksum into `Package.swift`, and
   commit:

   ```sh
   node scripts/changelog.mjs cut 0.2.0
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
   the npm packages on macOS and stages each one on npm. It also uploads
   the Android libraries to Maven Central, as
   [Maven Central](#maven-central) describes.
6. Approve the staged versions, either on npmjs.com from each package's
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

## The Swift package

An app adds the iOS editor with SwiftPM by this repository's address and
a version, which SwiftPM reads from the `v0.2.0` tag. The Swift code comes
from the tag. The Rust core comes from `QuietmarkFFI.xcframework.zip` on
the tag's GitHub release, and SwiftPM refuses it unless its checksum is
the one in the tagged `Package.swift`.

So the zip comes before the version commit. `apple/package.sh 0.2.0`
makes the release build, zips it into
`apple/build/QuietmarkFFI.xcframework.zip` and writes its address and
checksum into `Package.swift`, which the `chore: 0.2.0` commit takes.
Once you push the tag, upload that same file:

```sh
gh release create v0.2.0 apple/build/QuietmarkFFI.xcframework.zip \
  --verify-tag --title "Quietmark 0.2.0" --notes "$(node scripts/changelog.mjs notes 0.2.0)"
```

Add `--prerelease` for a version such as `0.2.0-next.0`. The release has to
be published, not a draft, for SwiftPM to download from it. Edit its notes
afterwards as you like.

`scripts/release.sh` does both. If the upload fails,
`scripts/release.sh --attach 0.2.0` tries again. It checks the zip against
the tagged `Package.swift`, then makes the release or adds the zip to the
one there is. Keep `apple/build/` until the zip is up. Another build may
not zip to the same bytes, and then the tag would need a new version.

## Maven Central

The release workflow also uploads the Android library,
`io.github.maxmb15:quietmark-android`, and its Compose wrapper,
`io.github.maxmb15:quietmark-compose`, to Maven Central through the Sonatype
Central Portal. Both take their version from `android/gradle.properties`,
which `scripts/version.mjs` sets with the rest. Until the secrets below
exist, the workflow skips the upload with a notice, and tagging works as
before.

### Setting up Maven Central

Do this once:

1. Sign in at [central.sonatype.com](https://central.sonatype.com) with
   GitHub. That registers and verifies the namespace `io.github.maxmb15`,
   the group both artifacts publish under. No DNS record is needed. The
   Kotlin packages stay `dev.quietmark`, which Maven doesn't check.
2. Check under View Namespaces that `io.github.maxmb15` shows Verified.
3. Make a key to sign with. Central takes only signed files and checks
   them against a public key it finds on a keyserver:

   ```sh
   gpg --quick-gen-key "Max Boksem <your address>" rsa4096 sign 2y
   gpg --list-secret-keys --keyid-format long
   gpg --keyserver keyserver.ubuntu.com --send-keys <key id>
   ```

   Central looks on keyserver.ubuntu.com, keys.openpgp.org and
   pgp.mit.edu. keys.openpgp.org emails a link to confirm the address
   before it shows the key with it. Give the key a passphrase, and keep a
   copy of the secret key and a revocation certificate outside GitHub.
4. In the Portal, open View Account and press Generate User Token. It
   gives a username and a password, which aren't the ones you sign in
   with.
5. On GitHub, under Settings, Secrets and variables, Actions, add:
   - `MAVEN_CENTRAL_USERNAME`, the token's username;
   - `MAVEN_CENTRAL_PASSWORD`, the token's password;
   - `MAVEN_CENTRAL_SIGNING_KEY`, all of what
     `gpg --export-secret-keys --armor <key id>` prints, the BEGIN and END
     lines included;
   - `MAVEN_CENTRAL_SIGNING_KEY_PASSWORD`, the key's passphrase.

   `gpg --export-secret-keys --armor <key id> | gh secret set MAVEN_CENTRAL_SIGNING_KEY`
   sets the key without it passing through the clipboard.

### Publishing to Maven Central

The tag that stages the npm packages also runs "Upload to Maven Central".
It builds the core with `android/build.sh`, runs the Android tests and
uploads both artifacts as one deployment. Nothing is public yet.

1. Open [Deployments](https://central.sonatype.com/publishing/deployments)
   in the Portal.
2. Wait for the deployment of `<version>` to show Validated. Central checks the signatures, the POMs and the sources and
   javadoc jars. If it shows Failed, it says why. Drop it, fix the cause
   and run the job again.
3. Press Publish. The artifacts reach Maven Central in 10 to 30 minutes,
   and its search some time later.

A version on Maven Central can't be changed or taken back. If a
deployment is wrong, drop it instead, and the version stays free. Before
running the job again for the same version, drop the deployment it left.

A pre-release tag such as `v0.3.0-next.0` uploads too. Maven has no
`next` tag, so drop that deployment unless the pre-release should be on
Maven Central.

`scripts/release.sh` waits for the whole release workflow, so a failed
upload stops it before npm's approvals. `scripts/release.sh --approve
<version>` then finishes the npm side.

To upload by hand, from a clean checkout of the tag:

```sh
android/build.sh
cd android
export ORG_GRADLE_PROJECT_mavenCentralUsername=<token username>
export ORG_GRADLE_PROJECT_mavenCentralPassword=<token password>
export ORG_GRADLE_PROJECT_signingInMemoryKey="$(gpg --export-secret-keys --armor <key id>)"
export ORG_GRADLE_PROJECT_signingInMemoryKeyPassword=<passphrase>
./gradlew publishToMavenCentral
```

`./gradlew publishToMavenLocal` builds the same files into `~/.m2`,
unsigned, without any of these. Delete `~/.m2/repository/dev/quietmark`
afterward.

## Getting listed

People look for an editor where their platform's packages are listed: npm
for the web and React Native, Swift Package Index for Swift, Maven Central
for Android, and a few lists for TipTap and ProseMirror. These go out
once, by hand, after the first release under the `@quietmark` names, when
the links in them work.

### GitHub

GitHub search reads the repository's description and topics. A repository
takes at most 20 topics.

```sh
gh repo edit MaxMB15/Quietmark \
  --description "Live-preview Markdown editor that never rewrites your text, like Obsidian's live preview. React, TipTap, ProseMirror, React Native, SwiftUI, UIKit and Jetpack Compose, on one Rust core." \
  --remove-topic commonmark,directives,editor,prosemirror-plugin,webassembly \
  --add-topic react,swift,swiftui,kotlin,jetpack-compose
```

That leaves: android, expo, gfm, ios, jetpack-compose, kotlin,
live-preview, markdown, markdown-editor, prosemirror, react, react-native,
rust, swift, swiftui, text-editor, tiptap, tiptap-extension, wasm and
wysiwyg.

### npm

Nothing to send. npm search reads each package's name, description and
keywords from its `package.json`, and shows its README. Every README opens
with the block `scripts/family.mjs` writes, which links the other
packages.

### Swift Package Index

The index lists a public repository with a `Package.swift` at its root
and semantic version tags. `.spi.yml` tells it what to build.

1. Open <https://swiftpackageindex.com/add-a-package>. It leads to a pull
   request on
   [SwiftPackageIndex/PackageList](https://github.com/SwiftPackageIndex/PackageList)
   that adds this line to `packages.json`:

   ```
   https://github.com/MaxMB15/Quietmark.git
   ```

2. Once it's listed, claim it with "Do you maintain this package?" on its
   page.
3. The page offers badges for Swift versions and platforms. They can go
   at the top of `apple/README.md`.

### Maven Central

Nothing to send. A release on Maven Central shows up in its search at
<https://central.sonatype.com/> within a few hours, and Android Studio
finds it from there.

### React Native Directory

[reactnative.directory](https://reactnative.directory) lists a library
from a pull request to
[react-native-community/directory](https://github.com/react-native-community/directory).
Add this at the end of `react-native-libraries.json`, since the file's
order is its "Recently added" order:

```json
{
  "githubUrl": "https://github.com/MaxMB15/Quietmark/tree/main/packages/react-native",
  "npmPkg": "@quietmark/react-native",
  "ios": true,
  "android": true
}
```

Check the file's current fields first. Its README asks for their order,
and for flags that are false to be left out. The package doesn't run in
Expo Go, so leave any Expo Go flag out.

### TipTap

[ueberdosis/awesome-tiptap](https://github.com/ueberdosis/awesome-tiptap)
has a "Community extensions" section. A line for it:

```markdown
- [@quietmark/tiptap](https://github.com/MaxMB15/Quietmark/tree/main/packages/tiptap) - Live-preview Markdown editing that keeps the Markdown as typed: markers hide away from the caret.
```

### ProseMirror

[artemnistuley/awesome-prosemirror](https://github.com/artemnistuley/awesome-prosemirror)
lists plugins and editors. A line for it:

```markdown
- [@quietmark/prosemirror](https://github.com/MaxMB15/Quietmark/tree/main/packages/prosemirror) - Live-preview Markdown editing over a plain-text document: markers hide away from the caret, and the Markdown comes back as typed.
```

The ProseMirror forum, <https://discuss.prosemirror.net>, is where people
announce plugins too.

### Coding agents

`context7.json` at the root describes the library to
[Context7](https://context7.com). Add the repository there once with its
"Add library" form. `examples/web/llms.txt` is served beside the demo, at
<https://maxmb15.github.io/Quietmark/llms.txt>.

### Clips

`.github/assets/demo.gif`, at the top of the README and the web packages'
READMEs, comes from `pnpm --filter quietmark-example-web clip`. A clip of
the iOS editor would show that it's the platform's own text view: record
the Expo example app or a SwiftUI app on a simulator, and turn the video
into a GIF with ffmpeg the way `examples/web/scripts/clip.mjs` does.

## What isn't on a registry

`@quietmark/react-native` carries its own built copy of the iOS and
Android cores, so it doesn't use the Swift package or the Maven artifacts.

The Rust crates aren't on crates.io, and each sets `publish = false`, so
`cargo publish` refuses them. The workspace swaps in a patched markdown
1.0.0 from `vendor/` through `[patch.crates-io]`, and Cargo applies that
patch only inside this workspace. A published `quietmark` crate would
build against the unpatched markdown, which lacks the directives and the
three fixes that `vendor/README.md` describes, and wouldn't compile.
