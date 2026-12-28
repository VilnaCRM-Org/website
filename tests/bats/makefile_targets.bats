#!/usr/bin/env bats

load './test_helper.bash'

setup() {
  setup_makefile_test_env
}

# A docker stub that records every argv entry on its own line, so a test can tell two
# words from one argument that happens to contain a space: `assert_log_contains`/the
# command log join argv with spaces and cannot make that distinction (same recording
# trick as tests/bats/lint_workflows.bats's `create_argv_recording_docker_stub`, #550
# pass 7 item 7, but not a mirror of it: that stub replaces `docker` outright because
# lint_workflows's targets only ever run a bare `docker run`. The targets exercised
# here first bring up a simulated compose stack through `create_docker_stub`'s `info` /
# `network ls` / `create` / `inspect` / `compose ps` / `compose config` handling, so this
# version saves that stub as `docker.stock`, intercepts only `docker compose exec`, and
# `exec`s everything else straight through to it — recording the exec argv without
# breaking the compose-up simulation the rest of the run depends on.
create_argv_recording_docker_stub() {
  export ARGV_SEEN="$BATS_TEST_TMPDIR/argv-seen"
  : >"$ARGV_SEEN"

  mv "$STUB_BIN_DIR/docker" "$STUB_BIN_DIR/docker.stock"
  cat >"$STUB_BIN_DIR/docker" <<'EOF'
#!/usr/bin/env bash
if [ "${1:-}" = compose ] && [ "${2:-}" = exec ]; then
  printf 'docker %s\n' "$*" >> "${COMMAND_LOG:?}"
  printf '%s\n' "$@" > "${ARGV_SEEN:?}"
  exit 0
fi
exec "$(dirname "$0")/docker.stock" "$@"
EOF
  chmod +x "$STUB_BIN_DIR/docker"
}

@test "help lists the Bats entry point" {
  run_make_target help
  [ "$status" -eq 0 ]
  assert_output_contains 'Usage:'
  assert_output_contains 'test-bats'
}

# ---------------------------------------------------------------------------
# Executor selection (issue #399). These four tests pin the contract that makes
# a local `make <target>` and the CI invocation the same command: the container
# is the default everywhere, the host path is reachable only by explicitly
# asking for it, and no ambient environment variable can silently swap them.
# ---------------------------------------------------------------------------

@test "npm-tool gates exec into the dev container by default" {
  reset_command_log
  run_make_target lint-next
  [ "$status" -eq 0 ]
  assert_log_contains 'compose exec -T dev'

  reset_command_log
  run_make_target ci-test-unit-client
  [ "$status" -eq 0 ]
  assert_log_contains 'compose exec -T dev env TEST_ENV=client'
}

@test "EXEC_MODE=host runs the same gates straight from BIN_DIR" {
  reset_command_log
  run_make_target lint-next EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'eslint'
  run grep -c 'compose exec' "$COMMAND_LOG"
  [ "$output" -eq 0 ]
}

@test "the ambient CI variable does not select the host executor" {
  # The regression this issue exists to fix: GitHub Actions exports CI=true into
  # every step, and the previous `ifeq ($(CI),1)` switch turned that into "run
  # on the host", so no CI job ever exercised the container path.
  local ci_value
  for ci_value in 1 true TRUE; do
    reset_command_log
    CI="$ci_value" run_make_target lint-next
    [ "$status" -eq 0 ]
    assert_log_contains 'compose exec -T dev'
  done
}

@test "EXEC_MODE=host needs no Docker daemon, even for the CI aggregates" {
  # The escape hatch exists so the Husky hooks work with Docker stopped. A
  # container-reconciling PREREQUISITE (as opposed to a recipe prefix) does not
  # vanish in host mode by itself, so these entrypoints would otherwise still
  # demand a daemon.
  local target
  for target in ci-lint ci-test ci-mutation update-contracts; do
    reset_command_log
    run_make_target "$target" EXEC_MODE=host
    [ "$status" -eq 0 ]
    run grep -c 'docker' "$COMMAND_LOG"
    [ "$output" -eq 0 ]
  done
}

@test "an unrecognised EXEC_MODE fails loudly instead of falling back" {
  run_make_target lint-next EXEC_MODE=hostt
  [ "$status" -ne 0 ]
  assert_output_contains "EXEC_MODE must be 'container' or 'host'"
}

@test "container-backed helper targets fail fast when their required names are missing" {
  local target
  local required_var

  while IFS='|' read -r target required_var; do
    unset "$required_var"
    run_make_target "$target"
    [ "$status" -ne 0 ]
    assert_output_contains "Error: $required_var is required."
  done <<'EOF'
create-temp-dev-container-dind|TEMP_CONTAINER_NAME
copy-source-to-container-dind|TEMP_CONTAINER_NAME
install-deps-in-container-dind|TEMP_CONTAINER_NAME
run-unit-tests-dind|TEMP_CONTAINER_NAME
run-mutation-tests-dind|TEMP_CONTAINER_NAME
run-eslint-tests-dind|TEMP_CONTAINER_NAME
run-typescript-tests-dind|TEMP_CONTAINER_NAME
run-markdown-lint-tests-dind|TEMP_CONTAINER_NAME
run-deps-lint-tests-dind|TEMP_CONTAINER_NAME
create-k6-helper-container-dind|K6_HELPER_NAME
run-load-tests-dind|K6_HELPER_NAME
EOF
}

@test "DIND dev-container targets shell out through docker with the expected commands" {
  reset_command_log
  run_make_target create-temp-dev-container-dind TEMP_CONTAINER_NAME=website-dev-test
  [ "$status" -eq 0 ]
  assert_log_contains 'docker rm -f website-dev-test'
  assert_log_contains 'docker compose -f docker-compose.yml run -d --name website-dev-test --entrypoint sh dev -lc sleep infinity'

  reset_command_log
  run_make_target copy-source-to-container-dind TEMP_CONTAINER_NAME=website-dev-test
  [ "$status" -eq 0 ]
  assert_log_contains 'docker exec website-dev-test sh -lc mkdir -p /app'
  assert_log_contains 'tar -cf -'
  assert_log_contains 'docker exec -i website-dev-test sh -lc tar -xf - -C /app'

  reset_command_log
  run_make_target install-deps-in-container-dind TEMP_CONTAINER_NAME=website-dev-test
  [ "$status" -eq 0 ]
  assert_log_contains 'docker exec website-dev-test sh -lc cd /app && npm install -g bun@1.4.4 && bun install --frozen-lockfile'

  reset_command_log
  run_make_target run-unit-tests-dind TEMP_CONTAINER_NAME=website-dev-test
  [ "$status" -eq 0 ]
  assert_log_contains 'docker exec website-dev-test sh -lc cd /app && make test-unit-client EXEC_MODE=host'
  assert_log_contains 'docker exec website-dev-test sh -lc cd /app && make test-unit-server EXEC_MODE=host'

  reset_command_log
  run_make_target run-mutation-tests-dind TEMP_CONTAINER_NAME=website-dev-test
  [ "$status" -eq 0 ]
  assert_log_contains 'docker exec website-dev-test sh -lc cd /app && bun x stryker run'

  reset_command_log
  run_make_target run-eslint-tests-dind TEMP_CONTAINER_NAME=website-dev-test
  [ "$status" -eq 0 ]
  assert_log_contains 'docker exec website-dev-test sh -lc cd /app && make lint-next EXEC_MODE=host'

  reset_command_log
  run_make_target run-typescript-tests-dind TEMP_CONTAINER_NAME=website-dev-test
  [ "$status" -eq 0 ]
  assert_log_contains 'docker exec website-dev-test sh -lc cd /app && make lint-tsc EXEC_MODE=host'

  reset_command_log
  run_make_target run-markdown-lint-tests-dind TEMP_CONTAINER_NAME=website-dev-test
  [ "$status" -eq 0 ]
  assert_log_contains 'docker exec website-dev-test sh -lc cd /app && make lint-md EXEC_MODE=host'

  reset_command_log
  run_make_target run-deps-lint-tests-dind TEMP_CONTAINER_NAME=website-dev-test
  [ "$status" -eq 0 ]
  assert_log_contains 'docker exec website-dev-test sh -lc cd /app && make lint-deps EXEC_MODE=host'
}

@test "K6 and DIND quality targets invoke the expected Docker commands" {
  reset_command_log
  run_make_target create-k6-helper-container-dind K6_HELPER_NAME=website-k6-helper
  [ "$status" -eq 0 ]
  assert_log_contains 'docker rm -f website-k6-helper'
  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml --profile load run -d --name website-k6-helper --entrypoint sh k6 -lc tail -f /dev/null'

  reset_command_log
  run_make_target build-k6
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml --profile load build k6'

  reset_command_log
  run_make_target run-load-tests-dind K6_HELPER_NAME=website-k6-helper
  [ "$status" -eq 0 ]
  assert_log_contains 'docker exec -w /loadTests website-k6-helper k6 run --summary-trend-stats=avg,min,med,max,p(95),p(99) --out web-dashboard=period=1s&export=/loadTests/results/homepage.html /loadTests/homepage.js'

  reset_command_log
  run_make_target memory-leak-dind
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -p memleak -f docker-compose.memory-leak.yml up -d --wait --build memory-leak'
  assert_log_contains 'docker compose -p memleak -f docker-compose.memory-leak.yml exec -T memory-leak rm -rf ./src/test/memory-leak/results'
  assert_log_contains 'docker compose -p memleak -f docker-compose.memory-leak.yml exec -T memory-leak sh -lc unset DISPLAY;'
  assert_log_contains 'docker compose -p memleak -f docker-compose.memory-leak.yml down'
}

@test "developer convenience targets call the expected local commands" {
  reset_command_log
  run_make_target start EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'next dev'

  reset_command_log
  run_make_target wait-for-dev
  [ "$status" -eq 0 ]
  assert_output_contains 'Dev service is up and running!'
  assert_log_contains 'curl -fsS http://localhost:3000'

  reset_command_log
  run_make_target build-analyze
  [ "$status" -eq 0 ]
  assert_log_contains 'next build --webpack'
  assert_log_contains 'next-export-optimize-images'

  reset_command_log
  run_make_target build-out
  [ "$status" -eq 0 ]
  assert_log_contains 'docker build -t next-build -f Dockerfile --target production'
  assert_log_contains '--build-arg COMMIT_SHA=unknown .'
  assert_log_contains 'docker create next-build'
  assert_log_contains 'docker cp fake-container-id:/app/out ./'
  assert_log_contains 'docker rm fake-container-id'
  # `docker` is fully stubbed (no real image, no real `docker cp`), but the
  # version.json write runs after it with real jq/git/date, so this is genuine
  # behavioral coverage, not just a logged-command check like the rest of this
  # test (issue #325). The sandbox has no .git, so the commit falls back to
  # "unknown" -- the same value threaded into the (stubbed) --build-arg above.
  [ -f "$MAKEFILE_SANDBOX/out/version.json" ]
  run cat "$MAKEFILE_SANDBOX/out/version.json"
  [ "$status" -eq 0 ]
  assert_output_contains '"commit":"unknown"'
  assert_output_contains '"version":'
  run grep -Eo '"builtAt":"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z"' \
    "$MAKEFILE_SANDBOX/out/version.json"
  [ "$status" -eq 0 ]

  reset_command_log
  run_make_target format EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'prettier **/*.{js,jsx,mjs,ts,tsx,json,css,scss,md} --write --ignore-path .prettierignore'

  reset_command_log
  run_make_target husky
  [ "$status" -eq 0 ]
  assert_log_contains 'bun x husky install'

  reset_command_log
  run_make_target storybook-start EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'storybook dev -p'

  reset_command_log
  run_make_target storybook-build EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'storybook build --output-dir storybook-static-ci'

  reset_command_log
  run_make_target check-node-version EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'node checkNodeVersion.js'

  reset_command_log
  run_make_target update
  [ "$status" -eq 0 ]
  assert_log_contains 'bun update'
}

@test "prod-side wrapper targets invoke the expected Docker and Playwright flows" {
  reset_command_log
  run_make_target wait-for-prod
  [ "$status" -eq 0 ]
  assert_output_contains 'Prod service is up and running!'
  assert_log_contains 'curl -s -f --connect-timeout 5 --max-time 10 http://localhost:3001'

  reset_command_log
  run_make_target test-e2e-ui
  [ "$status" -eq 0 ]
  assert_log_contains 'docker network ls'
  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml up -d'
  assert_log_contains 'docker compose -f docker-compose.test.yml ps'
  assert_log_contains 'playwright test ./src/test/e2e'
  assert_log_contains '--ui-port=9324 --ui-host=0.0.0.0'

  reset_command_log
  run_make_target test-visual-ui
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/visual'
  assert_log_contains '--ui-port=9324 --ui-host=0.0.0.0'

  reset_command_log
  run_make_target test-visual-update
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/visual --update-snapshots'

  reset_command_log
  run_make_target visual-direct
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/visual'

  reset_command_log
  run_make_target e2e-direct
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/e2e'
}

