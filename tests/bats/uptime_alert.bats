#!/usr/bin/env bats
#
# T19.5.6: a failing uptime probe raises the alert (FR-54, the check outside the cluster).
#
# uptime_workflow.bats pins the wiring of .github/workflows/uptime-check.yml and
# uptime_check.bats the probe script. Neither runs the two together, so an alert step that
# breaks at run time would pass both. Here the workflow's own `run:` bodies are taken from the
# parsed file and executed in order against a real local origin; only `gh` is a stub.

load './test_helper.bash'

setup() {
  setup_stub_dir
  DOC="$BATS_TEST_TMPDIR/uptime-check.json"
  node -e '
    const yaml = require(process.argv[1] + "/node_modules/js-yaml");
    const fs = require("fs");
    process.stdout.write(JSON.stringify(yaml.load(fs.readFileSync(process.argv[2], "utf8"))));
  ' "$PROJECT_ROOT" "$PROJECT_ROOT/.github/workflows/uptime-check.yml" > "$DOC"

  # `gh issue list` answers from a file; every other call is recorded, one argument per line.
  export OPEN_ISSUES="$BATS_TEST_TMPDIR/open-issues.json"
  printf '[]' > "$OPEN_ISSUES"
  cat > "$STUB_BIN_DIR/gh" <<'EOF'
#!/usr/bin/env bash
if [ "$1 $2" = 'issue list' ]; then
  cat "$OPEN_ISSUES"
  exit 0
fi
printf '%s\n' "$@" >> "$COMMAND_LOG"
EOF
  chmod +x "$STUB_BIN_DIR/gh"

  export GITHUB_SERVER_URL='https://github.com' GITHUB_REPOSITORY='VilnaCRM-Org/website' GITHUB_RUN_ID=42
}

teardown() {
  if [ -n "${ORIGIN_PID:-}" ]; then
    kill "$ORIGIN_PID" 2>/dev/null || true
    wait "$ORIGIN_PID" 2>/dev/null || true
  fi
}

