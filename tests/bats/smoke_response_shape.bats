#!/usr/bin/env bats
#
# Coverage for scripts/ci/smoke-response-shape.sh (issue #363).
#
# Every edge incident this repository has had in production was on the negative
# path — 500 instead of 404 (#226, and again #229), a 404 Safari downloaded
# because it carried no content-type (#235), and a synthetic response with no body
# that the CDN turned into a 5xx (#249). The deploy smoke that existed before
# this script asserted 200 on `/` and `/swagger`, which misses all four.
#
# So each case below seeds exactly one of those incident shapes into a real origin
# and asserts the script goes red on it. The origin is a real HTTP server
# (tests/bats/fixtures/smoke-origin.mjs) rather than a `curl` stub: the subject is
# what comes back over the wire, and a stub would only ever test the stub.

load './test_helper.bash'

SCRIPT="scripts/ci/smoke-response-shape.sh"

setup() {
  ORIGIN_CONFIG="$BATS_TEST_TMPDIR/origin.json"
  ORIGIN_LOG="$BATS_TEST_TMPDIR/origin.log"
  ORIGIN_PID=''
}

teardown() {
  if [ -n "${ORIGIN_PID:-}" ]; then
    kill "$ORIGIN_PID" 2>/dev/null || true
    wait "$ORIGIN_PID" 2>/dev/null || true
  fi
}

# Boot the fixture origin on an OS-chosen port and export its base URL.
start_origin() {
  cat > "$ORIGIN_CONFIG"

  # Emptied here: the background job can be too late, and an old PORT= line would be read below.
  : > "$ORIGIN_LOG"
  node "$PROJECT_ROOT/tests/bats/fixtures/smoke-origin.mjs" "$ORIGIN_CONFIG" \
    > "$ORIGIN_LOG" 2>&1 &
  ORIGIN_PID=$!

  local port=''
  for _ in $(seq 1 50); do
    port="$(sed -n 's/^PORT=//p' "$ORIGIN_LOG" | head -n 1)"
    [ -n "$port" ] && break
    sleep 0.1
  done
  [ -n "$port" ] || {
    echo 'the fixture origin never reported a port' >&2
    cat "$ORIGIN_LOG" >&2
    return 1
  }
  BASE_URL="http://127.0.0.1:${port}"
}

run_smoke() {
  run env -C "$PROJECT_ROOT" \
    SMOKE_ATTEMPTS="${SMOKE_ATTEMPTS:-1}" \
    SMOKE_DELAY=0 \
    SMOKE_NONEXISTENT_PATH=/smoke-nonexistent-fixture \
    bash "$PROJECT_ROOT/$SCRIPT" "$BASE_URL" "$@"
}

# The response shape a correctly deployed distribution returns for an unknown path.
GOOD_404='{"status":404,"headers":{"content-type":"text/html; charset=utf-8"},"body":"<html><head><title>Page not found - VilnaCRM</title></head><body>404</body></html>"}'

# Well-formed in every way the shape checks look at, but not the site's document:
# the plain 404 of the server or of a proxy in front of it.
UNBRANDED_404='{"status":404,"headers":{"content-type":"text/html; charset=utf-8"},"body":"<html><head><title>404 Not Found</title></head><body><h1>404 - Page Not Found</h1></body></html>"}'

# A class-2 document (`/`): correct cache-control, and a body carrying a
# content-hashed class-1 asset reference for the probe to discover.
CACHE_GOOD_DOC='{"status":200,"headers":{"content-type":"text/html","cache-control":"public, max-age=0, must-revalidate"},"body":"<html><head><title>x</title></head><body><script src=\"/_next/static/chunks/app.abc123.js\"></script></body></html>"}'

# The class-1 asset the body above points at, with correct cache-control.
CACHE_GOOD_ASSET='{"status":200,"headers":{"content-type":"application/javascript","cache-control":"public, max-age=31536000, immutable"},"body":"console.log(1)"}'

SWAGGER_OK='{"status":200,"headers":{"content-type":"text/html"},"body":"{\"page\":\"/swagger\"}"}'

# The answer that satisfies every check, also under --strict.
strict_404() {
  node "$PROJECT_ROOT/tests/bats/fixtures/edge-404-shape.mjs"
}

# Starts a healthy origin with the edits of a jq filter applied to its answers.
start_healthy_origin() {
  start_origin <<< "$(jq -nc --argjson missing "$(strict_404)" --argjson home "$CACHE_GOOD_DOC" \
    --argjson asset "$CACHE_GOOD_ASSET" --argjson swagger "$SWAGGER_OK" \
    '{default: $missing, paths: {"/": $home, "/_next/static/chunks/app.abc123.js": $asset, "/swagger": $swagger}} | '"${1:-.}")"
}

# --- The happy path -------------------------------------------------------------

@test "passes on a well-formed synthetic 404" {
  start_origin <<< "$GOOD_404"
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains 'returned a well-formed 404'
}

