#!/bin/sh
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Max Boksem

# Builds and runs the Swift checks that need no app: the parts of ios/
# that use only Foundation.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
if command -v xcrun >/dev/null 2>&1; then swiftc="xcrun swiftc"; else swiftc=swiftc; fi
$swiftc -o "$out/checks" "$here/../../ios/CheckedExpoCore.swift" "$here/main.swift"
"$out/checks"
