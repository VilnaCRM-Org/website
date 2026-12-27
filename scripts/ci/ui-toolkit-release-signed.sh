#!/usr/bin/env bash
# Decides whether static-testing.yml must verify the signature of the pinned ui-toolkit release
# (S20.2, issue #568; docs/ui-toolkit.md, "The signature of the release").
#
# Releases up to v0.8.0 were published before ui-toolkit signed anything, so there is nothing to
# verify. Every later one is signed. Prints `true` or `false`, and exits 1 when the pin
# is not exactly one release tarball: an unknown pin must never count as an old release. A second
# mention of the package fails too: of two equal keys bun installs the first and jq reads the last,
# and bun also obeys `overrides`. And bun.lock beside the manifest must resolve the package to the pin,
# because `bun install --frozen-lockfile` installs what the lock names.
#
# Usage: ui-toolkit-release-signed.sh [package.json]
set -euo pipefail

# Never raise this. It is history, not a setting: a later release without a signature must fail.
last_unsigned='0.8.0'

manifest="${1:-package.json}"
lock="$(dirname "$manifest")/bun.lock"
base='https://github.com/VilnaCRM-Org/ui-toolkit/releases/download'
number='(0|[1-9][0-9]{0,5})'

pin="$(jq -er '.dependencies["@vilnacrm/ui-toolkit"] | strings' "$manifest")" || {
  echo "::error::$manifest does not pin @vilnacrm/ui-toolkit under dependencies" >&2
  exit 1
}
if ! [[ "$pin" =~ /v($number\.$number\.$number)/ ]] \
  || [ "$pin" != "$base/v${BASH_REMATCH[1]}/vilnacrm-ui-toolkit-${BASH_REMATCH[1]}.tgz" ]; then
  echo "::error::$manifest does not pin @vilnacrm/ui-toolkit to one release tarball: '$pin'" >&2
  exit 1
fi
version="${BASH_REMATCH[1]}"

# Streamed, because jq would otherwise merge equal keys.
if ! jq -en --stream '[inputs | select(length == 2) | .[0]
  | select(any(.[]; tostring | contains("@vilnacrm/ui-toolkit")))]
  == [["dependencies", "@vilnacrm/ui-toolkit"]]' "$manifest" >/dev/null; then
  echo "::error::$manifest names @vilnacrm/ui-toolkit more than once, so the pin is not certain" >&2
  exit 1
fi

# bun.lock is JSON with trailing commas. A nested copy of the package counts too
# (`other/@vilnacrm/ui-toolkit`), a dependency nested below it does not (`@vilnacrm/ui-toolkit/react`).
if ! perl -0pe 's/,(\s*[}\]])/$1/g' "$lock" | jq -en --stream --arg pin "$pin" '[inputs
  | select(length == 2 and (.[0] | length == 3 and .[0] == "packages" and .[2] == 0))
  | select(.[0][1] | . == "@vilnacrm/ui-toolkit" or endswith("/@vilnacrm/ui-toolkit")) | .[1]]
  == ["@vilnacrm/ui-toolkit@" + $pin]' >/dev/null; then
  echo "::error::$lock does not resolve @vilnacrm/ui-toolkit to exactly the pin of $manifest" >&2
  exit 1
fi

newest="$(printf '%s\n' "$last_unsigned" "$version" | sort -V | tail -n 1)"
if [ "$newest" = "$last_unsigned" ]; then
  echo "::notice::ui-toolkit v$version is older than the first signed release, so only make lint-ui-toolkit checks it" >&2
  echo 'false'
else
  echo 'true'
fi