@test "requires a base URL" {
  BASE_URL=''
  run env -C "$PROJECT_ROOT" bash "$PROJECT_ROOT/$SCRIPT"
  [ "$status" -eq 2 ]
  assert_output_contains 'usage: smoke-response-shape.sh'
}

@test "strips a trailing slash rather than probing a double slash" {
  # `//smoke-nonexistent` is a different path than the one under test, so the
  # probe would grade the wrong path.
  start_origin <<< "$GOOD_404"
  BASE_URL="${BASE_URL}/"
  run_smoke
  [ "$status" -eq 0 ]
  refute_output_contains '//smoke-nonexistent'
}

@test "refuses an unknown flag rather than ignoring it" {
  # A mistyped --require-branded that were ignored would silently downgrade the
  # blocking brand assertion to a warning on the production deploy.
  start_origin <<< "$GOOD_404"
  run_smoke --require-brandd
  [ "$status" -eq 2 ]
  assert_output_contains "unknown argument '--require-brandd'"
}

# --- The branded body (#329) -----------------------------------------------------

@test "fails a well-formed but unbranded 404 when the brand is required" {
  start_origin <<< "$UNBRANDED_404"
  run_smoke --require-branded
  [ "$status" -eq 1 ]
  assert_output_contains "expected the branded 404 (no case-insensitive match for 'Page not found - VilnaCRM')"
  refute_output_contains 'returned a well-formed 404'
}

@test "passes the branded 404 when the brand is required" {
  start_origin <<< "$GOOD_404"
  run_smoke --require-branded
  [ "$status" -eq 0 ]
  assert_output_contains "is the branded 404 (matched 'Page not found - VilnaCRM')"
  refute_output_contains 'is not the branded 404'
}

@test "passes the generated 404 document with the default marker, also under --strict" {
  # The parity case: the served response is config/serving/404.html with the headers of the
  # policies, so rewording the document without moving the default marker (or the reverse)
  # turns this red.
  start_healthy_origin
  run_smoke --require-branded --strict
  [ "$status" -eq 0 ]
  assert_output_contains 'returned a well-formed 404'
  assert_output_contains 'is the branded 404'
  refute_output_contains '::warning::'
}

@test "matches the marker case-insensitively" {
  start_origin <<< '{"status":404,"headers":{"content-type":"text/html"},"body":"<title>PAGE NOT FOUND - VILNACRM</title>"}'
  run_smoke --require-branded
  [ "$status" -eq 0 ]
}

@test "does not accept the brand name alone as the branded 404" {
  # The homepage carries the brand too, so a bare "VilnaCRM" marker would certify it.
  start_origin <<< '{"status":404,"headers":{"content-type":"text/html"},"body":"<title>VilnaCRM</title>"}'
  run_smoke --require-branded
  [ "$status" -eq 1 ]
  assert_output_contains 'expected the branded 404'
}

@test "only warns about an unbranded 404 when the brand is not required" {
  start_origin <<< "$UNBRANDED_404"
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains 'returned a well-formed 404'
  assert_output_contains '::warning::'
  assert_output_contains 'is not the branded 404'
}

@test "reads the marker from SMOKE_404_MARKER" {
  start_origin <<< '{"status":404,"headers":{"content-type":"text/html"},"body":"<p>Custom brand 404</p>"}'
  SMOKE_404_MARKER='custom BRAND 404' run_smoke --require-branded
  [ "$status" -eq 0 ]
  assert_output_contains "matched 'custom BRAND 404'"

  SMOKE_404_MARKER='another brand' run_smoke --require-branded
  [ "$status" -eq 1 ]
  assert_output_contains "no case-insensitive match for 'another brand'"
}

@test "falls back to the default marker when SMOKE_404_MARKER is empty" {
  # An empty fixed-string pattern matches every body.
  start_origin <<< "$UNBRANDED_404"
  SMOKE_404_MARKER='' run_smoke --require-branded
  [ "$status" -eq 1 ]
  assert_output_contains "no case-insensitive match for 'Page not found - VilnaCRM'"
}

@test "matches the marker as a fixed string, not a pattern" {
  start_origin <<< "$GOOD_404"
  SMOKE_404_MARKER='Page not found . VilnaCRM' run_smoke --require-branded
  [ "$status" -eq 1 ]
  assert_output_contains 'expected the branded 404'
}

@test "refuses a multi-line marker" {
  # grep -F reads each line as its own pattern, and an empty one matches anything.
  start_origin <<< "$UNBRANDED_404"
  SMOKE_404_MARKER=$'nothing here\n' run_smoke --require-branded
  [ "$status" -eq 2 ]
  assert_output_contains 'SMOKE_404_MARKER must be a single line'
}

@test "retries an unbranded 404 while a rollout is in progress" {
  start_origin <<< "[${UNBRANDED_404},${GOOD_404}]"
  SMOKE_ATTEMPTS=2 run_smoke --require-branded
  [ "$status" -eq 0 ]
  assert_output_contains 'attempt 1/2'
  assert_output_contains 'is the branded 404'
}

# --- The four production incidents ----------------------------------------------

