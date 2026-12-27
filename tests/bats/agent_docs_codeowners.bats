#!/usr/bin/env bats

# Regression gate for issue #374 (F3): the agent-steering files — the docs and
# scripts AI agents are contractually required to read and follow — must keep
# CODEOWNERS coverage so an edit to agent-executable instructions can never
# merge without maintainer review.
#
# Extended by issue #344 with the second class of file that needs a human in the
# loop: the artefacts a merged mistake makes unfalsifiable (an approved visual
# baseline certifies itself) and the gate configs whose quiet weakening is the
# easiest way to turn a red check green.
#
# Extended by issue #337 with the third: the files that INVOKE those gates. The
# Makefile recipe, the Dockerfiles the recipes exec into, the composite actions
# and dependabot config under .github/, and the fetch/patch scripts under
# scripts/ can each stop a gate from running without touching its config, so
# the widened patterns are pinned here by name exactly like the first two lists.

load './test_helper.bash'

CODEOWNERS_FILE="$PROJECT_ROOT/.github/CODEOWNERS"

@test "CODEOWNERS exists in .github" {
  [ -f "$CODEOWNERS_FILE" ]
}

@test "every agent-steering path keeps CODEOWNERS coverage with an owner" {
  local paths=(
    '/CLAUDE.md'
    '/AGENTS.md'
    '/cursor-project-guide.md'
    '/.claude/'
    '/scripts/get-pr-comments.sh'
    '/.github/CODEOWNERS'
  )

  local path
  for path in "${paths[@]}"; do
    if ! awk -v p="$path" '$1 == p && $2 ~ /^@/ { found = 1 } END { exit found ? 0 : 1 }' \
      "$CODEOWNERS_FILE"; then
      echo "Missing CODEOWNERS coverage (pattern + @owner) for: $path" >&2
      return 1
    fi
  done
}

@test "every approved-by-definition artefact and gate config keeps CODEOWNERS coverage" {
  local paths=(
    '/src/test/visual/*-snapshots/'
    '/src/test/visual/**/*-snapshots/'
    '/.github/workflows/'
    '/scripts/ci/'
    '/config/serving-policy.json'
    '/config/serving/'
    '/scripts/ci/serving-config.mjs'
    '/scripts/ci/served-root.mjs'
    '/tsconfig.json'
    '/eslint.config.mjs'
    '/jest.config.ts'
    '/stryker.config.mjs'
    '/playwright.config.ts'
    '/.dependency-cruiser.js'
    '/config/'
    '/.trivyignore.yaml'
    '/deploy/'
  )

  local path
  for path in "${paths[@]}"; do
    if ! awk -v p="$path" '$1 == p && $2 ~ /^@/ { found = 1 } END { exit found ? 0 : 1 }' \
      "$CODEOWNERS_FILE"; then
      echo "Missing CODEOWNERS coverage (pattern + @owner) for: $path" >&2
      return 1
    fi
  done
}

@test "every gate-invocation surface keeps CODEOWNERS coverage (issue #337)" {
  # `/*.Dockerfile` is a glob on purpose: the next `<Name>.Dockerfile` at the root
  # is covered the day it lands, the same reason CODEOWNERS owns config/ as a
  # directory. The existence test below expands it with globstar, so a root that
  # no longer holds any `<Name>.Dockerfile` turns that test red as well.
  local paths=(
    '/Makefile'
    '/Dockerfile'
    '/*.Dockerfile'
    '/src/test/load/Dockerfile'
    '/.github/'
    '/scripts/'
  )

  local path
  for path in "${paths[@]}"; do
    if ! awk -v p="$path" '$1 == p && $2 ~ /^@/ { found = 1 } END { exit found ? 0 : 1 }' \
      "$CODEOWNERS_FILE"; then
      echo "Missing CODEOWNERS coverage (pattern + @owner) for: $path" >&2
      return 1
    fi
  done
}

@test "every owned path that names a file still exists" {
  # A CODEOWNERS entry for a path that has been renamed or deleted is coverage
  # that silently stopped applying — the file it guarded now merges unreviewed
  # under its new name. Directory and glob patterns are checked by expansion, so
  # a snapshot directory that moves is caught too.
  local pattern owner target

  while read -r pattern owner; do
    case "$pattern" in
      ''|'#'*) continue ;;
    esac
    [ -n "$owner" ] || continue
    # The only file that is owned before it exists: normally no finding is accepted, and
    # service-publish.yml of bootstrap-infrastructure fixes the name.
    [ "$pattern" != '/.trivyignore.yaml' ] || continue

    # CODEOWNERS patterns are repo-root-anchored when they start with `/`.
    target="$PROJECT_ROOT/${pattern#/}"

    # globstar is what makes `**` mean "any number of directories, including none",
    # which is the gitignore semantics CODEOWNERS follows. Without it bash reads `**`
    # as a single `*` and expands the pattern to a DIFFERENT set of paths than GitHub
    # would, so the check would be answering the wrong question.
    #
    # What this proves is bounded, deliberately: that the pattern still matches
    # something in the tree. Because `**` also matches zero directories, deleting
    # only the deeper `src/test/visual/swagger/*-snapshots/` leaves the depth-1
    # directories matching and this assertion green. Catching that needs a coverage
    # rule per snapshot directory, which would have to be regenerated on every new
    # spec file; the assertion above — an explicit list of patterns that must be
    # present — is where the depth-2 entry is actually pinned.
    if [[ "$pattern" == *'*'* ]]; then
      shopt -s globstar
      compgen -G "$target" > /dev/null || {
        echo "CODEOWNERS pattern matches nothing in the tree: $pattern" >&2
        shopt -u globstar
        return 1
      }
      shopt -u globstar
      continue
    fi

    if [ ! -e "${target%/}" ]; then
      echo "CODEOWNERS owns a path that no longer exists: $pattern" >&2
      return 1
    fi
  done < "$CODEOWNERS_FILE"
}
