#!/usr/bin/env bats
#
# Coverage for the production Dockerfile stage's runtime-config render step
# (issue #571 item 1; docs/runtime-config.md T19.1.5, docs/adr/0017-runtime-config-seam.md).
# Until item 1, the `production` stage shipped no `node_modules` at all and its `CMD`
# served `out/` with `serve` directly, so every document it shipped still carried the
# neutral `.invalid` placeholder (NEXT_PUBLIC_GRAPHQL_API_URL having moved to the
# runtime-config seam) — deployed as-is, that image would break sign-up. The stage copies
# scripts/render-runtime-config.mjs, src/config/runtime/ and the zod dependency those
# files import, and its CMD renders the runtime-config data block at container start into
# a directory OTHER than out/ (out/ stays the immutable source docker-compose.test.yml's
# "prod" service and its `docker cp` e2e extraction depend on).
#
# Pass 17 (issue #571): the external AWS CodePipeline that used to bake
# NEXT_PUBLIC_GRAPHQL_API_URL=https://api.vilnacrm.com/graphql into the static export from
# .env.production at build time no longer exists (the AWS accounts it deployed through
# were emptied, docs/availability.md), so a Docker/Compose deploy of this image is the one
# live path left — and the item-1 CMD above silently served the neutral `.invalid`
# placeholder, breaking sign-up, on any such deploy that forgot to set
# RUNTIME_GRAPHQL_API_URL. The CMD no longer has a "serve out/ unrendered" branch at all:
# an unset or empty RUNTIME_GRAPHQL_API_URL now defaults to that same real production
# endpoint before rendering, so the container always renders and serves /tmp/site, never
# out/ directly. A stderr warning still names the default so an operator who forgot to set
# the variable notices — it is a warning, not a failure, because the default renders a
# working, correct production endpoint rather than a placeholder. A test or staging deploy
# MUST set RUNTIME_GRAPHQL_API_URL itself, or it gets production traffic.
#
# Scenario-class coverage (AGENTS.md Step 2/3):
#   - Positive / happy path: the static Dockerfile assertions pass; with
#     RUNTIME_GRAPHQL_API_URL set, a real `sh -c` run of the extracted CMD renders the
#     given value into a directory other than out/, serves that directory, and prints no
#     default-fallback warning.
#   - Negative / error — Not applicable: the render script's own error handling (a
#     missing/invalid RUNTIME_* value, an unsafe target directory) is already covered by
#     src/test/unit/render-runtime-config.test.ts and tests/bats/lint_runtime_config.bats;
#     this file's job is only the Dockerfile wiring around it.
#   - Boundary / edge: RUNTIME_GRAPHQL_API_URL unset (and, separately, set to the empty
#     string) renders the checked-in production default instead, warns on stderr, serves
#     the rendered directory, and out/ is never written to in any branch.

load './test_helper.bash'

setup() {
  DOCKERFILE="$PROJECT_ROOT/Dockerfile"
}

# Prints the exec-form CMD instruction's shell-script argument (the third element of
# `["sh", "-c", "<script>"]`) read straight off the real committed Dockerfile, parsed as
# JSON rather than matched with a fragile regex so a change to quoting or whitespace
# elsewhere on the line cannot silently break what this file actually executes below.
extract_cmd_script() {
  local line
  # The production stage's shell CMD; the published serving stage ends in its own exec-form CMD.
  line="$(grep '^CMD \["sh"' "$DOCKERFILE")"
  node -e '
    const line = process.argv[1];
    const arr = JSON.parse(line.replace(/^CMD /, ""));
    process.stdout.write(arr[2]);
  ' "$line"
}

