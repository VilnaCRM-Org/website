#!/usr/bin/env bats
#
# The signature check of the pinned ui-toolkit release (S20.2, issue #568; ADR 0021).
#
# The check itself is the action `verify-release` of ui-toolkit, which has the tests with a changed
# tarball, a wrong key and a missing signature. Here: that it runs on every pull request, with the
# right key, and that only a release from before the first signature can skip it.

load './test_helper.bash'
bats_require_minimum_version 1.5.0

SCRIPT_REL='scripts/ci/ui-toolkit-release-signed.sh'
RELEASES='https://github.com/VilnaCRM-Org/ui-toolkit/releases/download'

# Write a bun.lock, with the trailing commas of bun, whose lines under `packages` are the arguments.
write_lock() {
  { printf '{\n  "packages": {\n'; printf '    %s,\n' "$@"; printf '  },\n}\n'; } >"$BATS_TEST_TMPDIR/bun.lock"
}

# The line of bun.lock for the tarball $1, under the key $2.
lock_line() {
  printf '"%s": ["@vilnacrm/ui-toolkit@%s", { "peerDependencies": { "react": "^19.0.0" } }]' \
    "${2:-@vilnacrm/ui-toolkit}" "$1"
}

# Run the script on a manifest and a lock that pin $1.
run_pin() {
  write_lock "$(lock_line "$1")"
  jq -n --arg pin "$1" '{dependencies: {"@vilnacrm/ui-toolkit": $pin}}' >"$BATS_TEST_TMPDIR/package.json"
  run --separate-stderr "$PROJECT_ROOT/$SCRIPT_REL" "$BATS_TEST_TMPDIR/package.json"
}

pin_of() {
  printf '%s/v%s/vilnacrm-ui-toolkit-%s.tgz' "$RELEASES" "$1" "$1"
}

static_job() {
  node -e '
    const yaml = require(process.argv[1] + "/node_modules/js-yaml");
    const file = process.argv[1] + "/.github/workflows/static-testing.yml";
    process.stdout.write(JSON.stringify(yaml.load(require("fs").readFileSync(file, "utf8")).jobs.static));
  ' "$PROJECT_ROOT"
}

@test "a release up to v0.8.0 has no signature, and the run says so" {
  local version
  for version in 0.1.0 0.5.0 0.7.12 0.8.0; do
    run_pin "$(pin_of "$version")"
    [ "$status" -eq 0 ]
    [ "$output" = 'false' ]
    [[ "$stderr" == "::notice::ui-toolkit v$version "* ]]
  done
}

@test "every later release must be verified, also where a comparison of text would be wrong" {
  local version
  for version in 0.8.1 0.8.10 0.9.0 0.10.0 1.0.0 10.0.0; do
    run_pin "$(pin_of "$version")"
    [ "$status" -eq 0 ]
    [ "$output" = 'true' ]
  done
}

@test "a pin that is not exactly one release tarball fails instead of counting as an old release" {
  local pin
  for pin in '' '0.5.0' '^0.5.0' 'latest' 'github:VilnaCRM-Org/ui-toolkit#v0.5.0' \
    "$RELEASES/v0.5.0/vilnacrm-ui-toolkit-0.9.0.tgz" \
    "$RELEASES/v0.5.0/vilnacrm-ui-toolkit-0.5.0.tgz?x=1" \
    "$RELEASES/v0.5.0-rc.1/vilnacrm-ui-toolkit-0.5.0-rc.1.tgz" \
    "$RELEASES/v00.5.0/vilnacrm-ui-toolkit-00.5.0.tgz" \
    "https://github.com/someone/ui-toolkit/releases/download/v0.5.0/vilnacrm-ui-toolkit-0.5.0.tgz" \
    "http://github.com/VilnaCRM-Org/ui-toolkit/releases/download/v0.5.0/vilnacrm-ui-toolkit-0.5.0.tgz"; do
    run_pin "$pin"
    [ "$status" -eq 1 ] || { echo "accepted: $pin"; return 1; }
    [ -z "$output" ]
    [[ "$stderr" == '::error::'* ]]
  done
}

@test "a manifest without the pin, or without JSON, fails" {
  local text
  for text in '{}' '{"dependencies":{"@vilnacrm/ui-toolkit":1}}' 'not json' ''; do
    printf '%s' "$text" >"$BATS_TEST_TMPDIR/package.json"
    run --separate-stderr "$PROJECT_ROOT/$SCRIPT_REL" "$BATS_TEST_TMPDIR/package.json"
    [ "$status" -eq 1 ]
    [ -z "$output" ]
  done
}

@test "a second mention of the package fails, because bun may install that one" {
  local name='"@vilnacrm/ui-toolkit"' old new text
  old="$name: \"$(pin_of 0.5.0)\""
  new="$name: \"$(pin_of 0.9.0)\""
  for text in "{\"dependencies\": {$new, $old}}" \
    "{\"dependencies\": {$new}, \"dependencies\": {$old}}" \
    "{\"dependencies\": {$old}, \"overrides\": {$new}}" \
    "{\"dependencies\": {$old}, \"overrides\": {\"react\": {$new}}}" \
    "{\"dependencies\": {$old}, \"resolutions\": {$new}}" \
    "{\"dependencies\": {$old}, \"devDependencies\": {$new}}" \
    "{\"dependencies\": {$old}, \"patchedDependencies\": {\"@vilnacrm/ui-toolkit@0.5.0\": \"a.patch\"}}"; do
    printf '%s' "$text" >"$BATS_TEST_TMPDIR/package.json"
    run --separate-stderr "$PROJECT_ROOT/$SCRIPT_REL" "$BATS_TEST_TMPDIR/package.json"
    [ "$status" -eq 1 ] || { echo "accepted: $text"; return 1; }
    [ -z "$output" ]
    [[ "$stderr" == *'more than once'* ]]
  done
}

