#!/usr/bin/env bash
# Let GitHub sign the release commit, then push it and its tag in ONE atomic push
# (issues #481 and #525, ADR 0011 and ADR 0019).
#
# `.github/workflows/autorelease.yml` used to let TriPSs/conventional-changelog-action
# finish a release with `git push origin <branch> --follow-tags`. That push is not
# atomic: the server accepts or refuses each ref on its own. On 2026-08-27 (run
# 33113478799) branch protection refused the unsigned, pull-request-less release
# commit (GH006) while the tag in the same push landed, so v1.7.0 was stranded on a
# commit that is not on main -- and the version preflight
# (check-release-version.sh) failed every run until #502 reconciled package.json
# with v1.7.0 (ADR 0013).
#
# The workflow now runs the action with `git-push: 'false'` -- it still commits and
# tags, locally -- and calls this script instead. `git push --atomic` makes the
# server apply every ref or none, so a refused branch update can no longer leave a
# tag behind, whether the refusal is a protection rule or a non-fast-forward
# because another merge reached the branch first. A server without atomic-push
# support makes git abort client-side and push nothing, which also fails closed.
#
# main accepts only signed commits and the runner has no signing key, so the commit
# that the action made is never pushed. The script creates it again through the Git
# database API with the token of the release App: GitHub signs a commit that an App
# creates without naming an author. The new commit must have the same tree, the same
# parent and the same message, or the script stops. Creating it moves no ref. So if the
# run stops before the push, nothing is visible, and a re-run starts over.
#
# Before any network call it checks what is about to be published: the tag is a
# plain vMAJOR.MINOR.PATCH, it names HEAD, package.json at HEAD carries the tag's
# version, and the release commit has one parent and changes the version line of
# package.json plus, at most, CHANGELOG.md. The release flow of bootstrap-infrastructure
# accepts a commit of the App only in exactly this form. The v1.7.0 commit also swept the freshly generated
# website-sbom.cdx.json in through the action's `git add .`; .gitignore now keeps
# that file out, and the scope check refuses any other stray workspace file the
# same way. If the version file or the changelog output ever changes what a
# release commit touches, the allow-list in release_files_ok() has to move with it.
#
# Usage: push-release.sh <tag> <branch>
# Environment: GH_TOKEN (token of the release App), GITHUB_REPOSITORY (owner/name)
set -euo pipefail

usage() {
  echo "usage: push-release.sh <tag> <branch>" >&2
  exit 2
}

fail() {
  echo "::error::push-release: $1"
  exit 1
}

[ "$#" -eq 2 ] || usage
tag="$1"
branch="$2"
[ -n "${tag}" ] && [ -n "${branch}" ] || usage

# Anchored, with no leading zeros -- the same shape check-release-version.sh
# accepts, and the only shape the changelog action writes.
if [[ ! "${tag}" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
  fail "tag '${tag}' is not a vMAJOR.MINOR.PATCH release tag"
fi

# check-ref-format alone accepts a leading dash under refs/heads/, which
# `git branch` itself refuses; a release branch never starts with one.
if [[ "${branch}" == -* ]] || ! git check-ref-format "refs/heads/${branch}"; then
  fail "branch '${branch}' is not a valid branch name"
fi

workdir="$(mktemp -d)"
trap 'rm -rf "${workdir}"' EXIT

head="$(git rev-parse --verify --quiet 'HEAD^{commit}')" ||
  fail "HEAD does not resolve to a commit"

# refs/tags/ is spelled out so a branch that happens to share the tag's name can
# never stand in for the tag.
tag_commit="$(git rev-parse --verify --quiet "refs/tags/${tag}^{commit}")" ||
  fail "tag ${tag} does not exist locally"

[ "${tag_commit}" = "${head}" ] ||
  fail "tag ${tag} points at ${tag_commit}, not at HEAD ${head}; refusing to publish it"

version="$(
  git show 'HEAD:package.json' 2>/dev/null |
    node -pe 'JSON.parse(require("fs").readFileSync(0, "utf8")).version || ""' 2>/dev/null
)" || fail "could not read the version from package.json at HEAD"

[ "v${version}" = "${tag}" ] ||
  fail "package.json at HEAD is at '${version}', which does not match tag ${tag}"

# A root commit has no parent to diff against, and a merge commit's first-parent
# diff would hide whatever the other parent brings along: a release commit is
# always a single-parent commit on top of the branch.
read -r -a commit_and_parents <<<"$(git rev-list --parents -n 1 "${head}")"
[ "${#commit_and_parents[@]}" -eq 2 ] ||
  fail "release commit ${head} must have exactly one parent"

changed="$(git diff --name-only --no-renames "${head}^" "${head}")" ||
  fail "could not list the files release commit ${head} changes"

[ -n "${changed}" ] || fail "release commit ${head} changes no files"

release_files_ok() {
  local path saw_version=false
  while IFS= read -r path; do
    case "${path}" in
      package.json) saw_version=true ;;
      CHANGELOG.md) ;;
      *)
        fail "release commit ${head} also changes '${path}' (allowed: package.json, CHANGELOG.md)"
        ;;
    esac
  done <<<"${changed}"
  "${saw_version}" || fail "release commit ${head} does not change package.json"
}

