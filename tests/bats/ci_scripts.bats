#!/usr/bin/env bats

load './test_helper.bash'

setup() {
  setup_ci_script_test_env
}

@test "run-parallel.sh runs the lint phase targets through make and groups output" {
  local script_path="$PROJECT_ROOT/scripts/ci/run-parallel.sh"

  run_ci_script "$script_path" ci-lint lint-next lint-tsc lint-md
  [ "$status" -eq 0 ]
  assert_log_contains 'make lint-next'
  assert_log_contains 'make lint-tsc'
  assert_log_contains 'make lint-md'
  assert_output_contains '===== lint-next ====='
  assert_output_contains '===== lint-md ====='
}

@test "run-parallel.sh runs the test phase targets through make and aggregates failures" {
  local script_path="$PROJECT_ROOT/scripts/ci/run-parallel.sh"

  run_ci_script "$script_path" ci-test ci-test-unit-client ci-test-unit-server ci-test-integration
  [ "$status" -eq 0 ]
  assert_log_contains 'make ci-test-unit-client'
  assert_log_contains 'make ci-test-integration'
  assert_output_contains '===== ci-test-unit-server ====='

  reset_command_log
  run env \
    -C "$SCRIPT_SANDBOX" \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    FAKE_MAKE_FAIL_TARGET=ci-test-unit-server \
    "$script_path" ci-test ci-test-unit-client ci-test-unit-server
  [ "$status" -ne 0 ]
  assert_output_contains 'ci-test: ci-test-unit-server failed'
}


run_host_stack() {
  run env \
    -C "$SCRIPT_SANDBOX" \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    BIN_DIR="$STUB_BIN_DIR" \
    PORT=3001 \
    WEBSITE_DOMAIN=localhost \
    SWAGGER_SERVER_URL=http://mockoon:8080 \
    RUNTIME_GRAPHQL_API_URL=http://localhost:4000/graphql \
    "$PROJECT_ROOT/scripts/ci/host-stack.sh" "$@"
}