@test "fails when the origin answers 500 instead of 404 (#226, #229)" {
  start_origin <<< '{"status":500,"headers":{"content-type":"text/html"},"body":"boom"}'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains 'expected 404, got 500'
}

@test "fails when an unknown path is served a 200 instead of the site 404" {
  # The other direction of the same assertion: a 200 means the server
  # is answering for a path it should not.
  start_origin <<< '{"status":200,"headers":{"content-type":"text/html"},"body":"leaked"}'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains 'expected 404, got 200'
}

@test "fails when the 404 carries an empty body (#249)" {
  start_origin <<< '{"status":404,"headers":{"content-type":"text/html"},"body":""}'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains 'expected a non-empty 404 page'
}

@test "fails when the 404 carries no content-type (#235)" {
  # This is the header whose absence made Safari download the 404 rather than
  # render it. `null` removes the one Node would otherwise add.
  start_origin <<< '{"status":404,"headers":{"content-type":null},"body":"<html>404</html>"}'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains 'content-type: expected text/html'
}

@test "fails when the 404 is served as a non-HTML content type" {
  start_origin <<< '{"status":404,"headers":{"content-type":"application/json"},"body":"{}"}'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains "got 'application/json'"
}

@test "accepts a spec-legal uppercase media type" {
  # RFC 9110 media types and subtypes are case-insensitive. This is the BLOCKING
  # half of the script, so reading `TEXT/HTML` as wrong would redden a production
  # deploy on a response that is actually correct.
  start_origin <<< '{"status":404,"headers":{"content-type":"TEXT/HTML; charset=UTF-8"},"body":"<html>404</html>"}'
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains 'returned a well-formed 404'
}

@test "accepts a content-type repeated with the same correct value" {
  # A response can carry a header twice — one from the server and one from
  # the edge. Grading only the FIRST copy would be wrong in both
  # directions, so every value is read.
  start_origin <<< '{"status":404,"headers":{"content-type":["text/html; charset=utf-8","text/html"]},"body":"<html>404</html>"}'
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains 'returned a well-formed 404'
}

@test "fails when a correct content-type is accompanied by a wrong one" {
  # `text/html` AND `application/octet-stream` on the same response is precisely the
  # ambiguity that made Safari download the 404 (#235), so one good value must not
  # excuse a bad one.
  start_origin <<< '{"status":404,"headers":{"content-type":["text/html; charset=utf-8","application/octet-stream"]},"body":"<html>404</html>"}'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains 'content-type: expected text/html'
}

@test "fails a media type that merely starts with the HTML one" {
  # `text/htmlish` is a different media type; a prefix test would wave it through.
  start_origin <<< '{"status":404,"headers":{"content-type":"text/htmlish"},"body":"<html>404</html>"}'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains "got 'text/htmlish'"
}

@test "fails when the origin cannot be reached at all" {
  # An unroutable port: curl never connects, so there is no status to grade and
  # the script must report that rather than treat silence as success.
  BASE_URL='http://127.0.0.1:1'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains 'expected 404, got 000'
  # curl writes its %{http_code} even on a transport failure AND exits non-zero,
  # so a naive `|| echo 000` fallback would print the code twice.
  refute_output_contains '000000'
}

@test "reports every gap in the same response, not just the first" {
  start_origin <<< '{"status":500,"headers":{"content-type":null},"body":""}'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains 'expected 404, got 500'
  assert_output_contains 'expected a non-empty 404 page'
  assert_output_contains 'content-type: expected text/html'
}

# --- Propagation ------------------------------------------------------------------

@test "retries until a rollout has caught up" {
  # A rollout replaces the pods one after the other, so an early miss must not be the
  # verdict.
  start_origin <<< "[{\"status\":500,\"body\":\"not ready\"},{\"status\":500,\"body\":\"not ready\"},${GOOD_404}]"
  SMOKE_ATTEMPTS=5 run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains 'not ready (attempt 1/5)'
  assert_output_contains 'returned a well-formed 404'
}

@test "gives up after the configured number of attempts" {
  start_origin <<< '{"status":500,"body":"still broken"}'
  SMOKE_ATTEMPTS=3 run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains 'attempt 3/3'
}

# --- The security headers: a warning, and an error under --strict -------------------

@test "warns, but does not fail, when the 404 is missing a policy header" {
  start_origin <<< "$GOOD_404"
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains '::warning::'
  assert_output_contains 'content-security-policy'
  assert_output_contains 'put it on the 404'
}

@test "stays quiet when the 404 carries the whole policy" {
  local headers
  headers="$(jq -c '.headers | to_entries | map({(.key): .value}) | add + {"content-type":"text/html"}' \
    "$PROJECT_ROOT/config/security-headers.json")"
  start_origin <<< "{\"status\":404,\"headers\":${headers},\"body\":\"<html>404</html>\"}"
  run_smoke
  [ "$status" -eq 0 ]
  refute_output_contains 'put it on the 404'
}