@test "accessibility targets run both gates through Jest and Playwright" {
  # `env TEST_ENV=...` is consumed by the real `env` before the stub sees argv,
  # so echo the variable from the stub instead — the same technique the
  # ci-test split-target test uses, and the only one that holds in both the
  # host (EXEC_MODE=host) and container (EXEC_MODE=container) modes.
  cat > "$STUB_BIN_DIR/jest" <<'STUB'
#!/usr/bin/env bash
printf 'jest TEST_ENV=%s %s\n' "${TEST_ENV:-unset}" "$*" >> "${COMMAND_LOG:?}"
exit 0
STUB
  chmod +x "$STUB_BIN_DIR/jest"

  reset_command_log
  run_make_target test-a11y-components EXEC_MODE=host
  [ "$status" -eq 0 ]
  # The component leg is the client Jest layer, scoped to the a11y spec. Coverage
  # is off because the client suite's global floor cannot be met by one spec; it
  # stays enforced on the full test-unit-client run.
  assert_log_contains 'jest TEST_ENV=client --verbose --coverage=false ./src/test/testing-library/A11yComponents.test.tsx'

  reset_command_log
  run_make_target test-a11y-routes EXEC_MODE=host
  [ "$status" -eq 0 ]
  # The route leg boots the prod stack before scanning, exactly like e2e/visual.
  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml up -d'
  assert_log_contains 'playwright test ./src/test/a11y'

  reset_command_log
  run_make_target ci-test-a11y EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/a11y'

  reset_command_log
  run_make_target test-a11y EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'jest TEST_ENV=client --verbose --coverage=false ./src/test/testing-library/A11yComponents.test.tsx'
  assert_log_contains 'playwright test ./src/test/a11y'
}

@test "e2e flake targets repeat the changed specs and grade the report" {
  reset_command_log
  run_make_target test-e2e-burnin
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/e2e --repeat-each=5 --retries=0'
  assert_log_contains 'PLAYWRIGHT_JSON_REPORT=burn-in-results/results.json'

  reset_command_log
  run_make_target test-e2e-burnin E2E_BURNIN_SPECS=src/test/e2e/a.spec.ts E2E_BURNIN_REPEATS=3
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test src/test/e2e/a.spec.ts --repeat-each=3 --retries=0'

  reset_command_log
  run_make_target check-e2e-flakes
  [ "$status" -eq 0 ]
  assert_log_contains 'bun scripts/ci/check-flaky-report.ts'

  # The census tracker step reads the verdict this path records (#445), so pin that the
  # target delivers it to the checker; the generic stub logs argv only, hence the env probe.
  cat >"$STUB_BIN_DIR/bun" <<'STUB'
#!/usr/bin/env bash
printf 'bun %s mode=%s verdict=%s\n' "$*" "$FLAKE_MODE" "$FLAKE_CENSUS_VERDICT_FILE" >>"${COMMAND_LOG:?}"
STUB
  chmod +x "$STUB_BIN_DIR/bun"
  reset_command_log
  run_make_target check-e2e-flakes FLAKE_MODE=census FLAKE_CENSUS_VERDICT_FILE=census-verdict.txt
  [ "$status" -eq 0 ]
  assert_log_contains 'bun scripts/ci/check-flaky-report.ts mode=census verdict=census-verdict.txt'
}

@test "maintenance targets shell out through Docker and Bun as expected" {
  reset_command_log
  run_make_target lighthouse-desktop-dind
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f docker-compose.test.yml exec -T -w /app prod lhci autorun --config=lighthouserc.desktop.js'

  reset_command_log
  run_make_target lighthouse-mobile-dind
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f docker-compose.test.yml exec -T -w /app prod lhci autorun --config=lighthouserc.mobile.js'

  reset_command_log
  run_make_target install-chromium-lhci
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f docker-compose.test.yml exec -T prod sh -lc apk add --no-cache chromium chromium-chromedriver && npm install -g @lhci/cli@0.14.0'

  reset_command_log
  run_make_target test-chromium
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f docker-compose.test.yml exec -T prod /usr/bin/chromium-browser --version'

  reset_command_log
  run_make_target down
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose down --remove-orphans'

  reset_command_log
  run_make_target sh
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose exec dev sh'

  reset_command_log
  run_make_target ps
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose ps'

  reset_command_log
  run_make_target logs
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose logs --follow dev'

  reset_command_log
  run_make_target new-logs
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose logs --tail=0 --follow dev'

  reset_command_log
  run_make_target stop
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose stop'

  reset_command_log
  run_make_target all
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose build'

  reset_command_log
  run_make_target clean
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose down --remove-orphans'
}

first_log_line() {
  grep -nF -- "$1" "$COMMAND_LOG" | head -n 1 | cut -d: -f1
}

@test "Lighthouse audits the published image with the settings of prod, in both EXEC_MODEs" {
  local form mode
  cat > "$STUB_BIN_DIR/bun" <<'STUB'
#!/usr/bin/env bash
printf 'bun url=%s %s\n' "$NEXT_PUBLIC_PROD_HOST_API_URL" "$*" >> "${COMMAND_LOG:?}"
STUB
  for mode in container host; do
    for form in desktop mobile; do
      reset_command_log
      rm -rf "$MAKEFILE_SANDBOX/.suite-image"
      run_make_target "lighthouse-$form" EXEC_MODE="$mode"
      assert_success
      local step line previous_line=0
      for step in 'docker compose -f docker-compose.test.yml build web' \
        'docker compose -f docker-compose.test.yml up -d --no-build --force-recreate web-launch' \
        'http://127.0.0.1:3003/layout/runtime-config.js' \
        "bun url=http://localhost:3003 x lhci autorun --config=lighthouserc.$form.js"; do
        assert_log_contains "$step"
        line="$(first_log_line "$step")"
        [ "$line" -gt "$previous_line" ]
        previous_line="$line"
      done
      # Neither the `serve` stack nor the settings that are read from it.
      [ "$(ls "$MAKEFILE_SANDBOX/.suite-image")" = launch-runtime-config.js ]
      run grep -E 'localhost:3001|127.0.0.1:3002|next build|startServerCommand' "$COMMAND_LOG"
      [ "$status" -ne 0 ]
    done
  done
}

@test "start-launch-image builds and starts only the image, with the script of the chart" {
  run_make_target start-launch-image
  assert_success
  assert_log_contains 'docker compose -f docker-compose.test.yml build web'
  run grep -E 'force-recreate web$|common-healthchecks.yml' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
  grep -qF "RUNTIME_CONFIG_JS: '$(cat "$MAKEFILE_SANDBOX/.suite-image/launch-runtime-config.js")'" \
    "$PROJECT_ROOT/deploy/chart/tests/runtime_config_test.yaml"
}