# Builds a directory laid out exactly like the production stage after its COPY
# instructions: package.json, scripts/render-runtime-config.mjs, src/config/runtime/
# (all files), node_modules/zod copied from the real repository install, and an out/
# containing one fixture HTML document with the neutral runtime-config block, the same
# shape `pages/_document.tsx` ships in a real export.
build_production_stage_fixture() {
  FIXTURE_ROOT="$BATS_TEST_TMPDIR/production-stage"
  mkdir -p "$FIXTURE_ROOT/scripts" "$FIXTURE_ROOT/src/config/runtime" "$FIXTURE_ROOT/out" \
    "$FIXTURE_ROOT/node_modules"

  cp "$PROJECT_ROOT/package.json" "$FIXTURE_ROOT/package.json"
  cp "$PROJECT_ROOT/scripts/render-runtime-config.mjs" \
    "$FIXTURE_ROOT/scripts/render-runtime-config.mjs"
  cp "$PROJECT_ROOT"/src/config/runtime/*.ts "$FIXTURE_ROOT/src/config/runtime/"
  cp -r "$PROJECT_ROOT/node_modules/zod" "$FIXTURE_ROOT/node_modules/zod"

  cat > "$FIXTURE_ROOT/out/index.html" <<'HTML'
<!doctype html><html><body><script type="application/json" id="runtime-config">{"graphqlApiUrl":"http://runtime-config-not-rendered.invalid/graphql","sentryDsn":"","sentryTracesSampleRate":"","analyticsId":"","tracePropagationTargets":[]}</script></body></html>
HTML
}

# ---------------------------------------------------------------------------
# Static Dockerfile assertions
# ---------------------------------------------------------------------------

@test "production stage copies the render script to its own path" {
  run grep -F 'COPY scripts/render-runtime-config.mjs ./scripts/render-runtime-config.mjs' "$DOCKERFILE"
  [ "$status" -eq 0 ]
}

@test "production stage copies src/config/runtime" {
  run grep -F 'COPY src/config/runtime/ ./src/config/runtime/' "$DOCKERFILE"
  [ "$status" -eq 0 ]
}

@test "production stage copies zod from the base stage, not the build stage" {
  run grep -F 'COPY --from=base /app/node_modules/zod ./node_modules/zod' "$DOCKERFILE"
  [ "$status" -eq 0 ]
}

@test "production stage still copies out/ from the build stage as the immutable source" {
  run grep -F 'COPY --from=build /app/out ./out' "$DOCKERFILE"
  [ "$status" -eq 0 ]
}

@test "the CMD renders into a directory other than out, never into out itself" {
  run extract_cmd_script
  [ "$status" -eq 0 ]
  [[ "$output" == *'render-runtime-config.mjs out /tmp/site'* ]]
  [[ "$output" != *'render-runtime-config.mjs out out'* ]]
  [[ "$output" == *'serve /tmp/site -p 3001'* ]]
}

@test "the CMD has no more serve-out-unrendered fallback branch" {
  run extract_cmd_script
  [ "$status" -eq 0 ]
  [[ "$output" != *'serve out -p 3001'* ]]
}

@test "the CMD warns on stderr and names the real production default when it is used" {
  run extract_cmd_script
  [ "$status" -eq 0 ]
  [[ "$output" == *'RUNTIME_GRAPHQL_API_URL is unset: rendering the production default https://api.vilnacrm.com/graphql'*'>&2'* ]]
}

@test "the CMD defaults RUNTIME_GRAPHQL_API_URL via shell parameter expansion to the production endpoint" {
  run extract_cmd_script
  [ "$status" -eq 0 ]
  [[ "$output" == *'RUNTIME_GRAPHQL_API_URL="${RUNTIME_GRAPHQL_API_URL:-https://api.vilnacrm.com/graphql}"'* ]]
}

@test "the CMD checks RUNTIME_GRAPHQL_API_URL for emptiness, not an unrelated variable" {
  run extract_cmd_script
  [ "$status" -eq 0 ]
  [[ "$output" == *'[ -z "$RUNTIME_GRAPHQL_API_URL" ]'* ]]
}

# ---------------------------------------------------------------------------
# Pass 18 (issue #571 item 1): RUNTIME_ENVIRONMENT=production is now the image
# default, so the render script's production loopback guard (assertNoProductionLoopback)
# is on for every container started from this image without any operator action. A
# test/staging deploy must override RUNTIME_ENVIRONMENT to anything else, together with
# its own RUNTIME_GRAPHQL_API_URL.
# ---------------------------------------------------------------------------

@test "production stage defaults RUNTIME_ENVIRONMENT to production" {
  run grep -F 'ENV RUNTIME_ENVIRONMENT=production' "$DOCKERFILE"
  [ "$status" -eq 0 ]
}

@test "the production stage's ENV RUNTIME_ENVIRONMENT line sits before the CMD" {
  local env_line cmd_line
  env_line="$(grep -n '^ENV RUNTIME_ENVIRONMENT=production' "$DOCKERFILE" | cut -d: -f1)"
  cmd_line="$(grep -n '^CMD \["sh"' "$DOCKERFILE" | cut -d: -f1)"
  [ -n "$env_line" ]
  [ -n "$cmd_line" ]
  [ "$env_line" -lt "$cmd_line" ]
}

# ---------------------------------------------------------------------------
# Behavioral: run the real extracted CMD script with a stub `serve`
# ---------------------------------------------------------------------------
#
# The Dockerfile hardcodes the literal container path `/tmp/site` (there is no
# orchestrator-provided volume to parameterize it with yet -- S19.3/S7.8's job). Running
# the extracted script verbatim against that literal path would read/write a real,
# shared `/tmp/site` on whatever host runs this suite. All three tests below substitute
# that one literal path for a path under $BATS_TEST_TMPDIR before executing, confining
# every filesystem effect to this test -- the static assertions above are what actually
# prove the committed Dockerfile names the literal `/tmp/site`.

@test "RUNTIME_GRAPHQL_API_URL set: renders the given value, serves it, warns on nothing, leaves out/ untouched" {
  build_production_stage_fixture
  setup_stub_dir
  create_generic_stub serve

  local raw_script safe_script target_dir
  raw_script="$(extract_cmd_script)"
  target_dir="$BATS_TEST_TMPDIR/rendered-site"
  safe_script="${raw_script//\/tmp\/site/$target_dir}"

  run env -C "$FIXTURE_ROOT" \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    RUNTIME_GRAPHQL_API_URL="https://api.example.com/graphql" \
    sh -c "$safe_script"

  [ "$status" -eq 0 ]
  assert_log_contains "serve $target_dir -p 3001"
  [[ "$output" != *'RUNTIME_GRAPHQL_API_URL is unset'* ]]

  [ -f "$target_dir/index.html" ]
  run cat "$target_dir/index.html"
  [[ "$output" == *'"graphqlApiUrl":"https://api.example.com/graphql"'* ]]

  # out/ is the immutable source: still present, still carrying the original
  # neutral placeholder, never the rendered endpoint.
  run cat "$FIXTURE_ROOT/out/index.html"
  [[ "$output" == *'"graphqlApiUrl":"http://runtime-config-not-rendered.invalid/graphql"'* ]]
}

@test "RUNTIME_GRAPHQL_API_URL unset: renders the production default, warns on stderr, leaves out/ untouched" {
  build_production_stage_fixture
  setup_stub_dir
  create_generic_stub serve

  local raw_script safe_script target_dir
  raw_script="$(extract_cmd_script)"
  target_dir="$BATS_TEST_TMPDIR/rendered-site"
  safe_script="${raw_script//\/tmp\/site/$target_dir}"

  run env -C "$FIXTURE_ROOT" -u RUNTIME_GRAPHQL_API_URL \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    sh -c "$safe_script"

  [ "$status" -eq 0 ]
  assert_log_contains "serve $target_dir -p 3001"
  assert_output_contains "RUNTIME_GRAPHQL_API_URL is unset: rendering the production default https://api.vilnacrm.com/graphql"

  [ -f "$target_dir/index.html" ]
  run cat "$target_dir/index.html"
  [[ "$output" == *'"graphqlApiUrl":"https://api.vilnacrm.com/graphql"'* ]]

  run cat "$FIXTURE_ROOT/out/index.html"
  [[ "$output" == *'"graphqlApiUrl":"http://runtime-config-not-rendered.invalid/graphql"'* ]]
}

@test "RUNTIME_GRAPHQL_API_URL set to the empty string is treated the same as unset" {
  build_production_stage_fixture
  setup_stub_dir
  create_generic_stub serve

  local raw_script safe_script target_dir
  raw_script="$(extract_cmd_script)"
  target_dir="$BATS_TEST_TMPDIR/rendered-site"
  safe_script="${raw_script//\/tmp\/site/$target_dir}"

  run env -C "$FIXTURE_ROOT" \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    RUNTIME_GRAPHQL_API_URL="" \
    sh -c "$safe_script"

  [ "$status" -eq 0 ]
  assert_log_contains "serve $target_dir -p 3001"
  assert_output_contains "RUNTIME_GRAPHQL_API_URL is unset: rendering the production default https://api.vilnacrm.com/graphql"

  [ -f "$target_dir/index.html" ]
  run cat "$target_dir/index.html"
  [[ "$output" == *'"graphqlApiUrl":"https://api.vilnacrm.com/graphql"'* ]]
}

# ---------------------------------------------------------------------------
# Pass 18 (issue #571 item 1): the image's own ENV RUNTIME_ENVIRONMENT=production
# default turns on assertNoProductionLoopback for every container started from this
# image, unless a deploy overrides it. The extracted CMD script itself carries no
# RUNTIME_ENVIRONMENT reference (the default lives in the separate Dockerfile `ENV`
# instruction, which the real container's shell environment already carries before
# CMD ever runs), so these two tests set it explicitly, the same way `docker run`
# would inherit it from the image.
# ---------------------------------------------------------------------------

@test "image default RUNTIME_ENVIRONMENT=production refuses a loopback RUNTIME_GRAPHQL_API_URL and never starts serve" {
  build_production_stage_fixture
  setup_stub_dir
  create_generic_stub serve

  local raw_script safe_script target_dir
  raw_script="$(extract_cmd_script)"
  target_dir="$BATS_TEST_TMPDIR/rendered-site"
  safe_script="${raw_script//\/tmp\/site/$target_dir}"

  run env -C "$FIXTURE_ROOT" \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    RUNTIME_ENVIRONMENT="production" \
    RUNTIME_GRAPHQL_API_URL="http://localhost:4000/graphql" \
    sh -c "$safe_script"

  [ "$status" -ne 0 ]
  run grep -F 'serve' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
  [ ! -f "$target_dir/index.html" ]
}

@test "RUNTIME_ENVIRONMENT=test allows a loopback RUNTIME_GRAPHQL_API_URL to render and serve" {
  build_production_stage_fixture
  setup_stub_dir
  create_generic_stub serve

  local raw_script safe_script target_dir
  raw_script="$(extract_cmd_script)"
  target_dir="$BATS_TEST_TMPDIR/rendered-site"
  safe_script="${raw_script//\/tmp\/site/$target_dir}"

  run env -C "$FIXTURE_ROOT" \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    RUNTIME_ENVIRONMENT="test" \
    RUNTIME_GRAPHQL_API_URL="http://localhost:4000/graphql" \
    sh -c "$safe_script"

  [ "$status" -eq 0 ]
  assert_log_contains "serve $target_dir -p 3001"

  [ -f "$target_dir/index.html" ]
  run cat "$target_dir/index.html"
  [[ "$output" == *'"graphqlApiUrl":"http://localhost:4000/graphql"'* ]]
}

# ---------------------------------------------------------------------------
# docker-compose.test.yml's "prod" service must set RUNTIME_GRAPHQL_API_URL itself
# ---------------------------------------------------------------------------
#
# Every e2e, visual, memory-leak and load-testing CI job boots this "prod" service with
# no network path to the real user-service. Now that the CMD above defaults an unset
# RUNTIME_GRAPHQL_API_URL to the real https://api.vilnacrm.com/graphql, this service MUST
# set it explicitly to the Apollo mock, or those suites would try to reach the real API.

@test "docker-compose.test.yml's prod service sets RUNTIME_GRAPHQL_API_URL explicitly" {
  run node -e "
    const yaml = require('$PROJECT_ROOT/node_modules/js-yaml');
    const fs = require('fs');
    const doc = yaml.load(fs.readFileSync('$PROJECT_ROOT/docker-compose.test.yml', 'utf8'));
    const value = doc.services.prod.environment && doc.services.prod.environment.RUNTIME_GRAPHQL_API_URL;
    if (!value) {
      console.error('prod service has no RUNTIME_GRAPHQL_API_URL in its environment');
      process.exit(1);
    }
    process.stdout.write(String(value));
  "
  [ "$status" -eq 0 ]
  [ -n "$output" ]
}

# Deliberately NOT the bare Make variable: .env.production now assigns
# RUNTIME_GRAPHQL_API_URL its own production default (issue #571 pass 17), and this
# repository's Makefile `-include`s .env.production unconditionally on every invocation,
# so `${RUNTIME_GRAPHQL_API_URL}` alone would resolve to the production endpoint by the
# time `make start-prod` exports it into docker compose's process environment -- exactly
# the value this service must NOT send its mocked traffic to. The composed expression is
# byte-for-byte what .env's own (unclobbered) RUNTIME_GRAPHQL_API_URL assignment resolves
# to, and matches the sibling apollo service's own healthcheck target below it.
@test "docker-compose.test.yml's prod service does not reference the clobbered Make variable for RUNTIME_GRAPHQL_API_URL" {
  run node -e "
    const yaml = require('$PROJECT_ROOT/node_modules/js-yaml');
    const fs = require('fs');
    const doc = yaml.load(fs.readFileSync('$PROJECT_ROOT/docker-compose.test.yml', 'utf8'));
    process.stdout.write(String(doc.services.prod.environment.RUNTIME_GRAPHQL_API_URL));
  "
  [ "$status" -eq 0 ]
  [[ "$output" != '${RUNTIME_GRAPHQL_API_URL}' ]]
  [[ "$output" == *'${WEBSITE_DOMAIN}'* ]]
  [[ "$output" == *'${GRAPHQL_PORT}'* ]]
  [[ "$output" == *'${GRAPHQL_API_PATH}'* ]]
}

# Pass 18 (issue #571 item 1): the Dockerfile now defaults RUNTIME_ENVIRONMENT to
# "production", which turns on assertNoProductionLoopback -- and the
# RUNTIME_GRAPHQL_API_URL above is loopback. This service must override
# RUNTIME_ENVIRONMENT to anything other than "production" or its own render step
# would refuse to start.
@test "docker-compose.test.yml's prod service overrides RUNTIME_ENVIRONMENT away from the image's production default" {
  run node -e "
    const yaml = require('$PROJECT_ROOT/node_modules/js-yaml');
    const fs = require('fs');
    const doc = yaml.load(fs.readFileSync('$PROJECT_ROOT/docker-compose.test.yml', 'utf8'));
    const value = doc.services.prod.environment && doc.services.prod.environment.RUNTIME_ENVIRONMENT;
    if (!value) {
      console.error('prod service has no RUNTIME_ENVIRONMENT in its environment');
      process.exit(1);
    }
    process.stdout.write(String(value));
  "
  [ "$status" -eq 0 ]
  [ -n "$output" ]
  [[ "$output" != 'production' ]]
}
