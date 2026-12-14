#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Max Boksem
#
# Runs a release from dev, from the version bump to npm's approval.
#
#   scripts/release.sh 0.2.0             the whole release
#   scripts/release.sh --approve 0.2.0   only approve 0.2.0's staged versions
#
# The whole release:
#   1. writes the version into every file (scripts/version.mjs), commits
#      "chore: 0.2.0" on dev and pushes it;
#   2. waits for CI on that commit;
#   3. merges dev into main, pushes main, tags v0.2.0 and pushes the tag
#      (a pre-release such as 0.2.0-next.0 is tagged on dev instead, and
#      npm gets it under the next tag);
#   4. waits for the release workflow, which stages the npm packages;
#   5. approves each staged version, @quietmark/core first, so no package goes
#      out before the one it depends on. npm asks for 2FA on each, through
#      a link to open in a browser.
#
# Needs dev checked out, clean and matching origin/dev, gh signed in to
# GitHub and npm signed in (npm login). Approving needs npm 11.21 or later;
# with an older npm the script runs that version through npx.
#
# If a step fails, fix the cause and finish by hand from that step, as
# RELEASING.md describes. A failed or expired approval is retried with
# --approve.

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
# In the order they depend on each other.
packages=(@quietmark/core @quietmark/prosemirror @quietmark/tiptap @quietmark/react @quietmark/react-native)

die() {
  echo "release: $*" >&2
  exit 1
}

approve_only=0
if [[ "${1:-}" == "--approve" ]]; then
  approve_only=1
  shift
fi
if [[ $# -ne 1 ]]; then
  echo "Usage: scripts/release.sh [--approve] <version>" >&2
  exit 2
fi
version="${1#v}"

# npm stage arrived in npm 11.21.
npm_stage() {
  if npm stage --help >/dev/null 2>&1; then
    npm stage "$@"
  else
    npx -y npm@11.21.3 stage "$@"
  fi
}

# The id and status of a package's staged version, or nothing. npm stage
# list prints one block per staged version, with id, version and status
# lines.
stage_entry() {
  npm_stage list "$1" 2>/dev/null | sed $'s/\x1b\\[[0-9;]*m//g' |
    awk -v want="$version" '
      /^id: / { id = $2 }
      /^version: / { v = $2 }
      /^status: / { if (v == want) print id, $2 }' |
    head -n 1
}

# The id of a package's staged version once npm can approve it, or nothing.
# npm validates a version for a few minutes after the workflow stages it.
staged_id() {
  local entry
  for _ in $(seq 1 60); do
    entry="$(stage_entry "$1")"
    case "${entry#* }" in
      staged)
        echo "${entry%% *}"
        return
        ;;
      validating) sleep 10 ;;
      *) return ;;
    esac
  done
}

# The run a workflow started for a commit, once GitHub lists it.
run_for() {
  local id
  for _ in $(seq 1 60); do
    id="$(gh run list --workflow "$1" --commit "$2" --limit 1 \
      --json databaseId --jq '.[0].databaseId // empty' 2>/dev/null || true)"
    if [[ -n "$id" ]]; then
      echo "$id"
      return
    fi
    sleep 5
  done
  die "GitHub started no $1 run for $2"
}

watch_run() {
  local url
  url="$(gh run view "$1" --json url --jq .url)"
  echo "   $url"
  gh run watch "$1" --exit-status --interval 30 >/dev/null || die "$2 failed: $url"
}

approve() {
  for name in "${packages[@]}"; do
    if [[ -n "$(npm view "$name@$version" version 2>/dev/null)" ]]; then
      echo "$name@$version is already on npm"
      continue
    fi
    id="$(staged_id "$name")"
    [[ -n "$id" ]] || die "$name@$version isn't staged on npm"
    echo "== Approving $name@$version"
    npm_stage approve "$id" --yes
  done
  echo "Every package is on npm at $version."
}

npm whoami >/dev/null 2>&1 || die "npm doesn't know you; run npm login first"

if [[ "$approve_only" -eq 1 ]]; then
  approve
  exit 0
fi

command -v gh >/dev/null || die "needs the GitHub CLI, gh"
gh auth status >/dev/null 2>&1 || die "gh isn't signed in; run gh auth login"
[[ "$(git branch --show-current)" == dev ]] || die "check out dev first"
[[ -z "$(git status --porcelain)" ]] || die "dev has changes that aren't committed"
git fetch -q origin
[[ "$(git rev-parse HEAD)" == "$(git rev-parse origin/dev)" ]] ||
  die "dev doesn't match origin/dev; pull or push first"
if git rev-parse -q --verify "refs/tags/v$version" >/dev/null ||
  git ls-remote --exit-code --tags origin "refs/tags/v$version" >/dev/null 2>&1; then
  die "v$version is already tagged"
fi
[[ "$(node scripts/version.mjs)" != "$version" ]] || die "the files already say $version"

echo "== Setting $version on dev"
node scripts/version.mjs set "$version"
git commit -q -am "chore: $version"
git push -q origin dev

echo "== Waiting for CI"
watch_run "$(run_for ci.yml "$(git rev-parse HEAD)")" CI

if [[ "$version" == *-* ]]; then
  # A pre-release leaves main alone: main holds released versions only.
  # publish.sh stages it under npm's next tag.
  echo "== Tagging v$version on dev"
else
  echo "== Merging dev into main and tagging v$version"
  git checkout -q main
  git merge -q --ff-only origin/main
  git merge -q --no-ff dev -m "Merge branch 'dev' into main for $version"
  git push -q origin main
fi
git tag -a "v$version" -m "$version"
git push -q origin "v$version"
git checkout -q dev

echo "== Waiting for the release workflow to stage the packages"
watch_run "$(run_for release.yml "$(git rev-parse "v$version^{commit}")")" "The release workflow"

approve
