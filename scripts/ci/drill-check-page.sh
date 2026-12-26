#!/usr/bin/env bash
# The part of a rollback drill that a visitor with an open page would see (S19.13;
# docs/runbooks/release.md, "Drills"). It asks a site for the hashed files that a page of another
# release names, and writes a record in Markdown. `make drill-open-page` saves the list before.
#
# A 404 is counted and does not fail the drill: an older image does not hold the files of a newer one,
# which is accepted (risk R-16). Any other answer than 200 or 404 fails, and so does a 404 that a
# cache may keep: it would outlive the rollback.
#
# It sends only GET. It starts, stops and changes nothing.
#
# Usage: drill-check-page.sh <base-url> <file with the assets>
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=site-probe.sh
source "$(dirname "${BASH_SOURCE[0]}")/site-probe.sh"

if [ $# -ne 2 ] || ! [[ "$1" =~ ^https?://[^/]+/?$ ]] || [ ! -s "$2" ]; then
  echo "::error::usage: drill-check-page.sh <base-url> <file with the assets>"
  exit 2
fi
base="${1%/}"
if grep -qvE '^/_next/static/[A-Za-z0-9_.~/-]+$' "$2"; then
  echo "::error::$2 holds a line that is not a file under /_next/static/"
  exit 2
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

ask() { # ask <path>: prints the status, `000` when there is no answer
  local code
  : > "$work/headers"
  code="$(site_curl -s --max-time 20 --retry 2 --retry-connrefused -o "$work/body" -D "$work/headers" \
    -w '%{http_code}' "$base$1" 2> /dev/null)" || code=000
  printf '%s' "$code"
}

commit='<unknown>'
if [ "$(ask /version.json)" = 200 ]; then
  commit="$(jq -r '.commit // empty' "$work/body" 2> /dev/null | grep -xE '[0-9a-f]{40}' || echo '<unknown>')"
fi

present=0
missing=0
problems=0
while IFS= read -r asset; do
  status="$(ask "$asset")"
  case "$status" in
    200) present=$((present + 1)) ;;
    404)
      missing=$((missing + 1))
      # Without no-store a visitor would keep the 404 after the file is back.
      if ! grep -qiE '^cache-control:.*no-store' "$work/headers"; then
        echo "::error::${asset}: 404 without no-store"
        problems=$((problems + 1))
      fi
      ;;
    *)
      echo "::error::${asset}: expected 200 or 404, got ${status} ($(site_answered_by "$work/headers"))"
      problems=$((problems + 1))
      ;;
  esac
done < <(sort -u "$2")

cat << RECORD
| What | Result |
| --- | --- |
| Time (UTC) | $(date -u +%Y-%m-%dT%H:%M:%SZ) |
| Site | ${base} |
| Commit that the site serves | ${commit} |
| Files of the open page that answer | ${present} |
| Files that are gone (404) | ${missing} |
| Other problems | ${problems} |
RECORD
[ "$problems" -eq 0 ]