@test "reads the header names from the committed policy, not a second copy" {
  # The one source of truth is config/security-headers.json, shared with
  # `make lint-headers`. Pointing
  # the script at a different policy must change what it looks for.
  local policy="$BATS_TEST_TMPDIR/policy.json"
  printf '%s\n' '{"headers":{"x-made-up-header":"1"}}' > "$policy"
  start_origin <<< "$GOOD_404"
  run env -C "$PROJECT_ROOT" \
    SMOKE_ATTEMPTS=1 SMOKE_DELAY=0 \
    SMOKE_NONEXISTENT_PATH=/smoke-nonexistent-fixture \
    SECURITY_HEADERS_POLICY="$policy" \
    bash "$PROJECT_ROOT/$SCRIPT" "$BASE_URL"
  [ "$status" -eq 0 ]
  assert_output_contains 'x-made-up-header'
  refute_output_contains 'content-security-policy'
}

@test "says so when jq is missing rather than dropping the advisory silently" {
  # Process substitution swallows a missing jq: the loop reads nothing and the
  # whole header advisory disappears without a word.
  start_origin <<< "$GOOD_404"
  run env -C "$PROJECT_ROOT" \
    JQ_BIN=jq-that-is-not-installed \
    SMOKE_ATTEMPTS=1 SMOKE_DELAY=0 \
    SMOKE_NONEXISTENT_PATH=/smoke-nonexistent-fixture \
    bash "$PROJECT_ROOT/$SCRIPT" "$BASE_URL"
  [ "$status" -eq 0 ]
  assert_output_contains 'jq-that-is-not-installed is not installed'
  refute_output_contains 'put it on the 404'
}

@test "says so when the policy is not valid JSON rather than dropping the advisory" {
  # `[ -r ... ]` proves the file is readable, not parseable. A truncated policy
  # would otherwise feed the loop zero lines and delete the whole advisory at rc 0.
  local policy="$BATS_TEST_TMPDIR/broken.json"
  printf '%s' '{"headers": {' > "$policy"
  start_origin <<< "$GOOD_404"
  run env -C "$PROJECT_ROOT" \
    SMOKE_ATTEMPTS=1 SMOKE_DELAY=0 \
    SMOKE_NONEXISTENT_PATH=/smoke-nonexistent-fixture \
    SECURITY_HEADERS_POLICY="$policy" \
    bash "$PROJECT_ROOT/$SCRIPT" "$BASE_URL"
  [ "$status" -eq 0 ]
  assert_output_contains 'is not valid JSON'
  refute_output_contains 'put it on the 404'
}

@test "says so when the policy declares no headers at all" {
  local policy="$BATS_TEST_TMPDIR/empty.json"
  printf '%s' '{"headers":{}}' > "$policy"
  start_origin <<< "$GOOD_404"
  run env -C "$PROJECT_ROOT" \
    SMOKE_ATTEMPTS=1 SMOKE_DELAY=0 \
    SMOKE_NONEXISTENT_PATH=/smoke-nonexistent-fixture \
    SECURITY_HEADERS_POLICY="$policy" \
    bash "$PROJECT_ROOT/$SCRIPT" "$BASE_URL"
  [ "$status" -eq 0 ]
  assert_output_contains 'declares no headers'
}

@test "warns rather than crashing when the policy file is unreadable" {
  start_origin <<< "$GOOD_404"
  run env -C "$PROJECT_ROOT" \
    SMOKE_ATTEMPTS=1 SMOKE_DELAY=0 \
    SMOKE_NONEXISTENT_PATH=/smoke-nonexistent-fixture \
    SECURITY_HEADERS_POLICY="$BATS_TEST_TMPDIR/does-not-exist.json" \
    bash "$PROJECT_ROOT/$SCRIPT" "$BASE_URL"
  [ "$status" -eq 0 ]
  assert_output_contains 'skipped the header check'
}

# --- --expect-noindex origins must not be indexable -----------------

@test "warns when an --expect-noindex origin is not noindexed" {
  start_origin <<< "$GOOD_404"
  run_smoke --expect-noindex
  [ "$status" -eq 0 ]
  assert_output_contains 'is not noindexed'
}

@test "accepts an --expect-noindex origin that sets X-Robots-Tag: noindex" {
  start_origin <<< '{"status":404,"headers":{"content-type":"text/html","x-robots-tag":"noindex, nofollow"},"body":"<html>404</html>"}'
  run_smoke --expect-noindex
  [ "$status" -eq 0 ]
  assert_output_contains 'carries X-Robots-Tag: noindex, nofollow'
}

@test "accepts a noindex directive spelled in upper case" {
  # The header is a directive LIST and the directives are case-insensitive.
  start_origin <<< '{"status":404,"headers":{"content-type":"text/html","x-robots-tag":"NOINDEX, NOFOLLOW"},"body":"<html>404</html>"}'
  run_smoke --expect-noindex
  [ "$status" -eq 0 ]
  refute_output_contains 'is not noindexed'
}

