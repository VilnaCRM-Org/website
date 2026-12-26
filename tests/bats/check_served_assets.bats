#!/usr/bin/env bats
#
# Coverage for scripts/ci/check-served-assets.sh (S19.6): a release with a missing page or hashed
# asset must block the first serve. The origin is a real HTTP server, as in uptime_check.bats.

load './test_helper.bash'

SCRIPT="$PROJECT_ROOT/scripts/ci/check-served-assets.sh"
COMMIT='614bbbbad2bbdd795c3b65b90de4329ab94720c6'

setup() {
  export ROUTES_FILE="$BATS_TEST_TMPDIR/routes.json"
  echo '{"/":"/index.html","/offline":"/offline.html"}' > "$ROUTES_FILE"
  ORIGIN_PID='' OTHER_PID=''
  local asset='{"status":200,"headers":{"cache-control":"public, max-age=31536000, immutable"},"body":"x"}'
  HEALTHY="$(jq -n --argjson asset "$asset" --arg commit "$COMMIT" '{
    "/": {status: 200, body: "<script src=\"/_next/static/b1/_buildManifest.js\"></script><link href=\"/_next/static/css/a.css\">"},
    "/offline.html": {status: 200, body: "<link href=\"/_next/static/css/a.css\">"},
    "/_next/static/b1/_buildManifest.js": ($asset + {body: "{\"/\":[\"static/chunks/lazy.js\"]}"}),
    "/_next/static/chunks/lazy.js": $asset,
    "/_next/static/css/a.css": $asset,
    "/version.json": {status: 200, body: ({commit: $commit} | tojson)}
  }')"
}

teardown() {
  local pid
  for pid in $ORIGIN_PID $OTHER_PID; do
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done
}

# Serves $HEALTHY changed by the jq filter $1, then runs the script with the remaining arguments.
check_site() {
  local config="$BATS_TEST_TMPDIR/origin.json" log="$BATS_TEST_TMPDIR/origin.log" port=''
  jq "$1" <<< "$HEALTHY" > "$config"
  shift
  node "$PROJECT_ROOT/tests/bats/fixtures/uptime-origin.mjs" "$config" > "$log" 2>&1 &
  ORIGIN_PID=$!
  for _ in $(seq 1 50); do
    port="$(sed -n 's/^PORT=//p' "$log" | head -n 1)"
    [ -n "$port" ] && break
    sleep 0.1
  done
  [ -n "$port" ]
  run bash "$SCRIPT" "http://127.0.0.1:${port}/" "$@"
}

@test "passes when every page, asset and the release answer" {
  check_site '.' "$COMMIT"
  [ "$status" -eq 0 ]
  assert_output_contains '2 pages and 3 hashed assets answer'
}

@test "blocks on an asset that a page names and the server does not have" {
  check_site 'del(.["/_next/static/css/a.css"])'
  [ "$status" -eq 1 ]
  assert_output_contains 'asset /_next/static/css/a.css: expected 200, got 404'
  assert_output_contains 'do not serve this release'
}

@test "blocks on a chunk that only the build manifest names" {
  check_site 'del(.["/_next/static/chunks/lazy.js"])'
  [ "$status" -eq 1 ]
  assert_output_contains 'asset /_next/static/chunks/lazy.js: expected 200, got 404'
}

@test "blocks on an empty asset and on one that is not immutable" {
  check_site '.["/_next/static/css/a.css"].body = "" | .["/_next/static/chunks/lazy.js"].headers = {}'
  [ "$status" -eq 1 ]
  assert_output_contains 'asset /_next/static/css/a.css: empty body'
  assert_output_contains 'asset /_next/static/chunks/lazy.js: no immutable cache-control'
}

@test "blocks on a missing page, and requests /offline under its file name" {
  check_site 'del(.["/offline.html"])'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /offline.html: expected 200, got 404'
}

@test "blocks on a page without assets, such as the holding page" {
  check_site '.["/"].body = "<title>soon</title>"'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /: names no file under /_next/static/'
}

@test "blocks when no page names a build manifest" {
  check_site '.["/"].body = "<link href=\"/_next/static/css/a.css\">"'
  [ "$status" -eq 1 ]
  assert_output_contains '::error::no page names a build manifest'
  assert_output_contains '1 problem(s) at'
}

@test "blocks when the build manifest fails first and answers later" {
  # The later answer satisfies the asset check, but the chunk that only it names was never collected.
  check_site '.["/_next/static/b1/_buildManifest.js"] |= [{status: 404}, .] | del(.["/_next/static/chunks/lazy.js"])'
  [ "$status" -eq 1 ]
  assert_output_contains 'build manifest /_next/static/b1/_buildManifest.js: expected 200 and a body, got 404'
}

