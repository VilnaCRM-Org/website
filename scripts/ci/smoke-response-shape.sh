#!/usr/bin/env bash
# Post-deploy negative-path smoke test (issue #363): probes a URI that must not
# exist and grades the response shape, since a 500-vs-404 or a missing
# content-type here has repeatedly reached production undetected.
#
# The 404 SHAPE always blocks. Three more checks read what the server and the edge are configured
# to send: the names of the security headers on the 404, the cache-control of a page and of a
# hashed asset, and `--expect-noindex`. They warn, and `--strict` makes them block (S19.4),
# together with every reason for which one of them could not be judged. The header VALUES are
# the subject of `make lint-headers-live`.
#
# `--expect-indexable` is for the public site: it always blocks when `/` tells the search engines to
# leave the site out, in a header or in the page. It excludes `--expect-noindex`.
#
# The BRANDED body (issue #329) blocks only under --require-branded: a well-formed 404 can still
# be the wrong document, and only the generated one (config/serving/404.html) carries
# SMOKE_404_MARKER. `make smoke-prod` and the scheduled uptime check pass --require-branded,
# --strict and --expect-indexable.
#
# Usage: smoke-response-shape.sh <base-url> [--expect-noindex | --expect-indexable]
#   [--require-branded] [--strict]
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=site-probe.sh
source "$(dirname "${BASH_SOURCE[0]}")/site-probe.sh"

USAGE='usage: smoke-response-shape.sh <base-url> [--expect-noindex | --expect-indexable] [--require-branded] [--strict]'

BASE_URL="${1:-}"
EXPECT_NOINDEX=0
EXPECT_INDEXABLE=0
REQUIRE_BRANDED=0
STRICT=0
# Unknown flags are refused, not ignored: a mistyped --require-branded would
# otherwise quietly downgrade the blocking assertion to a warning.
for flag in "${@:2}"; do
  case "$flag" in
    --expect-noindex) EXPECT_NOINDEX=1 ;;
    --expect-indexable) EXPECT_INDEXABLE=1 ;;
    --require-branded) REQUIRE_BRANDED=1 ;;
    --strict) STRICT=1 ;;
    *)
      echo "::error::unknown argument '${flag}'; ${USAGE}"
      exit 2
      ;;
  esac
done

if [ "$EXPECT_NOINDEX" -eq 1 ] && [ "$EXPECT_INDEXABLE" -eq 1 ]; then
  echo "::error::--expect-noindex and --expect-indexable exclude each other; ${USAGE}"
  exit 2
fi

if [ -z "$BASE_URL" ]; then
  echo "::error::${USAGE}"
  exit 2
fi

# The <title> text of the generated config/serving/404.html, matched as a
# case-insensitive FIXED string. Not bare "VilnaCRM": the homepage carries the
# brand too. `:-`, so an empty
# override falls back to the default rather than matching every body.
SMOKE_404_MARKER="${SMOKE_404_MARKER:-Page not found - VilnaCRM}"
# grep -F reads a multi-line pattern as one pattern PER LINE, and an empty line
# matches everything, so a marker with a newline in it could pass vacuously.
case "$SMOKE_404_MARKER" in
  *$'\n'*)
    echo "::error::SMOKE_404_MARKER must be a single line"
    exit 2
    ;;
esac

# Strip a trailing slash: `//path` is a different path than the one under test.
base="${BASE_URL%/}"

# Retries, not a single shot: a rollout is still replacing pods when a release is
# probed (same shape as the positive-path probes in make smoke-prod).
SMOKE_ATTEMPTS="${SMOKE_ATTEMPTS:-12}"
SMOKE_DELAY="${SMOKE_DELAY:-15}"

# Timestamped so a cached negative response from an earlier run is never what
# gets graded.
SMOKE_NONEXISTENT_PATH="${SMOKE_NONEXISTENT_PATH:-/smoke-nonexistent-$(date +%s)-$$}"

# Shared source of truth with `make lint-headers` and the positive-path check.
SECURITY_HEADERS_POLICY="${SECURITY_HEADERS_POLICY:-config/security-headers.json}"

# Overridable so bats can exercise the missing-jq branch without stripping jq off
# PATH (which would take curl and mktemp with it too).
JQ_BIN="${JQ_BIN:-jq}"

