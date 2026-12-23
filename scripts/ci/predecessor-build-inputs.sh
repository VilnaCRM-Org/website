#!/usr/bin/env bash
# Prints the inputs that give the image build its predecessor, as `name=value` step outputs for the
# org `service-publish.yml` (S19.7; docs/serving.md, "The predecessor of a published image").
#
# The predecessor is the released image: `image.digest` of deploy/chart/release.yaml. A file that
# names no digest at all is the placeholder of a service without a release; then nothing is printed
# and the image holds only its own chunks. Anything else that is not a digest stops the publish.
#
# The predecessor still serves when its successor is built, so the time of the build stands in for
# its end of service. That is a lower bound; docs/serving.md says why it is safe.
#
# Usage: predecessor-build-inputs.sh [<release.yaml>]
set -euo pipefail

release_file="${1:-deploy/chart/release.yaml}"
image=ghcr.io/vilnacrm-org/website

fail() {
  echo "::error::$*" >&2
  exit 1
}

[ -r "$release_file" ] || fail "cannot read ${release_file}, so the predecessor of this image is unknown"

digest="$(awk '
  /^[^[:space:]#]/ { in_image = ($1 == "image:") }
  in_image && $1 == "digest:" { gsub(/["\047]/, "", $2); print $2; exit }
' "$release_file")"

if [ -z "$digest" ]; then
  ! grep -q 'sha256:' "$release_file" ||
    fail "${release_file} names a digest, but none under image.digest, so the predecessor is unknown"
  echo "No release yet: the image holds only its own chunks." >&2
  exit 0
fi
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] ||
  fail "image.digest of ${release_file} is not sha256 and 64 hex characters: ${digest}"

echo "Predecessor: ${image}@${digest}" >&2
cat <<OUTPUTS
build-contexts=predecessor=docker-image://${image}@${digest}
build-args<<END_OF_BUILD_ARGS
PREDECESSOR_DIGEST=${digest}
PREDECESSOR_END_OF_SERVICE=$(date -u +%Y-%m-%dT%H:%M:%SZ)
END_OF_BUILD_ARGS
OUTPUTS
