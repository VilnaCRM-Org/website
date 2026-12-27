#!/usr/bin/env bats
#
# The callers of the platform's checks for services: service-diff.yml (S36.28) and service-rules.yml
# (S7.13, S23.5) of bootstrap-infrastructure. Both run code of the platform on a pull request, so the
# trigger, the rights and the pin are what must not change unnoticed.

load './test_helper.bash'

caller_json() {
  node -e '
    const yaml = require(process.argv[1] + "/node_modules/js-yaml");
    const file = process.argv[1] + "/.github/workflows/" + process.argv[2];
    process.stdout.write(JSON.stringify(yaml.load(require("fs").readFileSync(file, "utf8"))));
  ' "$PROJECT_ROOT" "$1"
}

@test "both callers run on pull_request to main, never with the rights of the base" {
  local file
  for file in service-diff.yml service-rules.yml; do
    run jq -c '[(.on | keys), .on.pull_request.branches, .permissions]' <(caller_json "$file")
    [ "$output" = '[["pull_request"],["main"],{}]' ]
  done
}

@test "each caller has one job that calls the workflow of its name at a full commit, without secrets" {
  local file
  for file in service-diff.yml service-rules.yml; do
    run jq -r '[.jobs[] | .uses, (keys - ["permissions", "uses"] | length)] | join("|")' <(caller_json "$file")
    [[ "$output" =~ ^VilnaCRM-Org/bootstrap-infrastructure/\.github/workflows/$file@[0-9a-f]{40}\|0$ ]]
  done
}

@test "only the diff may comment, and neither may write to the repository" {
  run jq -cS '[.jobs[].permissions]' <(caller_json service-diff.yml)
  [ "$output" = '[{"contents":"read","pull-requests":"write"}]' ]
  run jq -cS '[.jobs[].permissions]' <(caller_json service-rules.yml)
  [ "$output" = '[{"contents":"read"}]' ]
}

@test "the diff runs when the chart, its values or the release record change" {
  run jq -c '.on.pull_request.paths' <(caller_json service-diff.yml)
  [ "$output" = '["deploy/chart/**",".github/workflows/service-diff.yml"]' ]
}

@test "the rules run when a dependency file or a protected file changes" {
  run jq -r '.on.pull_request.paths[]' <(caller_json service-rules.yml)
  [ "$output" = '**/package.json
**/bun.lock
**/npm-shrinkwrap.json
**/package-lock.json
**/pnpm-lock.yaml
**/yarn.lock
**/composer.json
**/composer.lock
**/go.mod
**/[Cc]argo.toml
**/[Cc]argo.lock
**/[Pp]ipfile
**/[Pp]ipfile.lock
**/poetry.lock
**/pyproject.toml
**/uv.lock
**/setup.cfg
**/setup.py
**/*requirements*
**/requirements/**
**/values-*.yaml
**/release.yaml
**/sealed/**
**/.templatesyncignore
.github/workflows/service-rules.yml' ]
}

@test "neither is a check of every pull request, so the ruleset cannot require it" {
  run node "$PROJECT_ROOT/scripts/ci/pr-check-names.mjs" "$PROJECT_ROOT/.github/workflows"
  [ "$status" -eq 0 ]
  run jq -r '[.[].workflow] | map(select(startswith("service-"))) | length' <<<"$output"
  [ "$output" = '0' ]
}
