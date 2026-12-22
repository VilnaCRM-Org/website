#!/usr/bin/env bats
#
# Coverage for scripts/ci/push-release.sh (issues #481 and #525, ADR 0011 and 0019): the
# step that lets GitHub sign the release commit and publishes it with its tag in one atomic
# push, after checking that the commit is exactly a release and the tag names it.
#
# A `gh` stub stands in for GitHub's Git database API. It writes real objects into the bare
# remote and, like GitHub, moves no ref, so every case runs without a network call.
#
# The remote is a local bare repository. Its "branch protection" is an `update`
# hook, never a pre-receive hook: pre-receive declines the whole push, so a plain
# `--follow-tags` push would land no tag either and the regression case below
# would pass for the wrong reason. An update hook refuses one ref at a time, which
# is what GitHub's GH006 did to run 33113478799 -- the negative control proves the
# fixture really strands a tag before the script is shown not to.

load './test_helper.bash'

SCRIPT_REL='scripts/ci/push-release.sh'

setup() {
  export GIT_CONFIG_GLOBAL=/dev/null
  export GIT_CONFIG_NOSYSTEM=1

  REMOTE="$BATS_TEST_TMPDIR/remote.git"
  WORK="$BATS_TEST_TMPDIR/work"

  git init --quiet --bare --initial-branch=main "$REMOTE"
  git init --quiet --initial-branch=main "$WORK"
  git -C "$WORK" config user.email 'bats@example.com'
  git -C "$WORK" config user.name 'bats'

  write_version '1.6.0'
  printf '# Changelog\n' >"$WORK/CHANGELOG.md"
  printf 'site\n' >"$WORK/README.md"
  git -C "$WORK" add package.json CHANGELOG.md README.md
  git -C "$WORK" commit --quiet -m 'chore: seed'
  git -C "$WORK" remote add origin "$REMOTE"
  git -C "$WORK" push --quiet origin main

  BASE="$(git -C "$WORK" rev-parse HEAD)"

  # GitHub serves an object by its hash, also when no ref reaches it.
  git -C "$REMOTE" config uploadpack.allowAnySHA1InWant true
  export REMOTE GH_TOKEN='app-token' GITHUB_REPOSITORY='example/website'
  setup_stub_dir
  create_git_api_stub
}

APP='vilnacrm-app[bot]'

create_git_api_stub() {
  cat >"$STUB_BIN_DIR/gh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
printf 'gh %s\n' "$*" >>"$COMMAND_LOG"
[ "$1 $2 $3" = 'api --method POST' ] && [ "$5 $6" = '--input -' ]
request="$(cat)"
kind="${4#"repos/$GITHUB_REPOSITORY/git/"}"
[ "$kind" != "${API_FAILS:-}" ] || { echo 'HTTP 502' >&2; exit 1; }
export GIT_DIR="$REMOTE" GIT_INDEX_FILE="$BATS_TEST_TMPDIR/api-index"
case "$kind" in
  trees)
    git read-tree "$(jq -r .base_tree <<<"$request")"
    while IFS= read -r entry; do
      blob="$(jq -j .content <<<"$entry" | git hash-object -w --stdin)"
      git update-index --add --cacheinfo "$(jq -r .mode <<<"$entry"),$blob,$(jq -r .path <<<"$entry")"
    done < <(jq -c '.tree[]' <<<"$request")
    [ -z "${API_STRAY_FILE:-}" ] || git update-index --add --cacheinfo "100644,$blob,$API_STRAY_FILE"
    jq -n --arg sha "$(git write-tree)" '{sha: $sha}'
    ;;
  commits)
    # A named author or committer is what makes GitHub leave a commit unsigned.
    verified="$(jq '(has("author") or has("committer")) | not' <<<"$request")"
    [ -z "${API_UNSIGNED:-}" ] || verified=false
    export GIT_AUTHOR_NAME='vilnacrm-app[bot]' GIT_AUTHOR_EMAIL='app@example.com'
    export GIT_COMMITTER_NAME='GitHub' GIT_COMMITTER_EMAIL='noreply@github.com'
    message="$(jq -r .message <<<"$request")${API_MESSAGE_SUFFIX:-}"
    sha="$(git commit-tree "$(jq -r .tree <<<"$request")" -p "$(jq -r '.parents[0]' <<<"$request")" -m "$message")"
    [ -z "${API_THEN_RUN:-}" ] || env -u GIT_DIR -u GIT_INDEX_FILE bash -c "$API_THEN_RUN" >&2
    jq -n --arg sha "$sha" --argjson verified "$verified" \
      '{sha: $sha, verification: {verified: $verified, reason: (if $verified then "valid" else "unsigned" end)}}'
    ;;
  *) exit 1 ;;