start_origin() {
  local config="$BATS_TEST_TMPDIR/origin.json" log="$BATS_TEST_TMPDIR/origin.log" port=''
  cat > "$config"
  node "$PROJECT_ROOT/tests/bats/fixtures/uptime-origin.mjs" "$config" > "$log" 2>&1 &
  ORIGIN_PID=$!
  for _ in $(seq 1 50); do
    port="$(sed -n 's/^PORT=//p' "$log" | head -n 1)"
    [ -n "$port" ] && break
    sleep 0.1
  done
  [ -n "$port" ]
  # curl resolves every name under localhost to this machine, so `www.localhost` answers too. The
  # workflow takes https only and the origin speaks http, so a wrapper changes the scheme.
  export SITE_URL="https://localhost:${port}" REAL_CURL
  REAL_CURL="$(PATH="${PATH#"$STUB_BIN_DIR:"}" command -v curl)"
  printf '#!/usr/bin/env bash\nexec "$REAL_CURL" "${@/#https:/http:}"\n' > "$STUB_BIN_DIR/curl"
  chmod +x "$STUB_BIN_DIR/curl"
}

# Run one step the way the runner does (`bash -e`, from the checkout) and print its outcome.
step_outcome() { # step_outcome <jq selector>
  local body
  body="$(jq -er ".jobs.probe.steps[] | select($1) | .run" "$DOC")"
  if (cd "$PROJECT_ROOT" && UPTIME_ATTEMPTS=1 SMOKE_ATTEMPTS=1 UPTIME_DELAY=0 SMOKE_DELAY=0 \
    bash -e -c "$body") >> "$BATS_TEST_TMPDIR/steps.log" 2>&1; then
    echo success
  else
    echo failure
  fi
}

# The `if:` of a step, evaluated for the two probe outcomes. Any operand other than the two
# outcomes and the two literals makes the evaluation throw, so a changed condition fails here.
condition_holds() { # condition_holds <step name prefix>
  jq -er --arg prefix "$1" '.jobs.probe.steps[] | select((.name // "") | startswith($prefix)) | .if' "$DOC" |
    POSITIVE="$POSITIVE_OUTCOME" NEGATIVE="$NEGATIVE_OUTCOME" node -e '
      const steps = {
        positive: { outcome: process.env.POSITIVE },
        negative: { outcome: process.env.NEGATIVE },
      };
      const condition = require("fs").readFileSync(0, "utf8");
      process.exit(new Function("steps", `return (${condition});`)(steps) === true ? 0 : 1);
    '
}

# One scheduled run: both probes, then each later step whose condition holds.
run_workflow() {
  local name
  POSITIVE_OUTCOME="$(step_outcome '.id == "positive"')"
  NEGATIVE_OUTCOME="$(step_outcome '.id == "negative"')"
  export POSITIVE_OUTCOME NEGATIVE_OUTCOME
  RUN_RESULT=success
  for name in 'File or refresh' 'Close the uptime' 'Fail the run'; do
    if condition_holds "$name"; then
      [ "$(step_outcome "(.name // \"\") | startswith(\"$name\")")" = success ] || RUN_RESULT="failed at: $name"
    fi
  done
}

PAGE='"headers":{"content-type":"text/html; charset=utf-8"}'
# A page and an asset that satisfy the strict check too; the 404 of the fixture does so by itself.
HOME_OK='{"status":200,"headers":{"content-type":"text/html; charset=utf-8","cache-control":"public, max-age=0, must-revalidate"},"body":"<html><head><script src=\"/_next/static/chunks/app.abc123.js\"></script></head><body>__next</body></html>"}'
ASSET_OK='"/_next/static/chunks/app.abc123.js":{"status":200,"headers":{"content-type":"application/javascript","cache-control":"public, max-age=31536000, immutable"},"body":"x"}'
SWAGGER_OK="{\"status\":200,${PAGE},\"body\":\"<html><body>swagger</body></html>\"}"
TITLE='Uptime: the production site is failing its synthetic check'

@test "a site that answers 503 files one alert issue and fails the run" {
  start_origin <<< "{\"/\":{\"status\":503,${PAGE},\"body\":\"down\"},\"/swagger\":${SWAGGER_OK}}"

  run_workflow

  [ "$POSITIVE_OUTCOME" = failure ]
  # The strict half reads the headers of `/`, so it cannot pass without that page.
  [ "$NEGATIVE_OUTCOME" = failure ]
  [ "$RUN_RESULT" = 'failed at: Fail the run' ]
  [ "$(grep -cx 'create' "$COMMAND_LOG")" -eq 2 ] # the label, then the issue
  grep -qx 'uptime-alert' "$COMMAND_LOG"
  grep -qxF "$TITLE" "$COMMAND_LOG"
  grep -qF "against the apex and www hosts of ${SITE_URL} failed" "$COMMAND_LOG"
  grep -qF 'actions/runs/42' "$COMMAND_LOG"
  ! grep -qx 'close' "$COMMAND_LOG"
}

@test "a site that cannot be reached files the alert with both verdicts" {
  start_origin <<< '{}'
  kill "$ORIGIN_PID"
  wait "$ORIGIN_PID" 2>/dev/null || true

  run_workflow

  [ "$POSITIVE_OUTCOME" = failure ]
  [ "$NEGATIVE_OUTCOME" = failure ]
  [ "$RUN_RESULT" = 'failed at: Fail the run' ]
  grep -qxF "$TITLE" "$COMMAND_LOG"
  grep -qF 'positive path (/ and /swagger): failure; negative path (404 page, security headers, cache classes, indexing): failure' "$COMMAND_LOG"
}

@test "a www host that is down alone files the alert" {
  start_origin <<< "{\"/\":${HOME_OK},${ASSET_OK},\"/swagger\":${SWAGGER_OK},\"www\":{}}"

  run_workflow

  [ "$POSITIVE_OUTCOME" = failure ]
  [ "$NEGATIVE_OUTCOME" = success ]
  [ "$RUN_RESULT" = 'failed at: Fail the run' ]
  grep -qxF "$TITLE" "$COMMAND_LOG"
}

@test "an origin configured with www probes the same pair" {
  # The fixture answers any `www.` host, so the addresses are compared, not only the outcome.
  start_origin <<< "{\"/\":${HOME_OK},${ASSET_OK},\"/swagger\":${SWAGGER_OK}}"
  local body apex="$SITE_URL"
  body="$(jq -er '.jobs.probe.steps[] | select(.id == "positive") | .run' "$DOC")"
  mkdir -p "$BATS_TEST_TMPDIR/checkout/scripts/ci"
  printf '#!/usr/bin/env bash\necho "$1"\n' > "$BATS_TEST_TMPDIR/checkout/scripts/ci/uptime-check.sh"
  chmod +x "$BATS_TEST_TMPDIR/checkout/scripts/ci/uptime-check.sh"
  for SITE_URL in "$apex" "${apex/:\/\//://www.}" "${apex/:\/\//://WwW.}"; do
    run env -C "$BATS_TEST_TMPDIR/checkout" SITE_URL="$SITE_URL" bash -e -c "$body"
    [ "$status" -eq 0 ]
    [ "$output" = "${apex}"$'\n'"${apex/:\/\//://www.}" ]
  done

  run_workflow
  [ "$RUN_RESULT" = success ]
  [ ! -s "$COMMAND_LOG" ]
}

@test "an origin without https is refused before anything is asked" {
  start_origin <<< "{\"/\":${HOME_OK},${ASSET_OK},\"/swagger\":${SWAGGER_OK}}"
  local body origin
  body="$(jq -er '.jobs.probe.steps[] | select(.id == "positive") | .run' "$DOC")"
  for origin in "${SITE_URL/https:/http:}" "${SITE_URL#https://}" https:// ''; do
    run env -C "$PROJECT_ROOT" SITE_URL="$origin" bash -e -c "$body"
    [ "$status" -eq 1 ]
    [ "$output" = "::error::SITE_URL must start with https://: ${origin}" ]
  done
}

@test "a site that asks not to be indexed files the alert although every page answers" {
  start_origin <<< "$(jq -c '.["/"].headers["x-robots-tag"] = "noindex"' \
    <<< "{\"/\":${HOME_OK},${ASSET_OK},\"/swagger\":${SWAGGER_OK}}")"

  run_workflow

  [ "$POSITIVE_OUTCOME" = success ]
  [ "$NEGATIVE_OUTCOME" = failure ]
  [ "$RUN_RESULT" = 'failed at: Fail the run' ]
  grep -qxF "$TITLE" "$COMMAND_LOG"
}

@test "a second failing run comments on the open alert instead of filing another" {
  jq -n --arg title "$TITLE" '[{number: 7, title: $title}]' > "$OPEN_ISSUES"
  start_origin <<< "{\"/\":${HOME_OK},${ASSET_OK}}"

  run_workflow

  [ "$POSITIVE_OUTCOME" = failure ]
  grep -qx 'comment' "$COMMAND_LOG"
  grep -qx '7' "$COMMAND_LOG"
  ! grep -qx -- '--title' "$COMMAND_LOG"
}

@test "a healthy site files nothing, and closes the alert that is open" {
  start_origin <<< "{\"/\":${HOME_OK},${ASSET_OK},\"/swagger\":${SWAGGER_OK}}"

  run_workflow
  [ "$RUN_RESULT" = success ]
  [ ! -s "$COMMAND_LOG" ]

  jq -n --arg title "$TITLE" '[{number: 7, title: $title}]' > "$OPEN_ISSUES"
  run_workflow
  [ "$RUN_RESULT" = success ]
  grep -qx 'close' "$COMMAND_LOG"
}

# Run 51420519213: every request of the scheduled check was answered 403, and the log could not say
# by whom. The origin here refuses every request in the way Cloudflare marks a refusal.
REFUSED='{"status":403,"headers":{"content-type":"text/html; charset=UTF-8","cf-mitigated":"challenge","server":"cloudflare","cf-ray":"9b2f00c1d2e3f4a5-IAD"},"body":"<title>Just a moment...</title>"}'

@test "every request of the scheduled check carries our own name" {
  start_origin <<< "{\"/\":${HOME_OK},${ASSET_OK},\"/swagger\":${SWAGGER_OK}}"

  run_workflow

  [ "$RUN_RESULT" = success ]
  # Two pages on two hosts, the missing path, and the page and the asset of the cache classes.
  [ "$(grep -c '^UA=vilna-website-check ' "$BATS_TEST_TMPDIR/origin.log")" -eq 7 ]
  [ "$(grep -c '^UA=' "$BATS_TEST_TMPDIR/origin.log")" -eq 7 ]
}

@test "a refused check files the alert, and its log says who refused" {
  start_origin <<< "{\"/\":${REFUSED},\"/swagger\":${REFUSED}}"

  run_workflow

  [ "$POSITIVE_OUTCOME" = failure ]
  [ "$RUN_RESULT" = 'failed at: Fail the run' ]
  grep -qxF "$TITLE" "$COMMAND_LOG"
  [ "$(grep -cxF '  answered by: cf-mitigated: challenge, server: cloudflare, cf-ray: 9b2f00c1d2e3f4a5-IAD' \
    "$BATS_TEST_TMPDIR/steps.log")" -eq 4 ]
}

@test "an answer without the three headers, and no answer at all, read as <none>" {
  start_origin <<< "{\"/\":{\"status\":503,${PAGE},\"body\":\"down\"},\"/swagger\":${SWAGGER_OK}}"
  run_workflow
  grep -qxF '  answered by: cf-mitigated: <none>, server: <none>, cf-ray: <none>' "$BATS_TEST_TMPDIR/steps.log"

  : > "$BATS_TEST_TMPDIR/steps.log"
  kill "$ORIGIN_PID"
  wait "$ORIGIN_PID" 2>/dev/null || true
  run_workflow
  # Two pages on two hosts, and the missing path.
  [ "$(grep -cxF '  answered by: cf-mitigated: <none>, server: <none>, cf-ray: <none>' \
    "$BATS_TEST_TMPDIR/steps.log")" -eq 5 ]
}

@test "a healthy answer prints no diagnostics" {
  start_origin <<< "{\"/\":${HOME_OK},${ASSET_OK},\"/swagger\":${SWAGGER_OK}}"
  run_workflow
  [ "$RUN_RESULT" = success ]
  run grep -c 'answered by' "$BATS_TEST_TMPDIR/steps.log"
  [ "$output" -eq 0 ]
}