# Copy every file the pin gate reads into an isolated tree so a mutation never
# touches the working copy. The workflows are deliberately absent: #447 moved the
# workflow Node pin to scripts/ci/check-workflow-pins.mjs, which has its own
# sandbox in tests/bats/check_workflow_pins.bats.
setup_pin_sandbox() {
  PIN_SANDBOX="$BATS_TEST_TMPDIR/pins"

  mkdir -p "$PIN_SANDBOX/scripts/ci"
  cp "$PROJECT_ROOT/.nvmrc" "$PROJECT_ROOT/.bun-version" "$PROJECT_ROOT/package.json" \
    "$PROJECT_ROOT/Makefile" "$PROJECT_ROOT/Dockerfile" "$PIN_SANDBOX/"
  cp "$PROJECT_ROOT"/*.Dockerfile "$PIN_SANDBOX/"
  cp "$PROJECT_ROOT/scripts/ci/check-version-pins.mjs" "$PIN_SANDBOX/scripts/ci/"
  # The committed devcontainer is part of the pin surface, so the baseline must be
  # the real file: a synthetic stand-in would let a regression in its build target,
  # remoteEnv, or embedded versions pass this suite.
  mkdir -p "$PIN_SANDBOX/.devcontainer"
  cp "$PROJECT_ROOT/.devcontainer/devcontainer.json" "$PIN_SANDBOX/.devcontainer/"
}

run_pin_gate() {
  run env -C "$PIN_SANDBOX" node scripts/ci/check-version-pins.mjs
}

@test "host-stack.sh start builds the static export and serves it without Docker" {
  create_curl_stub
  create_generic_stub next
  create_generic_stub next-export-optimize-images
  # A serve that stays up: `start` only reports success while the pid it recorded
  # is still running its own invocation, so a stub that exits immediately would
  # (correctly) fail the readiness wait.
  create_long_running_serve_stub

  # A node stub that records the API base URL: the swagger patch step must run
  # against the container's value, not whatever the shell already exports.
  cat > "$STUB_BIN_DIR/node" <<'STUB'
#!/usr/bin/env bash
printf 'node NEXT_PUBLIC_API_BASE_URL=%s %s\n' "${NEXT_PUBLIC_API_BASE_URL:-unset}" "$*" >> "${COMMAND_LOG:?}"
exit 0
STUB
  chmod +x "$STUB_BIN_DIR/node"

  run_host_stack start
  assert_success

  assert_log_contains 'scripts/generateLocalization.mjs'
  # `.env.production` no longer carries NEXT_PUBLIC_API_BASE_URL at all (S19.1); the
  # ambient value here comes from `.env`, which already points at mockoon -- this
  # pin exists defensively, to keep the host build from drifting off the exact
  # literal the container build bakes into servers[0].url, not to override a "real
  # production API" value, since there is none left to override (#571 item 11).
  assert_log_contains 'node NEXT_PUBLIC_API_BASE_URL=http://mockoon:8080 scripts/patchSwaggerServer.mjs'
  assert_log_contains 'next build --webpack'
  assert_log_contains 'next-export-optimize-images'
  # The container-start init step, run on the host build instead (issue #571 pass 19
  # item 3): rendered into a SEPARATE directory, never `out` itself, and THAT directory
  # -- not `out` -- is what gets served.
  assert_log_contains_eventually 'scripts/render-runtime-config.mjs out .host-stack/out-rendered'
  assert_log_contains_eventually 'serve -l 3001 .host-stack/out-rendered'

  # Same static site the prod container serves — and nothing else.
  run grep -F 'docker' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  run_host_stack stop
}

@test "host-stack.sh start renders runtime config from the environment into a separate directory and leaves out/ untouched" {
  create_curl_stub
  create_generic_stub next
  create_generic_stub next-export-optimize-images
  create_generic_stub node
  create_long_running_serve_stub

  # `out/` stands in for a real build's export. host-stack.sh itself must never read,
  # write or delete anything under it directly -- only the (here stubbed) real
  # render-runtime-config.mjs copies out of it, into RENDERED_OUTPUT_DIR.
  mkdir -p "$SCRIPT_SANDBOX/out"
  printf 'sentinel\n' > "$SCRIPT_SANDBOX/out/sentinel.html"

  run_host_stack start
  assert_success

  assert_log_contains_eventually 'scripts/render-runtime-config.mjs out .host-stack/out-rendered'
  assert_log_contains_eventually 'serve -l 3001 .host-stack/out-rendered'

  # Never `serve -l 3001 out`: a host build that skips the render step must not be
  # servable at all, let alone silently serve the unrendered placeholder
  # (http://runtime-config-not-rendered.invalid/graphql).
  run grep -F 'serve -l 3001 out' "$COMMAND_LOG"
  [ "$status" -ne 0 ]

  [ "$(cat "$SCRIPT_SANDBOX/out/sentinel.html")" = 'sentinel' ]

  run_host_stack stop
}

# Issue #571 pass 20 item 1: RUNTIME_GRAPHQL_API_URL's fallback used to be a plain
# shell assignment, never `export`ed, so it never reached `node
# scripts/render-runtime-config.mjs` below unless the CALLER happened to have already
# exported the name itself -- which `run_host_stack` above always does, hiding the bug.
# This case runs host-stack.sh with the variable entirely unset and lets the REAL
# render-runtime-config.mjs read the REAL process environment, so a regression back to
# a bare assignment fails this case with the renderer's own "must use https://" schema
# error instead of a stubbed, string-matched log line.
@test "host-stack.sh start exports the RUNTIME_GRAPHQL_API_URL fallback so the renderer child inherits it" {
  local real_node
  real_node="$(command -v node)"

  create_curl_stub
  create_generic_stub next
  create_generic_stub next-export-optimize-images
  create_long_running_serve_stub

  # Only the render step needs the real interpreter; generateLocalization.mjs and
  # patchSwaggerServer.mjs are no-ops here, same as every other case in this file. The
  # real script keeps its OWN repository path (its `../src/config/runtime/*` imports are
  # resolved relative to that file, where the real `node_modules/zod` is reachable, never
  # relative to the script-sandbox cwd the stub itself runs in) -- only the sourceDir and
  # targetDir arguments stay relative to the sandbox, exactly as host-stack.sh passed them.
  cat > "$STUB_BIN_DIR/node" <<STUB
#!/usr/bin/env bash
printf 'node %s\n' "\$*" >> "\${COMMAND_LOG:?}"
case "\$*" in
  *render-runtime-config.mjs*)
    shift
    exec '$real_node' '$PROJECT_ROOT/scripts/render-runtime-config.mjs' "\$@"
    ;;
  *) exit 0 ;;
esac
STUB
  chmod +x "$STUB_BIN_DIR/node"

  mkdir -p "$SCRIPT_SANDBOX/out"
  cat > "$SCRIPT_SANDBOX/out/index.html" <<'HTML'
<!doctype html><html><body><script type="application/json" id="runtime-config">{"graphqlApiUrl":"http://runtime-config-not-rendered.invalid/graphql","sentryDsn":"","sentryTracesSampleRate":"","analyticsId":"","tracePropagationTargets":[]}</script></body></html>
HTML

  # Deliberately NOT set: this is the direct-invocation path (outside `make`) the
  # fallback exists for, and the ambient shell running bats must not supply it either.
  # RUNTIME_ENVIRONMENT is pinned to a non-production value (never left to whatever the
  # ambient shell happens to export) because the fallback renders a loopback
  # (http://localhost:4000/graphql): an ambient RUNTIME_ENVIRONMENT=production would make
  # the real renderer's `assertNoProductionLoopback` reject it, failing this case for a
  # reason that has nothing to do with the fallback it exists to prove. The other four
  # RUNTIME_* fields are unset explicitly for the same reason: an ambient value for any of
  # them could fail -- or silently change -- the real schema validation this case also
  # exercises for real.
  run env \
    -C "$SCRIPT_SANDBOX" \
    -u RUNTIME_GRAPHQL_API_URL \
    -u RUNTIME_SENTRY_DSN \
    -u RUNTIME_SENTRY_TRACES_SAMPLE_RATE \
    -u RUNTIME_ANALYTICS_ID \
    -u RUNTIME_TRACE_PROPAGATION_TARGETS \
    -u RUNTIME_FLAGS_URL \
    RUNTIME_ENVIRONMENT=test \
    PATH="$STUB_BIN_DIR:$PATH" \
    COMMAND_LOG="$COMMAND_LOG" \
    BIN_DIR="$STUB_BIN_DIR" \
    PORT=3001 \
    WEBSITE_DOMAIN=localhost \
    SWAGGER_SERVER_URL=http://mockoon:8080 \
    "$PROJECT_ROOT/scripts/ci/host-stack.sh" start
  assert_success

  run cat "$SCRIPT_SANDBOX/.host-stack/out-rendered/index.html"
  assert_output_contains '"graphqlApiUrl":"http://localhost:4000/graphql"'

  run env -C "$SCRIPT_SANDBOX" PATH="$STUB_BIN_DIR:$PATH" COMMAND_LOG="$COMMAND_LOG" \
    BIN_DIR="$STUB_BIN_DIR" "$PROJECT_ROOT/scripts/ci/host-stack.sh" stop
}

# A curl stub that refuses the first probe and answers every one after it. The
# refusal forces `start` through a full wait iteration, so the immediately
# exiting `serve` below is reliably dead by the time the second probe answers —
# without it the test would race the stub's own exit.
create_late_answering_curl_stub() {
  cat > "$STUB_BIN_DIR/curl" <<'STUB'
#!/usr/bin/env bash
printf 'curl %s\n' "$*" >> "${COMMAND_LOG:?}"

attempts="${COMMAND_LOG:?}.curl-attempts"
count=$(( $(cat "$attempts" 2>/dev/null || printf '0') + 1 ))
printf '%s\n' "$count" > "$attempts"

[ "$count" -gt 1 ]
STUB

  chmod +x "$STUB_BIN_DIR/curl"
}

# The port is the Docker prod stack's own 3001, so "something answers it" is not
# evidence that OUR server came up. When a foreign listener already holds it,
# `serve` dies on EADDRINUSE while the probe stays green — and `start` used to
# print "✅ Host prod stack is serving …" and hand the browser suites whatever
# `out/` that other process was publishing.
@test "host-stack.sh start fails when the port is answered by a foreign process" {
  create_late_answering_curl_stub
  create_generic_stub next
  create_generic_stub next-export-optimize-images
  create_generic_stub node
  # Stands in for a `serve` that exits at once, the way it does on EADDRINUSE.
  create_generic_stub serve

  run_host_stack start
  [ "$status" -ne 0 ]
  assert_output_contains 'no longer running'
}

# A `ps` double for the readiness wait. For the serve pid `start` recorded it
# answers from HOST_STACK_PS_SCRIPT, one line per call with the last line
# repeating; the token @parent stands for the argument vector of that pid's
# parent — this script — which is exactly what the child shows between the fork
# of `nohup ... &` and its exec, and @real delegates to the real `ps`. Every
# other pid always gets the real `ps`, so the script's view of itself is genuine.
create_scripted_serve_ps_stub() {
  local real_ps
  real_ps="$(command -v ps)"
  export HOST_STACK_PS_SCRIPT="$BATS_TEST_TMPDIR/serve-ps-script"

  cat > "$STUB_BIN_DIR/ps" <<STUB
#!/usr/bin/env bash
pid=''
prev=''
for arg in "\$@"; do
  [ "\$prev" = '-p' ] && pid="\$arg"
  prev="\$arg"
done

serve_pid="\$(cat '$SCRIPT_SANDBOX/.host-stack/serve.pid' 2>/dev/null || true)"
if [ -z "\$pid" ] || [ "\$pid" != "\$serve_pid" ]; then
  exec '$real_ps' "\$@"
fi

calls='$BATS_TEST_TMPDIR/serve-ps-calls'
count=\$(( \$(cat "\$calls" 2>/dev/null || printf '0') + 1 ))
printf '%s\n' "\$count" > "\$calls"

total=\$(grep -c '' '$HOST_STACK_PS_SCRIPT')
[ "\$count" -le "\$total" ] || count="\$total"
answer="\$(sed -n "\${count}p" '$HOST_STACK_PS_SCRIPT')"

case "\$answer" in
  @parent)
    parent="\$('$real_ps' -o ppid= -p "\$pid" | tr -d ' ')"
    exec '$real_ps' -ww -o args= -p "\$parent"
    ;;
  @real) exec '$real_ps' "\$@" ;;
  *) printf '%s\n' "\$answer" ;;
esac
STUB
  chmod +x "$STUB_BIN_DIR/ps"
}

# Issue #492: the identity check runs straight after `nohup serve &`, and a `ps`
# that samples the child before it execs sees host-stack.sh's own argv. That is
# the flake the start case above hit on loaded runners; here it is forced on the
# first check, so the case fails deterministically on the unfixed script.
@test "host-stack.sh start keeps waiting while the serve pid is still the pre-exec fork" {
  create_curl_stub
  create_generic_stub next
  create_generic_stub next-export-optimize-images
  create_generic_stub node
  create_long_running_serve_stub
  create_scripted_serve_ps_stub
  printf '%s\n' '@parent' '@real' > "$HOST_STACK_PS_SCRIPT"

  run_host_stack start
  assert_success
  assert_output_contains 'Host prod stack is serving'
  # Proves the fork window was actually sampled and then polled past.
  [ "$(cat "$BATS_TEST_TMPDIR/serve-ps-calls")" -ge 2 ]

  run_host_stack stop
  assert_success
}

# The pre-exec allowance must not reopen the hole the foreign-process case
# guards: any pid that is not our serve and not this script's own fork fails on
# the first check, before a single probe of the port. The curl stub answers, so
# only the identity check can fail these runs.
@test "host-stack.sh start fails fast on a vanished, zombie or foreign serve pid" {
  create_curl_stub
  create_generic_stub next
  create_generic_stub next-export-optimize-images
  create_generic_stub node
  create_long_running_serve_stub
  create_scripted_serve_ps_stub

  local answer
  for answer in '' '[serve] <defunct>' 'python3 -m http.server 3001'; do
    printf '%s\n' "$answer" > "$HOST_STACK_PS_SCRIPT"
    rm -f "$BATS_TEST_TMPDIR/serve-ps-calls"
    reset_command_log

    run_host_stack start
    kill "$(cat "$SCRIPT_SANDBOX/.host-stack/serve.pid")" 2>/dev/null || true

    if [ "$status" -eq 0 ]; then
      echo "start accepted a serve pid shown as '$answer'" >&2
      return 1
    fi
    assert_output_contains 'no longer running'
    if [ "$(cat "$BATS_TEST_TMPDIR/serve-ps-calls")" != 1 ]; then
      echo "start sampled a serve pid shown as '$answer' more than once before failing" >&2
      return 1
    fi
    if grep -F 'curl ' "$COMMAND_LOG" >/dev/null; then
      echo "start probed the port for a serve pid shown as '$answer'" >&2
      return 1
    fi
  done
}

@test "host-stack.sh stop is idempotent and an unknown subcommand fails with usage" {
  create_curl_stub

  run_host_stack stop
  [ "$status" -eq 0 ]

  run_host_stack stop
  [ "$status" -eq 0 ]

  run_host_stack browse-the-web
  [ "$status" -ne 0 ]
  assert_output_contains 'Usage:'
}

host_stack_pid_gone() {
  local pid="$1"

  # `kill` is asynchronous, so the process may outlive the command by a beat.
  local _
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    kill -0 "$pid" 2>/dev/null || return 0
    sleep 0.2
  done

  return 1
}

@test "host-stack.sh stop terminates the serve that start launched" {
  create_curl_stub
  create_generic_stub next
  create_generic_stub next-export-optimize-images
  create_generic_stub node
  create_long_running_serve_stub

  run_host_stack start
  [ "$status" -eq 0 ]

  local state_dir="$SCRIPT_SANDBOX/.host-stack"
  local pid
  pid="$(cat "$state_dir/serve.pid")"
  [ -n "$pid" ]
  kill -0 "$pid"

  run_host_stack stop
  [ "$status" -eq 0 ]
  # The identity check recognised its own server, so nothing was skipped.
  [[ "${output-}" != *"not the serve this stack started"* ]]

  if ! host_stack_pid_gone "$pid"; then
    kill "$pid" 2>/dev/null || true
    echo "expected stop to terminate the serve it started (pid $pid)" >&2
    return 1
  fi

  [ ! -e "$state_dir/serve.pid" ]
  [ ! -e "$state_dir/serve.cmd" ]
}

# The identity has to come from `ps`, which exists on macOS and the BSDs, and not
# from /proc/<pid>/cmdline, which does not: on a non-Linux host that read
# returned nothing, every check answered "not ours", and `stop` silently leaked
# the server it was asked to stop. Both implementations work on Linux, so a `ps`
# stub is the only way to tell them apart here — a `sleep` whose argument vector
# /proc would never report as the recorded serve.
@test "host-stack.sh stop takes the process identity from ps, not from /proc" {
  create_curl_stub

  local state_dir="$SCRIPT_SANDBOX/.host-stack"
  mkdir -p "$state_dir"

  sleep 20 3>&- >/dev/null 2>&1 &
  local pid=$!

  local expected="$STUB_BIN_DIR/serve -l 3001 out"
  printf '%s\n' "$pid" > "$state_dir/serve.pid"
  printf '%s\n' "$expected" > "$state_dir/serve.cmd"

  # The `node ` prefix is what a `#!/usr/bin/env node` shebang really puts in the
  # argument vector, so this covers the interpreter form too.
  cat > "$STUB_BIN_DIR/ps" <<STUB
#!/usr/bin/env bash
printf 'node %s\n' '$expected'
STUB
  chmod +x "$STUB_BIN_DIR/ps"

  run_host_stack stop
  [ "$status" -eq 0 ]
  [[ "${output-}" != *"not the serve this stack started"* ]]

  if ! host_stack_pid_gone "$pid"; then
    kill "$pid" 2>/dev/null || true
    echo 'stop ignored ps and fell back to a Linux-only /proc read' >&2
    return 1
  fi

  [ ! -e "$state_dir/serve.pid" ]
  [ ! -e "$state_dir/serve.cmd" ]
}

# `start` calls `stop` on every run, so a pidfile left by a reboot or a `kill -9`
# is routinely handed a pid the kernel has since recycled onto somebody else's
# process. Signalling it would kill a bystander; the only safe answer is to
# signal nothing and drop the file.
@test "host-stack.sh stop refuses to signal a recycled pid and drops the stale pidfile" {
  create_curl_stub

  local state_dir="$SCRIPT_SANDBOX/.host-stack"
  mkdir -p "$state_dir"

  # A live process that is emphatically not this stack's server. fd 3 is closed
  # so the background job never holds Bats' output stream open.
  sleep 20 3>&- >/dev/null 2>&1 &
  local bystander=$!

  printf '%s\n' "$bystander" > "$state_dir/serve.pid"
  printf '%s\n' "$STUB_BIN_DIR/serve -l 3001 out" > "$state_dir/serve.cmd"

  run_host_stack stop
  [ "$status" -eq 0 ]
  assert_output_contains 'not the serve this stack started'

  # Untouched: the whole point of failing safe.
  if ! kill -0 "$bystander" 2>/dev/null; then
    echo "stop killed pid $bystander, whose command never matched the recorded serve" >&2
    return 1
  fi
  kill "$bystander" 2>/dev/null || true

  [ ! -e "$state_dir/serve.pid" ]
  [ ! -e "$state_dir/serve.cmd" ]
}

# The near-miss the substring match used to wave through: a `server` binary on
# the same port shares every character the old `*serve*<port>*` pattern looked at.
@test "host-stack.sh stop refuses a near-miss command and a pidfile with no recorded command" {
  create_curl_stub

  local state_dir="$SCRIPT_SANDBOX/.host-stack"
  mkdir -p "$state_dir"

  cat > "$STUB_BIN_DIR/server" <<'STUB'
#!/usr/bin/env bash
sleep 20
STUB
  chmod +x "$STUB_BIN_DIR/server"

  "$STUB_BIN_DIR/server" -l 3001 out 3>&- >/dev/null 2>&1 &
  local near_miss=$!

  printf '%s\n' "$near_miss" > "$state_dir/serve.pid"
  printf '%s\n' "$STUB_BIN_DIR/serve -l 3001 out" > "$state_dir/serve.cmd"

  run_host_stack stop
  [ "$status" -eq 0 ]
  assert_output_contains 'not the serve this stack started'

  if ! kill -0 "$near_miss" 2>/dev/null; then
    echo "stop killed the 'server' process that merely resembles 'serve'" >&2
    return 1
  fi

  # An unprovable identity is not an identity: a pidfile with no companion
  # command file authorises nothing either.
  printf '%s\n' "$near_miss" > "$state_dir/serve.pid"
  rm -f "$state_dir/serve.cmd"

  run_host_stack stop
  [ "$status" -eq 0 ]
  assert_output_contains '<no recorded start command>'

  if ! kill -0 "$near_miss" 2>/dev/null; then
    echo "stop killed a pid it had no recorded start command for" >&2
    return 1
  fi
  kill "$near_miss" 2>/dev/null || true

  [ ! -e "$state_dir/serve.pid" ]
}

@test "check-version-pins.mjs passes on the committed tree and fails on any single pin drift" {
  setup_pin_sandbox

  run_pin_gate
  [ "$status" -eq 0 ]

  local label file mutation

  while IFS='|' read -r label file mutation; do
    [ -n "$label" ] || continue

    (cd "$PIN_SANDBOX" && eval "$mutation")

    run_pin_gate
    if [ "$status" -eq 0 ]; then
      echo "expected the pin gate to fail after drifting: $label" >&2
      echo "--- gate output ---" >&2
      printf '%s\n' "${output-}" >&2
      return 1
    fi

    cp "$PROJECT_ROOT/$file" "$PIN_SANDBOX/$file"
    run_pin_gate
    [ "$status" -eq 0 ]
  done <<'EOF'
node version|.nvmrc|printf '99.0.0\n' > .nvmrc
node image|Apollo.Dockerfile|sed -i 's#node:[0-9.]*-alpine#node:99.0.0-alpine#' Apollo.Dockerfile
alpine tag|Mockoon.Dockerfile|sed -i 's#-alpine[0-9.]*#-alpine9.99#' Mockoon.Dockerfile
bun version|.bun-version|printf '99.0.0\n' > .bun-version
bun install in a Dockerfile|MemoryLeak.Dockerfile|sed -i 's#bun@[0-9.]*#bun@99.0.0#' MemoryLeak.Dockerfile
bun install in the DIND recipe|Makefile|sed -i 's#npm install -g bun@[0-9.]*#npm install -g bun@99.0.0#' Makefile
playwright image|Playwright.Dockerfile|sed -i 's#playwright:v[0-9.]*-jammy#playwright:v99.0.0-jammy#' Playwright.Dockerfile
packageManager version|package.json|sed -i 's#"bun@[0-9.]*"#"bun@99.0.0"#' package.json
engines.node range|package.json|sed -i 's#"node": "\^[0-9.]*"#"node": "^99"#' package.json
engines.bun floor|package.json|sed -i 's#">=[0-9.]*"#">=99.0.0"#' package.json
playwright devDependency|package.json|sed -i 's#"@playwright/test": "[0-9.]*"#"@playwright/test": "99.0.0"#' package.json
playwright runtime devDependency|package.json|sed -i 's#"playwright": "[0-9.]*"#"playwright": "99.0.0"#' package.json
unpinned global bun install|Dockerfile|sed -i 's#npm install -g bun@[0-9.]*#npm install -g bun#' Dockerfile
devcontainer build target|.devcontainer/devcontainer.json|sed -i 's#"target": "base"#"target": "production"#' .devcontainer/devcontainer.json
devcontainer source Dockerfile|.devcontainer/devcontainer.json|sed -i 's#"dockerfile": "../Dockerfile"#"dockerfile": "../Playwright.Dockerfile"#' .devcontainer/devcontainer.json
devcontainer host-mode flag|.devcontainer/devcontainer.json|sed -i 's#"EXEC_MODE": "host"#"EXEC_MODE": "container"#' .devcontainer/devcontainer.json
devcontainer embeds a version|.devcontainer/devcontainer.json|sed -i 's#"name": "VilnaCRM website"#"name": "VilnaCRM website 1.2.3"#' .devcontainer/devcontainer.json
node image behind a platform flag|Dockerfile|sed -i 's#^FROM .* AS production#FROM --platform=linux/amd64 node:99.0.0-alpine3.23 AS production#' Dockerfile
node image on a lowercase from|Apollo.Dockerfile|sed -i 's#^FROM #from #; s#node:[0-9.]*-alpine#node:99.0.0-alpine#' Apollo.Dockerfile
playwright image behind a platform flag|Playwright.Dockerfile|sed -i 's#^FROM #FROM --platform=linux/amd64 #; s#playwright:v[0-9.]*-jammy#playwright:v99.0.0-jammy#' Playwright.Dockerfile
EOF
}

# `FROM --platform=$BUILDPLATFORM …` and a lowercase `from` are both legal
# Dockerfile syntax, and a commented-out FROM is not a pin at all. A matcher that
# reads any of the three wrongly is fail-open on a multi-stage file: the drifted
# stage stops being seen while a sibling keeps the "declares no base image" check
# quiet — or, in the other direction, it invents a drift from a comment.
@test "check-version-pins.mjs reads FROM instructions, not flags, case, or comments" {
  setup_pin_sandbox

  run_pin_gate
  [ "$status" -eq 0 ]

  # Legal spellings of the very images the gate already accepts.
  (cd "$PIN_SANDBOX" && sed -i 's#^FROM #FROM --platform=linux/amd64 #' Playwright.Dockerfile)
  (cd "$PIN_SANDBOX" && sed -i 's#^FROM #from #' Mockoon.Dockerfile)
  run_pin_gate
  if [ "$status" -ne 0 ]; then
    echo 'the pin gate stopped recognising a flagged or lowercase FROM' >&2
    printf '%s\n' "${output-}" >&2
    return 1
  fi

  # A FROM inside a comment names no image the build ever pulls.
  (cd "$PIN_SANDBOX" && sed -i '1i # FROM node:99.0.0-alpine3.23' MemoryLeak.Dockerfile)
  run_pin_gate
  if [ "$status" -ne 0 ]; then
    echo 'the pin gate read a commented-out FROM as a pin' >&2
    printf '%s\n' "${output-}" >&2
    return 1
  fi

  # An unrelated image whose name merely ends in "node" is not a Node base image.
  (cd "$PIN_SANDBOX" && sed -i '1i FROM mynode:99.0.0-alpine3.23 AS unrelated' Apollo.Dockerfile)
  run_pin_gate
  if [ "$status" -ne 0 ]; then
    echo 'the pin gate read "mynode:" as the node image' >&2
    printf '%s\n' "${output-}" >&2
    return 1
  fi
}

@test "check-version-pins.mjs requires the committed devcontainer and rejects a fifth pin" {
  setup_pin_sandbox

  # The baseline is the real .devcontainer/devcontainer.json, not a stand-in, so a
  # regression in the committed file fails here.
  run_pin_gate
  [ "$status" -eq 0 ]

  # Absence is a failure, not a skip: an optional check stops holding the moment
  # someone deletes or renames the file it guards.
  rm "$PIN_SANDBOX/.devcontainer/devcontainer.json"
  run_pin_gate
  [ "$status" -ne 0 ]
  [[ "${output-}" == *"is missing"* ]]

  cp "$PROJECT_ROOT/.devcontainer/devcontainer.json" "$PIN_SANDBOX/.devcontainer/"
  run_pin_gate
  [ "$status" -eq 0 ]

  # A version that is not the current one must still be rejected: matching only
  # today's values would wave through a devcontainer pinned to a different Node.
  sed -i 's#"remoteEnv": {#"remoteEnv": { "BUN_VERSION": "9.9.9",#' \
    "$PIN_SANDBOX/.devcontainer/devcontainer.json"
  run_pin_gate
  [ "$status" -ne 0 ]
}

@test "check-version-pins.mjs refuses a non-alpine node base beside an alpine one" {
  setup_pin_sandbox

  run_pin_gate
  [ "$status" -eq 0 ]

  printf '\nFROM node:99.0.0 AS drifted\nRUN true\n' >> "$PIN_SANDBOX/Apollo.Dockerfile"

  run_pin_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'on a non-alpine base'
  assert_output_contains 'pins node:99.0.0'
}

@test "check-version-pins.mjs requires engines.node to be the caret over the exact pin" {
  setup_pin_sandbox

  run_pin_gate
  [ "$status" -eq 0 ]

  # `^24` admits 24.18.0, but it also admits 24.0.0 — so a host disagreeing with
  # every other pin site still satisfies `engines`, and the drift is invisible to
  # `bun install`.
  node -e '
    const fs = require("node:fs");
    const path = process.argv[1];
    const pkg = JSON.parse(fs.readFileSync(path, "utf8"));
    pkg.engines.node = "^24";
    fs.writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`);
  ' "$PIN_SANDBOX/package.json"

  run_pin_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'the caret over the exact .nvmrc version'
}

# --- lint-headers.mjs (issue #377) --------------------------------------------
# The security-header gate is only useful if it actually goes red. These tests copy
# the gate, the policy and the generated server and edge configuration into a sandbox
# and weaken each of them in turn.

setup_headers_sandbox() {
  HEADERS_SANDBOX="$BATS_TEST_TMPDIR/headers-sandbox"
  local module
  mkdir -p "$HEADERS_SANDBOX/scripts/ci" "$HEADERS_SANDBOX/config/serving"
  for module in lint-headers live-headers serving-toml serving-config generate-serving-config; do
    cp "$PROJECT_ROOT/scripts/ci/$module.mjs" "$HEADERS_SANDBOX/scripts/ci/"
  done
  cp "$PROJECT_ROOT/config/security-headers.json" "$PROJECT_ROOT/config/serving-policy.json" \
    "$HEADERS_SANDBOX/config/"
  cp "$PROJECT_ROOT"/config/serving/* "$HEADERS_SANDBOX/config/serving/"
  # js-yaml, which the gate reads the edge file with.
  ln -sfn "$PROJECT_ROOT/node_modules" "$HEADERS_SANDBOX/node_modules"
}

run_headers_gate() {
  run env -C "$HEADERS_SANDBOX" node "$HEADERS_SANDBOX/scripts/ci/lint-headers.mjs"
}

@test "lint-headers passes against the committed policy and serving configuration" {
  setup_headers_sandbox

  run_headers_gate
  [ "$status" -eq 0 ]
  local scope
  for scope in 'server (page)' 'server (hashed asset)' 'server (uncached file)' 'server (404 page)' \
    'server (404 of a hashed asset)' 'edge middleware' 'edge router site' 'edge router deny-methods'; do
    assert_output_contains "✓ $scope "
  done
  assert_output_contains 'the policy, the server rules and the edge routers'
}

@test "lint-headers fails when a header is dropped from the policy" {
  setup_headers_sandbox
  node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const policy = JSON.parse(fs.readFileSync(file, "utf8"));
    delete policy.headers["x-frame-options"];
    fs.writeFileSync(file, JSON.stringify(policy, null, 2));
  ' "$HEADERS_SANDBOX/config/security-headers.json"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'x-frame-options'
}

@test "lint-headers fails when the policy is weakened below the baseline" {
  setup_headers_sandbox
  node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const policy = JSON.parse(fs.readFileSync(file, "utf8"));
    policy.headers["strict-transport-security"] = "max-age=60";
    fs.writeFileSync(file, JSON.stringify(policy, null, 2));
  ' "$HEADERS_SANDBOX/config/security-headers.json"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'strict-transport-security'
}

@test "lint-headers rejects the weaker same-origin framing values" {
  setup_headers_sandbox
  node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const policy = JSON.parse(fs.readFileSync(file, "utf8"));
    policy.headers["content-security-policy"] = "frame-ancestors \u0027self\u0027";
    fs.writeFileSync(file, JSON.stringify(policy, null, 2));
  ' "$HEADERS_SANDBOX/config/security-headers.json"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'content-security-policy'

  setup_headers_sandbox
  node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const policy = JSON.parse(fs.readFileSync(file, "utf8"));
    policy.headers["x-frame-options"] = "SAMEORIGIN";
    fs.writeFileSync(file, JSON.stringify(policy, null, 2));
  ' "$HEADERS_SANDBOX/config/security-headers.json"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'x-frame-options'
}

@test "lint-headers rejects a permissions-policy that re-permits a denied feature" {
  # `camera=(self)` and `camera=*` are allow-lists, not denials, and `xcamera=()` is a
  # lookalike that must not satisfy the `camera` requirement. Each has to go red.
  local value
  for value in "camera=(self), geolocation=(), microphone=(), payment=(), usb=(), display-capture=()" \
    "camera=*, geolocation=(), microphone=(), payment=(), usb=(), display-capture=()" \
    "xcamera=(), geolocation=(), microphone=(), payment=(), usb=(), display-capture=()"; do
    setup_headers_sandbox
    node -e '
      const fs = require("node:fs");
      const file = process.argv[1];
      const policy = JSON.parse(fs.readFileSync(file, "utf8"));
      policy.headers["permissions-policy"] = process.argv[2];
      fs.writeFileSync(file, JSON.stringify(policy, null, 2));
    ' "$HEADERS_SANDBOX/config/security-headers.json" "$value"

    run_headers_gate
    [ "$status" -ne 0 ]
    assert_output_contains 'permissions-policy'
  done
}

@test "lint-headers rejects a permissions-policy a browser would discard or resolve as granted" {
  # Browsers read this header as an RFC 8941 dictionary. Whitespace around a member's `=`
  # is a parse error, and a header that fails to parse is dropped ENTIRELY — every feature
  # reverts to its default allow-list — so `camera =()` and `camera= ()` must go red even
  # though they read as a denial. Duplicate keys resolve last-wins, so `camera=(), camera=*`
  # actually grants camera to every origin.
  local value
  for value in "camera =(), geolocation=(), microphone=(), payment=(), usb=(), display-capture=()" \
    "camera= (), geolocation=(), microphone=(), payment=(), usb=(), display-capture=()" \
    "camera=(), camera=*, geolocation=(), microphone=(), payment=(), usb=(), display-capture=()"; do
    setup_headers_sandbox
    node -e '
      const fs = require("node:fs");
      const file = process.argv[1];
      const policy = JSON.parse(fs.readFileSync(file, "utf8"));
      policy.headers["permissions-policy"] = process.argv[2];
      fs.writeFileSync(file, JSON.stringify(policy, null, 2));
    ' "$HEADERS_SANDBOX/config/security-headers.json" "$value"

    run_headers_gate
    [ "$status" -ne 0 ]
    assert_output_contains 'permissions-policy'
  done
}

@test "lint-headers rejects a permissions-policy with an unbalanced inner list" {
  # Every required denial is present and well formed, so each feature reads as denied — but
  # the value as a whole does not parse: the first case leaves an inner list open, the second
  # closes one that was never opened. A browser discards such a header ENTIRELY, so every
  # feature reverts to its default allow-list and the policy denies nothing. The assertion is
  # on the parse diagnostic, not merely on the header name, because a changed policy value
  # also trips the emitted-header comparison — only the diagnostic proves the PARSE caught it.
  local case
  for case in ", x=(|leaves an inner list unclosed" ", x=())|closes an inner list that was never opened"; do
    setup_headers_sandbox
    node -e '
      const fs = require("node:fs");
      const file = process.argv[1];
      const policy = JSON.parse(fs.readFileSync(file, "utf8"));
      policy.headers["permissions-policy"] += process.argv[2];
      fs.writeFileSync(file, JSON.stringify(policy, null, 2));
    ' "$HEADERS_SANDBOX/config/security-headers.json" "${case%%|*}"

    run_headers_gate
    [ "$status" -ne 0 ]
    assert_output_contains 'permissions-policy'
    assert_output_contains "${case#*|}"
  done
}

@test "lint-headers accepts the committed permissions-policy value verbatim" {
  # The counterpart to the cases above: the shipped policy is a well-formed dictionary that
  # denies every required feature, so the stricter parse must still pass it.
  setup_headers_sandbox
  node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const policy = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!/(^|, )camera=\(\)(,|$)/.test(policy.headers["permissions-policy"])) {
      throw new Error("committed permissions-policy no longer denies camera");
    }
    fs.writeFileSync(file, JSON.stringify(policy, null, 2));
  ' "$HEADERS_SANDBOX/config/security-headers.json"

  run_headers_gate
  [ "$status" -eq 0 ]
  assert_output_contains 'permissions-policy'
}

@test "lint-headers fails when permissions-policy is dropped from the policy" {
  setup_headers_sandbox
  node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const policy = JSON.parse(fs.readFileSync(file, "utf8"));
    delete policy.headers["permissions-policy"];
    fs.writeFileSync(file, JSON.stringify(policy, null, 2));
  ' "$HEADERS_SANDBOX/config/security-headers.json"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'permissions-policy'
}

@test "lint-headers fails when HSTS drops includeSubDomains or preload" {
  setup_headers_sandbox
  node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const policy = JSON.parse(fs.readFileSync(file, "utf8"));
    policy.headers["strict-transport-security"] = "max-age=63072000";
    fs.writeFileSync(file, JSON.stringify(policy, null, 2));
  ' "$HEADERS_SANDBOX/config/security-headers.json"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'strict-transport-security'
}

@test "lint-headers rejects HSTS directives that only look right as substrings" {
  setup_headers_sandbox
  node -e '
    const fs = require("node:fs");
    const file = process.argv[1];
    const policy = JSON.parse(fs.readFileSync(file, "utf8"));
    policy.headers["strict-transport-security"] =
      "max-age=63072000; xincludeSubDomains; notpreload";
    fs.writeFileSync(file, JSON.stringify(policy, null, 2));
  ' "$HEADERS_SANDBOX/config/security-headers.json"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'strict-transport-security'
}

@test "lint-headers fails when an appliedBy path no longer exists" {
  setup_headers_sandbox
  rm "$HEADERS_SANDBOX/scripts/ci/generate-serving-config.mjs"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'file not found'
}

@test "lint-headers fails when the server configuration loses a header" {
  setup_headers_sandbox
  sed -i '/^X-Frame-Options = /d' "$HEADERS_SANDBOX/config/serving/static-web-server.toml"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains '✗ server (page) '
  assert_output_contains '✗ server (404 page) '
  assert_output_contains 'expected "DENY", got undefined'
  # The edge still carries it, and the report says so.
  assert_output_contains '✓ edge middleware '
}

@test "lint-headers fails when the edge middleware loses a header" {
  setup_headers_sandbox
  sed -i '/x-content-type-options:/d' "$HEADERS_SANDBOX/config/serving/edge-dynamic.yml"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains '✗ edge middleware '
  assert_output_contains '✓ server (page) '
}

@test "lint-headers fails when one edge router does not use the middleware" {
  # The router of refused methods: its answers would carry no header at all.
  setup_headers_sandbox
  sed -i 's/\["security-headers", "deny-all"\]/["deny-all"]/' \
    "$HEADERS_SANDBOX/config/serving/edge-dynamic.yml"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains '✗ edge router deny-methods '
  assert_output_contains '✓ edge router site '
}

@test "lint-headers fails when a rule for one path overrides a policy header" {
  # A path that no sampled surface names, so only the rule check can see it.
  setup_headers_sandbox
  printf '\n[[advanced.headers]]\nsource = "/swagger.html"\n[advanced.headers.headers]\nX-Frame-Options = "SAMEORIGIN"\n' \
    >> "$HEADERS_SANDBOX/config/serving/static-web-server.toml"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'server rule /swagger.html'
  assert_output_contains 'only the ** rule may set it'
}

@test "lint-headers refuses a server configuration that it cannot read" {
  setup_headers_sandbox
  printf '[advanced.unknown]\n' >> "$HEADERS_SANDBOX/config/serving/static-web-server.toml"

  run_headers_gate
  [ "$status" -ne 0 ]
  assert_output_contains 'unexpected table'
}

# --- lint-headers.mjs --live (S19.4) -------------------------------------------
# Two real HTTP servers stand in for the static server and the edge. Each case spoils one answer
# of one of them.

teardown() {
  if [ -n "${SERVING_ORIGIN_PID:-}" ]; then
    kill "$SERVING_ORIGIN_PID" 2>/dev/null || true
    wait "$SERVING_ORIGIN_PID" 2>/dev/null || true
  fi
}

# Starts the fixture, with the fault in $1 when there is one, and sets DIRECT_URL and EDGE_URL.
start_serving_origin() {
  local log="$BATS_TEST_TMPDIR/serving-origin.log" fault=()
  if [ -n "${1:-}" ]; then
    printf '%s' "$1" > "$BATS_TEST_TMPDIR/fault.json"
    fault=("$BATS_TEST_TMPDIR/fault.json")
  fi
  : > "$log"
  node "$PROJECT_ROOT/tests/bats/fixtures/serving-origin.mjs" "${fault[@]}" > "$log" 2>&1 3>&- &
  SERVING_ORIGIN_PID=$!
  for _ in $(seq 1 100); do
    [ "$(grep -c '=http' "$log")" -eq 2 ] && break
    sleep 0.1
  done
  DIRECT_URL="$(sed -n 's/^direct=//p' "$log")"
  EDGE_URL="$(sed -n 's/^edge=//p' "$log")"
  [ -n "$DIRECT_URL" ] && [ -n "$EDGE_URL" ]
}

run_live_headers() {
  run node "$PROJECT_ROOT/scripts/ci/lint-headers.mjs" --live "$@"
}

# Runs the live check against a stack with the fault $1 and expects the failing row $2.
assert_live_fault() {
  start_serving_origin "$1"
  run_live_headers "$DIRECT_URL" "$EDGE_URL"
  [ "$status" -ne 0 ]
  assert_output_contains "✗ $2 "
  # The one spoiled answer is the only thing it reports.
  [ "$(printf '%s\n' "$output" | grep '^✗' | grep -cv "^✗ $2 ")" -eq 0 ]
}

@test "lint-headers --live passes when both layers send what the policies declare" {
  start_serving_origin
  run_live_headers "$DIRECT_URL" "$EDGE_URL"
  [ "$status" -eq 0 ]
  assert_output_contains 'the answers of the server and the edge'
  assert_output_contains '✓ live edge 404 GET /lint-headers-live-unknown '
}

@test "lint-headers --live fails on a header that the page of the server lacks" {
  assert_live_fault '{"layer":"direct","kind":"page","drop":"x-frame-options"}' 'live direct page'
}

@test "lint-headers --live fails on a header value that is not the policy value" {
  assert_live_fault '{"layer":"edge","kind":"unknown","set":{"x-frame-options":"SAMEORIGIN"}}' \
    'live edge 404'
}

@test "lint-headers --live fails on a refused method without the headers at the edge" {
  assert_live_fault '{"layer":"edge","kind":"post","drop":"strict-transport-security"}' 'live edge POST'
}

@test "lint-headers --live fails on a wrong cache class of a revalidated answer" {
  assert_live_fault '{"layer":"edge","kind":"304","set":{"cache-control":"no-cache"}}' 'live edge'
}

@test "lint-headers --live fails when a missing hashed file may be stored" {
  assert_live_fault '{"layer":"edge","kind":"unknownHashed","set":{"cache-control":"public, max-age=60"}}' \
    'live edge 404'
}

@test "lint-headers --live fails when the edge 404 has no body" {
  assert_live_fault '{"layer":"edge","kind":"unknown","body":""}' 'live edge 404'
  assert_output_contains 'has a body'
}

@test "lint-headers --live fails when a mutating method is accepted" {
  assert_live_fault '{"layer":"edge","kind":"post","status":200}' 'live edge POST'
}

@test "lint-headers --live fails when Allow offers a mutating method" {
  assert_live_fault '{"layer":"direct","kind":"options","set":{"allow":"GET, HEAD, POST"}}' \
    'live direct OPTIONS'
}

@test "lint-headers --live fails when the home page names no hashed asset" {
  assert_live_fault '{"layer":"direct","kind":"page","body":"<p>x</p>"}' 'live direct asset'
  assert_output_contains 'the home page names no hashed asset'
}

@test "lint-headers --live fails when the server is passed as the edge" {
  # The server alone has no 404 document and no headers on a refused method.
  start_serving_origin
  run_live_headers "$DIRECT_URL" "$DIRECT_URL"
  [ "$status" -ne 0 ]
  assert_output_contains '✗ live edge POST '
  assert_output_contains '✗ live edge 404 GET '
}

@test "lint-headers --live reports a layer that does not answer and still judges the other" {
  start_serving_origin
  run_live_headers 'http://127.0.0.1:1' "$EDGE_URL"
  [ "$status" -ne 0 ]
  assert_output_contains '✗ live direct '
  assert_output_contains 'reachable'
  assert_output_contains '✓ live edge page '
}

@test "lint-headers --live needs both URLs, and an unknown argument is refused" {
  run_live_headers 'http://127.0.0.1:1'
  [ "$status" -ne 0 ]
  assert_output_contains 'the live check needs two URLs'

  run_live_headers 'http://127.0.0.1:1' ''
  [ "$status" -ne 0 ]
  assert_output_contains 'the live check needs two URLs'

  run node "$PROJECT_ROOT/scripts/ci/lint-headers.mjs" --lvie
  [ "$status" -ne 0 ]
  assert_output_contains 'usage: lint-headers.mjs'
}

@test "make lint-headers-live asks the server and the edge of make start-serving" {
  # `command -p`, because setup puts a make stub first on PATH.
  run command -p make -s -n -C "$PROJECT_ROOT" lint-headers-live SERVING_DIRECT_PORT=19082 SERVING_EDGE_PORT=19083
  [ "$status" -eq 0 ]
  assert_output_contains 'node scripts/ci/lint-headers.mjs --live "http://127.0.0.1:19082" "http://127.0.0.1:19083"'
  # It needs a running stack, so it stays outside `make lint`.
  run command -p make -n -C "$PROJECT_ROOT" lint
  assert_output_contains 'node scripts/ci/lint-headers.mjs'
  refute_output_contains 'lint-headers.mjs --live'
  # The image test and the serving job run it.
  grep -qF ' lint-headers-live' "$PROJECT_ROOT/scripts/ci/test-image.sh"
  grep -qF 'make lint-headers-live' "$PROJECT_ROOT/.github/workflows/build-artifact.yml"
}