esac
STUB
  chmod +x "$STUB_BIN_DIR/gh"
}

write_version() {
  printf '{\n  "name": "website",\n  "version": "%s"\n}\n' "$1" >"$WORK/package.json"
}

# What the changelog action leaves behind with git-push: 'false' -- a
# chore(release) commit carrying the bump, the changelog and any extra paths
# named, plus the annotated tag.
release_commit() {
  local version="$1" extra
  shift

  write_version "$version"
  printf '## %s\n' "$version" >>"$WORK/CHANGELOG.md"
  for extra in "$@"; do
    printf '{}\n' >"$WORK/$extra"
  done
  git -C "$WORK" add package.json CHANGELOG.md "$@"
  git -C "$WORK" commit --quiet -m "chore(release): v${version} [skip ci]"
  git -C "$WORK" tag -a "v${version}" -m "v${version}"
}

reject_main_updates() {
  cat >"$REMOTE/hooks/update" <<'HOOK'
#!/bin/sh
if [ "$1" = refs/heads/main ]; then
  echo 'GH013: Repository rule violations found for refs/heads/main.' >&2
  exit 1
fi
exit 0
HOOK
  chmod +x "$REMOTE/hooks/update"
}

push_release() {
  cd "$WORK" || return 1
  run bash "$PROJECT_ROOT/$SCRIPT_REL" "$@"
}

remote_main() {
  git ls-remote "$REMOTE" refs/heads/main | cut -f1
}

remote_tags() {
  git ls-remote --tags "$REMOTE"
}

assert_not_pushed() {
  [ "$status" -eq 1 ]
  assert_output_contains "::error::push-release: $1"
  refute_output_contains 'push-release: pushing'
  [ "$(remote_main)" = "$BASE" ]
  [ -z "$(remote_tags)" ]
}

# Also proves that nothing was created through the API.
assert_refused_before_push() {
  assert_not_pushed "$1"
  [ ! -s "$COMMAND_LOG" ]
}

# main and the tag both name one commit that GitHub signed, with the content, the parent and
# the message of the local release commit.
assert_released() {
  local tag="$1" local_commit="$2" signed
  assert_success
  assert_output_contains "push-release: OK ($tag"
  signed="$(remote_main)"
  [ "$(git ls-remote "$REMOTE" "refs/tags/$tag^{}" | cut -f1)" = "$signed" ]
  [ "$(git -C "$REMOTE" log -1 --format=%an "$signed")" = "$APP" ]
  [ "$(git -C "$REMOTE" log -1 --format='%T %P %B' "$signed")" = \
    "$(git -C "$WORK" log -1 --format='%T %P %B' "$local_commit")" ]
  [ "$(git -C "$REMOTE" rev-parse "$signed^")" = "$BASE" ]
}

# --- Positive ------------------------------------------------------------------

@test "pushes the release commit and its tag to the branch together" {
  release_commit '1.7.0'
  head="$(git -C "$WORK" rev-parse HEAD)"

  push_release v1.7.0 main
  assert_released v1.7.0 "$head"
  # The unsigned commit of the action stays on the runner.
  [ "$(remote_main)" != "$head" ]
  run git -C "$REMOTE" cat-file -e "$head"
  [ "$status" -ne 0 ]
}

@test "accepts a release commit that bumps package.json without a changelog entry" {
  write_version '1.7.0'
  git -C "$WORK" commit --quiet -am 'chore(release): v1.7.0 [skip ci]'
  git -C "$WORK" tag -a v1.7.0 -m v1.7.0

  head="$(git -C "$WORK" rev-parse HEAD)"

  push_release v1.7.0 main
  assert_released v1.7.0 "$head"
}

