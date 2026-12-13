#!/usr/bin/env bash
# Build while retaining hashed assets from previous deploys.
#
# Every vite build empties dist/ and emits new hashed chunk names.
# Tabs (or service-worker cached HTML) from before a deploy then
# request chunk files that no longer exist and crash into the root
# error boundary. This wrapper snapshots dist/assets before the
# build and copies back any retained file the new build did not
# produce, so old tabs keep working. File mtimes are preserved end
# to end, so retained generations age out after 7 days instead of
# accumulating forever. Retention failures never fail the build;
# a vite build failure always propagates.
set -u
cd "$(dirname "$0")/.."

SNAPSHOT=".retained-assets/snapshot"

if [ -d dist/assets ]; then
  mkdir -p "$SNAPSHOT"
  cp -rp dist/assets/. "$SNAPSHOT/" 2>/dev/null || true
fi

if [ -d "$SNAPSHOT" ]; then
  find "$SNAPSHOT" -type f -mtime +7 -delete 2>/dev/null || true
  find "$SNAPSHOT" -type d -empty -delete 2>/dev/null || true
fi

npx vite build
BUILD_STATUS=$?
if [ "$BUILD_STATUS" -ne 0 ]; then
  exit "$BUILD_STATUS"
fi

if [ -d "$SNAPSHOT" ] && [ -d dist/assets ]; then
  (cd "$SNAPSHOT" && find . -type f -print0) |
    while IFS= read -r -d '' f; do
      if [ ! -e "dist/assets/$f" ]; then
        mkdir -p "dist/assets/$(dirname "$f")"
        cp -p "$SNAPSHOT/$f" "dist/assets/$f" 2>/dev/null || true
      fi
    done
fi

exit 0
