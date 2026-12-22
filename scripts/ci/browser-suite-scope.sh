#!/usr/bin/env bash
#
# Decides whether a pull request needs the browser suites (e2e, visual) at all.
#
# Prints `browser=false` only when EVERY file the pull request changes is a
# documentation file that no build, image or browser test reads. Anything else —
# including an empty diff, a path this script does not know, a rename out of a
# documentation path, or a git failure — prints `browser=true`: a wrong skip is
# worse than a slow run, so the default is to run.
#
# The allow-list is deliberately short and anchored:
#   docs/**/*.md                 prose documentation (no browser spec reads it)
#   specs/**                     planning artifacts
#   <root>/*.md, LICENSE         README, CHANGELOG, AGENTS, CLAUDE, CONTRIBUTING ...
#   .claude/**                   agent skills and profiles
#   .github/CODEOWNERS, .github/ISSUE_TEMPLATE/**, .github/pull_request_template.md,
#   .github/copilot-instructions.md
# Notably NOT listed: any *.md under src/, pages/ or public/ (a rendered or
# imported file), docs/** that is not Markdown, and everything under
# .github/workflows or .github/actions (they change the CI itself).
#
# Usage: scripts/ci/browser-suite-scope.sh BASE_SHA HEAD_SHA
# Writes `browser=<true|false>` to stdout (append it to $GITHUB_OUTPUT).
set -uo pipefail

base="${1:-}"
head="${2:-}"

if [ -z "$base" ] || [ -z "$head" ]; then
  echo "browser=true"
  echo "browser-suite-scope: base or head missing; running the suites" >&2
  exit 0
fi

# --no-renames lists both sides of a rename, so moving a file out of docs/ is
# judged by its new path too. The diff runs on its own so a git failure fails open.
if ! changed="$(git diff --name-only --no-renames "$base"..."$head" 2>/dev/null)"; then
  echo "browser=true"
  echo "browser-suite-scope: git diff failed; running the suites" >&2
  exit 0
fi

if [ -z "$changed" ]; then
  echo "browser=true"
  echo "browser-suite-scope: empty diff; running the suites" >&2
  exit 0
fi

doc_only='^(docs/.+\.md|specs/.+|[A-Za-z0-9_.-]+\.md|LICENSE|\.claude/.+|\.github/(CODEOWNERS|pull_request_template\.md|copilot-instructions\.md|ISSUE_TEMPLATE/.+))$'

# Any line that does not match (including one with an odd character such as a
# newline-escaped quote) keeps the suites on.
if printf '%s\n' "$changed" | grep -qvE "$doc_only"; then
  echo "browser=true"
else
  echo "browser=false"
  echo "browser-suite-scope: documentation-only change; skipping the browser suites" >&2
fi
