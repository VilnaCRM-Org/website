#!/usr/bin/env bash
#
# Container test of the static-web-server image (S19.7, docs/serving.md "The image").
#
# Runs an already-built image the way the cluster does -- read-only root filesystem, uid/gid
# 65532, every capability dropped, no-new-privileges, default bridge network -- and proves it
# serves the site: the image's declared user and port, /health, the page routes, the 404
# shape, then the live-server regression spec (src/test/serving/serving.spec.ts) against the
# container (direct layer) and a Traefik edge that shares its network namespace, exactly as
# docker-compose.serving.yml wires them. The served root the spec compares against is the one
# extracted from the image itself, so the image's own bytes are what is tested.
#
# Usage: scripts/ci/test-image.sh [IMAGE]       (default: website-sws:local; build it with `make build-image`)
# Environment: SERVING_DIRECT_PORT (18082), SERVING_EDGE_PORT (18083), SERVING_MOUNTED_PORT (18084),
# SERVING_IMAGE_SPEC=0 skips the spec,
# ECR_MIRROR=off|probe|always (as the Makefile; ADR 0014) pulls the Traefik edge from its digest-identical
# mirror.gcr.io copy when ECR Public refuses it (probe) or always.
#
# Host Docker only (it needs no compose network: developer hosts whose address pools are
# exhausted cannot create one). Exits non-zero on the first failed check.
set -euo pipefail

image="${1:-${SERVING_IMAGE:-website-sws:local}}"
direct_port="${SERVING_DIRECT_PORT:-18082}"
edge_port="${SERVING_EDGE_PORT:-18083}"
mounted_port="${SERVING_MOUNTED_PORT:-18084}"
root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
suffix="$$"
server="website-image-test-${suffix}"
edge="website-image-test-edge-${suffix}"
mounted="website-image-test-mounted-${suffix}"
workdir="$(mktemp -d)"

cleanup() {
  docker rm -f "$edge" "$mounted" "$server" >/dev/null 2>&1 || true
  rm -rf "$workdir"
}
trap cleanup EXIT

fail() {
  echo "test-image: $*" >&2
  docker logs "$server" >&2 2>&1 || true
  exit 1
}

check() { # check <description> <expected> <actual>
  [ "$2" = "$3" ] || fail "$1: expected '$2', got '$3'"
  echo "ok  $1"
}

# The edge image is the one the compose file pins, read from it so the two cannot drift. Only
# the serving spec needs it, so nothing is pulled when the spec is off.
run_spec="${SERVING_IMAGE_SPEC:-1}"
edge_image="$(awk '/^[[:space:]]+image:[[:space:]]+.*traefik/ {print $2; exit}' "$root_dir/docker-compose.serving.yml")"
[ -n "$edge_image" ] || fail "no traefik image pin found in docker-compose.serving.yml"

# ECR Public caps anonymous pulls per runner IP (ADR 0014), so with ECR_MIRROR=probe|always the
# edge comes from mirror.gcr.io, the same digest: public.ecr.aws/docker/library/<name>[:tag]@sha256:<d>
# -> mirror.gcr.io/library/<name>@sha256:<d>. Anything else is pulled as pinned.
if [ "$run_spec" = 1 ] && [ "${ECR_MIRROR:-off}" != off ]; then
  if [[ "$edge_image" =~ ^public\.ecr\.aws/docker/library/([a-z0-9._-]+)(:[A-Za-z0-9._-]+)?@(sha256:[0-9a-f]{64})$ ]]; then
    mirror_image="mirror.gcr.io/library/${BASH_REMATCH[1]}@${BASH_REMATCH[3]}"
    if [ "$ECR_MIRROR" = always ] || ! docker pull "$edge_image" >/dev/null 2>&1; then
      docker pull "$mirror_image" >/dev/null || fail "cannot pull the edge image from $mirror_image"
      edge_image="$mirror_image"
    fi
  fi
fi

# Declared user and port: the pod's securityContext and the Service target rely on them.
check "image runs as 65532:65532" "65532:65532" "$(docker image inspect --format '{{.Config.User}}' "$image")"
# The server base also declares 80/tcp; what matters is that 8080/tcp is declared and the
# config (and so the listener) uses 8080, which the /health probe below proves.
case " $(docker image inspect --format '{{range $p, $_ := .Config.ExposedPorts}}{{$p}} {{end}}' "$image")" in
  *" 8080/tcp "*) echo "ok  image declares port 8080/tcp" ;;
  *) fail "image does not declare 8080/tcp" ;;
esac
check "image targets linux/amd64" "linux/amd64" "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")"

docker run -d --name "$server" \
  --read-only --user 65532:65532 --cap-drop ALL --security-opt no-new-privileges:true \
  --network bridge \
  -p "127.0.0.1:${direct_port}:8080" -p "127.0.0.1:${edge_port}:8081" \
  "$image" >/dev/null

check "root filesystem is read-only" "true" "$(docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' "$server")"
check "container user is 65532:65532" "65532:65532" "$(docker inspect --format '{{.Config.User}}' "$server")"

direct="http://127.0.0.1:${direct_port}"
tries=0
until curl -fsS --connect-timeout 2 --max-time 5 "$direct/health" >/dev/null 2>&1; do
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || fail "$direct/health did not answer after 60 tries"
  sleep 1