url="${base}${SMOKE_NONEXISTENT_PATH}"
work="$(mktemp -d)"
# Trap INT/TERM too, not just EXIT: a cancelled job signals during the retry sleep,
# and a handler that only cleaned up would return control to the grading code with
# $body already deleted. 128+signal is the conventional exit status for each.
trap 'rm -rf "$work"' EXIT
trap 'rm -rf "$work"; exit 130' INT
trap 'rm -rf "$work"; exit 143' TERM
body="$work/body.out"
head="$work/headers.out"

# EVERY value for `name`, one per line: a response can legitimately carry a header
# twice (one from the server, one from the edge), and grading only the
# first copy can hide either a good or a bad value behind the other.
# `|| true`: grep's exit 1 on a missing header would abort under `set -e pipefail`.
header_values() {
  local name="$1"
  local file="${2:-$head}"
  grep -i "^${name}:" "$file" | cut -d: -f2- | sed 's/^ *//' || true
}

header_value() {
  local name="$1"
  local file="${2:-$head}"
  header_values "$name" "$file" | head -n 1
}

fetch() {
  local code
  # `-s` not `-f`: a 404 is expected here, and `--fail` would suppress the body and
  # headers this script grades. curl still writes `%{http_code}` (`000`) on a
  # transport failure and then exits non-zero, so `|| echo '000'` would double the
  # code (`got 000000`) — capture it and default only when empty.
  code="$(site_curl -s -o "$body" -D "$head" -w '%{http_code}' --max-time 15 "$url" 2>/dev/null || true)"
  printf '%s' "${code:-000}"
}

# `-e`: a marker that starts with `-` is a pattern, not an option.
has_marker() {
  grep -qiF -e "$SMOKE_404_MARKER" "$body"
}

# Never the last word: every check still runs, so one run reports everything.
failed=0
report_failure() {
  echo "::error::$1"
  failed=1
}

# A gap of a check that blocks only under --strict.
report_gap() {
  if [ "$STRICT" -eq 1 ]; then
    report_failure "$1"
  else
    echo "::warning::$1"
  fi
}

# Directives of X-Robots-Tag or of a robots meta tag, one per line on stdin and out: comma-split,
# lower case, without the name of a crawler in front (`googlebot: noindex`). The directives that
# carry a value go first: the `none` of `max-image-preview:none` does not keep the page out.
robots_directives() {
  tr '[:upper:]' '[:lower:]' | tr ',' '\n' |
    sed -E '/^([^:]*:)?[[:space:]]*(max-image-preview|max-snippet|max-video-preview|unavailable_after)[[:space:]]*:/d' |
    sed 's/^[^:]*://; s/^[[:space:]]*//; s/[[:space:]]*$//'
}

echo "Probing the negative path: ${url}"

status=''
gaps=''
for attempt in $(seq 1 "$SMOKE_ATTEMPTS"); do
  : > "$body"
  : > "$head"
  status="$(fetch)"
  tr -d '\r' < "$head" > "$head.clean" && mv "$head.clean" "$head"

  gaps=''
  [ "$status" = '404' ] || gaps="${gaps}status: expected 404, got ${status}; "
  [ -s "$body" ] || gaps="${gaps}body: expected a non-empty 404 page; "
  # content-type, case-insensitive (RFC 9110) and whole-value, not a prefix
  # (`text/htmlish` must not pass). Every value must match, not just one: a
  # response carrying `text/html` alongside `application/octet-stream` is the
  # exact ambiguity that made Safari download the 404 (#235).
  content_types="$(header_values 'content-type' | tr '[:upper:]' '[:lower:]')"
  if [ -z "$content_types" ] ||
    printf '%s\n' "$content_types" | grep -qvE '^text/html[[:space:]]*(;.*)?$'; then
    gaps="${gaps}content-type: expected text/html, got '$(site_header "$head" content-type)'; "
  fi
  # Inside the retry loop, so a rollout in progress gets the same budget as the
  # shape. An empty body is already a gap above.
  if [ "$REQUIRE_BRANDED" -eq 1 ] && [ -s "$body" ] && ! has_marker; then
    gaps="${gaps}body: expected the branded 404 (no case-insensitive match for '${SMOKE_404_MARKER}'); "
  fi

  if [ -z "$gaps" ]; then
    echo "✓ ${url} returned a well-formed 404 (status, body, content-type)"
    break
  fi

  echo "… negative path not ready (attempt ${attempt}/${SMOKE_ATTEMPTS}): ${gaps}"
  [ "$status" = '404' ] || echo "  answered by: $(site_answered_by "$head")"
  if [ "$attempt" -lt "$SMOKE_ATTEMPTS" ]; then
    sleep "$SMOKE_DELAY"
  fi
done