@test "blocks on a body that breaks off after a 200, whoever asks for it" {
  # A content-length above the body and a closed connection: curl exits 18 with status 200.
  local broken='{"content-length": "999", "connection": "close"}'
  check_site ".[\"/offline.html\"].headers = $broken
    | .[\"/_next/static/css/a.css\"].headers += $broken
    | .[\"/_next/static/b1/_buildManifest.js\"].headers += $broken
    | .[\"/version.json\"].headers = $broken" "$COMMIT"
  [ "$status" -eq 1 ]
  assert_output_contains 'page /offline.html: expected 200, got 200 (curl exit 18)'
  assert_output_contains 'asset /_next/static/css/a.css: expected 200, got 200 (curl exit 18)'
  assert_output_contains 'build manifest /_next/static/b1/_buildManifest.js: expected 200 and a body, got 200 (curl exit 18)'
  assert_output_contains "expected commit ${COMMIT}, got '${COMMIT}' (status 200 (curl exit 18))"
}

@test "blocks when another release answers" {
  check_site '.["/version.json"].body = "{\"commit\":\"other\"}"' "$COMMIT"
  [ "$status" -eq 1 ]
  assert_output_contains "expected commit ${COMMIT}, got 'other'"
}

@test "blocks when nothing answers" {
  run bash "$SCRIPT" http://127.0.0.1:1
  [ "$status" -eq 1 ]
  assert_output_contains 'page /: expected 200, got 000'
}

@test "asks under our own name, and says who refused a page" {
  check_site '.["/"] = {status: 403, headers: {"cf-mitigated": "challenge", server: "cloudflare", "cf-ray": "9b2f-IAD"}}'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /: expected 200, got 403 (cf-mitigated: challenge, server: cloudflare, cf-ray: 9b2f-IAD)'
  grep -q '^UA=vilna-website-check GET /$' "$BATS_TEST_TMPDIR/origin.log"
  run grep -c '^UA=[^v]' "$BATS_TEST_TMPDIR/origin.log"
  [ "$output" -eq 0 ]
}

@test "a missing page whose answer has none of the three headers reads as <none>" {
  check_site '.["/offline.html"] = {status: 404}'
  assert_output_contains 'page /offline.html: expected 200, got 404 (cf-mitigated: <none>, server: <none>, cf-ray: <none>)'
}

# Serves the JSON $1 as a second origin; its address is in OTHER.
serve_other() {
  local config="$BATS_TEST_TMPDIR/other.json" log="$BATS_TEST_TMPDIR/other.log" port=''
  printf '%s' "$1" > "$config"
  node "$PROJECT_ROOT/tests/bats/fixtures/uptime-origin.mjs" "$config" > "$log" 2>&1 &
  OTHER_PID=$!
  for _ in $(seq 1 50); do
    port="$(sed -n 's/^PORT=//p' "$log" | head -n 1)"
    [ -n "$port" ] && break
    sleep 0.1
  done
  [ -n "$port" ]
  OTHER="http://127.0.0.1:${port}"
}

@test "with PAGES_URL the pages come from the other site and the files from this one" {
  serve_other "$HEALTHY"
  # This site has a new release: other pages, a new file, and still the files of the old one.
  PAGES_URL="$OTHER/" check_site '.["/"] = {status: 500} | .["/_next/static/css/new.css"] = {status: 404}'
  [ "$status" -eq 0 ]
  assert_output_contains "2 pages and 3 hashed assets answer (pages of $OTHER)"
}

@test "ASSETS_OUT gets every asset, also those of the manifest, and the drill reads the list" {
  local list="$BATS_TEST_TMPDIR/list.txt"
  ASSETS_OUT="$list" check_site '.'
  [ "$status" -eq 0 ]
  diff "$list" <(jq -r 'keys[] | select(startswith("/_next/static/"))' <<< "$HEALTHY" | sort -u)
  run bash "$PROJECT_ROOT/scripts/ci/drill-check-page.sh" \
    "http://127.0.0.1:$(sed -n 's/^PORT=//p' "$BATS_TEST_TMPDIR"/origin.log | head -n 1)" "$list"
  assert_output_contains '| Files of the open page that answer | 3 |'
}

@test "ASSETS_OUT keeps no list, not even an old one, when a page or the manifest fails" {
  local list="$BATS_TEST_TMPDIR/list.txt"
  echo '/_next/static/old.js' > "$list"
  ASSETS_OUT="$list" check_site '.["/"] = {status: 500}'
  [ "$status" -eq 1 ]
  [ ! -e "$list" ]
}

@test "with PAGES_URL a file of the previous release that is gone blocks" {
  serve_other "$HEALTHY"
  PAGES_URL="$OTHER" check_site 'del(.["/_next/static/chunks/lazy.js"])'
  [ "$status" -eq 1 ]
  assert_output_contains 'asset /_next/static/chunks/lazy.js: expected 200, got 404'
}

@test "refuses a PAGES_URL that is no address of a site" {
  PAGES_URL='https://a.test/path' run bash "$SCRIPT" http://127.0.0.1:1
  [ "$status" -eq 2 ]
  assert_output_contains 'PAGES_URL must be the address of a site'
}

@test "make check-deployed-previous-assets takes the pages of prod unless told otherwise" {
  run make -C "$PROJECT_ROOT" --no-print-directory -n check-deployed-previous-assets SITE_URL=https://a.test
  [ "$status" -eq 0 ]
  assert_output_contains 'PAGES_URL="https://vilnacrm.com" ./scripts/ci/check-served-assets.sh "https://a.test"'
}

@test "refuses missing, malformed and extra arguments" {
  run bash "$SCRIPT"
  [ "$status" -eq 2 ]
  run bash "$SCRIPT" http://127.0.0.1:1 main
  [ "$status" -eq 2 ]
  assert_output_contains '40-character lowercase SHA'
  run bash "$SCRIPT" http://127.0.0.1:1 "$COMMIT" extra
  [ "$status" -eq 2 ]
}

@test "make check-served-assets hands over the address and the optional commit" {
  run make -C "$PROJECT_ROOT" --no-print-directory -n check-served-assets SITE_URL=https://a.test
  [ "$status" -eq 0 ]
  assert_output_contains './scripts/ci/check-served-assets.sh "https://a.test"'
  run make -C "$PROJECT_ROOT" --no-print-directory -n check-served-assets SITE_URL=https://a.test COMMIT="$COMMIT"
  assert_output_contains "./scripts/ci/check-served-assets.sh \"https://a.test\" ${COMMIT}"
}
