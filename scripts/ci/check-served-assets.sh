#!/usr/bin/env bash
# Blocks the first serve of a release when a page or a hashed asset is missing (S19.6;
# docs/runbooks/first-serve.md). Works on the public site and on a pod or Service reached through
# `kubectl port-forward`, so it can run before the route is handed over.
#
# It requests every route of config/routes.json, then every /_next/static/ file that those pages or
# the build manifest name. A page must answer 200, an asset 200 with an `immutable` cache header and
# a body. Chunks that only the script loader names are out of its sight: the image build copies the
# export as a whole (scripts/ci/build-served-root.mjs).
#
# With a commit, /version.json must name it.
#
# With PAGES_URL, the pages and the build manifest come from that other site, and only the assets are
# asked from <base-url>. So test can be asked for the files of the release that prod still serves:
# an image must hold them, or an open page of that release breaks (S19.10).
#
# With ASSETS_OUT, the list of assets is written to that file, for `make drill-check-page` (S19.13).
#
# Usage: check-served-assets.sh <base-url> [<commit>]
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=site-probe.sh
source "$(dirname "${BASH_SOURCE[0]}")/site-probe.sh"

if [ $# -lt 1 ] || [ $# -gt 2 ] || [ -z "$1" ]; then
  echo "::error::usage: check-served-assets.sh <base-url> [<commit>]"
  exit 2
fi
base="${1%/}"
commit="${2:-}"
if [ -n "$commit" ] && ! [[ "$commit" =~ ^[0-9a-f]{40}$ ]]; then
  echo "::error::the commit must be a 40-character lowercase SHA: ${commit}"
  exit 2
fi

pages_base="${PAGES_URL:-$base}"
pages_base="${pages_base%/}"
if ! [[ "$pages_base" =~ ^https?://[^/]+$ ]]; then
  echo "::error::PAGES_URL must be the address of a site, without a path"
  exit 2
fi

routes_file="${ROUTES_FILE:-config/routes.json}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failures=0

fail() {
  echo "::error::$*"
  failures=$((failures + 1))
}

# Saves the body and the headers of path $1 of site $2; prints the status, `000` when there is no answer. The exit
# status of curl follows when the transfer failed, so a body that breaks off is never a plain `200`.
# Who answered follows any other status.
fetch() {
  local code rc=0
  : > "$work/headers"
  code="$(site_curl -s --max-time 20 --retry 2 --retry-connrefused -o "$work/body" -D "$work/headers" \
    -w '%{http_code}' "$2$1" 2> /dev/null)" || rc=$?
  code="${code:-000}"
  [ "$rc" -eq 0 ] || code="${code} (curl exit ${rc})"
  [ "${code%% *}" = 200 ] || code="${code} ($(site_answered_by "$work/headers"))"
  printf '%s' "$code"
}

# /offline is precached by the service worker under its file name and has no route of its own.
routes="$(jq -r 'to_entries[] | if .key == "/offline" then .value else .key end' "$routes_file")"
[ -n "$routes" ] || { echo "::error::${routes_file} names no route"; exit 1; }

: > "$work/assets"
[ -z "${ASSETS_OUT:-}" ] || rm -f -- "$ASSETS_OUT"
while IFS= read -r route; do
  : > "$work/body"
  status="$(fetch "$route" "$pages_base")"
  if [ "$status" != 200 ]; then
    fail "page ${route}: expected 200, got ${status}"
    continue
  fi
  grep -oE '/_next/static/[A-Za-z0-9_.~/-]+' "$work/body" >> "$work/assets" ||
    fail "page ${route}: names no file under /_next/static/"
done <<< "$routes"

# Without a manifest the chunks that only it names go unchecked, so that is a failure of its own.
manifests="$(grep '/_buildManifest\.js$' "$work/assets" | sort -u || true)"
[ -n "$manifests" ] || fail "no page names a build manifest"

while IFS= read -r manifest; do
  [ -n "$manifest" ] || continue
  : > "$work/body"
  # A failure counts here too: the asset loop asks again and could get an answer, but it does not
  # collect the chunks that only the manifest names.
  status="$(fetch "$manifest" "$pages_base")"
  if [ "$status" != 200 ] || [ ! -s "$work/body" ]; then
    fail "build manifest ${manifest}: expected 200 and a body, got ${status}"
    continue
  fi
  grep -oE 'static/[A-Za-z0-9_.~/-]+\.(js|css)' "$work/body" | sed 's|^|/_next/|' >> "$work/assets" || true
done <<< "$manifests"

assets="$(sort -u "$work/assets")"
# A list with holes would make a later drill look better than it was.
if [ -n "${ASSETS_OUT:-}" ] && [ "$failures" -eq 0 ]; then
  printf '%s\n' "$assets" > "$ASSETS_OUT"
fi
count=0
while IFS= read -r asset; do
  [ -n "$asset" ] || continue
  count=$((count + 1))
  : > "$work/body"
  status="$(fetch "$asset" "$base")"
  if [ "$status" != 200 ]; then
    fail "asset ${asset}: expected 200, got ${status}"
  elif [ ! -s "$work/body" ]; then
    fail "asset ${asset}: empty body"
  elif ! grep -qiE '^cache-control:.*immutable' "$work/headers"; then
    fail "asset ${asset}: no immutable cache-control"
  fi
done <<< "$assets"

if [ -n "$commit" ]; then
  : > "$work/body"
  status="$(fetch /version.json "$base")"
  served="$(jq -r '.commit // empty' "$work/body" 2> /dev/null || true)"
  [ "$status" = 200 ] && [ "$served" = "$commit" ] ||
    fail "/version.json: expected commit ${commit}, got '${served:-<none>}' (status ${status})"
fi

if [ "$failures" -gt 0 ]; then
  echo "${failures} problem(s) at ${base}: do not serve this release"
  exit 1
fi
echo "✓ ${base}: $(grep -c . <<< "$routes") pages and ${count} hashed assets answer${PAGES_URL:+ (pages of ${pages_base})}"
