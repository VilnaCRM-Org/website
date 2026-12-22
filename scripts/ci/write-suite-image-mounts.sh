#!/usr/bin/env bash
#
# Writes the files that the `web` and `web-launch` services of docker-compose.test.yml mount into
# the published image (docs/serving.md, "The e2e and visual suites"):
#
#   runtime-config.js     the settings of the running `prod` stack, in the form that the chart
#                         mounts (deploy/chart/templates/_helpers.tpl). The image holds none.
#   swagger-schema.json   the document of the same stack, whose server is the API mock. The
#                         image's own copy names the public API.
#   launch-runtime-config.js
#                         the settings that prod starts with, sign-up closed, from
#                         src/test/e2e/fixtures/launch-runtime-config.json.
#
# The first two come from the `prod` container, so the suites see the same settings on either
# server.
#
# Usage: scripts/ci/write-suite-image-mounts.sh SITE_URL DIRECTORY
set -euo pipefail

site="${1:?usage: write-suite-image-mounts.sh SITE_URL DIRECTORY}"
directory="${2:?usage: write-suite-image-mounts.sh SITE_URL DIRECTORY}"

fixtures="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../src/test/e2e/fixtures" && pwd)"

# write_config JSON FILE: the script that the chart generates; its template sorts the keys.
write_config() {
  printf 'document.getElementById("runtime-config").textContent = %s;\n' \
    "$(jq -cS . <<<"$1" | jq -Rs 'rtrimstr("\n")')" >"$2"
}

fetch() { curl -fsS --connect-timeout 5 --max-time 30 "$1"; }

mkdir -p "$directory"

# The block is one line of JSON in which every `<` is escaped (src/config/runtime/serialize.ts).
page="$(fetch "$site/")"
config="$(sed -n 's/.*<script[^>]* id="runtime-config"[^>]*>\([^<]*\)<\/script>.*/\1/p' <<<"$page")"
if ! jq -e 'type == "object"' >/dev/null 2>&1 <<<"$config"; then
  echo "write-suite-image-mounts: $site/ holds no runtime-config data block" >&2
  exit 1
fi
write_config "$config" "$directory/runtime-config.js"
write_config "$(cat "$fixtures/launch-runtime-config.json")" "$directory/launch-runtime-config.js"

schema="$(fetch "$site/swagger-schema.json")"
if ! jq -e '.servers | length > 0' >/dev/null 2>&1 <<<"$schema"; then
  echo "write-suite-image-mounts: $site/swagger-schema.json names no server" >&2
  exit 1
fi
printf '%s\n' "$schema" >"$directory/swagger-schema.json"

# The server runs as 65532, whatever the umask of the caller.
chmod 0755 "$directory"
chmod 0644 "$directory/runtime-config.js" "$directory/launch-runtime-config.js" \
  "$directory/swagger-schema.json"