release_files_ok

while IFS= read -r path; do
  [ "$(git ls-tree --format='%(objectmode)' "${head}" -- "${path}")" = 100644 ] ||
    fail "release commit ${head} deletes '${path}' or changes the kind of the file"
done <<<"${changed}"

# The texts are compared, not the parsed documents, so no other edit can hide in the file.
git show "${head}^:package.json" >"${workdir}/before.json"
git show "${head}:package.json" >"${workdir}/after.json"
node -e '
  const [before, after] = process.argv.slice(1).map(file => require("fs").readFileSync(file, "utf8"));
  const line = /^  "version": "\d+\.\d+\.\d+"/gm;
  const [old, bumped] = [before, after].map(text => text.match(line) ?? []);
  const ok = old.length === 1 && bumped.length === 1 && before.replace(line, bumped[0]) === after;
  process.exit(ok ? 0 : 1);
' "${workdir}/before.json" "${workdir}/after.json" ||
  fail "release commit ${head} changes more of package.json than the version line"

[ -n "${GH_TOKEN:-}" ] || fail "GH_TOKEN is not set; GitHub signs the commit only for the release App"
[[ "${GITHUB_REPOSITORY:-}" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] ||
  fail "GITHUB_REPOSITORY is not set to owner/name"

remote_ref() {
  git ls-remote origin "$1" | cut -f1
}

parent="$(git rev-parse "${head}^")"
remote_head="$(remote_ref "refs/heads/${branch}")" || fail "could not read ${branch} from the remote"
[ "${remote_head}" = "${parent}" ] ||
  fail "${branch} is at ${remote_head:-no commit}, not at the parent ${parent} of the release; it moved while the release ran, and the run for its new head makes the release"

# create <kind> <request body>: prints the object that GitHub created.
create() {
  gh api --method POST "repos/${GITHUB_REPOSITORY}/git/$1" --input - <<<"$2"
}

entries='[]'
while IFS= read -r path; do
  git show "${head}:${path}" >"${workdir}/content"
  entries="$(
    jq --arg path "${path}" --rawfile content "${workdir}/content" \
      '. + [{path: $path, mode: "100644", type: "blob", content: $content}]' <<<"${entries}"
  )"
done <<<"${changed}"

tree="$(git rev-parse "${head}^{tree}")"
request="$(jq --arg base "$(git rev-parse "${parent}^{tree}")" '{base_tree: $base, tree: .}' <<<"${entries}")"
created="$(create trees "${request}")" || fail "GitHub did not create the tree of the release"
[ "$(jq -r '.sha' <<<"${created}")" = "${tree}" ] ||
  fail "GitHub created another tree than the one of release commit ${head}"

# No author and no committer: with either of them GitHub does not sign.
message="$(git log -1 --format=%B "${head}")"
request="$(
  jq -n --arg message "${message}" --arg tree "${tree}" --arg parent "${parent}" \
    '{message: $message, tree: $tree, parents: [$parent]}'
)"
created="$(create commits "${request}")" || fail "GitHub did not create the release commit"
signed="$(jq -r '.sha' <<<"${created}")"
[[ "${signed}" =~ ^[0-9a-f]{40}$ ]] || fail "GitHub returned no commit"
[ "$(jq -r '.verification.verified' <<<"${created}")" = true ] ||
  fail "GitHub did not sign ${signed}: $(jq -r '.verification.reason' <<<"${created}")"

# No ref names the commit yet; GitHub serves it by its hash. The hash of a commit covers its
# tree, parent and message, so this checks the very object that is pushed below.
git fetch --quiet --no-tags origin "${signed}" || fail "could not fetch the signed commit ${signed}"
[ "$(git log -1 --format='%T %P' "${signed}")" = "${tree} ${parent}" ] &&
  [ "$(git log -1 --format=%B "${signed}")" = "${message}" ] ||
  fail "the signed commit ${signed} is not the release commit"

# The action's tag names its own unsigned commit.
git tag --annotate --force --message "${tag}" "${tag}" "${signed}" >/dev/null

echo "push-release: pushing ${signed} to refs/heads/${branch} and tag ${tag} atomically"

# The refusal names its most likely cause, because it is the failure the lane shows
# until an admin grants the release App its bypass (ADR 0013): git's own output
# above carries GH013, but not where the fix is written down.
refused="the remote refused the atomic push; neither refs/heads/${branch} nor ${tag} was written."
refused+=" 'Changes must be made through a pull request' above means the release App has no"
refused+=" bypass over ${branch}'s protection yet: see .github/AUTORELEASE.md, setup step 3."

# --no-follow-tags keeps the refspec list exactly the two refs named here, whatever
# push.followTags a runner or developer config sets. A push that lost its answer may still
# have landed, so the remote decides, not the exit code.
git push --atomic --no-follow-tags origin \
  "${signed}:refs/heads/${branch}" "refs/tags/${tag}:refs/tags/${tag}" ||
  [ "$(remote_ref "refs/tags/${tag}^{}")" = "${signed}" ] ||
  fail "${refused}"

echo "push-release: OK (${tag} -> ${signed} on ${branch})"