if [ -n "$gaps" ]; then
  echo "::error::${url} — ${gaps}"
  exit 1
fi

if has_marker; then
  echo "✓ ${url} is the branded 404 (matched '${SMOKE_404_MARKER}')"
else
  echo "::warning::${url} is not the branded 404 (no case-insensitive match for '${SMOKE_404_MARKER}'); config/serving/404.html did not answer — see docs/deployment-runbook.md"
fi

# --- The security headers on the 404 response ----------------------------------

# Materialised before the loop, not piped in: a process substitution's exit status
# is not the `while`'s, so a missing/unreadable/truncated policy would each feed
# the loop zero lines and drop the check silently.
if ! command -v "$JQ_BIN" > /dev/null 2>&1; then
  report_gap "${JQ_BIN} is not installed; skipped the header check"
elif ! policy_headers="$("$JQ_BIN" -r '.headers | keys[]' "$SECURITY_HEADERS_POLICY" 2> /dev/null)"; then
  report_gap "${SECURITY_HEADERS_POLICY} is unreadable or is not valid JSON; skipped the header check"
elif [ -z "$policy_headers" ]; then
  report_gap "${SECURITY_HEADERS_POLICY} declares no headers; skipped the header check"
else
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    if [ -z "$(header_value "$name")" ]; then
      report_gap "${url} is missing the ${name} header; neither the server nor the edge put it on the 404"
    fi
  done <<< "$policy_headers"
fi

# --- The probed origin must not be indexable, when asked ----------------------

if [ "$EXPECT_NOINDEX" -eq 1 ]; then
  robots="$(site_header "$head" x-robots-tag)"
  # Whole-token match across every occurrence: the header is a directive LIST, and a
  # substring test would accept `noindexing`. A rule for one crawler does not protect the origin.
  if header_values 'x-robots-tag' |
    tr '[:upper:]' '[:lower:]' |
    tr ',' '\n' |
    sed 's/^[[:space:]]*//; s/[[:space:]]*$//' |
    grep -qx 'noindex'; then
    echo "✓ ${url} carries X-Robots-Tag: ${robots}"
  else
    report_gap "${url} is not noindexed (X-Robots-Tag: ${robots}); this origin must not be indexable"
  fi
fi

# --- The cache-control contract in docs/cdn-cache-strategy.md ------------------
#
# config/serving-policy.json owns the two cache classes. This reads them back over
# the public path: class 2 (un-hashed document, sampled at `/`) and class 1
# (content-addressed `/_next/static/**` asset, discovered from `/`'s HTML since the
# hash can't be hardcoded). Directive PRESENCE is graded, not an exact string,
# because a cache in front of the server may rewrite the order.

# Comma-split, trimmed, lower-cased directive tokens, one per line, so
# `Public,max-age=0,  must-revalidate` and `public, must-revalidate, max-age=0`
# read the same.
cache_control_directives() {
  local file="$1"
  header_values 'cache-control' "$file" |
    tr ',' '\n' |
    tr '[:upper:]' '[:lower:]' |
    sed 's/^[[:space:]]*//; s/[[:space:]]*$//' |
    grep -v '^$' || true
}

# Prints the required directives (comma-separated in `$2`) missing from `$1`'s
# cache-control, or nothing when all are present.
missing_cache_control_directives() {
  local file="$1"
  local required_csv="$2"
  local -a required
  IFS=',' read -r -a required <<< "$required_csv"
  local present missing='' want
  present="$(cache_control_directives "$file")"
  for want in "${required[@]}"; do
    printf '%s\n' "$present" | grep -qFx "$want" || missing="${missing}${want}, "
  done
  printf '%s' "${missing%, }"
}

root_head="$work/root-headers.out"
root_body="$work/root-body.out"
asset_head="$work/asset-headers.out"
# Prints the status code. `$1` is the path, `$2` the header file, the rest are curl
# arguments.
fetch_page() {
  local path="$1" headers="$2" code
  shift 2
  : > "$headers"
  code="$(site_curl -s -D "$headers" -w '%{http_code}' --max-time 15 "$@" "${base}${path}" 2>/dev/null || true)"
  tr -d '\r' < "$headers" > "$headers.clean" && mv "$headers.clean" "$headers"
  printf '%s' "${code:-000}"
}

