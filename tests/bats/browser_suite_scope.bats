#!/usr/bin/env bats
#
# Path rules of scripts/ci/browser-suite-scope.sh: the e2e and visual suites are
# skipped only for a documentation-only pull request, and every doubt runs them.

load './test_helper.bash'

setup() {
  REPO="$BATS_TEST_TMPDIR/repo"
  mkdir -p "$REPO"
  git -C "$REPO" init -q -b main
  git -C "$REPO" config user.email t@example.test
  git -C "$REPO" config user.name t
  git -C "$REPO" config commit.gpgsign false
  mkdir -p "$REPO/docs" "$REPO/src/components" "$REPO/.github/workflows"
  printf 'x\n' >"$REPO/README.md"
  printf 'x\n' >"$REPO/docs/a.md"
  printf 'x\n' >"$REPO/docs/data.json"
  printf 'x\n' >"$REPO/src/components/README.md"
  printf 'x\n' >"$REPO/src/components/a.tsx"
  printf 'x\n' >"$REPO/.github/workflows/w.yml"
  git -C "$REPO" add -A
  git -C "$REPO" commit -q -m base
  BASE="$(git -C "$REPO" rev-parse HEAD)"
}

# scope <path>... : change each path on a new commit, print the script's verdict.
scope() {
  local p
  for p in "$@"; do
    mkdir -p "$REPO/$(dirname "$p")"
    printf '%s\n' "$RANDOM" >>"$REPO/$p"
  done
  git -C "$REPO" add -A
  git -C "$REPO" commit -q -m change
  (cd "$REPO" && bash "$PROJECT_ROOT/scripts/ci/browser-suite-scope.sh" "$BASE" HEAD 2>/dev/null)
}

@test "a documentation-only change skips the browser suites" {
  run scope README.md docs/a.md specs/x/prd.md CHANGELOG.md .claude/skills/s/SKILL.md
  [ "$status" -eq 0 ]
  [ "$output" = 'browser=false' ]
}

@test "a single source file keeps the suites on among documentation" {
  run scope README.md src/components/a.tsx
  [ "$output" = 'browser=true' ]
}

@test "markdown under src/ is not treated as documentation" {
  run scope src/components/README.md
  [ "$output" = 'browser=true' ]
}

@test "non-markdown under docs/ keeps the suites on" {
  run scope docs/data.json
  [ "$output" = 'browser=true' ]
}

@test "workflow and action changes keep the suites on" {
  run scope .github/workflows/w.yml
  [ "$output" = 'browser=true' ]
  run scope .github/actions/x/action.yml
  [ "$output" = 'browser=true' ]
}

@test "a Dockerfile, lockfile, public asset or Makefile change keeps the suites on" {
  local p
  for p in Dockerfile bun.lock public/logo.svg Makefile; do
    run scope "$p"
    [ "$output" = 'browser=true' ]
  done
}

@test "a markdown file renamed out of docs/ keeps the suites on" {
  git -C "$REPO" mv docs/a.md src/components/b.tsx
  git -C "$REPO" commit -q -m move
  run bash -c "cd '$REPO' && bash '$PROJECT_ROOT/scripts/ci/browser-suite-scope.sh' '$BASE' HEAD 2>/dev/null"
  [ "$output" = 'browser=true' ]
}

@test "an empty diff, missing arguments or an unknown base run the suites" {
  run bash -c "cd '$REPO' && bash '$PROJECT_ROOT/scripts/ci/browser-suite-scope.sh' '$BASE' HEAD 2>/dev/null"
  [ "$output" = 'browser=true' ]
  run bash -c "cd '$REPO' && bash '$PROJECT_ROOT/scripts/ci/browser-suite-scope.sh' 2>/dev/null"
  [ "$output" = 'browser=true' ]
  run bash -c "cd '$REPO' && bash '$PROJECT_ROOT/scripts/ci/browser-suite-scope.sh' deadbeef HEAD 2>/dev/null"
  [ "$output" = 'browser=true' ]
}

@test "a path that merely resembles a documentation path keeps the suites on" {
  run scope docs.md/../src/components/a.tsx
  [ "$output" = 'browser=true' ]
  run scope docsx/a.md
  [ "$output" = 'browser=true' ]
  run scope sub/dir/NOTES.md
  [ "$output" = 'browser=true' ]
}
