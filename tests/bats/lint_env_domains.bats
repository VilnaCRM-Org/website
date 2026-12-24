#!/usr/bin/env bats
#
# Coverage for scripts/ci/lint-env-domains.mjs and `make lint-env-domains` (S19.2, T19.2.3): a
# hard-coded environment domain must fail the lint. Every case seeds a copy of the files that the
# allow-list names, never the committed tree.

load './test_helper.bash'

SCRIPT="$PROJECT_ROOT/scripts/ci/lint-env-domains.mjs"

setup() {
  TREE="$BATS_TEST_TMPDIR/tree"
  mkdir -p "$TREE/pages" "$TREE/src/test/unit"
  local file
  for file in src/config/site.ts src/features/landing/i18n src/features/swagger/i18n \
    public/robots.txt public/sitemap.xml public/.well-known/security.txt deploy; do
    mkdir -p "$TREE/$(dirname "$file")"
    cp -R "$PROJECT_ROOT/$file" "$TREE/$file"
  done
  echo "export const url = 'https://api.vilnacrm.com';" > "$TREE/src/test/unit/a.test.ts"
}

run_lint() {
  run node "$SCRIPT" "$TREE"
}

@test "passes the committed tree and the clean copy" {
  run node "$SCRIPT"
  [ "$status" -eq 0 ]
  run_lint
  [ "$status" -eq 0 ]
  assert_output_contains 'hold none but the allowed'
}

@test "fails on an environment domain in src, pages, public and deploy, and names the line" {
  local file
  for file in src/features/landing/api.ts pages/index.tsx public/sw.js deploy/chart/values.yaml; do
    cp "$TREE/$file" "$BATS_TEST_TMPDIR/before" 2> /dev/null || : > "$BATS_TEST_TMPDIR/before"
    printf '\nx: https://vilnacrmtest.com/en\n' > "$TREE/$file"
    run_lint
    [ "$status" -eq 1 ]
    assert_output_contains "${file}:2: hard-coded environment domain vilnacrmtest.com"
    cp "$BATS_TEST_TMPDIR/before" "$TREE/$file"
  done
  run_lint
  [ "$status" -eq 0 ]
}

@test "finds every spelling of the two domains" {
  local text
  for text in 'https://vilnacrm.com' 'HTTPS://WWW.VilnaCRM.com' '//a.b.vilnacrmtest.com:8443/x' \
    '"vilnacrm.com"' 'mailto:sales@vilnacrm.com' '/vilnacrm\.com/' 'See vilnacrm.com.' \
    'vilnacrm.com.example.org' '*.vilnacrmtest.com'; do
    printf '%s\n' "$text" > "$TREE/src/a.ts"
    run_lint
    [ "$status" -eq 1 ] || { echo "not found: $text"; return 1; }
    assert_output_contains 'src/a.ts:1: hard-coded environment domain'
  done
}

@test "leaves other names alone" {
  printf '%s\n' 'ghcr.io/vilnacrm-org/website' 'https://notvilnacrm.com' 'vilnacrm.community' \
    'vilnacrm.localhost' 'https://github.com/VilnaCRM-Org' 'vilnacrm-com' > "$TREE/src/a.ts"
  run_lint
  [ "$status" -eq 0 ]
}

@test "an allowance covers only the names it lists" {
  # The test domain in the values of prod is the mistake that a rule by file alone would miss.
  sed -i 's/www\.vilnacrm\.com/www.vilnacrmtest.com/' "$TREE/deploy/chart/values-prod.yaml"
  run_lint
  [ "$status" -eq 1 ]
  assert_output_contains 'hard-coded environment domain www.vilnacrmtest.com'
  assert_output_contains 'unused allowance, remove it from ALLOWED: deploy/chart/values-prod.yaml: www.vilnacrm.com'
}

@test "an allowed file does not cover its neighbours" {
  echo "export const origin = 'https://vilnacrm.com';" > "$TREE/src/config/site.tsx"
  run_lint
  [ "$status" -eq 1 ]
  assert_output_contains 'src/config/site.tsx:1:'
}

@test "an allowance that nothing uses fails" {
  echo "export const SITE_ORIGIN = '';" > "$TREE/src/config/site.ts"
  run_lint
  [ "$status" -eq 1 ]
  assert_output_contains 'unused allowance, remove it from ALLOWED: src/config/site.ts: vilnacrm.com'
}

@test "files that a build writes may be there or not" {
  mkdir -p "$TREE/pages/i18n"
  echo '{"vilna_email":"info@vilnacrm.com"}' > "$TREE/pages/i18n/localization.json"
  echo '{"servers":[{"url":"https://api.vilnacrm.com"}]}' > "$TREE/public/swagger-schema.json"
  run_lint
  [ "$status" -eq 0 ]
}

@test "a missing folder fails instead of being skipped" {
  rm -r "$TREE/deploy"
  run_lint
  [ "$status" -ne 0 ]
  refute_output_contains 'hold none but the allowed'
}

@test "a binary file is not read as text" {
  printf 'vilnacrm.com\0' > "$TREE/public/a.bin"
  run_lint
  [ "$status" -eq 0 ]
}

@test "make lint-env-domains runs the script on the host, in both lint aggregates" {
  setup_makefile_test_env
  run_make_target lint-env-domains
  [ "$status" -eq 0 ]
  [ "$(cat "$COMMAND_LOG")" = 'node scripts/ci/lint-env-domains.mjs' ]

  printf '#!/usr/bin/env bash\nexit 1\n' > "$STUB_BIN_DIR/node"
  run_make_target lint-env-domains
  [ "$status" -ne 0 ]

  grep -qE '^lint: .* lint-env-domains ' "$PROJECT_ROOT/Makefile"
  grep -qE '^CI_LINT_TARGETS .* lint-env-domains$' "$PROJECT_ROOT/Makefile"
}
