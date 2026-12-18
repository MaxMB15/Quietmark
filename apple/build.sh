#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Max Boksem
#
# Builds QuietmarkFFI.xcframework from crates/quietmark-ffi and generates
# the Swift bindings for it.
#
# The library ships as a dynamic framework rather than a static archive.
# An app that already links another Rust static library would otherwise
# get two copies of the Rust standard library and of any crate both use,
# and the linker either refuses the duplicate symbols or keeps one copy
# silently. A cdylib exports only its own C functions, so its Rust stays
# private to it.
#
#   apple/build.sh            release build for device, simulator and macOS
#   apple/build.sh --debug    faster, unoptimized build
#
# QUIETMARK_CATALYST=1 adds a Mac Catalyst slice, which runs the UIKit
# view's tests on a Mac without a simulator.
#
# Output:
#   apple/build/QuietmarkFFI.xcframework, which git ignores
#   apple/Sources/QuietmarkCore/Generated/quietmark_ffi.swift, which git
#     keeps, so an app that adds the package by URL needs no Rust. The
#     bindings depend on the interface alone, so every build of the same
#     source writes the same file, and CI fails if a build changes it.
#
# Package.swift at the root uses the framework this writes while it
# exists, and the one attached to the GitHub release otherwise.

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
build="$here/build"
generated="$here/Sources/QuietmarkCore/Generated"

toolchain="${QUIETMARK_TOOLCHAIN:-+1.100.0}"
profile=release
cargo_profile=(--release)
if [[ "${1:-}" == "--debug" ]]; then
  profile=debug
  cargo_profile=()
fi

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-3}"
export IPHONEOS_DEPLOYMENT_TARGET=16.0
export MACOSX_DEPLOYMENT_TARGET=13.0
# Symbols for debugging stay in the build tree. The shipped library only
# needs the exported C functions.
export CARGO_PROFILE_RELEASE_STRIP=debuginfo

targets=(aarch64-apple-ios aarch64-apple-ios-sim aarch64-apple-darwin)
catalyst="${QUIETMARK_CATALYST:-}"
[[ -n "$catalyst" ]] && targets+=(aarch64-apple-ios-macabi)

cd "$root"
for target in "${targets[@]}"; do
  echo "Building $target ($profile)"
  cargo "$toolchain" build -p quietmark-ffi --lib --target "$target" ${cargo_profile[@]+"${cargo_profile[@]}"}
done

echo "Generating Swift bindings"
rm -rf "$build/bindings"
mkdir -p "$build/bindings" "$generated"
cargo "$toolchain" run -q -p quietmark-ffi --features cli --bin uniffi-bindgen -- \
  generate --library "target/aarch64-apple-darwin/$profile/libquietmark_ffi.dylib" \
  --language swift --out-dir "$build/bindings" --no-format
cp "$build/bindings/quietmark_ffi.swift" "$generated/quietmark_ffi.swift"

# Writes one framework around a target's dylib. iOS frameworks are flat;
# macOS ones keep the versioned layout the loader and codesign expect.
make_framework() {
  local target="$1" platform="$2" minimum="$3"
  local out="$build/frameworks/$target/QuietmarkFFI.framework"
  local dylib="$root/target/$target/$profile/libquietmark_ffi.dylib"
  rm -rf "$out"
  local contents="$out" install_name="@rpath/QuietmarkFFI.framework/QuietmarkFFI"
  local plist_dir="$out"
  if [[ "$platform" == MacOSX ]]; then
    contents="$out/Versions/A"
    plist_dir="$contents/Resources"
    install_name="@rpath/QuietmarkFFI.framework/Versions/A/QuietmarkFFI"
  fi
  mkdir -p "$contents/Headers" "$contents/Modules" "$plist_dir"
  cp "$dylib" "$contents/QuietmarkFFI"
  install_name_tool -id "$install_name" "$contents/QuietmarkFFI"
  cp "$build/bindings/QuietmarkFFI.h" "$contents/Headers/QuietmarkFFI.h"
  cat > "$contents/Modules/module.modulemap" <<'MAP'
framework module QuietmarkFFI {
  umbrella header "QuietmarkFFI.h"
  export *
}
MAP
  local minimum_key=MinimumOSVersion
  [[ "$platform" == MacOSX ]] && minimum_key=LSMinimumSystemVersion
  cat > "$plist_dir/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleExecutable</key><string>QuietmarkFFI</string>
  <key>CFBundleIdentifier</key><string>dev.quietmark.QuietmarkFFI</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>QuietmarkFFI</string>
  <key>CFBundlePackageType</key><string>FMWK</string>
  <key>CFBundleShortVersionString</key><string>0.4.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleSupportedPlatforms</key><array><string>$platform</string></array>
  <key>$minimum_key</key><string>$minimum</string>
</dict>
</plist>
PLIST
  if [[ "$platform" == MacOSX ]]; then
    ln -s A "$out/Versions/Current"
    for entry in QuietmarkFFI Headers Modules Resources; do
      ln -s "Versions/Current/$entry" "$out/$entry"
    done
  fi
  # Ad hoc, so the simulator and tests load it. An app signs it again with
  # its own identity when it embeds it.
  codesign --force --sign - --timestamp=none "$out" >/dev/null
}

echo "Wrapping frameworks"
make_framework aarch64-apple-ios iPhoneOS "$IPHONEOS_DEPLOYMENT_TARGET"
make_framework aarch64-apple-ios-sim iPhoneSimulator "$IPHONEOS_DEPLOYMENT_TARGET"
make_framework aarch64-apple-darwin MacOSX "$MACOSX_DEPLOYMENT_TARGET"
slices=()
for target in "${targets[@]}"; do
  slices+=(-framework "$build/frameworks/$target/QuietmarkFFI.framework")
done
# A Catalyst framework is laid out as a Mac one.
[[ -n "$catalyst" ]] && make_framework aarch64-apple-ios-macabi MacOSX "$MACOSX_DEPLOYMENT_TARGET"

rm -rf "$build/QuietmarkFFI.xcframework"
xcodebuild -create-xcframework "${slices[@]}" -output "$build/QuietmarkFFI.xcframework" >/dev/null

# SwiftPM and xcodebuild cache what Package.swift evaluates to, keyed by
# its text and the environment but not by which files exist. One that read
# it before this framework existed would go on downloading the released
# one, so this drops the cached readings of this manifest. It's a cache and
# a best effort: if SwiftPM lays it out differently, nothing here fails.
manifest_cache="$HOME/Library/Caches/org.swift.swiftpm/manifests/manifest.db"
if [[ -f "$manifest_cache" ]] && command -v sqlite3 >/dev/null; then
  manifest="$(printf '%s' "$root/Package.swift" | sed "s/'/''/g")"
  sqlite3 "$manifest_cache" \
    "DELETE FROM MANIFEST_CACHE WHERE instr(CAST(value AS TEXT), '$manifest') > 0" 2>/dev/null || true
fi

echo "Done: $build/QuietmarkFFI.xcframework"
