#!/usr/bin/env bats
#
# The folder of a preview (S36.20, docs/previews.md), built from a small served root, and the workflow
# that is switched off.

load './test_helper.bash'

SCRIPT="$PROJECT_ROOT/scripts/ci/build-preview.mjs"

setup() {
  SOURCE="$BATS_TEST_TMPDIR/site"
  TARGET="$BATS_TEST_TMPDIR/preview"
  mkdir -p "$SOURCE"
  echo '<html><script type="application/json" id="runtime-config">{}</script></html>' > "$SOURCE/index.html"
}

@test "sign-up is closed and no API is named, whatever the caller has set" {
  RUNTIME_SIGN_UP_ENABLED=true RUNTIME_GRAPHQL_API_URL=https://api.example.test/graphql \
    RUNTIME_ANALYTICS_ID=G-CALLER run node "$SCRIPT" "$SOURCE" "$TARGET"
  [ "$status" -eq 0 ]
  local config
  config="$(sed -nE 's/.*id="runtime-config">(.*)<\/script>.*/\1/p' "$TARGET/index.html")"
  [ "$(jq -r .graphqlApiUrl <<< "$config")" = 'https://preview-has-no-api.invalid/graphql' ]
  [ "$(jq -r .signUpEnabled <<< "$config")" = false ]
  [ "$(jq -r .analyticsId <<< "$config")" = '' ]
}

@test "the headers are those of prod, with noindex and one cache rule for each file" {
  run node "$SCRIPT" "$SOURCE" "$TARGET"
  [ "$status" -eq 0 ]
  local name value
  while IFS=$'\t' read -r name value; do
    grep -qxF "  ${name}: ${value}" "$TARGET/_headers"
  done < <(jq -r '.headers | to_entries[] | "\(.key)\t\(.value)"' "$PROJECT_ROOT/config/security-headers.json")
  grep -qxF '  x-robots-tag: noindex' "$TARGET/_headers"
  grep -A2 -xF '/_next/static/*' "$TARGET/_headers" | diff - <(printf '%s\n' '/_next/static/*' \
    '  ! cache-control' '  cache-control: public, max-age=31536000, immutable')
  grep -A2 -xF '/version.json' "$TARGET/_headers" | diff - <(printf '%s\n' '/version.json' \
    '  ! cache-control' '  cache-control: no-store')
}

@test "refuses a source without a page and a target with files" {
  run node "$SCRIPT" "$BATS_TEST_TMPDIR/none" "$TARGET"
  [ "$status" -eq 2 ]
  mkdir -p "$TARGET" && touch "$TARGET/old.html"
  run node "$SCRIPT" "$SOURCE" "$TARGET"
  [ "$status" -eq 2 ]
  assert_output_contains 'is not empty'
}

@test "a page that cannot be rendered fails the build" {
  echo '<html></html>' > "$SOURCE/index.html"
  run node "$SCRIPT" "$SOURCE" "$TARGET"
  [ "$status" -ne 0 ]
  [ ! -e "$TARGET/_headers" ]
}

@test "make build-preview starts from the served root and an empty folder" {
  run make -C "$PROJECT_ROOT" --no-print-directory -n build-preview
  [ "$status" -eq 0 ]
  assert_output_contains 'scripts/ci/build-served-root.mjs'
  assert_output_contains 'rm -rf .serving/preview'
  assert_output_contains 'node scripts/ci/build-preview.mjs ".serving/site" .serving/preview'
}

@test "the workflow is off by default, refuses forks and holds no secret" {
  run node -e "
    const assert = require('node:assert/strict');
    const { load } = require('$PROJECT_ROOT/node_modules/js-yaml');
    const text = require('node:fs').readFileSync('$PROJECT_ROOT/.github/workflows/preview.yml', 'utf8');
    const { on, permissions, jobs } = load(text);
    assert.deepEqual([Object.keys(on), permissions], [['pull_request'], {}]);
    assert.doesNotMatch(text, /secrets\.|token/);
    assert.deepEqual(Object.keys(jobs), ['build']);
    assert.equal(jobs.build.if, \"vars.WEBSITE_PREVIEWS_ENABLED == 'true' && github.event.pull_request.head.repo.full_name == github.repository\");
    assert.deepEqual(jobs.build.permissions, { contents: 'read' });
  "
  [ "$status" -eq 0 ]
}

@test "the workflow installs the packages before it builds the preview, which needs them" {
  run node -e "
    const assert = require('node:assert/strict');
    const { load } = require('$PROJECT_ROOT/node_modules/js-yaml');
    const text = require('node:fs').readFileSync('$PROJECT_ROOT/.github/workflows/preview.yml', 'utf8');
    const { steps } = load(text).jobs.build;
    const install = steps.findIndex(({ uses }) => uses === './.github/actions/deployed-verify-setup');
    const build = steps.findIndex(({ run }) => run === 'make build-preview');
    assert.ok(install > 0 && install < build);
    assert.notEqual(steps[install].with.packages, 'false');
  "
  [ "$status" -eq 0 ]
}