@test "a lock that resolves the package to another tarball fails, because a frozen install obeys the lock" {
  local pin other
  pin="$(pin_of 0.5.0)"
  other="$(pin_of 0.9.0)"
  run_pin "$pin"
  [ "$output" = 'false' ]
  # A dependency of its own, nested below the package, is no second copy of it.
  write_lock "$(lock_line "$pin")" '"@vilnacrm/ui-toolkit/react": ["react@18.0.0", "", {}, "sha512-x"]'
  run --separate-stderr "$PROJECT_ROOT/$SCRIPT_REL" "$BATS_TEST_TMPDIR/package.json"
  [ "$output" = 'false' ]

  rejects_lock() {
    run --separate-stderr "$PROJECT_ROOT/$SCRIPT_REL" "$BATS_TEST_TMPDIR/package.json"
    [ "$status" -eq 1 ] || { echo "accepted: $(cat "$BATS_TEST_TMPDIR/bun.lock")"; return 1; }
    [ -z "$output" ]
    [[ "$stderr" == *'does not resolve'* ]]
  }
  write_lock "$(lock_line "$other")"
  rejects_lock
  write_lock "$(lock_line "$other")" "$(lock_line "$pin")"
  rejects_lock
  write_lock "$(lock_line "$pin")" "$(lock_line "$other" 'some-package/@vilnacrm/ui-toolkit')"
  rejects_lock
  write_lock "$(lock_line "$other" '\u0040vilnacrm/ui-toolkit')" "$(lock_line "$pin")"
  rejects_lock
  write_lock '"react": ["react@19.0.0", "", {}, "sha512-x"]'
  rejects_lock
  rm "$BATS_TEST_TMPDIR/bun.lock"
  rejects_lock
}

@test "the committed manifest has a pin that the script can judge" {
  run --separate-stderr "$PROJECT_ROOT/$SCRIPT_REL" "$PROJECT_ROOT/package.json"
  [ "$status" -eq 0 ]
  [[ "$output" =~ ^(true|false)$ ]]
}

@test "the static job verifies the release on every pull request, unless the script says it is unsigned" {
  static_job >"$BATS_TEST_TMPDIR/static.json"

  run jq -r '.steps[] | select(.id == "ui-toolkit") | .if' "$BATS_TEST_TMPDIR/static.json"
  [ "$output" = '${{ !cancelled() }}' ]
  # The step itself, as the runner starts it: the answer of the script, and red when the script is.
  jq -r '.steps[] | select(.id == "ui-toolkit") | .run' "$BATS_TEST_TMPDIR/static.json" >"$BATS_TEST_TMPDIR/step.sh"
  (cd "$PROJECT_ROOT" && GITHUB_OUTPUT="$BATS_TEST_TMPDIR/output" bash -e "$BATS_TEST_TMPDIR/step.sh")
  [[ "$(cat "$BATS_TEST_TMPDIR/output")" =~ ^signed=(true|false)$ ]]
  run -127 env -C "$BATS_TEST_TMPDIR" GITHUB_OUTPUT="$BATS_TEST_TMPDIR/red" bash -e "$BATS_TEST_TMPDIR/step.sh"
  [ ! -e "$BATS_TEST_TMPDIR/red" ]

  # The answer must exist before the step that reads it.
  run jq -e '(.steps | map(.id == "ui-toolkit") | index(true))
    < (.steps | map(.uses // "" | contains("/verify-release@")) | index(true))' "$BATS_TEST_TMPDIR/static.json"
  [ "$status" -eq 0 ]
  run jq -c '[.steps[] | select(.uses // "" | contains("/verify-release@"))
    | {if, with, own: (.uses | test("^VilnaCRM-Org/ui-toolkit/\\.github/actions/verify-release@[0-9a-f]{40}$")),
       optional: .["continue-on-error"]}]' "$BATS_TEST_TMPDIR/static.json"
  [ "$output" = '[{"if":"${{ !cancelled() && steps.ui-toolkit.outputs.signed == '"'true'"' }}","with":{"public-key":"config/ui-toolkit-cosign.pub"},"own":true,"optional":null}]' ]
}

@test "the committed key is one public P-256 key and no private one" {
  local key="$PROJECT_ROOT/config/ui-toolkit-cosign.pub"
  [ "$(grep -c 'BEGIN' "$key")" -eq 1 ]
  [ "$(sha256sum <"$key" | cut -d' ' -f1)" = 'f755bac29cf164dcc17f18938a30a8d43243a5746a391697b0ab6ed28e515fa5' ]
  run openssl pkey -pubin -in "$key" -noout -text
  [ "$status" -eq 0 ]
  [[ "$output" == *'prime256v1'* ]]
}
