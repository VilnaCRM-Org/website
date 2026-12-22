#!/usr/bin/env bash
# Clear the previous outputs of `make build-served-root` (issue #552, story S19.3).
#
#   clear-served-root.sh <out> <output>...
#
# build-served-root.mjs refuses a non-empty destination, so the recipe deletes the last
# build first. The paths are overridable (SERVING_SITE, SERVING_MANIFEST) and the overlap
# guard of the CLI runs only after this deletion, so the same rule is applied here, before
# anything is removed: an output that equals, contains or sits inside <out> is refused, and
# then nothing at all is deleted.
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "usage: clear-served-root.sh <out> <output>..." >&2
  exit 2
fi

# The physical path of $1, which may not exist yet. A link in the parent is resolved (it could
# lead back into <out>); the last component is not, because `rm` deletes a link, not its target.
physical_path() {
  local parent name
  parent="$(dirname -- "$1")"
  name="$(basename -- "$1")"
  case "$name" in
    . | .. | / | '')
      echo "clear-served-root: refusing to delete '$1'" >&2
      return 1
      ;;
  esac
  # A missing parent means there is nothing to delete, and nothing to resolve either.
  if [ -d "$parent" ]; then
    parent="$(cd -P -- "$parent" && pwd)"
  fi
  printf '%s/%s\n' "${parent%/}" "$name"
}

out="$(cd -P -- "$1" && pwd)"
shift

for output in "$@"; do
  target="$(physical_path "$output")"
  case "$out/" in
    "$target"/*)
      echo "clear-served-root: $output contains the export $out; nothing was deleted" >&2
      exit 1
      ;;
  esac
  case "$target/" in
    "$out"/*)
      echo "clear-served-root: $output is inside the export $out; nothing was deleted" >&2
      exit 1
      ;;
  esac
done

rm -rf -- "$@"
