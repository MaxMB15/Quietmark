#!/bin/sh
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Max Boksem

# Runs the Swift tests that need UIKit and the editor but no app, on Mac
# Catalyst. The core needs a Catalyst slice, so this builds one, without
# optimizing, when apple/build has none.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
apple=$(cd "$here/../../../../apple" && pwd)
if [ ! -d "$apple/build/QuietmarkFFI.xcframework/ios-arm64-maccatalyst" ]; then
  QUIETMARK_CATALYST=1 "$apple/build.sh" --debug
fi
cd "$here"
xcodebuild test -scheme ExpoQuietmarkSync-Package -destination 'platform=macOS,variant=Mac Catalyst'