# --- Signing: issue #525 -------------------------------------------------------------

@test "keeps the exact bytes of the changelog and the version file" {
  printf '# Changelog\n\n- "quotes" \\ back\\slash \t tab, \303\251, \360\237\232\200 and no final newline' >"$WORK/CHANGELOG.md"
  write_version '1.7.0'
  git -C "$WORK" commit --quiet -am 'chore(release): v1.7.0 [skip ci]'
  git -C "$WORK" tag -a v1.7.0 -m v1.7.0
  head="$(git -C "$WORK" rev-parse HEAD)"

  push_release v1.7.0 main
  assert_released v1.7.0 "$head"
}

@test "names no author or committer, because GitHub then does not sign" {
  release_commit '1.7.0'
  push_release v1.7.0 main
  assert_success
  [ "$(grep -c '' "$COMMAND_LOG")" -eq 2 ]
  grep -qxF 'gh api --method POST repos/example/website/git/trees --input -' "$COMMAND_LOG"
  grep -qxF 'gh api --method POST repos/example/website/git/commits --input -' "$COMMAND_LOG"
}

@test "pushes nothing when GitHub leaves the commit unsigned" {
  release_commit '1.7.0'
  API_UNSIGNED=1 push_release v1.7.0 main
  assert_not_pushed 'GitHub did not sign'
}

@test "pushes nothing when the API returns other content than the local release commit" {
  release_commit '1.7.0'
  API_STRAY_FILE=stray.js push_release v1.7.0 main
  assert_not_pushed 'GitHub created another tree'

  API_MESSAGE_SUFFIX=' extra' push_release v1.7.0 main
  assert_not_pushed 'the signed commit'
}

@test "a run that stops before the push leaves no ref, and the next run releases" {
  for kind in trees commits; do
    git -C "$WORK" reset --quiet --hard "$BASE"
    git -C "$WORK" tag -d v1.7.0 >/dev/null 2>&1 || true
    release_commit '1.7.0'
    API_FAILS="$kind" push_release v1.7.0 main
    assert_not_pushed 'GitHub did not create'
  done
  # Killed right after GitHub created the commit: stub, command substitution, script.
  API_THEN_RUN='kill -9 $(ps -o ppid= -p $(ps -o ppid= -p "$PPID"))' push_release v1.7.0 main
  [ "$status" -eq 137 ]
  [ "$(remote_main)" = "$BASE" ]
  [ -z "$(remote_tags)" ]

  # The re-run starts from a fresh checkout, as in CI.
  cd "$BATS_TEST_TMPDIR"
  rm -rf "$WORK"
  git clone --quiet "$REMOTE" "$WORK"
  git -C "$WORK" config user.email 'bats@example.com'
  git -C "$WORK" config user.name 'bats'
  release_commit '1.7.0'
  head="$(git -C "$WORK" rev-parse HEAD)"
  push_release v1.7.0 main
  assert_released v1.7.0 "$head"
}

@test "a push that landed but lost its answer counts as a release" {
  release_commit '1.7.0'
  head="$(git -C "$WORK" rev-parse HEAD)"
  cat >"$STUB_BIN_DIR/git" <<STUB
#!/usr/bin/env bash
$(command -v git) "\$@" || exit
[ "\$1" != push ] || exit 128
STUB
  chmod +x "$STUB_BIN_DIR/git"
  push_release v1.7.0 main
  rm "$STUB_BIN_DIR/git"
  assert_released v1.7.0 "$head"
}

@test "refuses to run without the token or the repository name" {
  release_commit '1.7.0'
  GH_TOKEN='' push_release v1.7.0 main
  assert_refused_before_push 'GH_TOKEN is not set'
  GITHUB_REPOSITORY='example' push_release v1.7.0 main
  assert_refused_before_push 'GITHUB_REPOSITORY is not set'
}

# --- Regression: issue #481 ----------------------------------------------------------

@test "negative control: a plain --follow-tags push strands the tag when main is refused" {
  reject_main_updates
  release_commit '1.7.0'

  run git -C "$WORK" push origin main --follow-tags
  [ "$status" -ne 0 ]
  [ "$(remote_main)" = "$BASE" ]
  [ -n "$(git ls-remote "$REMOTE" refs/tags/v1.7.0)" ]
}

