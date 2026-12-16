// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Fills ios/Vendor and android/Vendor with what the native modules build
// from.
//
// ios/Vendor, from apple/ at the repository's root:
//   QuietmarkFFI.xcframework   the Rust core for device and simulator, from apple/build.sh
//   Sources/QuietmarkCore      the model and the generated Swift bindings
//   Sources/Quietmark          the UIKit editor view, without the SwiftUI one
//
// android/Vendor, from android/ at the repository's root:
//   jniLibs/<abi>              the Rust core, from android/build.sh
//   kotlin/                    QuietmarkEditText and the generated Kotlin bindings
//   res/                       the strings it draws and gives a screen reader
//   consumer-rules.pro         what R8 must keep for JNA
//
// The bindings must match the library they were made with: on first use
// they check that every function's checksum agrees with the library's, and
// fail if not. Each build script makes both at once, they travel together
// here, and a published package carries both. Git keeps the Swift bindings,
// which every build of the same source writes alike, and CI checks that a
// build leaves them as they are.
//
//   node scripts/vendor.mjs             build the cores that aren't built, then copy
//   node scripts/vendor.mjs --build     build the cores again first
//   node scripts/vendor.mjs --ios       iOS only (--android: Android only)
//
// The iOS core builds on macOS only. Elsewhere the script fills
// android/Vendor alone, unless --ios asks for iOS.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, "..");
const root = join(pkg, "..", "..");
const args = process.argv.slice(2);
const rebuild = args.includes("--build");
const onlyIos = args.includes("--ios");
const onlyAndroid = args.includes("--android");
const wantIos = onlyIos || !onlyAndroid;
const wantAndroid = onlyAndroid || !onlyIos;

if (wantIos) {
  if (process.platform === "darwin") {
    vendorIos();
  } else if (onlyIos) {
    console.error("@quietmark/react-native: the iOS core builds on macOS only.");
    process.exit(1);
  } else {
    console.log("@quietmark/react-native: skipping iOS, whose core builds on macOS only.");
  }
}
if (wantAndroid) vendorAndroid();

function vendorIos() {
  const apple = join(root, "apple");
  // apple/build.sh wraps one framework per target. The module is for iOS,
  // so its XCFramework leaves out the macOS one, which only the Swift
  // package's tests use.
  const frameworks = ["aarch64-apple-ios", "aarch64-apple-ios-sim"].map((target) =>
    join(apple, "build", "frameworks", target, "QuietmarkFFI.framework"),
  );
  const sources = join(apple, "Sources");
  const bindings = join(sources, "QuietmarkCore", "Generated", "quietmark_ffi.swift");
  const vendor = join(pkg, "ios", "Vendor");

  if (rebuild || !frameworks.every((framework) => existsSync(framework)) || !existsSync(bindings)) {
    execFileSync(join(apple, "build.sh"), [], { stdio: "inherit" });
  }

  rmSync(vendor, { recursive: true, force: true });
  mkdirSync(vendor, { recursive: true });
  execFileSync(
    "xcodebuild",
    [
      "-create-xcframework",
      ...frameworks.flatMap((framework) => ["-framework", framework]),
      "-output",
      join(vendor, "QuietmarkFFI.xcframework"),
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  // The SwiftUI view is for apps that add the Swift package. The module
  // hosts the UIKit view itself.
  const skip = new Set(["QuietmarkEditor.swift"]);
  for (const target of ["QuietmarkCore", "Quietmark"]) {
    const out = join(vendor, "Sources", target);
    mkdirSync(out, { recursive: true });
    for (const name of readdirSync(join(sources, target))) {
      if (name.endsWith(".swift") && !skip.has(name)) cpSync(join(sources, target, name), join(out, name));
    }
  }
  cpSync(bindings, join(vendor, "Sources", "QuietmarkCore", "quietmark_ffi.swift"));

  console.log(`@quietmark/react-native: vendored into ${vendor}`);
}

function vendorAndroid() {
  const android = join(root, "android");
  const generated = join(android, "generated");
  const jniLibs = join(generated, "jniLibs");
  const bindings = join(generated, "kotlin");
  const vendor = join(pkg, "android", "Vendor");

  if (rebuild || !existsSync(jniLibs) || !existsSync(bindings)) {
    execFileSync(join(android, "build.sh"), [], { stdio: "inherit" });
  }

  rmSync(vendor, { recursive: true, force: true });
  mkdirSync(vendor, { recursive: true });
  cpSync(jniLibs, join(vendor, "jniLibs"), { recursive: true });
  cpSync(join(android, "src", "main", "kotlin"), join(vendor, "kotlin"), { recursive: true });
  cpSync(bindings, join(vendor, "kotlin"), { recursive: true });
  cpSync(join(android, "src", "main", "res"), join(vendor, "res"), { recursive: true });
  cpSync(join(android, "consumer-rules.pro"), join(vendor, "consumer-rules.pro"));

  console.log(`@quietmark/react-native: vendored into ${vendor}`);
}
