#!/usr/bin/env bats
#
# The rollback drill (S19.13): what a visitor with an open page of the replaced release would get. The
# site is a real HTTP server, as in check_served_assets.bats.

load './test_helper.bash'

SCRIPT="$PROJECT_ROOT/scripts/ci/drill-check-page.sh"
COMMIT='614bbbbad2bbdd795c3b65b90de4329ab94720c6'

setup() {
  ORIGIN_PID=''
  ASSETS="$BATS_TEST_TMPDIR/assets.txt"
  printf '/_next/static/css/a.css\n/_next/static/chunks/new.js\n' > "$ASSETS"
  SITE="$(jq -n --arg commit "$COMMIT" '{
    "/version.json": {body: ({commit: $commit} | tojson)},
    "/_next/static/css/a.css": {body: "x"},
    "/_next/static/chunks/new.js": {body: "x"}
  }')"
}

teardown() {
  if [ -n "$ORIGIN_PID" ]; then
    kill "$ORIGIN_PID" 2>/dev/null || true
    wait "$ORIGIN_PID" 2>/dev/null || true
  fi
}

# Serves $SITE changed by the jq filter $1, then runs the drill.
drill() {
  local config="$BATS_TEST_TMPDIR/origin.json" port=''
  LOG="$BATS_TEST_TMPDIR/origin.log"
  jq "$1" <<< "$SITE" > "$config"
  node "$PROJECT_ROOT/tests/bats/fixtures/uptime-origin.mjs" "$config" > "$LOG" 2>&1 &
  ORIGIN_PID=$!
  for _ in $(seq 1 50); do
    port="$(sed -n 's/^PORT=//p' "$LOG" | head -n 1)"
    [ -n "$port" ] && break
    sleep 0.1
  done
  [ -n "$port" ]
  run bash "$SCRIPT" "http://127.0.0.1:${port}/" "$ASSETS"
}

@test "records the commit and that every file still answers" {
  drill '.'
  [ "$status" -eq 0 ]
  assert_output_contains "| Commit that the site serves | ${COMMIT} |"
  assert_output_contains '| Files of the open page that answer | 2 |'
  assert_output_contains '| Files that are gone (404) | 0 |'
}

@test "counts a file that is gone and stays green, because that is accepted" {
  drill '.["/_next/static/chunks/new.js"] = {status: 404, headers: {"cache-control": "no-store"}}'
  [ "$status" -eq 0 ]
  assert_output_contains '| Files of the open page that answer | 1 |'
  assert_output_contains '| Files that are gone (404) | 1 |'
}

@test "fails on a 404 that a cache may keep" {
  drill '.["/_next/static/chunks/new.js"] = {status: 404, headers: {"cache-control": "public, max-age=31536000"}}'
  [ "$status" -eq 1 ]
  assert_output_contains '/_next/static/chunks/new.js: 404 without no-store'
}

@test "fails on a refusal and says who refused, so a block is never counted as a missing file" {
  drill '.["/_next/static/css/a.css"] = {status: 403, headers: {"cf-mitigated": "challenge"}}'
  [ "$status" -eq 1 ]
  assert_output_contains 'expected 200 or 404, got 403 (cf-mitigated: challenge'
  assert_output_contains '| Other problems | 1 |'
}

@test "a site without a commit is recorded as unknown" {
  drill '.["/version.json"] = {body: "{\"commit\": \"| injected |\"}"}'
  [ "$status" -eq 0 ]
  assert_output_contains '| Commit that the site serves | <unknown> |'
}

@test "sends only GET, under the name of our checks" {
  drill '.'
  run grep -vE '^(PORT=[0-9]+|UA=vilna-website-check GET /.*)$' "$LOG"
  [ "$status" -eq 1 ]
}

@test "refuses a missing list, an empty one and one with another address" {
  run bash "$SCRIPT" http://127.0.0.1:1 "$BATS_TEST_TMPDIR/none"
  [ "$status" -eq 2 ]
  : > "$BATS_TEST_TMPDIR/empty"
  run bash "$SCRIPT" http://127.0.0.1:1 "$BATS_TEST_TMPDIR/empty"
  [ "$status" -eq 2 ]
  echo 'https://other.test/x.js' > "$BATS_TEST_TMPDIR/bad"
  run bash "$SCRIPT" http://127.0.0.1:1 "$BATS_TEST_TMPDIR/bad"
  [ "$status" -eq 2 ]
  assert_output_contains 'is not a file under /_next/static/'
}

@test "the two make targets use the same file" {
  run make -C "$PROJECT_ROOT" --no-print-directory -n drill-open-page SITE_URL=https://a.test
  assert_output_contains 'ASSETS_OUT="drill-open-page.txt" ./scripts/ci/check-served-assets.sh "https://a.test"'
  run make -C "$PROJECT_ROOT" --no-print-directory -n drill-check-page SITE_URL=https://a.test
  assert_output_contains './scripts/ci/drill-check-page.sh "https://a.test" "drill-open-page.txt"'
}
