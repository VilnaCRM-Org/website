#!/usr/bin/env bash
#
# Pull the Traefik edge of the serving tests and print the reference that answered.
#
# The image is the one docker-compose.serving.yml pins, read from it so the two cannot drift. ECR
# Public caps anonymous pulls per runner IP (ADR 0014), so with ECR_MIRROR=probe|always the same
# digest comes from mirror.gcr.io: public.ecr.aws/docker/library/<name>[:tag]@sha256:<d>
# -> mirror.gcr.io/library/<name>@sha256:<d>. Anything else is used as pinned.
#
# Usage: scripts/ci/edge-image.sh
# Environment: ECR_MIRROR=off (default: print the pin, pull nothing) | probe (the mirror only when
# ECR Public refuses) | always (the mirror).
set -euo pipefail

compose_file="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)/docker-compose.serving.yml"
image="$(awk '/^[[:space:]]+image:[[:space:]]+.*traefik/ {print $2; exit}' "$compose_file")"
if [ -z "$image" ]; then
  echo "edge-image: no traefik image pin found in docker-compose.serving.yml" >&2
  exit 1
fi

if [ "${ECR_MIRROR:-off}" != off ] &&
  [[ "$image" =~ ^public\.ecr\.aws/docker/library/([a-z0-9._-]+)(:[A-Za-z0-9._-]+)?@(sha256:[0-9a-f]{64})$ ]]; then
  mirror="mirror.gcr.io/library/${BASH_REMATCH[1]}@${BASH_REMATCH[3]}"
  if [ "$ECR_MIRROR" = always ] || ! docker pull "$image" >/dev/null 2>&1; then
    if ! docker pull "$mirror" >/dev/null; then
      echo "edge-image: cannot pull the edge image from $mirror" >&2
      exit 1
    fi
    image="$mirror"
  fi
fi

printf '%s\n' "$image"
