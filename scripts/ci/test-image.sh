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
control="website-image-test-control-${suffix}"
workdir="$(mktemp -d)"

cleanup() {
  docker rm -f "$edge" "$mounted" "$control" "$server" >/dev/null 2>&1 || true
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

# The server's log settings come from the committed config, which a variable cannot override; one in
# deploy/ would claim otherwise. Another config file, named by a variable, by args or command, or
# mounted over the one in the image, would replace them.
if grep -rnE -e 'SERVER_(LOG_|CONFIG_FILE)' -e '--config-file' \
  -e "(^|[][[:space:]\"',])-w($|[][[:space:]\"',=/])" \
  -e "mountPath[\"']?[[:space:]]*:[[:space:]]*[\"']?/etc(/|[\"'[:space:],}]|$)" "$root_dir/deploy"; then
  fail 'deploy/ must not set SERVER_LOG_*, name another config file or mount over the server config'
fi

# Only the serving spec needs the edge, so nothing is pulled when the spec is off.
run_spec="${SERVING_IMAGE_SPEC:-1}"
edge_image=''
if [ "$run_spec" = 1 ]; then
  edge_image="$(bash "$root_dir/scripts/ci/edge-image.sh")" || fail "no edge image"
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

# The variables ask for every line; the marker check at the end proves that the config file wins.
docker run -d --name "$server" \
  -e SERVER_LOG_LEVEL=trace -e SERVER_LOG_REMOTE_ADDRESS=true \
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

# Nothing of a request may reach the pod log (docs/serving.md, "Logs"). Every request value here
# carries a marker, and the server is stopped before its log is read, so buffered lines are out.
marker="leak-$$-${RANDOM}"
forwarded_for="203.0.113.$((RANDOM % 254 + 1))"
real_ip="198.51.100.$((RANDOM % 254 + 1))"
# Five headers of 90 kB are more than the server reads; curl refuses a single line of that size.
filler="$(head -c 90000 /dev/zero | tr '\0' a)"
for part in 1 2 3 4 5; do
  printf 'X-Oversized-%s: %s-oversized-%s\n' "$part" "$marker" "$filler"
done > "$workdir/oversized-header"
# An empty or unread log would pass the search below, so a second server of the same image, at
# `warn`, has to show the query marker first.
docker cp "$server:/etc/static-web-server/static-web-server.toml" "$workdir/control.toml" > /dev/null
sed -i 's/^log-level = "error"$/log-level = "warn"/' "$workdir/control.toml"
grep -qxF 'log-level = "warn"' "$workdir/control.toml" || fail 'the control config is not at warn'
chmod 644 "$workdir/control.toml"
docker run -d --name "$control" --read-only --user 65532:65532 --cap-drop ALL \
  --security-opt no-new-privileges:true --network bridge -p 127.0.0.1::8080 \
  -v "$workdir/control.toml:/etc/static-web-server/static-web-server.toml:ro" "$image" > /dev/null
control_url="http://$(docker port "$control" 8080/tcp | head -n 1)"
curl -fsS --retry 30 --retry-delay 1 --retry-all-errors --max-time 5 -o /dev/null \
  "$control_url/health" 2> /dev/null || fail 'the control server did not answer'
curl -s -o /dev/null --max-time 10 "$control_url/$marker-missing?token=$marker-query" || true
docker stop "$control" > /dev/null
docker logs "$control" > "$workdir/control.log" 2>&1 || fail 'the control log cannot be read'
grep -aqF "$marker-query" "$workdir/control.log" ||
  fail 'the log check is blind: a server at warn did not log the query marker'
echo 'ok  a server at warn logs the query marker, so the log check can see a leak'
probe() { # probe <path> [<curl argument>...]
  local path="$1"
  shift
  curl -s -o /dev/null -w '%{http_code}' --max-time 10 --path-as-is -A "$marker-user-agent" \
    -e "https://$marker-referer.invalid/" -H "Cookie: session=$marker-cookie" \
    -H "Authorization: Bearer $marker-authorization" -H "X-Forwarded-For: $forwarded_for" \
    -H "X-Real-IP: $real_ip" "$@" "$direct$path?token=$marker-query" || true
}
check 'a marked request is 200' '200' "$(probe /)"
check 'a marked request for a missing page is 404' '404' "$(probe "/$marker-missing")"
check 'a marked malformed path is refused' '404' "$(probe "/%ff%zz/$marker-malformed/%00")"
check 'a marked oversized header is refused' '431' "$(probe / -H "@$workdir/oversized-header")"
docker stop "$server" > /dev/null
docker logs "$server" > "$workdir/server.log" 2>&1 || fail 'the server log cannot be read'
leaked="$(grep -aoE -e "$marker-(query|referer|cookie|authorization|user-agent|missing|malformed|oversized)" \
  -e "${forwarded_for//./\\.}" -e "${real_ip//./\\.}" "$workdir/server.log" | sort -u)" || [ "$?" -eq 1 ] || fail 'the server log cannot be searched'
[ -z "$leaked" ] || fail "request data reached the server log: $(xargs <<< "$leaked")"
echo 'ok  no request data reached the server log'

echo "test-image: $image passed"
