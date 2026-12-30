#!/usr/bin/env bats
#
# What runs when, since issue #949 of bootstrap-infrastructure: the Bats suite at night, the
# Lighthouse audit only on a pull request that is ready, and the short static checks in one job.

load './test_helper.bash'

# Print a workflow as JSON. js-yaml reads the `on` key as a string, so it stays `.on`.
workflow_json() {
  node -e '
    const yaml = require(process.argv[1] + "/node_modules/js-yaml");
    const file = process.argv[1] + "/.github/workflows/" + process.argv[2];
    process.stdout.write(JSON.stringify(yaml.load(require("fs").readFileSync(file, "utf8"))));
  ' "$PROJECT_ROOT" "$1"
}

@test "the Bats suite runs nightly and by hand, never on a pull request" {
  run jq -c '.on | keys' <(workflow_json bats-testing.yml)
  [ "$output" = '["schedule","workflow_dispatch"]' ]
  run jq -r .name <(workflow_json bats-testing.yml)
  [ "$output" = 'bats testing' ]
  run jq -e '.on.workflow_run.workflows | index("bats testing")' <(workflow_json ci-health-alerts.yml)
  [ "$status" -eq 0 ]
}

# Runs the body of the first Bats step with a gh that prints $1 and ends with $2.
last_run_step() {
  local dir="$BATS_TEST_TMPDIR/last"
  mkdir -p "$dir/bin"
  : >"$dir/output"
  : >"$dir/summary"
  printf '#!/usr/bin/env bash\nprintf "%%s" %q | jq -r "${@: -1}"\nexit %d\n' "$1" "$2" >"$dir/bin/gh"
  chmod +x "$dir/bin/gh"
  workflow_json bats-testing.yml | jq -r '.jobs.bats.steps[0].run' >"$dir/step.sh"
  PATH="$dir/bin:$PATH" GITHUB_SHA=abc GITHUB_OUTPUT="$dir/output" \
    GITHUB_STEP_SUMMARY="$dir/summary" bash -e "$dir/step.sh"
  cat "$dir/output"
}

@test "a nightly Bats run is skipped only when the last run was green on the same commit" {
  run last_run_step '[{"conclusion":"success","headSha":"abc"}]' 0
  [ "$status" -eq 0 ]
  [ "$output" = 'proven=true' ]

  local answer
  for answer in \
    '[{"conclusion":"success","headSha":"def"}]' \
    '[{"conclusion":"failure","headSha":"abc"}]' \
    '[{"conclusion":"cancelled","headSha":"abc"}]' \
    '[]'; do
    run last_run_step "$answer" 0
    [ "$status" -eq 0 ]
    [ -z "$output" ]
  done

  run last_run_step '[{"conclusion":"success","headSha":"abc"}]' 1
  [ "$status" -eq 0 ]
  [ -z "$output" ]
}

@test "every later Bats step depends on that answer, and only a nightly run asks" {
  run jq -r '.jobs.bats.steps[0].if' <(workflow_json bats-testing.yml)
  [ "$output" = "github.event_name == 'schedule'" ]
  run jq -r '[.jobs.bats.steps[1:][].if] | unique | join("|")' <(workflow_json bats-testing.yml)
  [ "$output" = "steps.last.outputs.proven != 'true'" ]
}

@test "Lighthouse fails at once on a draft and runs when the pull request is ready" {
  local doc="$BATS_TEST_TMPDIR/performance.json"
  workflow_json performance-testing.yml >"$doc"

  run jq -c '.on.pull_request.types' "$doc"
  [ "$output" = '["opened","synchronize","reopened","ready_for_review"]' ]
  # A skipped required job counts as passed, so the job itself carries no condition.
  run jq -r '.jobs.performance.if' "$doc"
  [ "$output" = 'null' ]
  run jq -r '.jobs.performance.steps[0].if' "$doc"
  [ "$output" = 'github.event.pull_request.draft' ]

  jq -r '.jobs.performance.steps[0].run' "$doc" >"$BATS_TEST_TMPDIR/draft.sh"
  run bash -e "$BATS_TEST_TMPDIR/draft.sh"
  [ "$status" -eq 1 ]
}

@test "a draft run of Lighthouse cannot cancel the audit of the ready pull request" {
  local doc="$BATS_TEST_TMPDIR/performance.json"
  workflow_json performance-testing.yml >"$doc"

  # A group of the whole workflow would cover the draft runs and the ready runs together.
  run jq -r '.concurrency' "$doc"
  [ "$output" = 'null' ]
  run jq -r '.jobs.performance.concurrency["cancel-in-progress"]' "$doc"
  [ "$output" = 'true' ]
  run jq -r '.jobs.performance.concurrency.group' "$doc"
  [ "$output" = '${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}-${{ github.event.pull_request.draft && '"'draft' || 'ready'"' }}-${{ matrix.formFactor }}' ]
  # The names of the two checks, which config/main-ruleset.json lists.
  run jq -r '.jobs.performance.name' "$doc"
  [ "$output" = 'lighthouse ${{ matrix.formFactor }}' ]
}

@test "the static job runs every check, also after a red one" {
  local doc="$BATS_TEST_TMPDIR/static.json"
  workflow_json static-testing.yml >"$doc"

  run jq -r '[.jobs.static.steps[].run // empty | select(startswith("make "))] | join("|")' "$doc"
  [ "$output" = 'make lint-metrics|make lint-legal-facts|make -k lint' ]
  # Only the signature step may be skipped; tests/bats/ui_toolkit_signature.bats says when.
  run jq -r '[.jobs.static.steps[2:][] | select(.uses // "" | contains("/verify-release@") | not) | .if]
    | unique | join("|")' "$doc"
  [ "$output" = '${{ !cancelled() }}' ]
}

@test "the Bats files that guard a security rule stay on every pull request" {
  run jq -r '[.jobs["mock-contract-parity"].steps[].run // empty] | last' \
    <(workflow_json contract-parity-testing.yml)
  [ "$output" = 'make test-security-contracts BATS_FORMATTER=tap' ]

  run make -s -n -C "$PROJECT_ROOT" test-security-contracts
  [ "$status" -eq 0 ]
  local file
  for file in workflow_action_pins security_workflows osv_scanner_check_name apply_branch_ruleset \
    secrets_scanning code_scanning_gate agent_docs_codeowners pr_comments_untrusted_input \
    autorelease_workflow check_release_version release_push image_publish release_audit \
    lint_workflows ui_toolkit_signature platform_callers; do
    [ -f "$PROJECT_ROOT/tests/bats/$file.bats" ]
    [[ "$output" == *"tests/bats/$file.bats"* ]]
  done
}
