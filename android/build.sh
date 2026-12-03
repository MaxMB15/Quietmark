#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Max Boksem
#
# Builds libquietmark_ffi.so from crates/quietmark-ffi for each Android ABI,
# a copy for this machine that the JVM tests load, and the Kotlin bindings
# for both.
#
#   android/build.sh            release build
#   android/build.sh --debug    faster, unoptimized build
#
# QUIETMARK_ABIS narrows the ABIs, as in QUIETMARK_ABIS=x86_64 for an
# emulator.
#
# Needs cargo-ndk and an NDK it can find (ANDROID_NDK_HOME, or the newest
# one under ANDROID_HOME, ANDROID_SDK_ROOT or Android Studio's default SDK
# folder).
#
# Output, all ignored by git:
#   android/generated/jniLibs/<abi>/libquietmark_ffi.so
#   android/generated/host/libquietmark_ffi.{so,dylib}
#   android/generated/kotlin/dev/quietmark/ffi/quietmark_ffi.kt

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
generated="$here/generated"

toolchain="${QUIETMARK_TOOLCHAIN:-+1.100.0}"
profile=release
cargo_profile=(--release)
if [[ "${1:-}" == "--debug" ]]; then
  profile=debug
  cargo_profile=()
fi

export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-3}"
# Symbols for debugging stay in the build tree. The shipped library only
# needs the exported C functions.
export CARGO_PROFILE_RELEASE_STRIP=debuginfo

# The library's minSdk. 32-bit x86 is left out: no current device or
# emulator image needs it.
platform=24
read -r -a abis <<< "${QUIETMARK_ABIS:-arm64-v8a armeabi-v7a x86_64}"

case "$(uname -s)" in
  Darwin) host_lib=libquietmark_ffi.dylib ;;
  *) host_lib=libquietmark_ffi.so ;;
esac

cd "$root"
rm -rf "$generated"
mkdir -p "$generated/jniLibs" "$generated/host" "$generated/kotlin"

ndk_targets=()
for abi in "${abis[@]}"; do ndk_targets+=(-t "$abi"); done
echo "Building ${abis[*]} ($profile)"
cargo "$toolchain" ndk "${ndk_targets[@]}" -P "$platform" -o "$generated/jniLibs" \
  build -p quietmark-ffi --lib ${cargo_profile[@]+"${cargo_profile[@]}"}

if [[ "$profile" == release ]]; then
  # cargo-ndk's link keeps the standard library's debug info, which is
  # three quarters of each library. The NDK's own strip drops it.
  # The NDK is found as cargo-ndk finds it: ANDROID_NDK_HOME, else the
  # newest under the SDK, which is ANDROID_HOME, ANDROID_SDK_ROOT or
  # Android Studio's default folder. A find that fails must not stop the
  # script, which pipefail would do without a word.
  ndk="${ANDROID_NDK_HOME:-}"
  sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  if [[ -z "$sdk" ]]; then
    for guess in "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do
      if [[ -d "$guess" ]]; then sdk="$guess" && break; fi
    done
  fi
  if [[ -z "$ndk" && -n "$sdk" ]]; then
    ndk="$(find "$sdk/ndk" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort -V | tail -n 1 || true)"
  fi
  strip_tool=""
  if [[ -n "$ndk" ]]; then
    strip_tool="$(find "$ndk/toolchains/llvm/prebuilt" -path '*/bin/llvm-strip' 2>/dev/null | head -n 1 || true)"
  fi
  if [[ -n "$strip_tool" ]]; then
    for abi in "${abis[@]}"; do "$strip_tool" --strip-debug "$generated/jniLibs/$abi/libquietmark_ffi.so"; done
  else
    echo "No llvm-strip in the NDK; the libraries keep their debug info" >&2
  fi
fi

echo "Building for this machine ($profile)"
cargo "$toolchain" build -p quietmark-ffi --lib ${cargo_profile[@]+"${cargo_profile[@]}"}
cp "target/$profile/$host_lib" "$generated/host/$host_lib"

echo "Generating Kotlin bindings"
cargo "$toolchain" run -q -p quietmark-ffi --features cli --bin uniffi-bindgen -- \
  generate --library "target/$profile/$host_lib" \
  --language kotlin --out-dir "$generated/kotlin" --no-format

echo "Done: $generated"
