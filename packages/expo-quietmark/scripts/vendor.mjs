// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Fills ios/Vendor with what the pod builds from:
//
//   QuietmarkFFI.xcframework   the Rust core, from apple/build.sh
//   Sources/QuietmarkCore      the model and the generated Swift bindings
//   Sources/Quietmark          the UIKit editor view
//
// The bindings are generated rather than kept in git because they must
// match the framework they were made with: on first use they check that
// every function's checksum agrees with the library's, and fail if not.
// apple/build.sh makes both at once, they travel together here, and a
// published package carries both.
//
//   node scripts/vendor.mjs           build the core if it isn't built, then copy
//   node scripts/vendor.mjs --build   build the core again first

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, "..");
const apple = join(pkg, "..", "..", "apple");
const framework = join(apple, "build", "QuietmarkFFI.xcframework");
const sources = join(apple, "Sources");
const bindings = join(sources, "QuietmarkCore", "Generated", "quietmark_ffi.swift");
const vendor = join(pkg, "ios", "Vendor");

if (process.platform !== "darwin") {
  console.error("expo-quietmark: the iOS core builds on macOS only.");
  process.exit(1);
}

if (process.argv.includes("--build") || !existsSync(framework) || !existsSync(bindings)) {
  execFileSync(join(apple, "build.sh"), [], { stdio: "inherit" });
}

rmSync(vendor, { recursive: true, force: true });
mkdirSync(vendor, { recursive: true });
// The macOS slice keeps its versioned layout through relative links, which
// must stay relative.
cpSync(framework, join(vendor, "QuietmarkFFI.xcframework"), {
  recursive: true,
  verbatimSymlinks: true,
});
for (const target of ["QuietmarkCore", "Quietmark"]) {
  const out = join(vendor, "Sources", target);
  mkdirSync(out, { recursive: true });
  for (const name of readdirSync(join(sources, target))) {
    if (name.endsWith(".swift")) cpSync(join(sources, target, name), join(out, name));
  }
}
cpSync(bindings, join(vendor, "Sources", "QuietmarkCore", "quietmark_ffi.swift"));

console.log(`expo-quietmark: vendored into ${vendor}`);