@test "a refused branch update leaves no tag on the remote" {
  reject_main_updates
  release_commit '1.7.0'

  push_release v1.7.0 main
  [ "$status" -eq 1 ]
  assert_output_contains '::error::push-release: the remote refused the atomic push'
  assert_output_contains "the release App has no bypass over main's protection yet"
  assert_output_contains 'see .github/AUTORELEASE.md, setup step 3.'
  [ "$(remote_main)" = "$BASE" ]
  [ -z "$(remote_tags)" ]
}

@test "a non-fast-forward branch update leaves no tag on the remote" {
  git -C "$WORK" commit --quiet --allow-empty -m 'feat: merged while the release ran'
  git -C "$WORK" push --quiet origin main
  concurrent="$(git -C "$WORK" rev-parse HEAD)"
  git -C "$WORK" reset --quiet --hard "$BASE"
  release_commit '1.7.0'

  push_release v1.7.0 main
  [ "$status" -eq 1 ]
  assert_output_contains "main is at $concurrent, not at the parent $BASE of the release"
  [ ! -s "$COMMAND_LOG" ]
  [ "$(remote_main)" = "$concurrent" ]
  [ -z "$(remote_tags)" ]
}

@test "a merge that lands while GitHub signs is never overwritten" {
  git -C "$WORK" commit --quiet --allow-empty -m 'feat: merged while the release ran'
  concurrent="$(git -C "$WORK" rev-parse HEAD)"
  git -C "$WORK" branch concurrent
  git -C "$WORK" reset --quiet --hard "$BASE"
  release_commit '1.7.0'

  API_THEN_RUN="git -C '$WORK' push --quiet origin concurrent:main" push_release v1.7.0 main
  [ "$status" -eq 1 ]
  assert_output_contains 'the remote refused the atomic push'
  [ "$(remote_main)" = "$concurrent" ]
  [ -z "$(remote_tags)" ]
}

# --- Release-commit scope ------------------------------------------------------------

@test "refuses any other change of package.json than the version line" {
  printf '{\n  "name": "website",\n  "scripts": { "postinstall": "x" },\n  "version": "1.7.0"\n}\n' >"$WORK/package.json"
  git -C "$WORK" commit --quiet -am 'chore(release): v1.7.0 [skip ci]'
  git -C "$WORK" tag -a v1.7.0 -m v1.7.0
  push_release v1.7.0 main
  assert_refused_before_push 'release commit'
  assert_output_contains 'changes more of package.json than the version line'
}

@test "refuses a release commit that deletes the changelog or makes a file executable" {
  write_version '1.7.0'
  git -C "$WORK" rm --quiet CHANGELOG.md
  git -C "$WORK" commit --quiet -am 'chore(release): v1.7.0 [skip ci]'
  git -C "$WORK" tag -a v1.7.0 -m v1.7.0
  push_release v1.7.0 main
  assert_refused_before_push 'release commit'
  assert_output_contains "deletes 'CHANGELOG.md' or changes the kind"

  git -C "$WORK" reset --quiet --hard "$BASE"
  git -C "$WORK" tag -d v1.7.0 >/dev/null
  chmod +x "$WORK/package.json"
  release_commit '1.7.0'
  push_release v1.7.0 main
  assert_refused_before_push 'release commit'
  assert_output_contains "deletes 'package.json' or changes the kind"
}

@test "refuses a release commit that also carries the generated SBOM" {
  release_commit '1.7.0' website-sbom.cdx.json

  push_release v1.7.0 main
  assert_refused_before_push "release commit"
  assert_output_contains "also changes 'website-sbom.cdx.json'"
}

@test "refuses a release commit that does not change package.json" {
  printf '## 1.6.0\n' >>"$WORK/CHANGELOG.md"
  git -C "$WORK" commit --quiet -am 'chore(release): v1.6.0 [skip ci]'
  git -C "$WORK" tag -a v1.6.0 -m v1.6.0

  push_release v1.6.0 main
  assert_refused_before_push "release commit"
  assert_output_contains 'does not change package.json'
}