@test "Lighthouse does not start when the published image never answers" {
  printf '#!/usr/bin/env bash\nexit 22\n' > "$STUB_BIN_DIR/curl"
  reset_command_log
  run_make_target lighthouse-desktop SUITE_IMAGE_WAIT_TRIES=2
  [ "$status" -ne 0 ]
  assert_output_contains 'did not serve its runtime config after 2 tries (http://127.0.0.1:3003)'
  run grep -F 'lhci' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

assert_host_lighthouse_sequence() {
  local lhci_command="bun x lhci autorun --config=lighthouserc.$1.js"
  local step
  local previous_line=0
  local line

  for step in 'node scripts/patchSwaggerServer.mjs' 'next build --webpack' \
    'next-export-optimize-images' "$lhci_command"; do
    assert_log_contains "$step"
    line="$(first_log_line "$step")"
    [ "$line" -gt "$previous_line" ]
    previous_line="$line"
  done

  run grep -F 'docker' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "HOST_STACK=1 lighthouse-desktop and lighthouse-mobile patch the swagger schema before building" {
  # The stubbed build writes nothing, so seed the export a real build would leave.
  mkdir -p "$MAKEFILE_SANDBOX/out"
  printf '{}' > "$MAKEFILE_SANDBOX/out/swagger-schema.json"

  reset_command_log
  run_make_target lighthouse-desktop HOST_STACK=1
  assert_success
  assert_host_lighthouse_sequence desktop

  reset_command_log
  run_make_target lighthouse-mobile HOST_STACK=1
  assert_success
  assert_host_lighthouse_sequence mobile

  run_make_target lighthouse-desktop HOST_STACK=1 -n
  assert_success
  assert_output_contains 'env NEXT_PUBLIC_API_BASE_URL=http://mockoon:8080 node scripts/patchSwaggerServer.mjs'
}

@test "HOST_STACK=1 lighthouse refuses to audit an export without swagger-schema.json" {
  [ ! -e "$MAKEFILE_SANDBOX/out" ]

  reset_command_log
  run_make_target lighthouse-desktop HOST_STACK=1
  [ "$status" -ne 0 ]
  assert_output_contains 'out/swagger-schema.json is missing'
  assert_log_contains 'next-export-optimize-images'
  run grep -F 'lhci' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  reset_command_log
  run_make_target lighthouse-mobile HOST_STACK=1
  [ "$status" -ne 0 ]
  assert_output_contains 'out/swagger-schema.json is missing'
  run grep -F 'lhci' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  # test -s: an empty schema is refused the same way as a missing one.
  mkdir -p "$MAKEFILE_SANDBOX/out"
  : > "$MAKEFILE_SANDBOX/out/swagger-schema.json"

  reset_command_log
  run_make_target lighthouse-desktop HOST_STACK=1
  [ "$status" -ne 0 ]
  assert_output_contains 'out/swagger-schema.json is missing'
  run grep -F 'lhci' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  reset_command_log
  run_make_target lighthouse-mobile HOST_STACK=1
  [ "$status" -ne 0 ]
  assert_output_contains 'out/swagger-schema.json is missing'
  run grep -F 'lhci' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "test-integration runs Jest in the integration environment" {
  cat > "$STUB_BIN_DIR/jest" <<'STUB'
#!/usr/bin/env bash
printf 'jest TEST_ENV=%s %s\n' "${TEST_ENV:-unset}" "$*" >> "${COMMAND_LOG:?}"
exit 0
STUB
  chmod +x "$STUB_BIN_DIR/jest"

  run_make_target test-integration EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'jest TEST_ENV=integration --verbose'
}

@test "test-integration-watch runs Jest in watch mode for the integration environment" {
  cat > "$STUB_BIN_DIR/jest" <<'STUB'
#!/usr/bin/env bash
printf 'jest TEST_ENV=%s %s\n' "${TEST_ENV:-unset}" "$*" >> "${COMMAND_LOG:?}"
exit 0
STUB
  chmod +x "$STUB_BIN_DIR/jest"

  run_make_target test-integration-watch EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'jest TEST_ENV=integration --watch'
}

@test "test-contract runs Jest in the contract environment" {
  cat > "$STUB_BIN_DIR/jest" <<'STUB'
#!/usr/bin/env bash
printf 'jest TEST_ENV=%s %s\n' "${TEST_ENV:-unset}" "$*" >> "${COMMAND_LOG:?}"
exit 0
STUB
  chmod +x "$STUB_BIN_DIR/jest"

  run_make_target test-contract EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'jest TEST_ENV=contract --verbose'
}

@test "ensure-dev starts the dev container without waiting for the dev server" {
  run_make_target ensure-dev
  [ "$status" -eq 0 ]
  # It must NOT delegate to `make start`: the gates only need something to exec
  # into, and start would block on wait-for-dev until the Next dev server answers
  # on port 3000. `--no-recreate` is equally load-bearing — without it this would
  # tear down the idle container `ci-setup` created through the CI overlay (a
  # different compose config hash) and replace it with a Next dev server.
  assert_log_contains 'compose -f docker-compose.yml up -d --no-recreate dev'
  run grep -c 'next dev' "$COMMAND_LOG"
  [ "$output" -eq 0 ]
}

@test "ci-setup brings the dev service up idle through the CI compose overlay" {
  run_make_target ci-setup
  [ "$status" -eq 0 ]
  # The overlay replaces the dev server with an idle command, so the container
  # is ready as soon as it is running -- `--wait` replaces the HTTP poll, and
  # no `--build` is passed so a pre-built, layer-cached image is reused.
  assert_log_contains 'docker compose -f docker-compose.yml -f docker-compose.ci.yml up -d --no-recreate --wait dev'
}

@test "ci-setup refuses a dev container bound to a different checkout" {
  # ci-setup is the documented precondition of every ci-test-* entrypoint, and
  # those carry no $(DEV_READY) -- so if `--no-recreate` adopted another
  # checkout's website-dev here, the whole CI lane would run against its /app
  # bind and report green for the wrong source tree.
  run_make_target ci-setup FAKE_DOCKER_APP_BIND=/somewhere/else
  [ "$status" -ne 0 ]
  assert_output_contains 'belongs to a different checkout'
  run grep -cF -- '--wait dev' "$COMMAND_LOG"
  [ "$output" -eq 0 ]
}

@test "start refuses a dev container bound to a different checkout" {
  # `make start` is the developer-facing path that creates or adopts website-dev.
  # Unguarded, a second checkout would either serve the first one's /app bind or
  # replace it -- the same hazard ensure-dev, ci-setup and test-mutation guard.
  run_make_target start FAKE_DOCKER_APP_BIND=/somewhere/else
  [ "$status" -ne 0 ]
  assert_output_contains 'belongs to a different checkout'
  run grep -cF -- 'up -d dev' "$COMMAND_LOG"
  [ "$output" -eq 0 ]
}

@test "ci-lint runs the lint phase through the parallel runner with grouped output" {
  run_make_target ci-lint
  [ "$status" -eq 0 ]
  assert_output_contains '===== lint-next ====='
  assert_output_contains '===== lint-tsc ====='
  assert_output_contains '===== lint-md ====='
  assert_output_contains '===== lint-headers ====='
  assert_output_contains '===== lint-prod-guardrails ====='
  assert_output_contains '===== lint-pins ====='
}

@test "ci-test runs the dev-side test phase through the parallel runner" {
  run_make_target ci-test
  [ "$status" -eq 0 ]
  assert_output_contains '===== ci-test-unit-client ====='
  assert_output_contains '===== ci-test-unit-server ====='
  assert_output_contains '===== ci-test-integration ====='
  assert_output_contains '===== ci-test-contract ====='
}

@test "ci-test split targets invoke Jest directly with the right TEST_ENV" {
  cat > "$STUB_BIN_DIR/jest" <<'STUB'
#!/usr/bin/env bash
printf 'jest TEST_ENV=%s %s\n' "${TEST_ENV:-unset}" "$*" >> "${COMMAND_LOG:?}"
exit 0
STUB
  chmod +x "$STUB_BIN_DIR/jest"

  run_make_target ci-test-unit-client EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'jest TEST_ENV=client --verbose'

  reset_command_log
  run_make_target ci-test-integration EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'jest TEST_ENV=integration --verbose'

  reset_command_log
  run_make_target ci-test-unit-server EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'jest TEST_ENV=server --verbose ./src/test/apollo-server'

  reset_command_log
  run_make_target ci-test-mutation EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'bun x stryker run'
}

@test "ci-mutation delegates to ci-test-mutation" {
  run_make_target ci-mutation EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'bun x stryker run'
}

# T19.11.1: the target is the one place that runs all four, so none of them may be lost.
@test "ci-quality runs lint, unit, integration and mutation, in that order" {
  cat > "$STUB_BIN_DIR/jest" <<'STUB'
#!/usr/bin/env bash
printf 'jest TEST_ENV=%s\n' "${TEST_ENV:-unset}" >> "${COMMAND_LOG:?}"
STUB
  run_make_target ci-quality EXEC_MODE=host
  [ "$status" -eq 0 ]

  local entry
  for entry in 'eslint' 'tsc' 'markdownlint' 'jest TEST_ENV=client' 'jest TEST_ENV=server' \
    'jest TEST_ENV=integration' 'bun x stryker run'; do
    assert_log_contains "$entry"
  done
  # The bundle that tsc needs comes first, and mutation starts after the last test.
  [ "$(head -n 1 "$COMMAND_LOG")" = 'node scripts/generateLocalization.mjs' ]
  local last_lint first_test last_test mutation
  last_lint="$(grep -nE '^(eslint|tsc|markdownlint)' "$COMMAND_LOG" | tail -n 1 | cut -d: -f1)"
  first_test="$(grep -n '^jest' "$COMMAND_LOG" | head -n 1 | cut -d: -f1)"
  last_test="$(grep -n '^jest' "$COMMAND_LOG" | tail -n 1 | cut -d: -f1)"
  mutation="$(grep -n 'stryker run' "$COMMAND_LOG" | cut -d: -f1)"
  [ "$last_lint" -lt "$first_test" ]
  [ "$last_test" -lt "$mutation" ]
}

@test "ci-quality stops at the phase that fails" {
  printf '#!/usr/bin/env bash\necho "jest $TEST_ENV" >> "$COMMAND_LOG"\n[ "$TEST_ENV" != server ]\n' > "$STUB_BIN_DIR/jest"
  run_make_target ci-quality EXEC_MODE=host
  [ "$status" -ne 0 ]
  assert_output_contains 'ci-test: ci-test-unit-server failed'
  run grep -c 'stryker' "$COMMAND_LOG"
  [ "$output" -eq 0 ]

  reset_command_log
  printf '#!/usr/bin/env bash\nexit 1\n' > "$STUB_BIN_DIR/tsc"
  run_make_target ci-quality EXEC_MODE=host
  [ "$status" -ne 0 ]
  assert_output_contains 'ci-lint: lint-tsc failed'
  run grep -cE '^jest|stryker' "$COMMAND_LOG"
  [ "$output" -eq 0 ]
}

@test "help lists the checks of ci-quality" {
  run_make_target help
  [ "$status" -eq 0 ]
  run grep -F 'ci-quality' <<< "$output"
  [ "$status" -eq 0 ]
  assert_output_contains 'ci-lint'
  assert_output_contains 'ci-test (unit client and server, integration, contract)'
  assert_output_contains 'ci-mutation (Stryker)'
}

@test "test-mutation refuses a dev container bound to a different checkout" {
  # This target force-recreates with --renew-anon-volumes, so from a second
  # checkout it would DESTROY the other one's container and its anonymous
  # node_modules volume rather than merely adopt it. The guard has to refuse
  # before the recreate is ever issued.
  run_make_target test-mutation FAKE_DOCKER_APP_BIND=/somewhere/else
  [ "$status" -ne 0 ]
  assert_output_contains 'belongs to a different checkout'
  run grep -cF -- '--force-recreate' "$COMMAND_LOG"
  [ "$output" -eq 0 ]
}

@test "ci-prod-setup starts prod and installs Chromium" {
  run_make_target ci-prod-setup
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml up -d'
  assert_log_contains 'apk add --no-cache chromium chromium-chromedriver'
}

@test "prod-side ci-test split targets dispatch to the prod test flows" {
  run_make_target ci-test-e2e
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/e2e'

  reset_command_log
  run_make_target ci-test-visual
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/visual'

  reset_command_log
  run_make_target ci-test-load
  [ "$status" -eq 0 ]
  assert_log_contains '/loadTests/homepage.js'

  reset_command_log
  run_make_target ci-test-memory-leak
  [ "$status" -eq 0 ]
  # --wait avoids racing the exec against an unready container.
  assert_log_contains 'docker compose -p memleak -f docker-compose.memory-leak.yml up -d --wait --build memory-leak'
  assert_log_contains 'node ./src/test/memory-leak/runMemlabTests.js'
  # Teardown must be scoped to the isolated memleak project so it never removes
  # the shared prod stack as an orphan mid-sequence in ci-test-prod, and the
  # trap guarantees it runs even if the Memlab run fails.
  assert_log_contains 'docker compose -p memleak -f docker-compose.memory-leak.yml down --remove-orphans'

  reset_command_log
  run_make_target ci-test-lighthouse-desktop
  [ "$status" -eq 0 ]
  assert_log_contains 'lhci autorun --config=lighthouserc.desktop.js'

  reset_command_log
  run_make_target ci-test-lighthouse-mobile
  [ "$status" -eq 0 ]
  assert_log_contains 'lhci autorun --config=lighthouserc.mobile.js'
}

@test "ci-test-prod runs every prod-side phase in sequence" {
  run_make_target ci-test-prod
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/e2e'
  assert_log_contains 'playwright test ./src/test/visual'
  assert_log_contains 'playwright test ./src/test/a11y'
  assert_log_contains 'lhci autorun --config=lighthouserc.desktop.js'
  assert_log_contains 'lhci autorun --config=lighthouserc.mobile.js'
}

@test "ci runs the full local CI pipeline end to end" {
  run_make_target ci EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_output_contains '===== lint-next ====='
  assert_log_contains 'apk add --no-cache chromium'
}

@test "start-prod-clean force-recreates and rebuilds the prod stack" {
  run_make_target start-prod-clean
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml up -d --force-recreate --build'
}

@test "test-load and test-load-swagger alias the K6 load targets" {
  run_make_target test-load
  [ "$status" -eq 0 ]
  assert_log_contains '/loadTests/homepage.js'

  reset_command_log
  run_make_target test-load-swagger
  [ "$status" -eq 0 ]
  assert_log_contains '/loadTests/swagger.js'
}

@test "pr-comments dispatches to the helper script with PR and FORMAT" {
  cat > "$MAKEFILE_SANDBOX/scripts/get-pr-comments.sh" <<'STUB'
#!/usr/bin/env bash
printf 'get-pr-comments %s\n' "$*" >> "${COMMAND_LOG:?}"
exit 0
STUB
  chmod +x "$MAKEFILE_SANDBOX/scripts/get-pr-comments.sh"

  run_make_target pr-comments PR=123 FORMAT=json
  [ "$status" -eq 0 ]
  assert_log_contains 'get-pr-comments 123 json'

  reset_command_log
  run_make_target pr-comments PR=456
  [ "$status" -eq 0 ]
  assert_log_contains 'get-pr-comments 456'

  reset_command_log
  run_make_target pr-comments FORMAT=markdown
  [ "$status" -eq 0 ]
  assert_log_contains 'get-pr-comments markdown'

  reset_command_log
  run_make_target pr-comments
  [ "$status" -eq 0 ]
  assert_log_contains 'get-pr-comments'
}

@test "lint-metrics provisions the pinned CLI then enforces the policy host-only" {
  reset_command_log

  # Pretend the pinned analyzer is already provisioned so ensure-rca.sh is a
  # no-op (idempotent, no download) and have it emit a minimal in-policy object.
  mkdir -p "$MAKEFILE_SANDBOX/bin"
  cat > "$MAKEFILE_SANDBOX/bin/rust-code-analysis-cli" <<'STUB'
#!/usr/bin/env bash
if [ "$1" = "--version" ]; then
  echo "rust-code-analysis-cli 0.0.25"
  exit 0
fi
echo '{"name":"sample.ts","kind":"unit","spaces":[],"metrics":{}}'
exit 0
STUB
  chmod +x "$MAKEFILE_SANDBOX/bin/rust-code-analysis-cli"

  # The wrapper validates the real committed policy + schema before enforcing.
  mkdir -p "$MAKEFILE_SANDBOX/config"
  cp "$PROJECT_ROOT/config/metrics-policy.json" "$MAKEFILE_SANDBOX/config/"
  cp "$PROJECT_ROOT/config/metrics-policy.schema.json" "$MAKEFILE_SANDBOX/config/"

  run_make_target lint-metrics
  [ "$status" -eq 0 ]
  assert_output_contains 'all hard checks pass'

  # Host-only: never routed through the dev container (docker) or the package manager (bun).
  run grep -E 'docker|bun' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

# Provisions the lint-openapi sandbox: an already-installed oasdiff stub whose
# `breaking` exit code the caller chooses, the committed baseline, and a curl
# stub that "downloads" the upstream spec. UPSTREAM_REF short-circuits the
# releases-API lookup, so the target is exercised without touching the network.
setup_openapi_drift_sandbox() {
  local breaking_exit="$1"

  reset_command_log

  mkdir -p "$MAKEFILE_SANDBOX/bin"
  cat > "$MAKEFILE_SANDBOX/bin/oasdiff" <<STUB
#!/usr/bin/env bash
if [ "\$1" = "--version" ]; then
  echo "oasdiff version 1.27.0"
  exit 0
fi
echo 'stubbed oasdiff output'
exit ${breaking_exit}
STUB
  chmod +x "$MAKEFILE_SANDBOX/bin/oasdiff"

  mkdir -p "$MAKEFILE_SANDBOX/contracts/user-service"
  cp "$PROJECT_ROOT/contracts/user-service/openapi.json" \
    "$MAKEFILE_SANDBOX/contracts/user-service/"

  cat > "$STUB_BIN_DIR/curl" <<'STUB'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "${COMMAND_LOG:?}"
destination=""
previous=""
for argument in "$@"; do
  [ "$previous" = "-o" ] && destination="$argument"
  previous="$argument"
done
if [ -n "$destination" ] && [ -n "${STUB_SPEC_SOURCE:-}" ]; then
  cp "$STUB_SPEC_SOURCE" "$destination"
fi
exit 0
STUB
  chmod +x "$STUB_BIN_DIR/curl"

  export STUB_SPEC_SOURCE="$MAKEFILE_SANDBOX/contracts/user-service/openapi.json"
  export UPSTREAM_REF="v0.0.0-stub"
}

# GNU make collapses every recipe failure to its own exit 2, so the three-way
# contract can only be asserted against the script. openapi-drift.yml calls it
# the same way for the same reason.
run_openapi_drift_script() {
  run env -C "$MAKEFILE_SANDBOX" \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    OASDIFF_BIN="./bin/oasdiff" \
    STUB_SPEC_SOURCE="$STUB_SPEC_SOURCE" \
    UPSTREAM_REF="$UPSTREAM_REF" \
    bash scripts/ci/openapi-drift.sh
}

@test "lint-openapi provisions the pinned oasdiff then reports a clean baseline host-only" {
  setup_openapi_drift_sandbox 0

  run_make_target lint-openapi
  [ "$status" -eq 0 ]
  assert_output_contains 'No breaking changes'

  # Host-only: never routed through the dev container (docker) or the package manager (bun).
  run grep -E 'docker|bun' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

# Provisions the lint-graphql-drift sandbox: the committed SDL snapshot as the
# baseline, a curl stub that "downloads" an upstream copy of it, and a pinned
# UPSTREAM_REF so the releases-API lookup is never reached. The comparison helper
# runs under the generic `node` stub, which exits 0 — the clean verdict — so this
# asserts the TARGET's wiring; the script's three-way exit contract is covered by
# tests/bats/graphql_drift.bats.
setup_graphql_drift_sandbox() {
  reset_command_log

  mkdir -p "$MAKEFILE_SANDBOX/contracts/user-service"
  cp "$PROJECT_ROOT/contracts/user-service/schema.graphql" \
    "$MAKEFILE_SANDBOX/contracts/user-service/"

  cat > "$STUB_BIN_DIR/curl" <<'STUB'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "${COMMAND_LOG:?}"
destination=""
previous=""
for argument in "$@"; do
  [ "$previous" = "-o" ] && destination="$argument"
  previous="$argument"
done
if [ -n "$destination" ] && [ -n "${STUB_SCHEMA_SOURCE:-}" ]; then
  cp "$STUB_SCHEMA_SOURCE" "$destination"
fi
exit 0
STUB
  chmod +x "$STUB_BIN_DIR/curl"

  export STUB_SCHEMA_SOURCE="$MAKEFILE_SANDBOX/contracts/user-service/schema.graphql"
  export UPSTREAM_REF="v0.0.0-stub"
}

@test "generate-routes regenerates the route manifest with host-side node" {
  reset_command_log

  run_make_target generate-routes
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/generate-route-manifest.mjs'

  # Dependency-free and host-only: never the dev container, never the package
  # manager. It is also a WRITER, so it must never be reached from `make lint`.
  run grep -E 'docker|bun' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "generate-routes runs the generator in verify-only mode under ROUTE_MANIFEST_CHECK" {
  reset_command_log

  # GNU Make would parse a trailing `--check` as one of its own options, so the
  # verify-only mode is reachable only through this variable.
  run_make_target generate-routes ROUTE_MANIFEST_CHECK=1
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/generate-route-manifest.mjs --check'

  reset_command_log
  run_make_target generate-routes ROUTE_MANIFEST_CHECK=true
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/generate-route-manifest.mjs --check'

  # Anything else keeps the default writer behaviour rather than silently
  # verifying: an unrecognised value must not disable the write.
  reset_command_log
  run_make_target generate-routes ROUTE_MANIFEST_CHECK=maybe
  [ "$status" -eq 0 ]
  run grep -- '--check' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "generate-sitemap regenerates the sitemap with host-side node" {
  reset_command_log

  run_make_target generate-sitemap
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/generate-sitemap.mjs'

  # Dependency-free and host-only, like its generate-routes sibling: never the dev
  # container, never the package manager. It is also a WRITER, so it must never be
  # reached from `make lint`.
  run grep -E 'docker|bun' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "generate-sitemap runs the generator in verify-only mode under SITEMAP_CHECK" {
  reset_command_log

  # GNU Make would parse a trailing `--check` as one of its own options, so the
  # verify-only mode is reachable only through this variable.
  run_make_target generate-sitemap SITEMAP_CHECK=1
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/generate-sitemap.mjs --check'

  reset_command_log
  run_make_target generate-sitemap SITEMAP_CHECK=true
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/generate-sitemap.mjs --check'

  # Anything else keeps the default writer behaviour rather than silently
  # verifying: an unrecognised value must not disable the write.
  reset_command_log
  run_make_target generate-sitemap SITEMAP_CHECK=maybe
  [ "$status" -eq 0 ]
  run grep -- '--check' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "the lint aggregate never runs the sitemap writer" {
  # Same reason as the route-manifest writer below: generate-sitemap rewrites
  # public/sitemap.xml, and a gate that repairs its own subject cannot fail. The
  # drift check is the Jest spec src/test/unit/seo/sitemap.test.ts.
  run grep -E '^lint:.*generate-sitemap' "$PROJECT_ROOT/Makefile"
  [ "$status" -ne 0 ]
}

@test "the lint aggregate never runs the route-manifest writer" {
  # generate-routes rewrites config/routes.json; wiring it into a gate would make
  # that gate unfalsifiable. The drift check is the Jest spec
  # src/test/unit/routes/route-manifest.test.ts.
  run grep -E '^lint:.*generate-routes' "$PROJECT_ROOT/Makefile"
  [ "$status" -ne 0 ]
}

@test "lint-graphql-drift diffs the committed SDL snapshot host-only" {
  setup_graphql_drift_sandbox

  run env \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    STUB_SCHEMA_SOURCE="$STUB_SCHEMA_SOURCE" \
    UPSTREAM_REF="$UPSTREAM_REF" \
    make -C "$MAKEFILE_SANDBOX" lint-graphql-drift BIN_DIR="$STUB_BIN_DIR"

  [ "$status" -eq 0 ]
  assert_output_contains 'No breaking changes'
  assert_log_contains 'scripts/ci/graphql-drift-compare.mjs'

  # Host-only like its lint-openapi sibling: no dev container, no package manager.
  run grep -E 'docker|bun' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "the drift script writes a report and exits 1 when upstream has breaking changes" {
  setup_openapi_drift_sandbox 1

  run_openapi_drift_script
  [ "$status" -eq 1 ]
  assert_output_contains 'Breaking changes found'
  [ -s "$MAKEFILE_SANDBOX/reports/openapi-drift.md" ]
}

@test "the drift script reports a tool failure as unavailable, never as drift" {
  # oasdiff exits 100 on flag misuse and 102 when it cannot load a spec. Either
  # must surface as "unavailable" (2), never as an upstream API change (1) —
  # otherwise a broken nightly is indistinguishable from a clean one.
  setup_openapi_drift_sandbox 100

  run_openapi_drift_script
  [ "$status" -eq 2 ]
  assert_output_contains 'this is not a drift report'
}

@test "the oasdiff pin is identical in the Makefile and its provisioning script" {
  # The Makefile documents the pin at the top and passes it down; the script
  # carries the same values as defaults so the nightly, which calls the script
  # directly, provisions the very same verified binary. They must never drift.
  local makefile_version script_version makefile_digest script_digest

  makefile_version="$(sed -n 's/^OASDIFF_VERSION[[:space:]]*=[[:space:]]*//p' "$PROJECT_ROOT/Makefile")"
  makefile_digest="$(sed -n 's/^OASDIFF_SHA256_LINUX[[:space:]]*=[[:space:]]*//p' "$PROJECT_ROOT/Makefile")"
  script_version="$(sed -n 's/^OASDIFF_VERSION="\${OASDIFF_VERSION:-\(.*\)}"$/\1/p' \
    "$PROJECT_ROOT/scripts/ci/ensure-oasdiff.sh")"
  script_digest="$(sed -n 's/^OASDIFF_SHA256_LINUX="\${OASDIFF_SHA256_LINUX:-\(.*\)}"$/\1/p' \
    "$PROJECT_ROOT/scripts/ci/ensure-oasdiff.sh")"

  [ -n "$makefile_version" ]
  [ -n "$makefile_digest" ]
  [ "$makefile_version" = "$script_version" ]
  [ "$makefile_digest" = "$script_digest" ]
}

@test "lint-workflows audits the workflows through the digest-pinned zizmor image host-only" {
  reset_command_log

  mkdir -p "$MAKEFILE_SANDBOX/.github/workflows"

  # A token is supplied so the target does not fall back to `gh auth token` and
  # pull a real credential into the command log.
  run_make_target lint-workflows GH_TOKEN=stub-token
  [ "$status" -eq 0 ]

  # The gate must reach zizmor by immutable digest, at the committed floor, and
  # aimed at the workflows -- a dropped threshold or a tag pin would leave a
  # green check that audits nothing.
  assert_log_contains 'ghcr.io/zizmorcore/zizmor@sha256:'
  assert_log_contains '--min-severity medium'
  assert_log_contains '--min-confidence high'
  assert_log_contains '.github/workflows/'

  # Host-only: zizmor is a container CLI, never routed through the dev
  # container's package manager.
  run grep -E 'bun|npm' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "lint-secrets scans the working tree through the digest-pinned gitleaks image host-only" {
  reset_command_log

  # The scan refuses to run without the committed allowlist rather than falling
  # back to gitleaks' bare defaults, so the sandbox needs a copy.
  cp "$PROJECT_ROOT/.gitleaks.toml" "$MAKEFILE_SANDBOX/.gitleaks.toml"
  # scan-secrets.sh resolves its workspace as ${GITHUB_WORKSPACE:-$PWD}, and CI
  # sets GITHUB_WORKSPACE to the real checkout -- so without this the test would
  # inspect the repository instead of the sandbox it just prepared.
  export GITHUB_WORKSPACE="$MAKEFILE_SANDBOX"

  run_make_target lint-secrets
  [ "$status" -eq 0 ]

  # Immutable digest, the committed config, and a non-zero exit on findings.
  # Dropping --exit-code 1 is the silent failure: gitleaks still prints every
  # finding and still exits 0, leaving a green check that blocks nothing.
  assert_log_contains 'ghcr.io/gitleaks/gitleaks@sha256:'
  assert_log_contains '--config /repo/.gitleaks.toml'
  assert_log_contains '--exit-code 1'
  # The PR leg scans files, not history.
  assert_log_contains '--no-git'

  # Host-only: gitleaks is a container CLI, never routed through the dev
  # container's package manager.
  run grep -E 'bun|npm' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "scan-secrets-history walks git history instead of the checked-out files" {
  reset_command_log

  cp "$PROJECT_ROOT/.gitleaks.toml" "$MAKEFILE_SANDBOX/.gitleaks.toml"
  # A REAL repository, not a bare `mkdir .git`. The target refuses both a
  # missing git directory and a shallow one, and it settles the second question
  # by asking git (`rev-parse --is-shallow-repository`) rather than by looking
  # for a path -- so a fake .git is unreadable, answers neither "false" nor
  # "true", and is refused exactly as a shallow clone would be.
  git -C "$MAKEFILE_SANDBOX" init -q
  # Pin the workspace to the sandbox. scan-secrets.sh reads
  # ${GITHUB_WORKSPACE:-$PWD}, and the bats job checks out at the default
  # fetch-depth of 1 -- so on a runner this target would otherwise inspect the
  # real, SHALLOW checkout and be refused by the very guard it is asserting.
  export GITHUB_WORKSPACE="$MAKEFILE_SANDBOX"

  run_make_target scan-secrets-history
  [ "$status" -eq 0 ]

  assert_log_contains 'ghcr.io/gitleaks/gitleaks@sha256:'
  assert_log_contains '--exit-code 1'

  # The distinguishing flag. If --no-git leaked into this leg it would rescan
  # the tip checkout and report a clean history it never opened.
  run grep -- '--no-git' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "scan-secrets-logs scans LOG_DIR as plain files through the digest-pinned gitleaks image" {
  reset_command_log

  cp "$PROJECT_ROOT/.gitleaks.toml" "$MAKEFILE_SANDBOX/.gitleaks.toml"
  export GITHUB_WORKSPACE="$MAKEFILE_SANDBOX"
  local logs="$BATS_TEST_TMPDIR/run-logs"
  mkdir -p "$logs/deploy"
  printf 'step output\n' >"$logs/deploy/1_Set up job.txt"

  run_make_target scan-secrets-logs LOG_DIR="$logs"
  [ "$status" -eq 0 ]

  assert_log_contains 'ghcr.io/gitleaks/gitleaks@sha256:'
  assert_log_contains '--config /repo/.gitleaks.toml'
  assert_log_contains '--exit-code 1'
  assert_log_contains "-v $logs:/logs:ro"
  assert_log_contains '--source /logs --no-git'

  run grep -E 'bun|npm' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "scan-secrets-logs refuses an empty LOG_DIR before running docker" {
  reset_command_log

  cp "$PROJECT_ROOT/.gitleaks.toml" "$MAKEFILE_SANDBOX/.gitleaks.toml"
  export GITHUB_WORKSPACE="$MAKEFILE_SANDBOX"
  mkdir -p "$BATS_TEST_TMPDIR/no-logs"

  run_make_target scan-secrets-logs LOG_DIR="$BATS_TEST_TMPDIR/no-logs"
  [ "$status" -ne 0 ]
  [[ "$output" == *"no non-empty file"* ]]
  run grep -c '^docker ' "$COMMAND_LOG"
  [ "$output" = "0" ]
}

@test "lint-security-txt validates the committed RFC 9116 security.txt" {
  reset_command_log

  # Run the real gate against the real committed policy file (the lint-metrics
  # precedent): a stubbed check would prove only that the recipe fires, not that
  # the shipped security.txt still satisfies RFC 9116 and has expiry runway.
  mkdir -p "$MAKEFILE_SANDBOX/public/.well-known"
  cp "$PROJECT_ROOT/public/.well-known/security.txt" "$MAKEFILE_SANDBOX/public/.well-known/"

  run_make_target lint-security-txt
  [ "$status" -eq 0 ]
  assert_output_contains 'security-txt: OK'

  # Pure bash: never routed through the dev container or the package manager.
  run grep -E 'docker|bun' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "lint-prod-guardrails shells out to the hermetic policy script" {
  reset_command_log

  run_make_target lint-prod-guardrails EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/lint-prod-guardrails.mjs'

  # Hermetic: no container, no package manager, and no network client.
  run grep -E 'docker|bun|curl' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "lint-runtime-config scans OUT_DIR for leaked build-time runtime-config values" {
  reset_command_log

  run_make_target lint-runtime-config EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/lint-runtime-config.mjs out'
}

@test "lint-runtime-config honors a custom OUT_DIR" {
  reset_command_log

  run_make_target lint-runtime-config EXEC_MODE=host OUT_DIR=dist
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/lint-runtime-config.mjs dist'
}

# `docker compose exec` does not inherit the host's environment (#550 pass 6 item 9), so
# in the default container executor the leak-check vars must be forwarded through
# `env` INSIDE the exec, exactly like MUTATION_SHARD_INDEX already is for test-mutation-shard.
#
# Each of them is set to its own sentinel value (#550 pass 7 item 3) rather than relying
# on them being unset in the ambient environment: a bats run on a machine/CI step that
# happens to export one of these names (e.g. a stray NEXT_PUBLIC_SENTRY_DSN left over
# from another job) would otherwise forward a non-empty value while this test still asserted
# an empty one, passing or failing for a reason unrelated to the Makefile's own forwarding.
# Make command-line variable assignments (passed through run_make_target) take precedence
# over any inherited environment variable, so these sentinels are deterministic regardless
# of what the caller's shell exports.
@test "lint-runtime-config forwards the leak-check vars through env in the default container executor" {
  reset_command_log

  run_make_target lint-runtime-config \
    NEXT_PUBLIC_GRAPHQL_API_URL='sentinel-graphql-api-url' \
    NEXT_PUBLIC_API_URL='sentinel-api-url' \
    NEXT_PUBLIC_DEVELOPMENT_API_URL='sentinel-development-api-url' \
    NEXT_PUBLIC_SENTRY_DSN='sentinel-sentry-dsn' \
    NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE='sentinel-sample-rate' \
    NEXT_PUBLIC_GA_MEASUREMENT_ID='sentinel-ga-measurement-id' \
    NEXT_PUBLIC_FLAGS_URL='sentinel-flags-url'
  [ "$status" -eq 0 ]
  assert_log_contains 'compose exec -T dev env NEXT_PUBLIC_GRAPHQL_API_URL=sentinel-graphql-api-url NEXT_PUBLIC_API_URL=sentinel-api-url NEXT_PUBLIC_DEVELOPMENT_API_URL=sentinel-development-api-url NEXT_PUBLIC_SENTRY_DSN=sentinel-sentry-dsn NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE=sentinel-sample-rate NEXT_PUBLIC_GA_MEASUREMENT_ID=sentinel-ga-measurement-id NEXT_PUBLIC_FLAGS_URL=sentinel-flags-url node scripts/lint-runtime-config.mjs out'
}

# #571 item 2: a var the caller's own shell exported (never passed on the `make` command
# line) has GNU Make origin `environment`, not `command line` -- the forwarding condition
# must accept both, or this would wrongly stop forwarding a value set the ordinary way
# (`export NEXT_PUBLIC_API_URL=... && make lint-runtime-config`) rather than through
# `make lint-runtime-config NEXT_PUBLIC_API_URL=...`.
@test "lint-runtime-config forwards a leak-check var the caller exported via the shell environment" {
  reset_command_log
  export NEXT_PUBLIC_API_URL='sentinel-env-origin-value'

  run_make_target lint-runtime-config
  [ "$status" -eq 0 ]
  assert_log_contains 'compose exec -T dev env NEXT_PUBLIC_API_URL=sentinel-env-origin-value node scripts/lint-runtime-config.mjs out'
}

# #571 item 2 / pass 13: `include .env` / `-include .env.production` etc. at the top of
# the Makefile give a key declared in one of those files GNU Make origin `file` -- never
# `environment` or `command line`. `scripts/lint-runtime-config.mjs` already scans those
# same four dotenv files itself, independently, with no precedence merge (CLAUDE.md,
# "Makefile lint-runtime-config"), so forwarding a `file`-origin value would only hand the
# script a redundant second copy of a candidate it already reads on its own -- it must NOT
# appear in the forwarded `env` invocation at all.
@test "lint-runtime-config does not forward a leak-check var whose only source is Make's own dotenv include chain" {
  reset_command_log
  printf '\nNEXT_PUBLIC_API_URL=file-origin-value\n' >>"$MAKEFILE_SANDBOX/.env"

  run_make_target lint-runtime-config
  [ "$status" -eq 0 ]
  assert_log_contains 'compose exec -T dev env node scripts/lint-runtime-config.mjs out'

  run grep -F 'NEXT_PUBLIC_API_URL' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

# S19.1 (docs/runtime-config.md): deliberately not yet in `lint`/CI_LINT_TARGETS --
# see the Makefile comment above the target and docs/runtime-config.md's T19.1.6.
@test "the lint aggregate does not yet run lint-runtime-config" {
  run grep -E '^lint: .*lint-runtime-config' "$PROJECT_ROOT/Makefile"
  [ "$status" -ne 0 ]

  run grep -E '^CI_LINT_TARGETS .*lint-runtime-config' "$PROJECT_ROOT/Makefile"
  [ "$status" -ne 0 ]
}

@test "render-runtime-config renders RUNTIME_* into RUNTIME_CONFIG_TARGET_DIR from OUT_DIR" {
  reset_command_log

  run_make_target render-runtime-config EXEC_MODE=host RUNTIME_CONFIG_TARGET_DIR=/srv/rendered
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/render-runtime-config.mjs out /srv/rendered'
}

# Same reasoning as lint-runtime-config above: without forwarding through env INSIDE the
# exec, the container never sees the resolved RUNTIME_GRAPHQL_API_URL (#550 pass 6 item 9).
#
# The expected value is the PRODUCTION default, not .env's local Apollo-mock loopback
# (http://localhost:4000/graphql): the sandbox Makefile include chain is `include .env`
# then an unconditional `-include .env.production`, and .env.production now declares
# RUNTIME_GRAPHQL_API_URL=https://api.vilnacrm.com/api/graphql as the checked-in production
# default (issue #571 pass 17, docs/runtime-config.md) — a later `-include` always wins
# over an earlier one for the same Make variable name, so .env.production's value
# overrides .env's whenever nothing else (a shell export or a `make
# RUNTIME_GRAPHQL_API_URL=...` override) wins instead. This is the real behavior of
# `make render-runtime-config` with no override today, confirmed against a real `make -n`
# run of this exact target; docker-compose.test.yml's "prod" service deliberately does
# NOT rely on this Make-resolved value for exactly this reason (see that file's comment).
@test "render-runtime-config forwards the RUNTIME_* vars through env in the default container executor" {
  reset_command_log

  run_make_target render-runtime-config RUNTIME_CONFIG_TARGET_DIR=/srv/rendered
  [ "$status" -eq 0 ]
  assert_log_contains 'compose exec -T dev env RUNTIME_GRAPHQL_API_URL=https://api.vilnacrm.com/api/graphql RUNTIME_SENTRY_DSN= RUNTIME_SENTRY_TRACES_SAMPLE_RATE= RUNTIME_ANALYTICS_ID= RUNTIME_TRACE_PROPAGATION_TARGETS= RUNTIME_SIGN_UP_ENABLED=true RUNTIME_SWAGGER_REQUESTS_ENABLED=true RUNTIME_FLAGS_URL= RUNTIME_ENVIRONMENT= node scripts/render-runtime-config.mjs out /srv/rendered'
}

# Issue #571 pass 19 item 1: before the fix above, a shell `export RUNTIME_*=...` had no
# effect on `make render-runtime-config` at all -- `.env.production`'s own plain `=`
# assignment (origin `file`) silently won over the shell's `environment`-origin value, the
# opposite of what the CLAUDE.md-documented workaround promised. These four cases cover
# the fixed precedence end to end, each one against the real Makefile in MAKEFILE_SANDBOX
# (which carries a real, unmodified copy of `.env.production`).
@test "a shell-exported RUNTIME_GRAPHQL_API_URL beats the .env.production default" {
  reset_command_log
  export RUNTIME_GRAPHQL_API_URL='https://staging.example/graphql'

  run_make_target render-runtime-config RUNTIME_CONFIG_TARGET_DIR=/srv/rendered
  [ "$status" -eq 0 ]
  assert_log_contains 'RUNTIME_GRAPHQL_API_URL=https://staging.example/graphql'
  run grep -F 'RUNTIME_GRAPHQL_API_URL=https://api.vilnacrm.com/api/graphql' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "a shell-exported RUNTIME_SIGN_UP_ENABLED beats the .env default and reaches the container" {
  reset_command_log
  export RUNTIME_SIGN_UP_ENABLED='false'

  run_make_target render-runtime-config RUNTIME_CONFIG_TARGET_DIR=/srv/rendered
  [ "$status" -eq 0 ]
  assert_log_contains 'RUNTIME_SIGN_UP_ENABLED=false'
  run grep -F 'RUNTIME_SIGN_UP_ENABLED=true' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "a shell-exported RUNTIME_SWAGGER_REQUESTS_ENABLED beats the .env default and reaches the container" {
  reset_command_log
  export RUNTIME_SWAGGER_REQUESTS_ENABLED='false'

  run_make_target render-runtime-config RUNTIME_CONFIG_TARGET_DIR=/srv/rendered
  [ "$status" -eq 0 ]
  assert_log_contains 'RUNTIME_SWAGGER_REQUESTS_ENABLED=false'
  run grep -F 'RUNTIME_SWAGGER_REQUESTS_ENABLED=true' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "a shell-exported RUNTIME_FLAGS_URL beats the .env default and reaches the container" {
  reset_command_log
  export RUNTIME_FLAGS_URL='https://flags.example'

  run_make_target render-runtime-config RUNTIME_CONFIG_TARGET_DIR=/srv/rendered
  [ "$status" -eq 0 ]
  assert_log_contains 'RUNTIME_FLAGS_URL=https://flags.example'
}

@test "make RUNTIME_GRAPHQL_API_URL=... on the command line beats a shell export" {
  reset_command_log
  export RUNTIME_GRAPHQL_API_URL='https://staging.example/graphql'

  run_make_target render-runtime-config \
    RUNTIME_CONFIG_TARGET_DIR=/srv/rendered \
    RUNTIME_GRAPHQL_API_URL=https://cli.example/graphql
  [ "$status" -eq 0 ]
  assert_log_contains 'RUNTIME_GRAPHQL_API_URL=https://cli.example/graphql'
  run grep -F 'RUNTIME_GRAPHQL_API_URL=https://staging.example/graphql' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "an explicitly empty exported RUNTIME_GRAPHQL_API_URL is preserved, not re-defaulted" {
  reset_command_log
  export RUNTIME_GRAPHQL_API_URL=''

  run_make_target render-runtime-config RUNTIME_CONFIG_TARGET_DIR=/srv/rendered
  [ "$status" -eq 0 ]
  assert_log_contains 'RUNTIME_GRAPHQL_API_URL= '
  run grep -F 'RUNTIME_GRAPHQL_API_URL=https://api.vilnacrm.com/api/graphql' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

# #550 pass 7 item 7: every forwarded env assignment in lint-runtime-config and
# render-runtime-config is quoted in the Makefile so a value containing shell-meaningful
# characters (a comma-separated list with spaces, a URL with query characters) reaches
# `env` as exactly one argument. Without the quoting, Make's textual substitution of
# $(RUNTIME_TRACE_PROPAGATION_TARGETS) would leave the unquoted value's internal space
# exposed to the shell's own word-splitting when the recipe line runs, splitting one
# `RUNTIME_TRACE_PROPAGATION_TARGETS=https://a.example.com,` assignment and a stray bare
# `https://b.example.com` word apart -- a defect `assert_log_contains` cannot see on its
# own, because joining argv back with spaces for the command log makes that broken,
# two-word form byte-identical to the correct, single-argument form. Only inspecting argv
# boundaries directly (`create_argv_recording_docker_stub`) tells them apart.
@test "render-runtime-config forwards a comma-and-space-separated RUNTIME_TRACE_PROPAGATION_TARGETS as a single env argument" {
  reset_command_log
  create_argv_recording_docker_stub

  run_make_target render-runtime-config \
    RUNTIME_CONFIG_TARGET_DIR=/srv/rendered \
    RUNTIME_TRACE_PROPAGATION_TARGETS='https://a.example.com, https://b.example.com'
  [ "$status" -eq 0 ]
  [ "$(grep -cx 'RUNTIME_TRACE_PROPAGATION_TARGETS=https://a.example.com, https://b.example.com' "$ARGV_SEEN")" -eq 1 ]
  [ "$(grep -cx 'https://b.example.com' "$ARGV_SEEN")" -eq 0 ]
  [ "$(grep -cx 'node' "$ARGV_SEEN")" -eq 1 ]
}

# Issue #571 pass 19 item 2: forwarding used to be `NAME="$(RUNTIME_SENTRY_DSN)"`, which
# has MAKE substitute the value into the recipe's command line textually, so the
# recipe's own shell then re-parses whatever that value contains -- a DSN carrying a
# literal `"` loses it there (the shell reads the embedded quote as closing the
# assignment's own quoting, not as a character inside the value). The fix forwards as
# `NAME="$$NAME"` instead: Make writes a literal `$NAME` into the recipe text, and the
# shell's own parameter expansion of that (over a value the blanket `export` already
# placed in its environment, untouched by anyone's parsing) never reinterprets the
# characters it substitutes.
@test "render-runtime-config forwards a value containing double quotes byte-for-byte" {
  reset_command_log
  create_argv_recording_docker_stub

  run_make_target render-runtime-config \
    RUNTIME_CONFIG_TARGET_DIR=/srv/rendered \
    RUNTIME_SENTRY_DSN='https://key@sentry.example/1?tag="blue"'
  [ "$status" -eq 0 ]
  [ "$(grep -cx 'RUNTIME_SENTRY_DSN=https://key@sentry.example/1?tag="blue"' "$ARGV_SEEN")" -eq 1 ]
  [ "$(grep -cx 'node' "$ARGV_SEEN")" -eq 1 ]
}

# Issue #571 pass 21 item 2: OUT_DIR used to be forwarded as `"$(OUT_DIR)"`, Make's own
# textual substitution into the recipe's command line -- the same defect class as the
# RUNTIME_SENTRY_DSN quoting fix above, but for this positional path argument instead of an
# env assignment. A path containing an embedded `"` broke the recipe shell's own quoting
# (the embedded quote was read as closing the argument early, splitting one path into
# several shell words); forwarding as `"$$OUT_DIR"` instead lets the recipe shell's own
# parameter expansion -- over a value the blanket `export` already placed in its
# environment -- deliver it untouched. Only inspecting argv boundaries directly
# (`create_argv_recording_docker_stub`) proves the whole value arrived as one argument.
@test "lint-runtime-config forwards an OUT_DIR containing a quote and a space byte-for-byte" {
  reset_command_log
  create_argv_recording_docker_stub

  run_make_target lint-runtime-config OUT_DIR='build"archive dir'
  [ "$status" -eq 0 ]
  [ "$(grep -cx 'build"archive dir' "$ARGV_SEEN")" -eq 1 ]
  [ "$(grep -cx 'node' "$ARGV_SEEN")" -eq 1 ]
}

# Same fix, for render-runtime-config's two positional arguments (OUT_DIR AND
# RUNTIME_CONFIG_TARGET_DIR): both used to be forwarded as `"$(OUT_DIR)"` /
# `"$(RUNTIME_CONFIG_TARGET_DIR)"` and both are now `"$$OUT_DIR"` / `"$$RUNTIME_CONFIG_TARGET_DIR"`.
@test "render-runtime-config forwards OUT_DIR and RUNTIME_CONFIG_TARGET_DIR containing a quote and a space byte-for-byte" {
  reset_command_log
  create_argv_recording_docker_stub

  run_make_target render-runtime-config \
    OUT_DIR='build"archive dir' \
    RUNTIME_CONFIG_TARGET_DIR='target"dir with space'
  [ "$status" -eq 0 ]
  [ "$(grep -cx 'build"archive dir' "$ARGV_SEEN")" -eq 1 ]
  [ "$(grep -cx 'target"dir with space' "$ARGV_SEEN")" -eq 1 ]
  [ "$(grep -cx 'node' "$ARGV_SEEN")" -eq 1 ]
}

@test "contract targets shell out to Node and cover fetch, lint, checksum and baseline refresh" {
  reset_command_log

  run_make_target lint-contracts EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/contracts/lint-contracts.mjs'

  reset_command_log

  run_make_target update-contracts EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/fetchSwaggerSchema.mjs'
  assert_log_contains 'node scripts/fetchGraphqlSchema.mjs'
  assert_log_contains 'node scripts/contracts/lint-contracts.mjs --update-checksums'
  assert_log_contains 'node scripts/contracts/lint-contracts.mjs --update-baseline'
}

# Issue #381 / F4: the user-service version invariant is hermetic, so unlike
# lint-contracts it is part of the `lint` aggregate and runs on every PR.
@test "lint-api-versions shells out to the hermetic version-invariant check" {
  reset_command_log

  run_make_target lint-api-versions EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/contracts/check-api-versions.mjs'
}

@test "the lint aggregate includes the API version invariant" {
  run grep -E '^lint: .*lint-api-versions' "$PROJECT_ROOT/Makefile"
  [ "$status" -eq 0 ]

  run grep -E '^CI_LINT_TARGETS .*lint-api-versions' "$PROJECT_ROOT/Makefile"
  [ "$status" -eq 0 ]
}

# Issue #458: the ui-toolkit ships as a GitHub release tarball, and the bun.lock
# entry of the pinned release has no `sha512`, so the committed digests are the only
# local evidence that the installed bytes are the reviewed bytes. Hermetic, hence
# inside the aggregate rather than on a nightly.
@test "lint-ui-toolkit shells out to the offline integrity check" {
  reset_command_log

  run_make_target lint-ui-toolkit EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/verifyUiToolkit.cli.mjs'
}

@test "update-ui-toolkit refreshes the digests rather than verifying them" {
  reset_command_log

  run_make_target update-ui-toolkit EXEC_MODE=host
  [ "$status" -eq 0 ]
  assert_log_contains 'buildChecksumsFile'
}

@test "the lint aggregate includes the ui-toolkit integrity gate" {
  run grep -E '^lint: .*lint-ui-toolkit' "$PROJECT_ROOT/Makefile"
  [ "$status" -eq 0 ]

  run grep -E '^CI_LINT_TARGETS .*lint-ui-toolkit' "$PROJECT_ROOT/Makefile"
  [ "$status" -eq 0 ]
}

# Shared fixture for the dependency-CVE gate (#356): a stubbed osv-scanner that satisfies
# ensure-osv.sh's idempotency probe (so no release is downloaded) and reports one advisory,
# so the report-formatting assertions have something to find.
create_osv_scanner_stub() {
  mkdir -p "$MAKEFILE_SANDBOX/bin"
  cat > "$MAKEFILE_SANDBOX/bin/osv-scanner" <<'STUB'
#!/usr/bin/env bash
if [ "$1" = "--version" ]; then
  echo "osv-scanner version: 2.5.0"
  exit 0
fi
printf 'osv-scanner %s\n' "$*" >> "${COMMAND_LOG:?}"
cat <<'JSON'
{"results":[{"source":{"path":"bun.lock","type":"lockfile"},"packages":[
  {"package":{"name":"left-pad","version":"1.0.0","ecosystem":"npm"},
   "groups":[{"ids":["GHSA-test-0000-0000"],"max_severity":"7.5"}]}]}]}
JSON
# osv-scanner exits 1 when it finds vulnerabilities; the verdict is the checker's job.
exit 1
STUB
  chmod +x "$MAKEFILE_SANDBOX/bin/osv-scanner"
}

@test "scan-vulns-census scans the lockfile and hands the JSON to the checker host-only" {
  reset_command_log
  create_osv_scanner_stub

  # The stubbed scanner exits 1, as the real one does when it FINDS vulnerabilities. That is
  # an expected outcome here — the verdict belongs to the checker — so the wrapper must not
  # read it as a failed scan.
  run_make_target scan-vulns-census
  [ "$status" -eq 0 ]

  # The scanner is only ever asked for JSON against the committed config; every pass/fail
  # decision belongs to the checker, which is unit-tested in src/test/unit/osv-report.test.ts.
  assert_log_contains 'osv-scanner scan source --lockfile=bun.lock --config=config/osv-scanner.toml --format=json'
  assert_log_contains 'bun scripts/ci/check-osv-report.ts'

  # Census mode never reads the base ref, so it must not diff against one.
  run grep -F -- '--lockfile=bun.lock:' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  # Host-only: never routed through the dev container.
  run grep -E 'docker' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "lint-vulns fails closed when the base ref's lockfile cannot be read" {
  reset_command_log
  create_osv_scanner_stub

  # The sandbox is a plain directory, not a work tree, so `git show <ref>:bun.lock` cannot
  # resolve. A base ref the gate cannot read must fail rather than be treated as "no known
  # advisories", which would let a vulnerable dependency through on an empty comparison.
  run_make_target lint-vulns OSV_BASE_REF=refs/heads/definitely-missing
  [ "$status" -ne 0 ]
  assert_output_contains 'cannot read "bun.lock"'

  # It failed before reaching the verdict, so the checker was never invoked.
  run grep -F 'check-osv-report.ts' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "the checker prints Markdown on stdout and keeps annotations off it" {
  local sandbox="$BATS_TEST_TMPDIR/osv-cli"
  mkdir -p "$sandbox"
  mkdir -p "$sandbox/config"
  cp "$PROJECT_ROOT/config/osv-scanner.toml" "$sandbox/config/osv-scanner.toml"
  printf '{"results":[]}\n' > "$sandbox/base.json"
  cat > "$sandbox/head.json" <<'JSON'
{"results":[{"source":{"path":"bun.lock","type":"lockfile"},"packages":[
  {"package":{"name":"left-pad","version":"1.0.0","ecosystem":"npm"},
   "groups":[{"ids":["GHSA-test-0000-0000"],"max_severity":"7.5"}]}]}]}
JSON

  # The workflow tees this stdout into the job summary and, for the census, verbatim into a
  # GitHub issue body. A `::error::`/`::warning::` echo of every finding would double the
  # report's length, so annotations must go to stderr — which the runner also parses.
  # Drop the stubbed PATH entry so the real bun runs the real checker.
  run env PATH="${PATH#"$STUB_BIN_DIR":}" \
    OSV_MODE=diff OSV_BASE_REPORT=base.json OSV_HEAD_REPORT=head.json \
    sh -c "cd '$sandbox' && bun '$PROJECT_ROOT/scripts/ci/check-osv-report.ts' 2>/dev/null"

  # An introduced advisory fails the gate and is named in the Markdown.
  [ "$status" -eq 1 ]
  assert_output_contains 'left-pad@1.0.0'
  assert_output_contains 'GHSA-test-0000-0000'
  assert_output_contains '1 advisory/advisories introduced'

  run grep -F '::' <<< "$output"
  [ "$status" -ne 0 ]
}

@test "stop-prod and playwright-install keep Docker as the default and swap under HOST_STACK=1" {
  run_make_target stop-prod
  [ "$status" -eq 0 ]
  # The profile, or the published image of the e2e and visual suites would keep running.
  assert_log_contains 'docker compose -f docker-compose.test.yml --profile suite-image down'

  reset_command_log
  run_make_target stop-prod HOST_STACK=1
  [ "$status" -eq 0 ]
  run grep -F 'docker' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  reset_command_log
  run_make_target playwright-install
  [ "$status" -eq 0 ]
  assert_output_contains 'Browsers ship inside the Playwright image'

  reset_command_log
  run_make_target playwright-install HOST_STACK=1
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright install chromium firefox webkit'
}

@test "HOST_STACK=1 runs the e2e suite against a host-served build with no Docker daemon" {
  run_make_target test-e2e HOST_STACK=1
  [ "$status" -eq 0 ]

  assert_log_contains 'node scripts/generateLocalization.mjs'
  assert_log_contains 'node scripts/patchSwaggerServer.mjs'
  assert_log_contains 'next build --webpack'
  assert_log_contains 'next-export-optimize-images'
  # The container-start init step, run on the host build instead (issue #571 pass 19
  # item 3): rendered into a SEPARATE directory, and THAT directory -- never `out`
  # itself -- is what gets served.
  assert_log_contains_eventually 'scripts/render-runtime-config.mjs out .host-stack/out-rendered'
  assert_log_contains_eventually 'serve -l 3001 .host-stack/out-rendered'
  assert_log_contains 'playwright test ./src/test/e2e'

  # The whole point of host mode: nothing may reach for a Docker daemon, not even
  # the create-network prerequisite the Docker path carries.
  run grep -F 'docker' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "test-visual-update refuses to run under HOST_STACK=1 before building anything" {
  run_make_target test-visual-update HOST_STACK=1
  [ "$status" -ne 0 ]
  assert_output_contains 'test-visual-update is Docker-only'

  # Host-generated baselines would red the container-run visual gate, so the
  # refusal has to land before the build the start-prod prerequisite would run.
  run grep -E 'next|playwright|serve' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "lint-pins runs the version-pin drift gate on the host" {
  run_make_target lint-pins
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/check-version-pins.mjs'

  # Dependency-free and host-side: never routed through the dev container.
  run grep -F 'docker' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "lint-workflow-pins runs the workflow pin gate through the dev container" {
  # The opposite placement to its sibling above, and deliberately so: this gate
  # parses workflow YAML with js-yaml, so it needs node_modules and therefore the
  # image. Routing it host-side would break `make lint` on a CI runner that never
  # ran `bun install` (#447).
  run_make_target lint-workflow-pins
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/check-workflow-pins.mjs'
  assert_log_contains 'docker'
}

@test "create-network turns an unreachable Docker daemon into a HOST_STACK=1 hint" {
  # The Docker path is the default, so the failure a machine without a daemon
  # actually hits has to name the way out rather than surfacing a raw connection
  # error from `docker network ls`.
  reset_command_log
  run env \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    FAKE_DOCKER_DAEMON_DOWN=1 \
    make -C "$MAKEFILE_SANDBOX" test-e2e BIN_DIR="$STUB_BIN_DIR"

  [ "$status" -ne 0 ]
  assert_output_contains 'The Docker daemon is not reachable'
  assert_output_contains 'HOST_STACK=1'
  assert_output_contains 'test-e2e'

  # It must fail before anything is created or built.
  run grep -E 'network create|compose|next |playwright' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "create-network proceeds normally while the Docker daemon is up" {
  reset_command_log
  run_make_target create-network

  [ "$status" -eq 0 ]
  assert_log_contains 'docker info'
  assert_log_contains 'docker network ls'
}

@test "the Docker-only K6 targets refuse to run under HOST_STACK=1" {
  # K6 is a container image that addresses the site by its Compose service name,
  # so host mode has nothing to point it at. Without this guard `start-prod` would
  # bring up the host server and the run would hang in `wait-for-prod-health`.
  reset_command_log
  run_make_target load-tests HOST_STACK=1
  [ "$status" -ne 0 ]
  assert_output_contains 'Docker-only'
  assert_output_contains 'HOST_STACK=1'

  # It must refuse before anything is built, served or started.
  run grep -E 'next |serve |docker compose' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "require-docker-stack is a no-op when HOST_STACK is unset" {
  reset_command_log
  run_make_target require-docker-stack
  [ "$status" -eq 0 ]
  [ -z "$(cat "$COMMAND_LOG")" ]
}

@test "smoke-prod threads SITE_URL into the branded 404 probe, then the uptime probe" {
  # A dry run, not run_make_target: the real scripts retry against a live origin
  # for minutes on a miss, and the target's behaviour against a real origin --
  # red when any one of the three documents misbehaves -- is covered in
  # tests/bats/smoke_response_shape.bats. This pins the command surface issues
  # #331 and #329 ask for: both scripts get SITE_URL unchanged, the positive
  # probe gets the deploy-sized budget, and the 404 probe blocks on the brand.
  run make -C "$MAKEFILE_SANDBOX" -n smoke-prod SITE_URL='https://example.test' \
    BIN_DIR="$STUB_BIN_DIR"
  [ "$status" -eq 0 ]
  assert_output_contains './scripts/ci/uptime-check.sh "https://example.test"'
  assert_output_contains 'UPTIME_ATTEMPTS="${SMOKE_PROD_ATTEMPTS:-24}" UPTIME_DELAY="${SMOKE_PROD_DELAY:-15}"'
  assert_output_contains './scripts/ci/smoke-response-shape.sh "https://example.test" --require-branded --strict --expect-indexable'
  # The 404 probe runs first so a hanging homepage cannot time the job out before it.
  local shape_line uptime_line
  shape_line="$(printf '%s\n' "$output" | grep -n 'smoke-response-shape.sh' | head -n 1 | cut -d: -f1)"
  uptime_line="$(printf '%s\n' "$output" | grep -n 'uptime-check.sh' | head -n 1 | cut -d: -f1)"
  [ "$shape_line" -lt "$uptime_line" ]
}

@test "test-visual-shard forwards the shard slice to Playwright and defaults to the whole suite" {
  run_make_target test-visual
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/visual'
  ! grep -q -- '--shard=' "$COMMAND_LOG"

  reset_command_log
  run_make_target test-visual-shard VISUAL_SHARD_INDEX=3 VISUAL_SHARD_TOTAL=4
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml up -d'
  assert_log_contains 'playwright test ./src/test/visual --shard=3/4'

  reset_command_log
  run_make_target test-visual-shard
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/visual --shard=1/1'
}

@test "test-e2e-shard forwards the shard slice to Playwright after bringing prod up" {
  run_make_target test-e2e-shard E2E_SHARD_INDEX=2 E2E_SHARD_TOTAL=4
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml up -d'
  assert_log_contains 'playwright test ./src/test/e2e --shard=2/4'
}

@test "the ci-test shard targets run a slice without bringing prod up again" {
  run_make_target ci-test-visual-shard VISUAL_SHARD_INDEX=5 VISUAL_SHARD_TOTAL=8
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/visual --shard=5/8'
  ! grep -q -- 'up -d' "$COMMAND_LOG"

  reset_command_log
  run_make_target ci-test-e2e-shard E2E_SHARD_INDEX=3 E2E_SHARD_TOTAL=4
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/e2e --shard=3/4'
  ! grep -q -- 'up -d' "$COMMAND_LOG"
}

# #550 pass 7 item 5: the browser-suites.yml burn-in job already brings the prod stack up
# itself, with its own retry loop, before it runs the burn-in — exactly like the shard
# job does before ci-test-e2e-shard. Without ci-test-e2e-burnin, `test-e2e-burnin`'s
# phony `start-prod` prerequisite would re-run that bring-up a second, unretried time.
@test "ci-test-e2e-burnin repeats the changed specs without bringing prod up again" {
  run_make_target ci-test-e2e-burnin E2E_BURNIN_SPECS=src/test/e2e/a.spec.ts E2E_BURNIN_REPEATS=3
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test src/test/e2e/a.spec.ts --repeat-each=3 --retries=0'
  ! grep -q -- 'up -d' "$COMMAND_LOG"
}

# --- S19.7: the e2e and visual suites open the published image (docs/serving.md) --------------

@test "start-suite-image mounts the settings of the prod stack into the published image" {
  run_make_target start-suite-image
  assert_success

  assert_log_contains 'docker compose -f docker-compose.test.yml up -d --build --force-recreate web'
  assert_log_contains 'curl -fsS --connect-timeout 5 --max-time 10 http://127.0.0.1:3002/layout/runtime-config.js'
  # The mounts are read from the stack that is already up, and they exist before the image starts.
  local read_line up_line
  read_line="$(grep -n 'http://localhost:3001/swagger-schema.json' "$COMMAND_LOG" | cut -d: -f1)"
  up_line="$(grep -n 'force-recreate web$' "$COMMAND_LOG" | cut -d: -f1)"
  [ "$read_line" -lt "$up_line" ]
  [ "$(cat "$MAKEFILE_SANDBOX/.suite-image/runtime-config.js")" = \
    'document.getElementById("runtime-config").textContent = "{\"signUpEnabled\":true}";' ]
  [ "$(jq -r '.servers[0].url' "$MAKEFILE_SANDBOX/.suite-image/swagger-schema.json")" = \
    'http://mockoon:8080' ]
}

# The browser-suites workflow builds the stack once and every shard loads it: SUITE_PREBUILT=1
# must never build, and the default must keep building the checkout under test.
@test "SUITE_PREBUILT=1 starts the suite stack without building anything" {
  run_make_target start-suite-image SUITE_PREBUILT=1
  assert_success

  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml up -d --no-build'
  assert_log_contains 'docker compose -f docker-compose.test.yml up -d --no-build --force-recreate web'
  ! grep -q -- '--build' "$COMMAND_LOG"
  ! grep -qE 'docker compose .* build( |$)' "$COMMAND_LOG"
}

@test "START_PROD_SERVICES narrows start-prod to the named services, and is empty by default" {
  run make -C "$PROJECT_ROOT" -n start-prod START_PROD_SERVICES="prod apollo mockoon"
  [[ "$output" == *'docker-compose.test.yml up -d prod apollo mockoon && make wait-for-prod-health'* ]]

  run make -C "$PROJECT_ROOT" -n start-prod
  [[ "$output" == *'docker-compose.test.yml up -d && make wait-for-prod-health'* ]]
}

@test "the default suite stack still builds the checkout under test" {
  run_make_target start-suite-image
  assert_success

  assert_log_contains 'docker compose -f docker-compose.test.yml up -d --build --force-recreate web'
  # Only web-launch, which reuses the image web just built, is ever started without a build.
  ! grep -- '--no-build' "$COMMAND_LOG" | grep -v 'web-launch'
}

@test "build-suite-images builds every service of the stack, the profile one included" {
  run_make_target build-suite-images
  assert_success

  assert_log_contains 'docker compose -f common-healthchecks.yml -f docker-compose.test.yml --profile suite-image build'
}

@test "save-suite-images and load-suite-images move one zstd archive through docker" {
  create_generic_stub zstd
  run_make_target save-suite-images SUITE_IMAGES_ARCHIVE=/tmp/a.tar.zst
  assert_success
  assert_log_contains '--profile suite-image config --images'
  assert_log_contains 'docker save -o /tmp/a.tar'
  assert_log_contains 'zstd -T0 -3 -q -f -o /tmp/a.tar.zst /tmp/a.tar'

  reset_command_log
  run_make_target load-suite-images SUITE_IMAGES_ARCHIVE=/tmp/a.tar.zst
  assert_log_contains 'zstd -dc /tmp/a.tar.zst'
  assert_log_contains 'docker load'
}

@test "start-suite-image starts a second container with the script that the chart gives to prod" {
  run_make_target start-suite-image
  assert_success

  assert_log_contains 'curl -fsS --connect-timeout 5 --max-time 10 http://127.0.0.1:3003/layout/runtime-config.js'
  # It runs the image that the first command built.
  local build_line launch_line
  build_line="$(grep -n 'up -d --build --force-recreate web$' "$COMMAND_LOG" | cut -d: -f1)"
  launch_line="$(grep -n 'up -d --no-build --force-recreate web-launch$' "$COMMAND_LOG" | cut -d: -f1)"
  [ "$build_line" -lt "$launch_line" ]
  # The text that the chart's own tests expect from the template, byte for byte.
  grep -qF "RUNTIME_CONFIG_JS: '$(cat "$MAKEFILE_SANDBOX/.suite-image/launch-runtime-config.js")'" \
    "$PROJECT_ROOT/deploy/chart/tests/runtime_config_test.yaml"
  grep -qF 'https://api.vilnacrm.com/api/graphql' "$MAKEFILE_SANDBOX/.suite-image/launch-runtime-config.js"
}

@test "wait-for-suite-image asks both containers for their mounted settings and starts nothing" {
  run_make_target wait-for-suite-image
  assert_success

  assert_output_contains 'The published image is ready'
  assert_log_contains 'http://127.0.0.1:3002/layout/runtime-config.js'
  assert_log_contains 'http://127.0.0.1:3003/layout/runtime-config.js'
  run grep -F 'docker compose' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "start-suite-image fails with the logs when the published image never serves the config" {
  cat > "$STUB_BIN_DIR/curl" <<'STUB'
#!/usr/bin/env bash
case "${!#}" in
  http://localhost:3001/) echo '<script id="runtime-config">{}</script>' ;;
  http://localhost:3001/swagger-schema.json) echo '{"servers":[{"url":"http://mockoon:8080"}]}' ;;
  *) exit 22 ;;
esac
STUB

  run_make_target start-suite-image SUITE_IMAGE_WAIT_TRIES=2
  [ "$status" -ne 0 ]
  assert_output_contains 'did not serve its runtime config after 2 tries'
  assert_log_contains 'docker compose -f docker-compose.test.yml logs --no-color --tail=50 web web-launch'
}

@test "start-suite-image starts nothing when the prod stack gives no settings to mount" {
  local page schema
  for page in '' '<script id="runtime-config"></script>' '<script id="runtime-config">[1]</script>'; do
    printf '#!/usr/bin/env bash\necho %q\n' "$page" > "$STUB_BIN_DIR/curl"
    reset_command_log
    run_make_target start-suite-image
    [ "$status" -ne 0 ]
    assert_output_contains 'http://localhost:3001/ holds no runtime-config data block'
    run grep -F 'force-recreate web' "$COMMAND_LOG"
    [ "$status" -ne 0 ]
  done

  for schema in '{}' 'not json'; do
    printf '#!/usr/bin/env bash\ncase "${!#}" in */swagger-schema.json) echo %q ;; *) echo %q ;; esac\n' \
      "$schema" '<script id="runtime-config">{}</script>' > "$STUB_BIN_DIR/curl"
    run_make_target start-suite-image
    [ "$status" -ne 0 ]
    assert_output_contains 'swagger-schema.json names no server'
  done
}

@test "every browser and load suite opens the published image" {
  local target
  for target in test-e2e test-e2e-shard test-e2e-burnin test-e2e-ui e2e-direct \
    test-visual test-visual-shard test-visual-ui test-visual-update visual-direct test-a11y-routes; do
    reset_command_log
    run_make_target "$target"
    assert_success
    assert_log_contains 'docker compose -f docker-compose.test.yml up -d --build --force-recreate web'
    assert_log_contains 'docker compose -f docker-compose.test.yml exec -e NEXT_PUBLIC_API_BASE_URL=http://web:8080 -e SITE_SERVER=image playwright'
  done

  for target in ci-test-e2e ci-test-e2e-shard ci-test-e2e-burnin ci-test-visual ci-test-visual-shard \
    ci-test-a11y; do
    reset_command_log
    run_make_target "$target"
    assert_success
    assert_log_contains 'docker compose -f docker-compose.test.yml exec -e NEXT_PUBLIC_API_BASE_URL=http://web:8080 -e SITE_SERVER=image playwright'
  done

  for target in test-memory-leak memory-leak-dind load-tests load-tests-swagger; do
    reset_command_log
    run_make_target "$target"
    assert_success
    assert_log_contains 'docker compose -f docker-compose.test.yml up -d --build --force-recreate web'
  done
  # Memlab and K6 name the site in their own configuration.
  grep -qF 'NEXT_PUBLIC_API_BASE_URL=http://website-web:8080' "$PROJECT_ROOT/docker-compose.memory-leak.yml"
  [ "$(jq -r '"\(.protocol)://\(.host):\(.port)"' "$PROJECT_ROOT/src/test/load/config.json.dist")" = \
    'http://web:8080' ]
}

@test "the compose file runs the published image as the cluster does, on both mounted files" {
  # The real node: the sandbox stubs it.
  run env PATH="${PATH#"$STUB_BIN_DIR":}" node -e "
    const { load } = require('$PROJECT_ROOT/node_modules/js-yaml');
    const file = '$PROJECT_ROOT/docker-compose.test.yml';
    const services = load(require('node:fs').readFileSync(file, 'utf8')).services;
    const { web, 'web-launch': launch } = services;
    const { build, ...closed } = web;
    // No target: the published image is the Dockerfile's last stage.
    require('node:assert/strict').deepEqual(
      [build, web.user, web.read_only, web.cap_drop, web.security_opt, web.profiles],
      [{ context: '.', dockerfile: 'Dockerfile' }, '65532:65532', true, ['ALL'],
        ['no-new-privileges:true'], ['suite-image']]
    );
    // The launch container is the same image and as closed; it differs in the name, the port and
    // the mount.
    require('node:assert/strict').deepEqual(
      { ...launch, container_name: web.container_name, ports: web.ports, volumes: web.volumes },
      { ...closed, pull_policy: 'never' }
    );
    for (const { source, target, read_only, bind } of [...web.volumes, ...launch.volumes]) {
      console.log(source, target, read_only, bind.create_host_path);
    }
  "
  assert_success
  assert_output_contains './.suite-image/runtime-config.js /srv/website/site/layout/runtime-config.js true false'
  assert_output_contains './.suite-image/launch-runtime-config.js /srv/website/site/layout/runtime-config.js true false'
  assert_output_contains './.suite-image/swagger-schema.json /srv/website/site/swagger-schema.json true false'
}

# --- S19.3 static-server configuration and local serving stack (docs/serving.md) -------------

@test "generate-serving-config writes with host-side node and verifies under SERVING_CONFIG_CHECK" {
  reset_command_log
  run_make_target generate-serving-config
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/generate-serving-config.mjs'
  run grep -- '--check' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
  # Host-only like generate-sitemap: no container, no package manager.
  run grep -E 'docker|bun' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  # GNU Make would take a trailing `--check` as its own option, so the verify-only mode is
  # reachable through the variable only, and only for the recognised spellings.
  reset_command_log
  run_make_target generate-serving-config SERVING_CONFIG_CHECK=1
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/generate-serving-config.mjs --check'

  reset_command_log
  run_make_target generate-serving-config SERVING_CONFIG_CHECK=maybe
  [ "$status" -eq 0 ]
  run grep -- '--check' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "lint-serving-config always runs the generator in verify-only mode" {
  reset_command_log
  run_make_target lint-serving-config
  [ "$status" -eq 0 ]
  assert_log_contains 'node scripts/ci/generate-serving-config.mjs --check'
  # The compose check parses YAML with js-yaml, so the gate runs through the dev container
  # like lint-workflow-pins and works on a runner with no host node_modules.
  assert_log_contains 'docker'
}

@test "lint-serving-config is part of lint and CI_LINT_TARGETS, the writer is not" {
  run grep -E '^lint:.*lint-serving-config' "$PROJECT_ROOT/Makefile"
  [ "$status" -eq 0 ]
  run grep -E '^CI_LINT_TARGETS .*lint-serving-config' "$PROJECT_ROOT/Makefile"
  [ "$status" -eq 0 ]
  # A gate that rewrites the artefact it checks cannot fail.
  run grep -E '^(lint|CI_LINT_TARGETS)[ :].*generate-serving-config' "$PROJECT_ROOT/Makefile"
  [ "$status" -ne 0 ]

  run_make_target ci-lint
  [ "$status" -eq 0 ]
  assert_output_contains '===== lint-serving-config ====='
}

@test "build-served-root clears the destination and builds from out/ with an explicit release identity" {
  mkdir -p "$MAKEFILE_SANDBOX/out" "$MAKEFILE_SANDBOX/.serving/site"
  : > "$MAKEFILE_SANDBOX/.serving/site/leftover.txt"
  : > "$MAKEFILE_SANDBOX/.serving/retention-manifest.json"
  reset_command_log

  run_make_target build-served-root SERVING_RELEASE=abc123 SERVING_RELEASE_DATE=2026-12-20T10:00:00Z
  [ "$status" -eq 0 ]
  # The CLI refuses a non-empty destination, so a previous build must be gone.
  [ ! -e "$MAKEFILE_SANDBOX/.serving/site/leftover.txt" ]
  # A stale manifest must not survive a build that fails before writing its own.
  [ ! -e "$MAKEFILE_SANDBOX/.serving/retention-manifest.json" ]
  assert_log_contains 'node scripts/ci/build-served-root.mjs out .serving/site --manifest .serving/retention-manifest.json --release abc123 --release-date 2026-12-20T10:00:00Z'
}

@test "build-served-root refuses an output that overlaps the export and deletes nothing" {
  mkdir -p "$MAKEFILE_SANDBOX/out/nested" "$MAKEFILE_SANDBOX/.serving"
  : > "$MAKEFILE_SANDBOX/out/index.html"
  : > "$MAKEFILE_SANDBOX/out/nested/a.js"
  : > "$MAKEFILE_SANDBOX/.serving/retention-manifest.json"
  # A second way to spell the sandbox: the overlap has to be found through the link.
  ln -s . "$MAKEFILE_SANDBOX/alias"

  local overlap
  for overlap in \
    SERVING_SITE=out SERVING_SITE=./out/ SERVING_SITE=.serving/../out SERVING_SITE=out/nested \
    SERVING_SITE=alias/out "SERVING_SITE=$MAKEFILE_SANDBOX" SERVING_SITE=. SERVING_SITE=out/.. \
    SERVING_SITE= SERVING_MANIFEST=out SERVING_MANIFEST=out/index.html; do
    reset_command_log
    run_make_target build-served-root SERVING_RELEASE=abc123 \
      SERVING_RELEASE_DATE=2026-12-20T10:00:00Z "$overlap"
    [ "$status" -ne 0 ]
    assert_output_contains 'clear-served-root:'
    [ -f "$MAKEFILE_SANDBOX/out/index.html" ]
    [ -f "$MAKEFILE_SANDBOX/out/nested/a.js" ]
    # The refusal comes before the first deletion, whichever output it is about.
    [ -f "$MAKEFILE_SANDBOX/.serving/retention-manifest.json" ]
    run grep -F 'build-served-root.mjs' "$COMMAND_LOG"
    [ "$status" -ne 0 ]
  done
}

@test "build-served-root still clears a separate destination, a sibling that shares the prefix included" {
  mkdir -p "$MAKEFILE_SANDBOX/out" "$MAKEFILE_SANDBOX/out-site"
  : > "$MAKEFILE_SANDBOX/out/index.html"
  : > "$MAKEFILE_SANDBOX/out-site/leftover.txt"
  reset_command_log

  run_make_target build-served-root SERVING_RELEASE=abc123 \
    SERVING_RELEASE_DATE=2026-12-20T10:00:00Z SERVING_SITE=out-site
  [ "$status" -eq 0 ]
  [ ! -e "$MAKEFILE_SANDBOX/out-site" ]
  [ -f "$MAKEFILE_SANDBOX/out/index.html" ]
  assert_log_contains 'node scripts/ci/build-served-root.mjs out out-site'
}

@test "build-served-root derives the release identity from HEAD when none is supplied" {
  mkdir -p "$MAKEFILE_SANDBOX/out"
  git -C "$MAKEFILE_SANDBOX" init -q
  GIT_AUTHOR_DATE='2026-12-20T10:00:00+02:00' GIT_COMMITTER_DATE='2026-12-20T10:00:00+02:00' \
    git -C "$MAKEFILE_SANDBOX" -c user.name=t -c user.email=t@example.test -c commit.gpgsign=false \
    commit -q --allow-empty -m release
  local head
  head="$(git -C "$MAKEFILE_SANDBOX" rev-parse HEAD)"
  reset_command_log

  run_make_target build-served-root
  [ "$status" -eq 0 ]
  # The commit date is rendered in UTC whatever the author's offset was.
  assert_log_contains "--release $head --release-date 2026-12-20T08:00:00Z"
}

@test "build-served-root refuses to run without an export or without a release identity" {
  reset_command_log
  run_make_target build-served-root SERVING_RELEASE=abc123 SERVING_RELEASE_DATE=2026-12-20T10:00:00Z
  [ "$status" -ne 0 ]
  assert_output_contains 'out/ is missing'
  run grep -F 'build-served-root.mjs' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  mkdir -p "$MAKEFILE_SANDBOX/out"
  run_make_target build-served-root SERVING_RELEASE= SERVING_RELEASE_DATE=
  [ "$status" -ne 0 ]
  assert_output_contains 'pass SERVING_RELEASE and SERVING_RELEASE_DATE'
  run grep -F 'build-served-root.mjs' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "start-serving brings the stack up and waits on /health of the server and on a real page of the edge" {
  mkdir -p "$MAKEFILE_SANDBOX/.serving/site"
  reset_command_log

  run_make_target start-serving
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f docker-compose.serving.yml up -d'
  assert_log_contains 'docker compose -f docker-compose.serving.yml up -d --force-recreate'
  # Every probe is bounded, so a listener that accepts and never answers cannot hang the wait.
  assert_log_contains 'curl -fsS --connect-timeout 5 --max-time 10 http://127.0.0.1:18080/health'
  assert_log_contains 'curl -fsS --connect-timeout 5 --max-time 10 http://127.0.0.1:18081/robots.txt'
  # The stack creates no network, so no network target may sit in front of it.
  run grep -E 'network' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "start-serving takes the edge from the digest-identical mirror only when ECR Public refuses it" {
  local override="$BATS_TEST_TMPDIR/mirror/serving.compose.json" digest
  mkdir -p "$MAKEFILE_SANDBOX/.serving/site"
  cp "$PROJECT_ROOT/docker-compose.serving.yml" "$MAKEFILE_SANDBOX/"
  digest="$(awk '/image:.*traefik/ {sub(/.*@/, "", $2); print $2; exit}' "$PROJECT_ROOT/docker-compose.serving.yml")"

  # ECR answers: the pin itself.
  run_make_target start-serving ECR_MIRROR=probe ECR_MIRROR_DIR="$BATS_TEST_TMPDIR/mirror"
  [ "$status" -eq 0 ]
  run jq -r '.services.edge.image' "$override"
  [[ "$output" == "public.ecr.aws/docker/library/traefik:"*"@$digest" ]]

  # ECR refuses: the same digest from the mirror, and compose reads that file.
  cat > "$STUB_BIN_DIR/docker" <<'STUB'
#!/usr/bin/env bash
printf 'docker %s\n' "$*" >> "${COMMAND_LOG:?}"
[[ "$*" != "pull public.ecr.aws/"* ]]
STUB
  chmod +x "$STUB_BIN_DIR/docker"
  reset_command_log
  run_make_target start-serving ECR_MIRROR=probe ECR_MIRROR_DIR="$BATS_TEST_TMPDIR/mirror"
  [ "$status" -eq 0 ]
  run jq -r '.services.edge.image' "$override"
  [ "$output" = "mirror.gcr.io/library/traefik@$digest" ]
  assert_log_contains "docker compose -f docker-compose.serving.yml -f $override up -d --force-recreate"

  # `always` does not ask ECR Public at all.
  reset_command_log
  run_make_target serving-edge-image ECR_MIRROR=always ECR_MIRROR_DIR="$BATS_TEST_TMPDIR/mirror"
  [ "$status" -eq 0 ]
  run grep -F 'pull public.ecr.aws' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  # Neither answers: the target fails and starts nothing.
  printf '#!/usr/bin/env bash\nprintf "docker %%s\\n" "$*" >> "${COMMAND_LOG:?}"\nexit 1\n' > "$STUB_BIN_DIR/docker"
  reset_command_log
  run_make_target start-serving ECR_MIRROR=probe ECR_MIRROR_DIR="$BATS_TEST_TMPDIR/mirror"
  [ "$status" -ne 0 ]
  run grep -F 'up -d' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "start-serving needs a built served root and dumps the logs when a layer never answers" {
  run_make_target start-serving
  [ "$status" -ne 0 ]
  assert_output_contains 'run '\''make build-served-root'\'' first'

  mkdir -p "$MAKEFILE_SANDBOX/.serving/site"
  cat > "$STUB_BIN_DIR/curl" <<'STUB'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "${COMMAND_LOG:?}"
exit 22
STUB
  reset_command_log

  run_make_target start-serving SERVING_WAIT_TRIES=2
  [ "$status" -ne 0 ]
  assert_output_contains 'http://127.0.0.1:18080/health did not answer after 2 tries'
  assert_log_contains 'docker compose -f docker-compose.serving.yml logs --no-color'
}

@test "start-serving hands the site and host-port overrides to compose and probes the same ports" {
  mkdir -p "$MAKEFILE_SANDBOX/custom/site"
  cat > "$STUB_BIN_DIR/docker" <<'STUB'
#!/usr/bin/env bash
printf 'docker %s SITE=%s DIRECT=%s EDGE=%s\n' "$*" "${SERVING_SITE_ABS:-}" "${SERVING_DIRECT_PORT:-}" "${SERVING_EDGE_PORT:-}" >> "${COMMAND_LOG:?}"
STUB
  chmod +x "$STUB_BIN_DIR/docker"
  reset_command_log

  run_make_target start-serving SERVING_SITE=custom/site SERVING_DIRECT_PORT=19080 SERVING_EDGE_PORT=19081
  [ "$status" -eq 0 ]
  # A bare relative path would be a named volume to compose, so it receives the absolute one.
  assert_log_contains "up -d --force-recreate SITE=$MAKEFILE_SANDBOX/custom/site DIRECT=19080 EDGE=19081"
  ! grep -q -- 'SITE=custom/site' "$COMMAND_LOG"
  assert_log_contains 'http://127.0.0.1:19080/health'
  assert_log_contains 'http://127.0.0.1:19081/robots.txt'

  # The defaults reach compose too, so the file's own `:-` fallbacks are never the only source.
  reset_command_log
  mkdir -p "$MAKEFILE_SANDBOX/.serving/site"
  run_make_target start-serving
  [ "$status" -eq 0 ]
  assert_log_contains "SITE=$MAKEFILE_SANDBOX/.serving/site DIRECT=18080 EDGE=18081"
}

@test "serving release and URL inputs do not leak through the Makefile export or the environment" {
  # The bare `export` of the Makefile would hand the release identity and the URLs to nested
  # makes (`make test-bats`), pinning the recipes that bats then tests.
  run env SERVING_RELEASE=leak SERVING_RELEASE_DATE=leak SERVING_DIRECT_URL=http://leak SERVING_EDGE_URL=http://leak \
    make -C "$MAKEFILE_SANDBOX" --eval 'show-env: ; @env' show-env
  [ "$status" -eq 0 ]
  run grep -E '^SERVING_(RELEASE|RELEASE_DATE|DIRECT_URL|EDGE_URL)=' <<<"$output"
  [ "$status" -ne 0 ]

  # The host ports and the absolute site path reach compose on its own command line, never
  # through the environment of a nested make, whether they come from the environment or from
  # the command line.
  run env SERVING_DIRECT_PORT=19000 SERVING_EDGE_PORT=19001 \
    make -C "$MAKEFILE_SANDBOX" --eval 'show-env: ; @env' show-env SERVING_SITE=custom/site
  [ "$status" -eq 0 ]
  run grep -E '^SERVING_(DIRECT_PORT|EDGE_PORT|SITE_ABS|SITE)=' <<<"$output"
  [ "$status" -ne 0 ]

  # The URLs are derived from the ports, whatever the environment says.
  run env SERVING_DIRECT_URL=http://leak SERVING_EDGE_URL=http://leak \
    make -C "$MAKEFILE_SANDBOX" test-serving -n SERVING_DIRECT_PORT=19080
  [ "$status" -eq 0 ]
  assert_output_contains 'SERVING_DIRECT_URL="http://127.0.0.1:19080"'
  assert_output_contains 'SERVING_EDGE_URL="http://127.0.0.1:18081"'
}

@test "stop-serving takes the serving compose project down" {
  reset_command_log
  run_make_target stop-serving
  [ "$status" -eq 0 ]
  assert_log_contains 'docker compose -f docker-compose.serving.yml down'
}

@test "test-serving runs the serving Playwright project against the published URLs" {
  reset_command_log
  run_make_target test-serving
  [ "$status" -eq 0 ]
  assert_log_contains 'playwright test ./src/test/serving --project=serving'

  # The environment reaches the runner (a dry run shows the whole command line), and an
  # override of the URLs, as the k3d run of S19.5 does, replaces both defaults.
  run_make_target test-serving -n SERVING_EDGE_URL=http://edge.example:9000
  [ "$status" -eq 0 ]
  assert_output_contains 'SERVING_DIRECT_URL="http://127.0.0.1:18080"'
  assert_output_contains 'SERVING_EDGE_URL="http://edge.example:9000"'
  assert_output_contains 'SERVING_SITE_ROOT=".serving/site"'
}
