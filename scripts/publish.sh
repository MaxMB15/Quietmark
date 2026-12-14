#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Max Boksem
#
# Builds the npm packages, packs them into packs/, and publishes the
# tarballs in the order they depend on each other: @quietmark/core,
# @quietmark/prosemirror, @quietmark/tiptap, @quietmark/react,
# @quietmark/react-native. See RELEASING.md.
#
#   scripts/publish.sh             publish; npm asks for 2FA once per package
#   scripts/publish.sh --dry-run   build, pack and check, but publish nothing
#   scripts/publish.sh --stage     stage each package for approval instead,
#                                  as the release workflow does
#
# It runs on macOS, since the iOS core builds only there, and needs what
# each build needs: Rust 1.100.0 with the iOS, Android and wasm32 targets,
# wasm-bindgen-cli 0.2.130, wasm-opt 0.133.0, cargo-ndk and an Android NDK. See
# android/README.md and packages/core/scripts/build-wasm.mjs.
#
# A package whose version is already on npm is skipped, so the script can
# run again after failing part way, and a tag for a version published by
# hand stages nothing.

set -euo pipefail

mode=publish
case "${1:-}" in
  "") ;;
  --dry-run) mode=dry-run ;;
  --stage) mode=stage ;;
  *)
    echo "Usage: scripts/publish.sh [--dry-run | --stage]" >&2
    exit 2
    ;;
esac

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="$root/packs"
# Folders under packages/, in the order they depend on each other.
packages=(core prosemirror tiptap react react-native)

die() {
  echo "publish: $*" >&2
  exit 1
}

# A package's npm name, and the tarball pnpm packs it into:
# @quietmark/core goes into quietmark-core-<version>.tgz.
name_of() { node -p "require('./packages/$1/package.json').name"; }
tarball_of() {
  local name
  name="$(name_of "$1")"
  name="${name#@}"
  echo "$out/${name//\//-}-$version.tgz"
}

cd "$root"

[[ "$(uname -s)" == Darwin ]] || die "the iOS core builds on macOS only"

if [[ -n "$(git status --porcelain)" ]]; then
  git status --short >&2
  [[ "$mode" == dry-run ]] || die "the working tree has changes; commit or stash them first"
  echo "publish: the working tree has changes, which a real run refuses" >&2
fi

version="$(node scripts/version.mjs)"
# npm puts a pre-release on the latest tag only when asked to, so it goes
# on next.
tag=()
if [[ "$version" == *-* ]]; then tag=(--tag next); fi

if [[ "$mode" == publish ]]; then
  user="$(npm whoami 2>/dev/null)" || die "npm doesn't know you; run npm login first"
  echo "Publishing $version to npm as $user"
fi

# The wasm build uses the toolchain that apple/build.sh and
# android/build.sh pin.
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-1.100.0}"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-3}"
# A published module is always the optimized one.
export QUIETMARK_REQUIRE_WASM_OPT=1

pnpm install --frozen-lockfile
pnpm build
pnpm test

rm -rf "$out"
mkdir -p "$out"
for dir in "${packages[@]}"; do
  # @quietmark/react-native's prepack builds the iOS and Android cores again.
  (cd "packages/$dir" && pnpm pack --pack-destination "$out")
done

for dir in "${packages[@]}"; do
  name="$(name_of "$dir")"
  tarball="$(tarball_of "$dir")"
  [[ -f "$tarball" ]] || die "pnpm pack didn't write $tarball"
  contents="$(tar -tzf "$tarball")"
  for file in package.json README.md LICENSE; do
    grep -qx "package/$file" <<<"$contents" || die "$name: the tarball has no $file"
  done
  manifest="$(tar -xOzf "$tarball" package/package.json)"
  if grep -q '"workspace:' <<<"$manifest"; then
    die "$name: the packed package.json still has a workspace: range"
  fi
done

if [[ "$mode" != dry-run && -n "$(git status --porcelain)" ]]; then
  git status --short >&2
  die "the build changed files that git tracks"
fi

echo
ls -l "$out"
echo

sent=0
for dir in "${packages[@]}"; do
  name="$(name_of "$dir")"
  tarball="$(tarball_of "$dir")"
  if [[ -n "$(npm view "$name@$version" version 2>/dev/null)" ]]; then
    echo "$name@$version is already on npm, so it's skipped"
    continue
  fi
  sent=$((sent + 1))
  case "$mode" in
    publish) npm publish ${tag[@]+"${tag[@]}"} "$tarball" ;;
    dry-run) npm publish --dry-run ${tag[@]+"${tag[@]}"} "$tarball" ;;
    stage) npm stage publish ${tag[@]+"${tag[@]}"} "$tarball" ;;
  esac
done

if [[ "$sent" -eq 0 ]]; then
  echo "Nothing to do: every package's $version is already on npm."
  exit 0
fi
case "$mode" in
  publish) echo "Published $version." ;;
  dry-run) echo "Dry run of $version done; nothing was published." ;;
  stage) echo "Staged $version. Approve each package on npmjs.com, or with npm stage approve." ;;
esac