# The page and the asset are asked again as a pair, not one by one: during a canary `/` can come from
# the new release and the asset request can reach the old one, which does not have that file.
for attempt in $(seq 1 "$SMOKE_ATTEMPTS"); do
  asset_path=''
  asset_status=''
  : > "$root_body"
  root_status="$(fetch_page / "$root_head" -o "$root_body")"
  if [ "$root_status" = '200' ]; then
    # Bounded character class, not a hardcoded filename: the asset is content-hashed
    # per build. One live sample is enough.
    asset_path="$(grep -aoE '/_next/static/[A-Za-z0-9_./-]+\.(js|css)' "$root_body" | sort -u | head -n 1 || true)"
    [ -n "$asset_path" ] || break
    # `-I`: only the headers are graded here.
    asset_status="$(fetch_page "$asset_path" "$asset_head" -o /dev/null -I)"
    [ "$asset_status" != '200' ] || break
  fi
  echo "… / answered ${root_status} and its asset ${asset_status:-was not asked for} (attempt ${attempt}/${SMOKE_ATTEMPTS})"
  if [ "$attempt" -lt "$SMOKE_ATTEMPTS" ]; then
    sleep "$SMOKE_DELAY"
  fi
done

if [ "$root_status" != '200' ]; then
  report_gap "${base}/ returned ${root_status} instead of 200 ($(site_answered_by "$root_head")); skipped the cache-control check"
else
  class2_missing="$(missing_cache_control_directives "$root_head" 'public,max-age=0,must-revalidate')"
  if [ -n "$class2_missing" ]; then
    report_gap "${base}/ is missing cache-control directive(s): ${class2_missing}; class 2 (un-hashed documents) expects public, max-age=0, must-revalidate — see docs/cdn-cache-strategy.md"
  else
    echo "✓ ${base}/ carries the class-2 cache-control (public, max-age=0, must-revalidate)"
  fi

  if [ -z "$asset_path" ]; then
    report_gap "found no /_next/static/**.(js|css) reference in ${base}/'s HTML; skipped the class-1 cache-control check"
  else
    if [ "$asset_status" != '200' ]; then
      report_gap "${base}${asset_path} returned ${asset_status} instead of 200 ($(site_answered_by "$asset_head")); skipped the class-1 cache-control check"
    else
      class1_missing="$(missing_cache_control_directives "$asset_head" 'public,max-age=31536000,immutable')"
      if [ -n "$class1_missing" ]; then
        report_gap "${base}${asset_path} is missing cache-control directive(s): ${class1_missing}; class 1 (content-addressed assets) expects public, max-age=31536000, immutable — see docs/cdn-cache-strategy.md"
      else
        echo "✓ ${base}${asset_path} carries the class-1 cache-control (public, max-age=31536000, immutable)"
      fi
    fi
  fi
fi

# --- The public site must be indexable, when asked ------------------------------

if [ "$EXPECT_INDEXABLE" -eq 1 ]; then
  if [ "$root_status" != '200' ]; then
    report_failure "${base}/ returned ${root_status} instead of 200; cannot tell whether it may be indexed"
  elif [ ! -s "$root_body" ]; then
    report_failure "${base}/ returned 200 with an empty body; cannot tell whether it may be indexed"
  else
    # Any attribute order, quoting and letter case, and a tag may span lines. `-a`, the C locale and
    # the NUL in `tr`: one byte that is no text must not hide the tag.
    meta_directives="$(tr '\n\0' '  ' < "$root_body" |
      LC_ALL=C grep -aoiE '<meta[[:space:]][^>]*>' |
      LC_ALL=C grep -aiE "[[:space:]]name[[:space:]]*=[[:space:]]*[\"']?(robots|googlebot|bingbot)([\"'[:space:]/>])" |
      LC_ALL=C sed -nE "s/.*[[:space:]]content[[:space:]]*=[[:space:]]*(\"([^\"]*)\"|'([^']*)'|([^[:space:]\"'>\/]+)).*/\2\3\4/Ip" |
      robots_directives || true)"
    header_directives="$(header_values 'x-robots-tag' "$root_head" | robots_directives)"
    blocked_by=''
    if grep -qxE 'noindex|none' <<< "$header_directives"; then
      blocked_by="X-Robots-Tag: $(site_header "$root_head" x-robots-tag)"
    elif grep -qxE 'noindex|none' <<< "$meta_directives"; then
      blocked_by='the robots meta tag of the page'
    fi
    if [ -n "$blocked_by" ]; then
      report_failure "${base}/ tells the search engines not to index it (${blocked_by})"
    else
      echo "✓ ${base}/ may be indexed"
    fi
  fi
fi

if [ "$failed" -eq 1 ]; then
  echo "::error::${base} does not send what it must (see the errors above)"
  exit 1
fi