@test "does not accept a directive that merely contains noindex" {
  # `noindexing` is not `noindex`, and a substring test would call the origin
  # protected when it is indexable.
  start_origin <<< '{"status":404,"headers":{"content-type":"text/html","x-robots-tag":"noindexing"},"body":"<html>404</html>"}'
  run_smoke --expect-noindex
  [ "$status" -eq 0 ]
  assert_output_contains 'is not noindexed'
}

@test "does not ask a production origin for noindex" {
  # Production must stay indexable, so the check is opt-in per call site rather
  # than something the script decides for itself.
  start_origin <<< "$GOOD_404"
  run_smoke
  [ "$status" -eq 0 ]
  refute_output_contains 'noindex'
}

# --- --expect-indexable: the public site must not keep search engines out ------------

@test "--expect-indexable passes on a healthy site, and on robots rules that allow indexing" {
  start_healthy_origin
  run_smoke --expect-indexable
  [ "$status" -eq 0 ]
  assert_output_contains 'may be indexed'
  teardown

  # Neither a word that contains `noindex` nor a tag of another name is a rule against indexing.
  start_healthy_origin '.paths["/"].headers["x-robots-tag"] = "max-image-preview:large, noindexing" |
    .paths["/"].body += "<meta name=\"robots\" content=\"index, follow\"><meta name=\"note\" content=\"noindex\">"'
  run_smoke --expect-indexable
  [ "$status" -eq 0 ]
  assert_output_contains 'may be indexed'
}

@test "--expect-indexable fails on X-Robots-Tag of the homepage, also without --strict" {
  local value
  for value in '"noindex"' '"NoFollow, NOINDEX"' '"none"' '"googlebot: noindex"' '["all","noindex"]'; do
    start_healthy_origin ".paths[\"/\"].headers[\"x-robots-tag\"] = ${value}"
    run_smoke --expect-indexable
    [ "$status" -eq 1 ]
    printf '%s\n' "$output" | grep -q '^::error::.*tells the search engines not to index it (X-Robots-Tag: '
    teardown
  done
}

@test "--expect-indexable fails on the robots meta tag of the homepage" {
  local tag
  for tag in '<meta name="robots" content="noindex"/>' "<META CONTENT='follow, None' NAME='Robots'>" \
    '<meta name=robots content=noindex>' $'<meta\n  name="googlebot"\n  content="noindex">'; do
    start_healthy_origin ".paths[\"/\"].body += $(jq -Rs . <<< "$tag")"
    run_smoke --expect-indexable
    [ "$status" -eq 1 ]
    assert_output_contains 'tells the search engines not to index it (the robots meta tag of the page)'
    teardown
  done
}