done
echo "ok  /health answers"

status() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$direct$1"; }
for route in / /en /robots.txt /sitemap.xml /version.json /sw.js /favicon.svg /.well-known/security.txt; do
  check "GET $route is 200" "200" "$(status "$route")"
done
check "/sw.js is not stored by a cache" "no-store" \
  "$(curl -fsS --max-time 10 -o /dev/null -w '%header{cache-control}' "$direct/sw.js")"
# The release flow of bootstrap-infrastructure reads the running commit here, so no copy may answer.
check "/version.json is not stored by a cache" "no-store" \
  "$(curl -fsS --max-time 10 -o /dev/null -w '%header{cache-control}' "$direct/version.json")"
# The server compresses nothing itself, so a script without its copies leaves at full size.
for encoding in br gzip; do
  check "/ is sent as $encoding" "$encoding" "$(curl -fsS --max-time 10 -o /dev/null \
    -H "Accept-Encoding: $encoding" -w '%header{content-encoding}' "$direct/")"
  # Without it a shared cache could send the compressed copy to a client that cannot read it.
  check "/ as $encoding varies by encoding" "accept-encoding" "$(curl -fsS --max-time 10 -o /dev/null \
    -H "Accept-Encoding: $encoding" -w '%header{vary}' "$direct/" | tr '[:upper:]' '[:lower:]')"
done
check "GET /nope is 404" "404" "$(status /nope)"
check "a missing hashed chunk is 404" "404" "$(status /_next/static/chunks/nope.js)"

# The retention manifest rides beside the root, never inside it.
docker cp "$server:/srv/website" "$workdir/website" >/dev/null
[ -f "$workdir/website/retention-manifest.json" ] || fail "retention-manifest.json is missing from /srv/website"
check "the manifest is not served" "404" "$(status /retention-manifest.json)"
echo "ok  retention-manifest.json is baked beside the root"

# /swagger names the public API and nothing that only a test stack can resolve.
check "/swagger names the public API" "https://api.vilnacrm.com" \
  "$(curl -fsS --max-time 10 "$direct/swagger-schema.json" | jq -r '[.servers[].url] | join(" ")')"

# The chart mounts the environment's runtime config as one file of the root (docs/helm-chart.md).
# The image holds none, so the readiness probe fails without the mount, and no compressed copy
# that the server would prefer over the mounted file.
runtime_config=/layout/runtime-config.js
check "without a mount the runtime config is 404" "404" "$(status "$runtime_config")"
baked="$(find "$workdir/website/site/layout" -name 'runtime-config.js*')"
check "no copy of the runtime config is baked" "" "$baked"
# The suites mount their own copy of this file (docker-compose.test.yml). The server would prefer a
# compressed copy, so they would silently read the published one.
baked="$(find "$workdir/website/site" -maxdepth 1 -name 'swagger-schema.json.*')"
check "no compressed copy of swagger-schema.json hides the mount of the suites" "" "$baked"
printf '/* mounted runtime config */\n' > "$workdir/runtime-config.js"
chmod 0644 "$workdir/runtime-config.js"
docker run -d --name "$mounted" \
  --read-only --user 65532:65532 --cap-drop ALL --security-opt no-new-privileges:true \
  --network bridge -p "127.0.0.1:${mounted_port}:8080" \
  -v "$workdir/runtime-config.js:/srv/website/site${runtime_config}:ro" \
  "$image" >/dev/null
mounted_url="http://127.0.0.1:${mounted_port}${runtime_config}"
for encoding in identity 'gzip, br, zstd'; do
  curl -fsS --retry 20 --retry-delay 1 --retry-all-errors --max-time 60 -H "Accept-Encoding: $encoding" \
    -D "$workdir/runtime-config.headers" -o "$workdir/runtime-config.served" "$mounted_url" ||
    fail "$mounted_url did not answer 200"
  cmp -s "$workdir/runtime-config.js" "$workdir/runtime-config.served" ||
    fail "the mounted runtime config is not what the server sends for Accept-Encoding: $encoding"
  ! grep -qi '^content-encoding:' "$workdir/runtime-config.headers" ||
    fail "the runtime config came from a compressed copy for Accept-Encoding: $encoding"
done
# no-store, because Cloudflare raises the max-age of a stored script to its own four hours.
grep -qi '^cache-control: no-store' "$workdir/runtime-config.headers" ||
  fail "no cache may keep the runtime config"
echo "ok  the mounted runtime config is served, with and without Accept-Encoding"

if [ "$run_spec" = 1 ]; then
  docker run -d --name "$edge" --network "container:$server" --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true \
    -v "$root_dir/docker/serving-edge/traefik.yml:/etc/traefik/traefik.yml:ro" \
    -v "$root_dir/config/serving/edge-dynamic.yml:/etc/traefik/dynamic.yml:ro" \
    "$edge_image" >/dev/null
  "${MAKE:-make}" -C "$root_dir" test-serving lint-headers-live \
    SERVING_DIRECT_PORT="$direct_port" SERVING_EDGE_PORT="$edge_port" SERVING_SITE="$workdir/website/site"
fi

echo "test-image: $image passed"
