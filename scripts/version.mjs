// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Max Boksem

// Reads and sets the release version, which lives in several files that
// must agree: the npm packages, the Cargo workspace and its lock
// file, the Expo module's build.gradle, the Android library's
// gradle.properties, which Maven Central gets, the install lines in the
// READMEs, the iOS framework's Info.plist in apple/build.sh, and the
// address Package.swift downloads the iOS core from.
//
//   node scripts/version.mjs                 print the version, or fail if the files disagree
//   node scripts/version.mjs check 1.2.3     fail unless every file says 1.2.3 (a leading v is dropped)
//   node scripts/version.mjs set 1.2.3       write 1.2.3 into every file but Package.swift
//
// Package.swift is left to apple/package.sh, which writes the address
// with the checksum of the core it builds for that version. Until it has,
// the files disagree.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;
const CRATES = ["quietmark", "quietmark-ffi", "quietmark-wasm"];

// Each place is a file and a pattern whose second group is the version.
// Apple takes only numbers in CFBundleShortVersionString, so the plist
// gets the version without a pre-release part.
const places = [
  ...["core", "prosemirror", "tiptap", "react", "react-native"].map((dir) => ({
    file: `packages/${dir}/package.json`,
    pattern: /^(  "version": ")([^"]+)(")/m,
  })),
  { file: "Cargo.toml", pattern: /(\[workspace\.package\]\nversion = ")([^"]+)(")/ },
  ...CRATES.map((name) => ({
    file: "Cargo.lock",
    what: name,
    pattern: new RegExp(`(\\[\\[package\\]\\]\\nname = "${name}"\\nversion = ")([^"]+)(")`),
  })),
  {
    file: "packages/react-native/android/build.gradle",
    what: "version",
    pattern: /^(version = ')([^']+)(')/m,
  },
  {
    file: "packages/react-native/android/build.gradle",
    what: "versionName",
    pattern: /^( +versionName ')([^']+)(')/m,
  },
  { file: "android/gradle.properties", pattern: /^(version=)(\S+)()$/m },
  // The READMEs' install lines, so they name the version a release
  // uploads to Maven Central.
  ...["android/README.md", "README.md"].flatMap((file) =>
    ["quietmark-android", "quietmark-compose"].map((artifact) => ({
      file,
      what: artifact,
      pattern: new RegExp(`("dev\\.quietmark:${artifact}:)([^"]+)(")`),
    })),
  ),
  // The README's Swift Package Manager line, so it names a version whose
  // tag has the package.
  {
    file: "README.md",
    what: "Swift package",
    pattern: /(\.package\(url: "https:\/\/github\.com\/MaxMB15\/Quietmark", from: ")([^"]+)(")/,
  },
  {
    file: "apple/build.sh",
    pattern: /(<key>CFBundleShortVersionString<\/key><string>)([^<]+)(<\/string>)/,
    numeric: true,
  },
  {
    file: "Package.swift",
    pattern: /(^let releasedCore = ".*\/releases\/download\/v)([^/"]+)(\/)/m,
    setBy: "apple/package.sh",
  },
];

function read(place) {
  const text = readFileSync(join(root, place.file), "utf8");
  const match = text.match(place.pattern);
  if (!match) fail(`${place.file}: can't find the version (${place.pattern})`);
  return { text, found: match[2] };
}

function wanted(place, version) {
  return place.numeric ? version.split("-")[0] : version;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const [command, argument] = process.argv.slice(2);

if (command === "set") {
  const version = (argument ?? "").replace(/^v/, "");
  if (!SEMVER.test(version)) fail(`Not a version: "${argument ?? ""}". Use one like 1.2.3 or 1.2.3-beta.1.`);
  const setting = places.filter((place) => !place.setBy);
  for (const place of setting) {
    const { text } = read(place);
    const next = text.replace(place.pattern, `$1${wanted(place, version)}$3`);
    writeFileSync(join(root, place.file), next);
  }
  console.log(`Set ${version} in ${new Set(setting.map((p) => p.file)).size} files.`);
  for (const place of places.filter((place) => place.setBy)) {
    console.log(`${place.file} is next: ${place.setBy} ${version} writes it.`);
  }
  process.exit(0);
}

if (command !== undefined && command !== "check") {
  fail(`Unknown command "${command}". Use no command, check <version> or set <version>.`);
}

// The packages' version is the one the others must match.
const version = read(places[0]).found;
const expected = argument === undefined ? version : argument.replace(/^v/, "");
const wrong = [];
for (const place of places) {
  const { found } = read(place);
  const where = place.what ? `${place.file} (${place.what})` : place.file;
  if (found !== wanted(place, expected)) {
    wrong.push(`  ${where}: ${found}${place.setBy ? ` (${place.setBy} ${expected} writes it)` : ""}`);
  }
}
if (wrong.length > 0) {
  fail(`Expected version ${expected}, but:\n${wrong.join("\n")}`);
}
console.log(version);
