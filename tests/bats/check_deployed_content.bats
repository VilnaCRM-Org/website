#!/usr/bin/env bats
#
# Coverage for scripts/ci/check-deployed-content.mjs (S19.10): each way in which a deployed page can
# be the wrong one must fail. The origin is a real HTTP server, as in uptime_check.bats.

load './test_helper.bash'

SCRIPT="$PROJECT_ROOT/scripts/ci/check-deployed-content.mjs"

setup() {
  export ROUTES_FILE="$BATS_TEST_TMPDIR/routes.json" CONTENT_DELAY=0
  echo '{"/":"/index.html","/en":"/en.html","/offline":"/offline.html"}' > "$ROUTES_FILE"
  ORIGIN_PID=''
  # The block of the page stays neutral, as on the cluster; the mounted script holds the settings.
  HEALTHY="$(jq -n '
    def page($lang; $route): {status: 200, body: (
      "<html lang=\"\($lang)\"><script id=\"runtime-config\">"
      + "{\"graphqlApiUrl\":\"http://runtime-config-not-rendered.invalid/graphql\"}</script>"
      + "<script id=\"__NEXT_DATA__\">{\"page\":\"\($route)\"}</script></html>")};
    {
      "/": page("uk"; "/"),
      "/en": page("en"; "/en"),
      "/offline.html": page("uk"; "/offline"),
      "/layout/runtime-config.js": {status: 200, body: (
        "document.getElementById(\"runtime-config\").textContent = "
        + ({graphqlApiUrl: "https://api.example.test/graphql"} | tojson | tojson) + ";")}
    }')"
}

teardown() {
  if [ -n "$ORIGIN_PID" ]; then
    kill "$ORIGIN_PID" 2>/dev/null || true
    wait "$ORIGIN_PID" 2>/dev/null || true
  fi
}

# Serves $HEALTHY changed by the jq filter $1, then runs the check.
check_site() {
  local config="$BATS_TEST_TMPDIR/origin.json" port=''
  LOG="$BATS_TEST_TMPDIR/origin.log"
  jq "$1" <<< "$HEALTHY" > "$config"
  : > "$LOG"
  node "$PROJECT_ROOT/tests/bats/fixtures/uptime-origin.mjs" "$config" > "$LOG" 2>&1 &
  ORIGIN_PID=$!
  for _ in $(seq 1 50); do
    port="$(sed -n 's/^PORT=//p' "$LOG" | head -n 1)"
    [ -n "$port" ] && break
    sleep 0.1
  done
  [ -n "$port" ]
  run node "$SCRIPT" "http://127.0.0.1:${port}/"
}

@test "passes when every page has its language, its route and settings" {
  check_site '.'
  [ "$status" -eq 0 ]
  assert_output_contains '3 pages have their language, their route and settings'
}

@test "sends only GET, under the name of our checks" {
  check_site '.'
  [ "$(grep -c '^UA=vilna-website-check GET /' "$LOG")" -eq 4 ]
  run grep -vE '^(PORT=[0-9]+|UA=vilna-website-check GET /.*)$' "$LOG"
  [ "$status" -eq 1 ]
}

@test "asks for /offline under its file name only, because /offline answers 404" {
  check_site '.'
  grep -q ' GET /offline.html$' "$LOG"
  run grep -E ' GET /offline$' "$LOG"
  [ "$status" -eq 1 ]
}

@test "fails when a page has lost its route marker" {
  check_site '.["/en"].body |= sub("__NEXT_DATA__"; "other")'
  [ "$status" -eq 1 ]
  assert_output_contains '::error::page /en: expected __NEXT_DATA__.page /en, got <none>'
  assert_output_contains '1 problem(s) at'
}

@test "fails when the home page answers for another route" {
  check_site '.["/en"] = .["/"]'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /en: expected <html lang> en, got uk'
  assert_output_contains 'page /en: expected __NEXT_DATA__.page /en, got /'
}

@test "fails on the neutral defaults: no mounted file, or only the placeholder of the export" {
  check_site 'del(.["/layout/runtime-config.js"])'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /: the settings are the neutral defaults'
  teardown
  check_site '.["/layout/runtime-config.js"].body = "// Placeholder: does nothing."'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /offline.html: the settings are the neutral defaults'
}

@test "fails on a 500 and says who answered" {
  check_site '.["/en"] = {status: 500, headers: {server: "cloudflare", "cf-ray": "9b2f-IAD"}}'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /en: expected 200, got 500 (cf-mitigated: <none>, server: cloudflare, cf-ray: 9b2f-IAD)'
}

@test "names a challenge of Cloudflare, also on the settings" {
  check_site '.["/layout/runtime-config.js"] = {status: 403, headers: {"cf-mitigated": "challenge"}}'
  [ "$status" -eq 1 ]
  assert_output_contains '/layout/runtime-config.js: expected 200 or 404, got 403 (cf-mitigated: challenge'
  # The reason is known, so the pages are not also reported as neutral.
  assert_output_contains '1 problem(s) at'
}

@test "refuses a page and a settings file above 2 MB" {
  check_site '.["/en"].body += ("x" * 2000000)'
  [ "$status" -eq 1 ]
  assert_output_contains '::error::page /en: the answer is larger than 2 MB'
  assert_output_contains '1 problem(s) at'
  teardown
  check_site '.["/layout/runtime-config.js"].body += ("x" * 2000000)'
  [ "$status" -eq 1 ]
  assert_output_contains '::error::/layout/runtime-config.js: the answer is larger than 2 MB'
  assert_output_contains '1 problem(s) at'
}

@test "names a route that is no text, and does not hang on a page of unclosed tags" {
  check_site '.["/en"].body |= sub("\"page\":\"/en\""; "\"page\":{\"toString\":1}")'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /en: expected __NEXT_DATA__.page /en, got a value that is not text'
  teardown
  SECONDS=0
  check_site '.["/en"].body = ("<script" * 250000)'
  [ "$status" -eq 1 ]
  [ "$SECONDS" -lt 15 ]
  assert_output_contains 'page /en: expected __NEXT_DATA__.page /en, got <none>'
}

@test "a redirect is not the page" {
  check_site '.["/en"] = {status: 301, headers: {location: "/"}}'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /en: expected 200, got 301'
}

@test "asks again after a failed answer, as often as it is told" {
  check_site '.["/en"] |= [{status: 502}, {status: 502}, .]'
  [ "$status" -eq 0 ]
  teardown
  export CONTENT_ATTEMPTS=2
  check_site '.["/en"] |= [{status: 502}, {status: 502}, .]'
  [ "$status" -eq 1 ]
  assert_output_contains 'page /en: expected 200, got 502'
}

@test "fails when nothing answers, and refuses wrong arguments" {
  run node "$SCRIPT" http://127.0.0.1:1
  [ "$status" -eq 1 ]
  assert_output_contains 'page /: expected 200, got 0'
  run node "$SCRIPT"
  [ "$status" -eq 2 ]
  run node "$SCRIPT" vilnacrm.com
  [ "$status" -eq 2 ]
  run node "$SCRIPT" https://a.test extra
  [ "$status" -eq 2 ]
  assert_output_contains 'usage: check-deployed-content.mjs <base-url>'
  CONTENT_ATTEMPTS=0 run node "$SCRIPT" https://a.test
  [ "$status" -eq 2 ]
}

@test "make check-deployed-content hands over the address" {
  run make -C "$PROJECT_ROOT" --no-print-directory -n check-deployed-content SITE_URL=https://a.test
  [ "$status" -eq 0 ]
  assert_output_contains 'node scripts/ci/check-deployed-content.mjs "https://a.test"'
}
