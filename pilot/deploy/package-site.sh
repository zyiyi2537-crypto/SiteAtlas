#!/usr/bin/env bash
# Assemble pilot/deploy/site/ on the server: sparse-fetch the pinned
# Payload source (same recipe as the pilot CI workflow) and overlay the
# candidate's bound files from candidate-files/ (sha256-verified against
# the candidate's binding record at packaging time).
# Idempotent: an existing site/ tree is left untouched.
set -eu
cd "$(dirname "$0")"

if [ -f site/package.json ]; then
  echo "site/ already assembled — leaving it untouched"
  exit 0
fi

LOCK="../../sources/payload-website.lock.json"
[ -f "$LOCK" ] || { echo "cannot find $LOCK — run from the SiteAtlas repo checkout" >&2; exit 1; }
COMMIT="$(sed -n 's/.*"commit"[[:space:]]*:[[:space:]]*"\([0-9a-f]\{40\}\)".*/\1/p' "$LOCK" | head -1)"
[ -n "$COMMIT" ] || { echo "could not parse pinned commit from $LOCK" >&2; exit 1; }
echo "pinned Payload commit: $COMMIT"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git init --quiet "$TMP/src"
git -C "$TMP/src" remote add origin https://github.com/payloadcms/payload.git
git -C "$TMP/src" -c protocol.version=2 fetch --quiet --no-tags --depth=1 --filter=blob:none origin "$COMMIT"
git -C "$TMP/src" sparse-checkout init --no-cone
git -C "$TMP/src" sparse-checkout set --no-cone -- templates/website packages LICENSE.md package.json pnpm-workspace.yaml pnpm-lock.yaml .node-version .nvmrc tsconfig.json
git -C "$TMP/src" checkout --quiet --detach "$COMMIT"
test "$(git -C "$TMP/src" rev-parse HEAD)" = "$COMMIT"

mkdir -p site
cp -a "$TMP/src/." site/
rm -rf site/.git
# Overlay the candidate's bound files (pages + manifest + SOURCES.md).
cp -a candidate-files/. site/templates/website/
test -f site/package.json
test -f site/templates/website/package.json
echo "site/ assembled: pinned source $COMMIT + candidate overlay ($(find candidate-files -type f | wc -l) files)"
