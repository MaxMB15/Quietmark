#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Max Boksem
#
# Builds the core for a release and points Package.swift at it.
#
#   apple/package.sh 0.3.0
#
# It makes the release build with apple/build.sh, zips the framework into
# apple/build/QuietmarkFFI.xcframework.zip, prints the zip's checksum, and
# writes the release's download address and the checksum into
# Package.swift.
#
# An app's SwiftPM downloads the zip from the GitHub release of v0.3.0 and
# refuses it unless its checksum is the one in the tagged Package.swift. So
# this runs before the version is committed, and the zip it made, not
# another build, is the one attached to the release once the tag is pushed.
# scripts/release.sh does both.
#
# Every entry in the zip gets the same time and goes in, in name order, so
# the same framework zips to the same bytes.

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
build="$here/build"
zip="$build/QuietmarkFFI.xcframework.zip"
repository="https://github.com/MaxMB15/Quietmark"

die() {
  echo "package: $*" >&2
  exit 1
}

if [[ $# -ne 1 ]]; then
  echo "Usage: apple/package.sh <version>" >&2
  exit 2
fi
version="${1#v}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "not a version: $1"

# The framework's Info.plist takes the version from build.sh, which
# scripts/version.mjs sets.
plist="$(sed -n 's#.*<key>CFBundleShortVersionString</key><string>\([^<]*\)</string>.*#\1#p' "$here/build.sh")"
[[ "$plist" == "${version%%-*}" ]] ||
  die "apple/build.sh says $plist; run node scripts/version.mjs set $version first"

"$here/build.sh"

echo "Zipping the framework"
staging="$build/package"
rm -rf "$staging" "$zip"
mkdir -p "$staging"
cp -R "$build/QuietmarkFFI.xcframework" "$staging/"
# -h sets a link's own time. -X leaves out owners and extra times, and -y
# keeps the macOS framework's links as links.
export TZ=UTC
find "$staging/QuietmarkFFI.xcframework" -exec touch -h -t 200001010000 {} +
(cd "$staging" && find QuietmarkFFI.xcframework | LC_ALL=C sort | zip -q -X -y -@ "$zip")
rm -rf "$staging"

checksum="$(swift package --package-path "$root" compute-checksum "$zip")"
[[ "$checksum" =~ ^[0-9a-f]{64}$ ]] || die "unexpected checksum: $checksum"
url="$repository/releases/download/v$version/QuietmarkFFI.xcframework.zip"

manifest="$root/Package.swift"
sed -i '' -E \
  -e "s#^let releasedCore = \".*\"#let releasedCore = \"$url\"#" \
  -e "s#^let releasedChecksum = \".*\"#let releasedChecksum = \"$checksum\"#" \
  "$manifest"
grep -qF "let releasedCore = \"$url\"" "$manifest" &&
  grep -qF "let releasedChecksum = \"$checksum\"" "$manifest" ||
  die "couldn't write the address and checksum into Package.swift"

echo "Done: $zip"
echo "  checksum $checksum"
echo "  Package.swift points at $url"