@test "--expect-indexable reads the none of a directive with a value as that value" {
  local rules
  for rules in 'max-image-preview:none' 'googlebot: Max-Image-Preview: None, max-snippet:none' \
    'max-video-preview : none, unavailable_after: none'; do
    start_healthy_origin ".paths[\"/\"].headers[\"x-robots-tag\"] = \"${rules}\" |
      .paths[\"/\"].body += \"<meta name='robots' content='${rules}'>\""
    run_smoke --expect-indexable
    [ "$status" -eq 0 ]
    assert_output_contains 'may be indexed'
    teardown
  done
}

@test "--expect-indexable still finds a rule beside a directive with a value" {
  local rules
  for rules in 'max-image-preview:none, noindex' 'googlebot: max-snippet:0, none' \
    'unavailable_after: 25 Jun 2030 15:00:00 PST, googlebot: noindex'; do
    start_healthy_origin ".paths[\"/\"].headers[\"x-robots-tag\"] = \"${rules}\""
    run_smoke --expect-indexable
    [ "$status" -eq 1 ]
    assert_output_contains 'tells the search engines not to index it (X-Robots-Tag: '
    teardown
    start_healthy_origin ".paths[\"/\"].body += \"<meta name='robots' content='${rules}'>\""
    run_smoke --expect-indexable
    [ "$status" -eq 1 ]
    assert_output_contains 'tells the search engines not to index it (the robots meta tag of the page)'
    teardown
  done
}

@test "--expect-indexable reads a homepage with a NUL byte" {
  start_healthy_origin '.paths["/"].body |= "\u0000" + . + "<meta name=\"robots\"\u0000content=\"noindex\">"'
  run_smoke --expect-indexable
  [ "$status" -eq 1 ]
  assert_output_contains 'tells the search engines not to index it (the robots meta tag of the page)'
  assert_output_contains 'carries the class-1 cache-control'
}

@test "--expect-indexable fails on an empty homepage, also without --strict" {
  start_healthy_origin '.paths["/"].body = ""'
  run_smoke --expect-indexable
  [ "$status" -eq 1 ]
  assert_output_contains '::error::'
  assert_output_contains 'returned 200 with an empty body; cannot tell whether it may be indexed'
}

@test "--expect-indexable does not pass a homepage that it could not read" {
  start_healthy_origin '.paths["/"].status = 503'
  run_smoke --expect-indexable
  [ "$status" -eq 1 ]
  assert_output_contains 'cannot tell whether it may be indexed'
}

@test "--expect-indexable and --expect-noindex exclude each other" {
  BASE_URL='http://127.0.0.1:1'
  run_smoke --expect-indexable --expect-noindex
  [ "$status" -eq 2 ]
  assert_output_contains 'exclude each other'
  refute_output_contains 'Probing'
}

# --- The cache-control contract in docs/cdn-cache-strategy.md -----------

@test "stays quiet when both live cache classes match the documented contract" {
  start_origin <<< "{\"default\":${GOOD_404},\"paths\":{\"/\":${CACHE_GOOD_DOC},\"/_next/static/chunks/app.abc123.js\":${CACHE_GOOD_ASSET}}}"
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains 'carries the class-2 cache-control'
  assert_output_contains 'carries the class-1 cache-control'
  refute_output_contains 'cache-control directive(s)'
}

@test "warns, but does not fail, when an immutable asset is missing immutable" {
  local asset='{"status":200,"headers":{"content-type":"application/javascript","cache-control":"public, max-age=31536000"},"body":"console.log(1)"}'
  start_origin <<< "{\"default\":${GOOD_404},\"paths\":{\"/\":${CACHE_GOOD_DOC},\"/_next/static/chunks/app.abc123.js\":${asset}}}"
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains '::warning::'
  assert_output_contains 'missing cache-control directive(s): immutable'
  assert_output_contains 'class 1 (content-addressed assets)'
}

@test "warns, but does not fail, when a document is missing must-revalidate and carries a long max-age" {
  local doc='{"status":200,"headers":{"content-type":"text/html","cache-control":"public, max-age=3600"},"body":"<html><script src=\"/_next/static/chunks/app.abc123.js\"></script></html>"}'
  start_origin <<< "{\"default\":${GOOD_404},\"paths\":{\"/\":${doc},\"/_next/static/chunks/app.abc123.js\":${CACHE_GOOD_ASSET}}}"
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains '::warning::'
  assert_output_contains 'missing cache-control directive(s): max-age=0, must-revalidate'
  assert_output_contains 'class 2 (un-hashed documents)'
}

@test "warns and does not crash when the homepage body carries no static-asset reference" {
  local doc='{"status":200,"headers":{"content-type":"text/html","cache-control":"public, max-age=0, must-revalidate"},"body":"<html><body>no assets here</body></html>"}'
  start_origin <<< "{\"default\":${GOOD_404},\"paths\":{\"/\":${doc}}}"
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains 'found no /_next/static'
  assert_output_contains 'skipped the class-1 cache-control check'
}

@test "warns rather than grading a homepage the origin fails to serve" {
  # A `/` fetch that itself 500s must not be read as an empty, passing advisory.
  start_origin <<< "{\"default\":${GOOD_404},\"paths\":{\"/\":{\"status\":500,\"headers\":{\"content-type\":\"text/html\"},\"body\":\"boom\"}}}"
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains 'returned 500 instead of 200'
  assert_output_contains 'skipped the cache-control check'
}

# --- --strict (S19.4, S19.9) -----------------------------------------------------
#
# Every gap that is a warning above is an error here, and one run still reports all of them.

# Runs the strict check on a healthy origin with the jq edit $1 and expects the error $2.
assert_strict_error() {
  start_healthy_origin "$1"
  run_smoke --strict "${@:3}"
  [ "$status" -eq 1 ]
  [ "$(printf '%s\n' "$output" | grep -cF -- "$2")" -ge 1 ]
  printf '%s\n' "$output" | grep -F -- "$2" | grep -q '^::error::'
  refute_output_contains '::warning::'
}

@test "--strict fails on a missing security header and names each one" {
  assert_strict_error 'del(.default.headers["x-frame-options"], .default.headers["permissions-policy"])' \
    'is missing the x-frame-options header'
  assert_output_contains 'is missing the permissions-policy header'
  refute_output_contains 'is missing the referrer-policy header'
}

@test "--strict fails on a page or an asset without its cache class" {
  assert_strict_error '.paths["/"].headers["cache-control"] = "public"' \
    'missing cache-control directive(s): max-age=0, must-revalidate'
  teardown
  assert_strict_error 'del(.paths["/_next/static/chunks/app.abc123.js"].headers["cache-control"])' \
    'missing cache-control directive(s): public, max-age=31536000, immutable'
}

@test "--strict fails when a check could not be made, instead of passing without it" {
  assert_strict_error '.paths["/"].status = 503' 'returned 503 instead of 200'
  teardown
  assert_strict_error '.paths["/"].body = "<p>no assets</p>"' 'found no /_next/static'
  teardown
  assert_strict_error '.paths["/_next/static/chunks/app.abc123.js"].status = 404' 'returned 404 instead of 200'
  teardown
  SECURITY_HEADERS_POLICY="$BATS_TEST_TMPDIR/absent.json" assert_strict_error . 'skipped the header check'
  teardown
  JQ_BIN=jq-that-is-not-installed assert_strict_error . 'jq-that-is-not-installed is not installed'
}

@test "--strict fails when an --expect-noindex origin may be indexed" {
  assert_strict_error . 'is not noindexed' --expect-noindex
}

@test "--strict retries the homepage and the asset like the 404" {
  start_healthy_origin '.paths["/"] = [{status: 503}, .paths["/"]]'
  SMOKE_ATTEMPTS=2 run_smoke --strict
  [ "$status" -eq 0 ]
  assert_output_contains 'carries the class-2 cache-control'
}

@test "--strict asks for the page and its asset again as a pair during a canary" {
  # The first page names a file of a release that the next request does not reach.
  start_healthy_origin '.paths["/"] as $home |
    .paths["/"] = [($home | .body = "<script src=\"/_next/static/chunks/new.js\"></script>"), $home]'
  SMOKE_ATTEMPTS=2 run_smoke --strict
  [ "$status" -eq 0 ]
  assert_output_contains 'chunks/app.abc123.js carries the class-1 cache-control'
  [ "$(grep -cE ' (GET /|HEAD /_next/static/chunks/(new|app\.abc123)\.js)$' "$ORIGIN_LOG")" -eq 4 ]
}

@test "--strict stays red when the asset of every answer is missing" {
  start_healthy_origin 'del(.paths["/_next/static/chunks/app.abc123.js"])'
  SMOKE_ATTEMPTS=3 run_smoke --strict
  [ "$status" -eq 1 ]
  assert_output_contains 'chunks/app.abc123.js returned 404 instead of 200'
  [ "$(grep -c ' HEAD /_next/static/chunks/app.abc123.js$' "$ORIGIN_LOG")" -eq 3 ]
}

@test "--strict alone does not require the brand" {
  start_healthy_origin '.default.body = "<p>404</p>"'
  run_smoke --strict
  [ "$status" -eq 0 ]
  assert_output_contains 'is not the branded 404'
}

# --- make smoke-prod (#329) ------------------------------------------------------
#
# The target is the whole post-deploy smoke: this script under --require-branded --strict,
# then the homepage and /swagger through scripts/ci/uptime-check.sh. Each case
# breaks exactly one of the three and asserts the target goes red on it.


run_smoke_prod() {
  run env -C "$PROJECT_ROOT" \
    SMOKE_PROD_ATTEMPTS=1 SMOKE_PROD_DELAY=0 \
    SMOKE_ATTEMPTS=1 SMOKE_DELAY=0 \
    SMOKE_NONEXISTENT_PATH=/smoke-nonexistent-fixture \
    make --no-print-directory smoke-prod SITE_URL="$BASE_URL"
}

@test "make smoke-prod passes when the homepage, /swagger and the branded 404 are healthy" {
  start_healthy_origin
  run_smoke_prod
  [ "$status" -eq 0 ]
  [ "$(printf '%s\n' "$output" | grep -c 'returned 200 text/html with a body')" -eq 2 ]
  assert_output_contains 'is the branded 404'
}

@test "make smoke-prod fails when the homepage is down, and still grades the 404" {
  start_healthy_origin '.paths["/"] = {status: 500, headers: {"content-type": "text/html"}, body: "boom"}'
  run_smoke_prod
  [ "$status" -ne 0 ]
  assert_output_contains '::error::homepage'
  assert_output_contains 'returned a well-formed 404'
}

@test "make smoke-prod fails when /swagger serves the homepage document" {
  start_healthy_origin '.paths["/swagger"] = .paths["/"]'
  run_smoke_prod
  [ "$status" -ne 0 ]
  assert_output_contains '::error::swagger page'
  assert_output_contains 'expected a match for /swagger/i'
}

@test "make smoke-prod fails on a well-formed but unbranded 404" {
  start_healthy_origin ".default = ${UNBRANDED_404}"
  run_smoke_prod
  [ "$status" -ne 0 ]
  assert_output_contains 'expected the branded 404'
  refute_output_contains '::error::homepage'
  [ "$(printf '%s\n' "$output" | grep -c 'returned 200 text/html with a body')" -eq 2 ]
}

@test "make smoke-prod fails when only a security header or only a cache class is wrong" {
  start_healthy_origin 'del(.default.headers["x-frame-options"])'
  run_smoke_prod
  [ "$status" -ne 0 ]
  assert_output_contains 'is missing the x-frame-options header'
  [ "$(printf '%s\n' "$output" | grep -c 'returned 200 text/html with a body')" -eq 2 ]
  teardown

  start_healthy_origin '.paths["/"].headers["cache-control"] = "public, max-age=3600"'
  run_smoke_prod
  [ "$status" -ne 0 ]
  assert_output_contains 'class 2 (un-hashed documents)'
}

@test "make smoke-prod fails on a public site that asks not to be indexed" {
  start_healthy_origin '.paths["/"].headers["x-robots-tag"] = "noindex"'
  run_smoke_prod
  [ "$status" -ne 0 ]
  assert_output_contains 'tells the search engines not to index it'
}

@test "make smoke-prod prints the 404 verdict before it probes the homepage" {
  start_healthy_origin
  run_smoke_prod
  [ "$status" -eq 0 ]
  local verdict_line home_line
  verdict_line="$(printf '%s\n' "$output" | grep -n 'returned a well-formed 404' | cut -d: -f1)"
  home_line="$(printf '%s\n' "$output" | grep -n 'Probing homepage' | cut -d: -f1)"
  [ -n "$verdict_line" ]
  [ -n "$home_line" ]
  [ "$verdict_line" -lt "$home_line" ]
}

# --- Our own name, and who gave an unexpected answer -------------------------------

@test "all three requests carry our own name" {
  start_origin <<< "{\"default\":${GOOD_404},\"paths\":{\"/\":{\"status\":200,\"headers\":{\"content-type\":\"text/html\"},\"body\":\"<script src=/_next/static/a.js>\"},\"/_next/static/a.js\":{\"status\":200,\"body\":\"x\"}}}"
  run_smoke
  [ "$status" -eq 0 ]
  refute_output_contains 'answered by'
  [ "$(grep '^UA=' "$ORIGIN_LOG")" = 'UA=vilna-website-check GET /smoke-nonexistent-fixture
UA=vilna-website-check GET /
UA=vilna-website-check HEAD /_next/static/a.js' ]
}

@test "a status other than 404 prints who answered" {
  start_origin <<< '{"status":403,"headers":{"content-type":"text/html","CF-Mitigated":"challenge","Server":"cloudflare","CF-RAY":"9b2f00c1d2e3f4a5-IAD"},"body":"x"}'
  run_smoke
  [ "$status" -eq 1 ]
  assert_output_contains '  answered by: cf-mitigated: challenge, server: cloudflare, cf-ray: 9b2f00c1d2e3f4a5-IAD'
}

@test "a 404 with another gap prints no diagnostics, because its status is the expected one" {
  start_origin <<< '{"status":404,"headers":{"content-type":"text/html","server":"cloudflare"},"body":""}'
  run_smoke
  [ "$status" -eq 1 ]
  refute_output_contains 'answered by'
}

@test "a refused page or asset of the cache advisory says who refused" {
  local refused='{"status":403,"headers":{"cf-mitigated":"challenge","server":"cloudflare"},"body":"x"}'
  start_origin <<< "{\"default\":${GOOD_404},\"paths\":{\"/\":[${refused},{\"status\":200,\"headers\":{\"content-type\":\"text/html\"},\"body\":\"<script src=/_next/static/a.js>\"}],\"/_next/static/a.js\":${refused}}}"
  run_smoke
  [ "$status" -eq 0 ]
  assert_output_contains '/ returned 403 instead of 200 (cf-mitigated: challenge, server: cloudflare, cf-ray: <none>); skipped'
  run_smoke
  assert_output_contains '/_next/static/a.js returned 403 instead of 200 (cf-mitigated: challenge, server: cloudflare, cf-ray: <none>); skipped'
}

@test "a header value cannot start a workflow command and is cut to 80 characters" {
  local file="$BATS_TEST_TMPDIR/headers"
  source "$PROJECT_ROOT/scripts/ci/site-probe.sh"
  printf 'HTTP/1.1 403 Forbidden\r\nserver: a\r::error::b ##[add-mask]c\033[31m%%0A\tz\r\ncf-ray: %s\r\ncf-mitigated:   \r\n' \
    "$(printf 'a%.0s' $(seq 200))" > "$file"
  [ "$(site_header "$file" server)" = 'aerrorb add-maskc31m0Az' ]
  printf 'HTTP/1.1 200 OK\r\nserver: text/html; charset=utf-8\r\n' > "$file.type"
  [ "$(site_header "$file.type" server)" = 'text/html; charset=utf-8' ]
  [ "$(site_header "$file" cf-ray)" = "$(printf 'a%.0s' $(seq 80))" ]
  [ "$(site_header "$file" cf-mitigated)" = '<none>' ]
  [ "$(site_header "$BATS_TEST_TMPDIR/absent" server)" = '<none>' ]
}

@test "only the last answer of a retried request counts" {
  local file="$BATS_TEST_TMPDIR/headers"
  source "$PROJECT_ROOT/scripts/ci/site-probe.sh"
  printf 'HTTP/2 503\r\ncf-mitigated: challenge\r\nserver: old\r\n\r\nHTTP/2 403\r\nserver: new\r\n\r\n' > "$file"
  [ "$(site_answered_by "$file")" = 'cf-mitigated: <none>, server: new, cf-ray: <none>' ]
}

@test "no script asks the public site under another name" {
  local script
  for script in uptime-check smoke-response-shape serving-release check-served-assets \
    drill-check-page check-edge-protection; do
    run grep -nE '(^|[^_[:alnum:]])curl -' "$PROJECT_ROOT/scripts/ci/${script}.sh"
    [ "$status" -eq 1 ]
    grep -q 'site_curl -' "$PROJECT_ROOT/scripts/ci/${script}.sh"
  done
  # One home for the name.
  run grep -rlF "'vilna-website-check'" "$PROJECT_ROOT/scripts"
  [ "$output" = "$PROJECT_ROOT/scripts/ci/site-probe.sh" ]
}
