#!/usr/bin/env bash
#
# The `served-root` stage of the Dockerfile (S19.7): derives the release identity, writes
# version.json and runs scripts/ci/build-served-root.mjs into /srv/website, with the previous
# release's image root as predecessor when the `predecessor` build context supplied one
# (/predecessor holds that image's filesystem, empty otherwise). Inputs are the Dockerfile ARGs
# as environment variables: COMMIT_SHA, SOURCE_DATE, PREDECESSOR_DIGEST,
# PREDECESSOR_END_OF_SERVICE, PREDECESSOR_ABORTED (1 marks it aborted before user weight). Runs inside the build only (cwd /app).
set -euo pipefail

release="${COMMIT_SHA:-unknown}"
# The commit is either `unknown` (a build with no commit, or a CI publish: the org reusable
# workflow passes no build args, docs/serving.md "Gaps against the org workflows") or a full
# 40-character lowercase SHA. Anything else is refused rather than written into version.json.
if [ "$release" != unknown ] && ! [[ "$release" =~ ^[0-9a-f]{40}$ ]]; then
  echo "COMMIT_SHA must be 'unknown' or a 40-character lowercase hex commit SHA" >&2
  exit 1
fi
if [ "$release" = unknown ]; then
  # A bare `docker build` has no commit: name the release by its home page so two builds never
  # share a retention entry.
  home_page_hash="$(sha256sum out/index.html)"
  release="unknown-$(printf '%.16s' "$home_page_hash")"
fi
date="${SOURCE_DATE:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
version="$(node -p "require('./package.json').version")"
# JSON-encoded by node, so no value can break the document.
VERSION="$version" COMMIT="${COMMIT_SHA:-unknown}" BUILT_AT="$date" node -e \
  'process.stdout.write(JSON.stringify({version: process.env.VERSION, commit: process.env.COMMIT, builtAt: process.env.BUILT_AT}) + "\n")' > out/version.json

# The build stage makes the export for the test stacks; this makes it the public one, and fails on
# any internal host left in it.
node scripts/ci/prepare-public-export.mjs out contracts/user-service/openapi.json

mkdir -p /srv/website
args=(out /srv/website/site --manifest /srv/website/retention-manifest.json
  --release "$release" --release-date "$date")

predecessor_manifest=/predecessor/srv/website/retention-manifest.json
# Fails closed: a predecessor that was asked for (a digest) or supplied (a non-empty
# /predecessor) but carries no retention manifest would otherwise build an image with no
# retained chunks, silently dropping the previous releases' assets from the lineage.
if [ -f "$predecessor_manifest" ]; then
  if [ -z "${PREDECESSOR_DIGEST:-}" ]; then
    echo "PREDECESSOR_DIGEST is required when a predecessor image is supplied" >&2
    exit 1
  fi
  args+=(--predecessor /predecessor/srv/website/site
    --predecessor-manifest "$predecessor_manifest"
    --predecessor-digest "$PREDECESSOR_DIGEST")
  if [ -n "${PREDECESSOR_END_OF_SERVICE:-}" ]; then
    args+=(--predecessor-end-of-service "$PREDECESSOR_END_OF_SERVICE")
  fi
  if [ "${PREDECESSOR_ABORTED:-}" = 1 ]; then
    args+=(--predecessor-aborted)
  fi
elif [ -n "${PREDECESSOR_DIGEST:-}" ] || [ -n "$(ls -A /predecessor 2>/dev/null)" ]; then
  echo "the predecessor image has no $predecessor_manifest: refusing to build without its retained chunks" >&2
  exit 1
fi

node scripts/ci/build-served-root.mjs "${args[@]}"
