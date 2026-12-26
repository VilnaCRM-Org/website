#!/usr/bin/env bats
#
# The suites against a deployed site (S19.10): the make targets with stubbed tools, and the workflow
# that starts them, read as YAML and never grepped.

load './test_helper.bash'

SITE='https://site.example.test'
TARGETS=(test-deployed-e2e test-deployed-lighthouse-desktop test-deployed-lighthouse-mobile
  test-deployed-memory-leak test-deployed-load)

setup() {
  setup_makefile_test_env
}

@test "every target refuses a missing address and one without TLS, and starts nothing" {
  local target address
  for target in "${TARGETS[@]}"; do
    for address in '' 'http://site.example.test' 'https://'; do
      reset_command_log
      run_make_target "$target" SITE_URL="$address"
      [ "$status" -ne 0 ]
      assert_output_contains 'set SITE_URL to the https address of the site'
      run grep -E 'playwright test|lhci|memleak|k6 run' "$COMMAND_LOG"
      [ "$status" -ne 0 ]
    done
  done
}

@test "test-deployed-e2e runs only the tagged specs in Chromium, and starts no other service" {
  run_make_target test-deployed-e2e SITE_URL="$SITE/"
  assert_success
  assert_log_contains "docker compose -f docker-compose.test.yml run --rm --no-deps -T -e NEXT_PUBLIC_API_BASE_URL=$SITE -e SITE_SERVER=image -e SITE_CHECK_NAME=vilna-website-check playwright"
  assert_log_contains 'test ./src/test/e2e ./src/test/a11y --grep @deployed --project=chromium --project=mobile-chrome'
  run grep -E 'compose .* up' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "test-deployed-lighthouse-desktop and test-deployed-lighthouse-mobile use the committed budgets" {
  local form
  for form in desktop mobile; do
    reset_command_log
    run_make_target "test-deployed-lighthouse-$form" SITE_URL="$SITE"
    assert_success
    assert_log_contains "lhci autorun --config=lighthouserc.$form.js"
  done
  run make -C "$PROJECT_ROOT" --no-print-directory -n test-deployed-lighthouse-desktop SITE_URL="$SITE"
  assert_output_contains "NEXT_PUBLIC_PROD_HOST_API_URL=\"$SITE\" SITE_CHECK_NAME=\"\$SITE_PROBE_USER_AGENT\""
}

@test "test-deployed-memory-leak leaves out the scenarios that use the form or the API" {
  run_make_target test-deployed-memory-leak SITE_URL="$SITE"
  assert_success
  assert_log_contains "exec -T -e NEXT_PUBLIC_API_BASE_URL=$SITE -e SITE_CHECK_NAME=vilna-website-check -e MEMLAB_SCENARIOS="
  assert_log_contains 'docker compose -p memleak -f docker-compose.memory-leak.yml down --remove-orphans'

  # The list and the two exceptions are together the whole suite, so a new scenario is a decision.
  local listed
  listed="$(sed -n 's/.*MEMLAB_SCENARIOS=\([A-Za-z,]*\).*/\1/p' "$COMMAND_LOG" | tail -n 1)"
  diff <(printf '%s\n' ${listed//,/ } fillForm swaggerInteractions | sort) \
    <(basename -s .js "$PROJECT_ROOT"/src/test/memory-leak/tests/*.js | sort)
}

@test "without a deployed site Memlab gets no extra settings" {
  run_make_target ci-test-memory-leak
  assert_success
  assert_log_contains 'exec -T memory-leak node ./src/test/memory-leak/runMemlabTests.js'
}

@test "test-deployed-load runs the smoke of the home page and no heavier scenario" {
  run_make_target test-deployed-load SITE_URL="$SITE"
  assert_success
  assert_log_contains "run --rm --no-deps -T k6 run --user-agent vilna-website-check -e SITE_URL=$SITE -e run_average=true -e run_stress=true -e run_spike=true"
  assert_log_contains '/loadTests/homepage.js'
  run grep -E 'swagger.js' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "each suite fails on its own when its tool fails" {
  local target tool stub
  while read -r target tool; do
    # Fails only for the command of this suite; everything before it works as usual.
    for stub in "$STUB_BIN_DIR"/*; do
      [ -f "$stub" ] || continue
      [ -e "$stub.real" ] || mv "$stub" "$stub.real"
      printf '#!/bin/sh\ncase "$0 $*" in *"%s"*) exit 9 ;; esac\nexec "$0.real" "$@"\n' "$tool" > "$stub"
      chmod +x "$stub"
    done
    run_make_target "$target" SITE_URL="$SITE"
    [ "$status" -ne 0 ] || { echo "$target stayed green"; return 1; }
  done << 'SUITES'
test-deployed-e2e --grep @deployed
test-deployed-lighthouse-desktop lighthouserc.desktop.js
test-deployed-lighthouse-mobile lighthouserc.mobile.js
test-deployed-memory-leak runMemlabTests.js
test-deployed-load k6 run
SUITES
}

@test "for prod every suite has a target of its own, and Playwright runs only the specs for prod" {
  local target
  local prod_targets=(test-deployed-e2e-prod-safe test-deployed-lighthouse-desktop-prod-safe
    test-deployed-lighthouse-mobile-prod-safe test-deployed-memory-leak-prod-safe
    test-deployed-load-prod-safe check-deployed-content-prod-safe
    check-deployed-previous-assets-prod-safe)
  # A new suite without a target for prod fails here.
  diff <(printf '%s-prod-safe\n' "${TARGETS[@]}" check-deployed-content check-deployed-previous-assets) \
    <(printf '%s\n' "${prod_targets[@]}")
  for target in "${prod_targets[@]}"; do
    run make -C "$PROJECT_ROOT" --no-print-directory -n "$target" SITE_URL="$SITE"
    assert_success
    assert_output_contains "$SITE"
  done
  run_make_target test-deployed-e2e-prod-safe SITE_URL="$SITE"
  assert_success
  assert_log_contains '--grep @prod-safe'
  run grep -- '--grep @deployed' "$COMMAND_LOG"
  [ "$status" -ne 0 ]
}

@test "the setup of the org workflow has the tools of the suites, and no secret" {
  local file="$PROJECT_ROOT/.github/actions/deployed-verify-setup/action.yml"
  run env PATH="${PATH#"$STUB_BIN_DIR":}" node -e "
    const assert = require('node:assert/strict');
    const { load } = require('$PROJECT_ROOT/node_modules/js-yaml');
    const text = require('node:fs').readFileSync('$file', 'utf8');
    const { runs } = load(text);
    assert.equal(runs.using, 'composite');
    assert.doesNotMatch(text, /secrets|token/i);
    const uses = runs.steps.map(step => step.uses?.split('@')[0]).filter(Boolean);
    assert.deepEqual(uses, ['actions/setup-node', './.github/actions/playwright-image']);
    assert.ok(runs.steps.some(step => step.run?.includes('bun install --frozen-lockfile')));
  "
  [ "$status" -eq 0 ]
}

@test "the workflow is started by hand, by two people, on one site, without a secret" {
  local file="$PROJECT_ROOT/.github/workflows/deployed-site-suites.yml"
  # The real node: the sandbox stubs it.
  run env PATH="${PATH#"$STUB_BIN_DIR":}" node -e "
    const assert = require('node:assert/strict');
    const { load } = require('$PROJECT_ROOT/node_modules/js-yaml');
    const text = require('node:fs').readFileSync('$file', 'utf8');
    const { on, permissions, env, jobs } = load(text);
    assert.deepEqual(Object.keys(on), ['workflow_dispatch']);
    const { target } = on.workflow_dispatch.inputs;
    assert.deepEqual([target.type, target.options], ['choice', ['https://vilnacrmtest.com']]);
    assert.deepEqual([permissions, Object.keys(env)], [{}, ['SITE_URL']]);
    assert.doesNotMatch(text, /secrets/);

    const { guard, ...suites } = jobs;
    assert.match(guard.uses, /^VilnaCRM-Org\/bootstrap-infrastructure\/.github\/workflows\/dispatch-guard.yml@[0-9a-f]{40}$/);
    assert.equal(guard.with.allowlist, 'Kravalg,dmytrocraft');
    assert.deepEqual(Object.keys(suites), ['content', 'browser', 'lighthouse', 'memory-leak', 'load']);
    for (const [name, job] of Object.entries(suites)) {
      // Everything waits for the content check, which waits for the guard.
      assert.equal(job.needs, name === 'content' ? 'guard' : 'content', name);
      assert.equal(job.if, 'github.triggering_actor == github.actor', name);
      assert.deepEqual(job.permissions, { contents: 'read' }, name);
      assert.ok(job['timeout-minutes'] <= 45, name);
      const upload = job.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'));
      assert.equal(upload?.if, name === 'content' ? undefined : 'always()', name);
    }
  "
  [ "$status" -eq 0 ]
}