@test "refuses a release commit that changes no files" {
  git -C "$WORK" commit --quiet --allow-empty -m 'chore(release): v1.6.0 [skip ci]'
  git -C "$WORK" tag -a v1.6.0 -m v1.6.0

  push_release v1.6.0 main
  assert_refused_before_push "release commit"
  assert_output_contains 'changes no files'
}

@test "refuses a merge commit as the release commit" {
  git -C "$WORK" switch --quiet -c side
  printf 'side\n' >>"$WORK/README.md"
  git -C "$WORK" commit --quiet -am 'docs: side change'
  git -C "$WORK" switch --quiet main
  write_version '1.7.0'
  git -C "$WORK" commit --quiet -am 'chore: bump'
  git -C "$WORK" merge --quiet --no-ff side -m 'chore(release): v1.7.0 [skip ci]'
  git -C "$WORK" tag -a v1.7.0 -m v1.7.0

  push_release v1.7.0 main
  assert_refused_before_push "release commit"
  assert_output_contains 'must have exactly one parent'
}

@test "refuses a root commit as the release commit" {
  git -C "$WORK" switch --quiet --orphan fresh
  write_version '1.7.0'
  git -C "$WORK" add package.json
  git -C "$WORK" commit --quiet -m 'chore(release): v1.7.0 [skip ci]'
  git -C "$WORK" tag -a v1.7.0 -m v1.7.0

  push_release v1.7.0 main
  assert_refused_before_push "release commit"
  assert_output_contains 'must have exactly one parent'
}

# --- Tag and version -----------------------------------------------------------------

@test "refuses a tag that does not point at HEAD" {
  release_commit '1.7.0'
  git -C "$WORK" tag -d v1.7.0 >/dev/null
  git -C "$WORK" tag -a v1.7.0 -m v1.7.0 HEAD^

  push_release v1.7.0 main
  assert_refused_before_push 'tag v1.7.0 points at'
  assert_output_contains 'not at HEAD'
}

@test "refuses a tag that does not exist locally" {
  release_commit '1.7.0'

  push_release v1.7.1 main
  assert_refused_before_push 'tag v1.7.1 does not exist locally'
}

@test "refuses a branch that shares the tag's name in place of the tag" {
  write_version '1.7.0'
  git -C "$WORK" commit --quiet -am 'chore(release): v1.7.0 [skip ci]'
  git -C "$WORK" branch v1.7.0

  push_release v1.7.0 main
  assert_refused_before_push 'tag v1.7.0 does not exist locally'
}

@test "refuses a package.json version that does not match the tag" {
  release_commit '1.7.0'
  git -C "$WORK" tag -a v1.8.0 -m v1.8.0

  push_release v1.8.0 main
  assert_refused_before_push "package.json at HEAD is at '1.7.0'"
  assert_output_contains 'does not match tag v1.8.0'
}

@test "refuses a tag that is not a plain vMAJOR.MINOR.PATCH" {
  release_commit '1.7.0'

  for bad in 1.7.0 v1.7 v1.7.0.1 v01.7.0 v1.7.0-rc.1 'v1.7.0 ' V1.7.0; do
    push_release "$bad" main
    assert_refused_before_push "tag '$bad' is not a vMAJOR.MINOR.PATCH release tag"
  done
}

@test "refuses an invalid branch name" {
  release_commit '1.7.0'

  for bad in 'main..x' 'has space' 'main.lock' '-f'; do
    push_release v1.7.0 "$bad"
    assert_refused_before_push "branch '$bad' is not a valid branch name"
  done
}

# --- Usage ---------------------------------------------------------------------------

@test "exits 2 with usage when an argument is missing, empty or extra" {
  release_commit '1.7.0'

  push_release
  [ "$status" -eq 2 ]
  assert_output_contains 'usage: push-release.sh <tag> <branch>'

  push_release v1.7.0
  [ "$status" -eq 2 ]

  push_release '' main
  [ "$status" -eq 2 ]

  push_release v1.7.0 ''
  [ "$status" -eq 2 ]

  push_release v1.7.0 main extra
  [ "$status" -eq 2 ]

  [ "$(remote_main)" = "$BASE" ]
  [ -z "$(remote_tags)" ]
}
