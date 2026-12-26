#!/usr/bin/env bats
#
# Real-execution coverage for scripts/lint-runtime-config.mjs (issue #571 item 2),
# complementing the Make-wrapper/argv-construction coverage in makefile_targets.bats.
# These tests shell out to the real `node` binary against a real, seeded `out/`
# directory rather than mocking the executor, so a defect in the script's own exit
# code or message -- not just in how Make invokes it -- turns a test here red.

load './test_helper.bash'

SCRIPT_REL='scripts/lint-runtime-config.mjs'

setup() {
  OUT_DIR="$BATS_TEST_TMPDIR/out"
  mkdir -p "$OUT_DIR"
}

run_lint() {
  run node "$PROJECT_ROOT/$SCRIPT_REL" "$OUT_DIR"
}

@test "exits 0 over a clean export" {
  printf '<!doctype html><title>Home</title>' >"$OUT_DIR/index.html"

  run_lint
  [ "$status" -eq 0 ]
  assert_output_contains 'No build-time runtime-config values found'
}

@test "exits non-zero naming a seeded leaked NEXT_PUBLIC value" {
  printf 'var u="https://leaked.example.com/graphql";' >"$OUT_DIR/chunk.js"

  NEXT_PUBLIC_GRAPHQL_API_URL='https://leaked.example.com/graphql' run_lint
  [ "$status" -eq 1 ]
  assert_output_contains 'chunk.js'
  assert_output_contains 'NEXT_PUBLIC_GRAPHQL_API_URL value leaked into the bundle'
  assert_output_contains 'https://leaked.example.com/graphql'
}

@test "exits non-zero naming a seeded removed continuous-deployment header variable name" {
  printf 'var h="NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER_NAME";' >"$OUT_DIR/chunk.js"

  run_lint
  [ "$status" -eq 1 ]
  assert_output_contains 'chunk.js'
  assert_output_contains 'NEXT_PUBLIC_CONTINUOUS_DEPLOYMENT_HEADER'
}

@test "exits non-zero naming a seeded removed aws-cf-cd- header name" {
  printf 'var h="aws-cf-cd-staging";' >"$OUT_DIR/chunk.js"

  run_lint
  [ "$status" -eq 1 ]
  assert_output_contains 'chunk.js'
  assert_output_contains 'aws-cf-cd-'
}

@test "exits non-zero naming a flags address in the bundle" {
  printf 'var f="https://flags.vilnacrmtest.com";' >"$OUT_DIR/chunk.js"

  run_lint
  [ "$status" -eq 1 ]
  assert_output_contains 'chunk.js'
  assert_output_contains 'flags.vilnacrmtest.com'
}

@test "exits non-zero naming a seeded NEXT_PUBLIC_FLAGS_URL value" {
  printf 'var f="https://leaked-flags.example.com";' >"$OUT_DIR/chunk.js"

  NEXT_PUBLIC_FLAGS_URL='https://leaked-flags.example.com' run_lint
  [ "$status" -eq 1 ]
  assert_output_contains 'NEXT_PUBLIC_FLAGS_URL value leaked into the bundle'
}

# A real `next build` reads `.env.production` (there is no process-env variable
# behind it; CI never sets one, per #571's own regression), so the gate must
# read the same file to catch this leak -- scanning only `process.env`, the
# behaviour before this test was added, would report a false-positive clean
# pass here.
@test "exits non-zero naming a value declared only in a fixture .env.production" {
  printf 'var u="https://leaked.example.com/graphql";' >"$OUT_DIR/chunk.js"
  printf 'NEXT_PUBLIC_GRAPHQL_API_URL=https://leaked.example.com/graphql\n' \
    >"$BATS_TEST_TMPDIR/.env.production"

  run env -u NEXT_PUBLIC_GRAPHQL_API_URL -C "$BATS_TEST_TMPDIR" \
    node "$PROJECT_ROOT/$SCRIPT_REL" "$OUT_DIR"
  [ "$status" -eq 1 ]
  assert_output_contains 'chunk.js'
  assert_output_contains 'NEXT_PUBLIC_GRAPHQL_API_URL value leaked into the bundle'
  assert_output_contains 'https://leaked.example.com/graphql'
}

# .env.local is one of the four files the gate scans independently (#571 pass 13 --
# the gate no longer merges the four files by precedence, so a value declared only
# here is still a candidate, not shadowed by a "higher-precedence" file).
@test "exits non-zero naming a value declared only in a fixture .env.local" {
  printf 'var u="https://local-leaked.example.com/api";' >"$OUT_DIR/chunk.js"
  printf 'NEXT_PUBLIC_API_URL=https://local-leaked.example.com/api\n' \
    >"$BATS_TEST_TMPDIR/.env.local"

  run env -u NEXT_PUBLIC_API_URL -C "$BATS_TEST_TMPDIR" \
    node "$PROJECT_ROOT/$SCRIPT_REL" "$OUT_DIR"
  [ "$status" -eq 1 ]
  assert_output_contains 'chunk.js'
  assert_output_contains 'NEXT_PUBLIC_API_URL value leaked into the bundle'
  assert_output_contains 'https://local-leaked.example.com/api'
}

# #571 pass 13: the gate no longer tries to emulate dotenv-expand's `${VAR}`/`$VAR`
# resolution -- any candidate value that contains a `$` at all fails the gate closed
# instead, because the six leak-check vars must not be set at build time at all, in a
# dotenv file or anywhere else.
@test "exits non-zero naming the variable and file when a dotenv value contains an unescaped \$ reference" {
  printf 'ok' >"$OUT_DIR/chunk.js"
  printf 'NEXT_PUBLIC_API_URL=https://${MISSING}/graphql\n' >"$BATS_TEST_TMPDIR/.env.production"

  run env -u NEXT_PUBLIC_API_URL -C "$BATS_TEST_TMPDIR" \
    node "$PROJECT_ROOT/$SCRIPT_REL" "$OUT_DIR"
  [ "$status" -eq 1 ]
  assert_output_contains 'NEXT_PUBLIC_API_URL'
  assert_output_contains '.env.production'
}

# #571 pass 14: a backslash-escaped `\$` is not a safe carve-out -- `@next/env`'s
# `dotenv-expand` turns it into a literal `$` Next would inline just the same as a bare
# one, so it must fail closed too, naming the variable and the file.
@test "exits non-zero naming the variable and file when a dotenv value contains an escaped \\\$ reference" {
  printf 'ok' >"$OUT_DIR/chunk.js"
  printf 'NEXT_PUBLIC_API_URL=https://example.com/\\$5\n' >"$BATS_TEST_TMPDIR/.env.production"

  run env -u NEXT_PUBLIC_API_URL -C "$BATS_TEST_TMPDIR" \
    node "$PROJECT_ROOT/$SCRIPT_REL" "$OUT_DIR"
  [ "$status" -eq 1 ]
  assert_output_contains 'NEXT_PUBLIC_API_URL'
  assert_output_contains '.env.production'
}
