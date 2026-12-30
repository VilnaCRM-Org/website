#!/usr/bin/env bats
#
# Coverage for scripts/ci/check-legal-facts.mjs and `make lint-legal-facts`: the pages leave out a
# line whose fact is missing, so this gate is all that stops a release without an operator. Every
# directory of texts is made here, so the suite does not depend on the committed facts.

load './test_helper.bash'

SCRIPT="$BATS_TEST_DIRNAME/../../scripts/ci/check-legal-facts.mjs"

setup() {
  TEXTS="$BATS_TEST_TMPDIR/texts"
  mkdir -p "$TEXTS"
  for file in privacy.uk privacy.en terms.uk terms.en; do
    echo '{"intro":["Operator: {legalName}, {country}, {lowestAge}, {law}."]}' >"$TEXTS/$file.json"
  done
  jq -n '{uk: "a", en: "b"} as $fact | {legalName: $fact, country: $fact, postalAddress: {uk: "", en: ""},
    lowestAge: $fact, law: $fact}' >"$TEXTS/operator-facts.json"
}

change_facts() {
  jq "$1" "$TEXTS/operator-facts.json" >"$TEXTS/new.json"
  mv "$TEXTS/new.json" "$TEXTS/operator-facts.json"
}

@test "passes with every fact, and an address that is none on purpose" {
  run node "$SCRIPT" "$TEXTS"
  [ "$status" -eq 0 ]
}

@test "fails for each fact that is missing, also for the address" {
  for fact in legalName country postalAddress lowestAge law; do
    setup
    change_facts ".$fact = null"
    run node "$SCRIPT" "$TEXTS"
    [ "$status" -eq 1 ]
    [[ "$output" == *"$fact.uk: is missing"* ]]
    [[ "$output" == *"$fact.en: is missing"* ]]
  done
}

@test "fails for a fact that is empty in one language" {
  change_facts '.law.uk = " "'
  run node "$SCRIPT" "$TEXTS"
  [ "$status" -eq 1 ]
  [[ "$output" == *"law.uk: is empty"* ]]
  [[ "$output" != *"law.en"* ]]
}

@test "fails for a text that names an unknown fact" {
  echo '{"intro":["{owner}"]}' >"$TEXTS/terms.en.json"
  run node "$SCRIPT" "$TEXTS"
  [ "$status" -eq 1 ]
  [[ "$output" == *"terms.en.json: the text names an unknown fact {owner}"* ]]
}

@test "fails for a fact with a value that no text shows" {
  change_facts '.postalAddress = {uk: "a", en: "b"}'
  run node "$SCRIPT" "$TEXTS"
  [ "$status" -eq 1 ]
  [[ "$output" == *"postalAddress: has a value, but no text shows it"* ]]
}

@test "fails when a file is not there" {
  rm "$TEXTS/privacy.uk.json"
  run node "$SCRIPT" "$TEXTS"
  [ "$status" -ne 0 ]
}

@test "the target runs the script, and the required static check runs the target" {
  run grep -A1 '^lint-legal-facts:' "$BATS_TEST_DIRNAME/../../Makefile"
  [[ "$output" == *'node scripts/ci/check-legal-facts.mjs'* ]]
  run grep -c 'run: make lint-legal-facts' "$BATS_TEST_DIRNAME/../../.github/workflows/static-testing.yml"
  [ "$output" = 1 ]
}
