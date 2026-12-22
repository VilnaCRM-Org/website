#!/usr/bin/env bash
#
# Registry + digest-pin policy for every committed Dockerfile (issue #370).
#
# Three rules are enforced on every image that a Dockerfile pulls: the base of a `FROM`, the
# source of a `COPY --from=` or a `RUN --mount=...,from=`, and the frontend that a leading
# `# syntax=` line names (it runs the whole build):
#
#   1. No Docker Hub (docker.io) images — explicit *or* implicit. The repo's
#      four repeated docker.io -> public-ECR migrations (#191, #206, #251,
#      #253) all recurred because nothing enforced the registry repo-wide; a
#      single conformance lint at the first incident would have prevented the
#      other three.
#   2. Every external image must be digest-pinned (`@sha256:<digest>`), so
#      a re-pushed mutable tag cannot silently change what a build runs. The
#      digest must be a concrete 64-char lowercase hex value — an empty,
#      malformed, or variable-valued suffix (`@sha256:`, `@sha256:${DIGEST}`)
#      does not satisfy the pin.
#
#   3. No Amazon ECR images: ECR Public (`public.ecr.aws/...`, `ecr-public.aws.com/...`) and
#      private registries (`<id>.dkr.ecr.<region>.amazonaws.com/...`, the dual-stack
#      `<id>.dkr-ecr.<region>.on.aws/...`, their FIPS forms, in every AWS partition), for the
#      same reason as rule 1: ECR Public rations anonymous pulls per runner IP (ADR 0014).
#      The shipped image is pulled from GHCR.
#
# Rules 1 and 3 have ONE escape: a maintainer exception recorded in
# config/docker-policy-exceptions.txt (CODEOWNERS-protected, like the rest of config/) for a
# TEST-ONLY image. A line is `<Dockerfile> <image ref without digest> test-only <reason>`;
# the kind must be exactly `test-only` and the reason is mandatory. An exception never
# relaxes rule 2 (the digest pin), and in the default whole-repository run an exception that
# no Dockerfile uses any more is itself a violation, so the file cannot accumulate dead grants.
# DOCKER_POLICY_EXCEPTIONS points the lint at another file (the bats fixtures).
#
# Internal build-stage references (the name of an earlier stage, or its number in
# `COPY --from=`) and `scratch` pull nothing, so they are exempt. Docker treats stage
# names case-insensitively, so the exemption does too. Dependabot's `docker` ecosystem (#364) keeps the
# pinned digests fresh while preserving the human-readable tag.
#
# This script is no Dockerfile parser, so it refuses whatever BuildKit could read differently:
#   - a byte order mark, a carriage return, a vertical tab or a form feed; outside comments
#     everything but printable ASCII, blanks and tabs;
#   - content that does not start with an instruction (BuildKit reads a `{` or `//` there as a
#     syntax directive), and an `# escape=` directive;
#   - a quote, a backslash or a backtick in a leading flag of FROM, COPY, ADD or RUN;
#   - an image reference with anything but letters, digits and `._:/@-`, so also one with an ARG;
#   - a here-document;
#   - a stage name that is not lowercase letters, digits, `_`, `.` and `-`, starting with a letter.
#
# Physical lines joined by a backslash are folded into one logical instruction first, as Docker
# does it: blanks may follow the backslash, a doubled one continues nothing, and comments and
# empty lines in between are dropped.
#
# Usage:
#   scripts/ci/lint-dockerfile-policy.sh [DOCKERFILE ...]
#
# With no arguments, every tracked *Dockerfile* is checked (via `git ls-files`).
# Explicit paths are accepted so the policy can be unit-tested against fixtures.
#
# Intentionally written for POSIX-ish bash (no associative arrays / mapfile /
# `${x,,}`) so it runs identically on the CI runner and on an older host bash.

set -eu
# Bytes, not characters: a blank is then only what every tool agrees on.
export LC_ALL=C

# Lowercase helper (portable substitute for bash 4's `${x,,}`).
lc() {
  printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]'
}

# Resolve the target file list.
files=()
if [ "$#" -gt 0 ]; then
  # Explicit paths — used by the fixtures/self-tests.
  files=("$@")
else
  # Default: every tracked Dockerfile. Capture git's output *and* exit status
  # explicitly (a process substitution would hide a git failure), then fall
  # back to a filesystem scan when git is unavailable or this is not a
  # checkout.
  discovered=""
  if ! discovered="$(git ls-files '*Dockerfile*' 2>/dev/null)" || [ -z "$discovered" ]; then
    discovered="$(find . -type f -name '*Dockerfile*' \
      -not -path './node_modules/*' -not -path './.git/*' 2>/dev/null)"
  fi
  while IFS= read -r tracked; do
    if [ -n "$tracked" ]; then
      files+=("$tracked")
    fi
  done <<EOF
$discovered
EOF
  # This repo always ships Dockerfiles; finding none means discovery broke, so
  # fail loudly rather than let the gate silently pass on zero files.
  if [ "${#files[@]}" -eq 0 ]; then
    printf 'ERROR: no Dockerfiles found to lint (expected at least one). Is this a repository checkout?\n' >&2
    exit 1
  fi
fi

status=0
violation() {
  printf 'POLICY VIOLATION: %s\n' "$1" >&2
  status=1
}

# Maintainer exceptions (rules 1 and 3). Parsed once into a newline-separated list of
# `<dockerfile>|<image>` keys; `exception_used` records which keys a FROM consumed.
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exceptions_file="${DOCKER_POLICY_EXCEPTIONS:-$script_dir/../../config/docker-policy-exceptions.txt}"
nl=$'\n'
exception_keys="$nl"
exception_used="$nl"
if [ -f "$exceptions_file" ]; then
  exception_lineno=0
  while IFS= read -r exception_line || [ -n "$exception_line" ]; do
    exception_lineno=$((exception_lineno + 1))
    case "$exception_line" in
      "" | "#"* | [[:space:]]*"#"*) continue ;;
    esac
    ex_file="" ex_image="" ex_kind="" ex_reason=""
    read -r ex_file ex_image ex_kind ex_reason <<<"$exception_line"
    if [ -z "$ex_reason" ] || [ "$ex_kind" != "test-only" ]; then
      violation "$exceptions_file:$exception_lineno: an exception is '<Dockerfile> <image> test-only <reason>'; only test-only images may be excepted and the reason is mandatory"
      continue
    fi
    exception_keys="$exception_keys$ex_file|$ex_image$nl"
  done <"$exceptions_file"
fi

# Whether $1 (Dockerfile) may pull $2 (image without digest) under a recorded exception.
has_exception() {
  key="${1#./}|$2"
  case "$exception_keys" in
    *"$nl$key$nl"*)
      case "$exception_used" in
        *"$nl$key$nl"*) : ;;
        *) exception_used="$exception_used$key$nl" ;;
      esac
      return 0
      ;;
  esac
  return 1
}

# Strip the blanks around $1.
trim() {
  trimmed="${1#"${1%%[![:space:]]*}"}"
  trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
}

# Enforce the rules on one external image reference: check_image <image> <where it is used>.
# Reads the loop-scoped `df` (for messages) and records failures via `violation`.
check_image() {
  image="$1"
  used="$2"
  # A quote, a backslash or a variable would be resolved by the build and could name any registry.
  case "$image" in
    *[!A-Za-z0-9._:/@-]*)
      violation "$df: an image reference must be spelled out, with letters, digits and '._:/@-' only: '$used'"
      return 0
      ;;
  esac
  registry="${image%%/*}"           # part before the first '/'
  reghost="$(lc "${registry%%:*}")" # host without :PORT, lowercased — registry
                                    # hostnames are case-insensitive, so
                                    # `DOCKER.IO/...` must classify as Docker Hub
  is_dockerhub=0
  if [ "$image" = "${image#*/}" ]; then
    # No registry component at all, e.g. `node:23-alpine` (Docker Hub library).
    is_dockerhub=1
  else
    case "$reghost" in
      docker.io | *.docker.io)
        # Explicitly spelled Docker Hub (docker.io / registry-1.docker.io ...).
        is_dockerhub=1
        ;;
      *.* | localhost)
        # A real registry host (has a dot) or a local registry — allowed.
        : ;;
      *)
        # A single-label first component is an implicit Docker Hub reference
        # (`library/node`, `user/img`) UNLESS it carries a port
        # (`registry:5000/img`), which only ever denotes an explicit registry
        # host — Docker Hub short forms never contain a ':' before the first '/'.
        case "$registry" in
          *:*) : ;;
          *) is_dockerhub=1 ;;
        esac
        ;;
    esac
  fi

  # Amazon ECR, public or private: the same quota problem as Docker Hub (rule 3).
  # A private registry is recognised by its service label, not by the domain behind it, so a
  # partition with another DNS suffix is covered too.
  is_ecr=0
  case "$reghost" in
    public.ecr.aws | ecr-public.aws.com \
      | *.dkr.ecr.* | *.dkr.ecr-fips.* | *.dkr-ecr.* | *.dkr-ecr-fips.*)
      if [ "$image" != "${image#*/}" ]; then is_ecr=1; fi
      ;;
  esac

  if [ "$is_dockerhub" -eq 1 ] || [ "$is_ecr" -eq 1 ]; then
    if ! has_exception "$df" "${image%%@*}"; then
      if [ "$is_ecr" -eq 1 ]; then
        violation "$df: Amazon ECR is forbidden; pull from an accepted registry (GHCR) or record a test-only maintainer exception in config/docker-policy-exceptions.txt: '$used'"
      else
        violation "$df: Docker Hub is forbidden; pull from an accepted registry (GHCR) or record a test-only maintainer exception in config/docker-policy-exceptions.txt: '$used'"
      fi
    fi
  fi

  case "$image" in
    *@sha256:*)
      # The digest is the final `@sha256:` component; require a concrete
      # 64-char lowercase hex value so an empty/variable/short suffix cannot
      # satisfy the pin.
      digest="${image##*@sha256:}"
      case "$digest" in
        "" | *[!0-9a-f]*)
          violation "$df: @sha256 digest must be exactly 64 lowercase hex characters: '$used'" ;;
        *)
          if [ "${#digest}" -ne 64 ]; then
            violation "$df: @sha256 digest must be exactly 64 lowercase hex characters: '$used'"
          fi
          ;;
      esac
      ;;
    *)
      violation "$df: image must be digest-pinned with @sha256:<digest>: '$used'" ;;
  esac
}

# Whether $1 pulls nothing: empty, `scratch`, or a stage declared earlier in this file.
is_internal() {
  case "$(lc "$1")" in
    "" | scratch) return 0 ;;
  esac
  case "$stages" in
    *" $(lc "$1") "*) return 0 ;;
  esac
  return 1
}

# FROM [--platform=...] <image> [AS <name>]; `toks` holds the words.
lint_from() {
  idx=1
  while case "${toks[$idx]:-}" in --*) true ;; *) false ;; esac; do
    check_flag "${toks[$idx]}"
    idx=$((idx + 1))
  done
  base="${toks[$idx]:-}"
  is_internal "$base" || check_image "$base" "FROM $base"

  # An optional `AS <name>` declares a stage that later instructions may name.
  if [ "$(lc "${toks[$((idx + 1))]:-}")" = "as" ]; then
    stage="${toks[$((idx + 2))]:-}"
    case "$stage" in
      [!a-z]* | *[!a-z0-9_.-]* | "")
        violation "$df: a stage name must be lowercase letters, digits, '_', '.' or '-' and start with a letter: 'AS $stage'" ;;
      *) stages="$stages$stage " ;;
    esac
  fi
}

# Quoting can hide where a flag ends and what it names.
check_flag() {
  case "$1" in
    *[\"\'\\\`]*) violation "$df: a flag must not hold a quote, a backslash or a backtick: '$1'" ;;
  esac
}

# The sources that the leading flags of a COPY, ADD or RUN name; `toks` holds the words and $1 the
# instruction. A number is a stage for COPY only: a mount takes it for an image.
lint_flags() {
  idx=1
  while case "${toks[$idx]:-}" in --*) true ;; *) false ;; esac; do
    flag="${toks[$idx]}"
    idx=$((idx + 1))
    check_flag "$flag"
    case "$1:$(lc "$flag")" in
      copy:--from=*)
        source="${flag#*=}"
        case "$source" in
          *[!0-9]*) is_internal "$source" || check_image "$source" "COPY --from=$source" ;;
        esac
        ;;
      run:--mount=*)
        while IFS= read -r option; do
          case "$(lc "$option")" in
            from=*)
              source="${option#*=}"
              is_internal "$source" || check_image "$source" "RUN --mount from=$source"
              ;;
          esac
        done <<EOF
$(printf '%s\n' "${flag#*=}" | tr ',' '\n')
EOF
        ;;
    esac
  done
}

# Enforce the policy on a single, already line-folded logical instruction. Instructions that
# pull nothing are ignored. Reads and updates the file-scoped `stages` alias set.
lint_instruction() {
  case "$1" in
    *"<<"*) violation "$df: a here-document is not allowed, use a script file: '$1'" ;;
  esac
  read -r -a toks <<<"$1"
  # An ONBUILD trigger runs in the build that uses the image.
  if [ "$(lc "${toks[0]:-}")" = "onbuild" ]; then
    toks=("${toks[@]:1}")
  fi
  case "$(lc "${toks[0]:-}")" in
    from) lint_from ;;
    copy) lint_flags copy ;;
    add) lint_flags add ;;
    run) lint_flags run ;;
  esac
}

# Whether the instruction in $1 goes on in the next line; `folded` is its text without the
# backslash.
continues() {
  folded="${1%"${1##*[![:space:]]}"}"
  case "$folded" in
    *"\\\\") return 1 ;;
    *"\\") folded="${folded%"\\"}" ;;
    *) return 1 ;;
  esac
}

# Whether $1 is free of the forms that the header lists for a whole file. Also checks the image
# that a `# syntax=` line before the first instruction names.
check_form() {
  if grep -aq "$(printf '[\r\v\f]\|\357\273\277')" "$1"; then
    violation "$df: a byte order mark, carriage return, vertical tab or form feed is not allowed"
    return 1
  fi
  if grep -av '^[[:blank:]]*#' "$1" | grep -aq "$(printf '[^\t -~]')"; then
    violation "$df: outside comments only printable ASCII is allowed"
    return 1
  fi
  directive='^#[[:blank:]]*(escape|syntax)[[:blank:]]*=[[:blank:]]*([^[:blank:]]*)'
  while IFS= read -r rawline || [ -n "$rawline" ]; do
    trim "$rawline"
    case "$trimmed" in
      "") continue ;;
      "#"*) : ;;
      [A-Za-z]*) return 0 ;;
      *)
        violation "$df: the content must start with an instruction: '$trimmed'"
        return 1
        ;;
    esac
    # A lowercase copy finds the directive, the line itself gives the image.
    if [[ "$(lc "$trimmed")" =~ $directive ]]; then
      if [ "${BASH_REMATCH[1]}" = escape ]; then
        violation "$df: an escape directive is not allowed: '$trimmed'"
        return 1
      fi
      trim "${trimmed#*=}"
      image="${trimmed%%[[:blank:]]*}"
      check_image "$image" "# syntax=$image"
    fi
  done <"$1"
}

for df in "${files[@]}"; do
  if [ ! -f "$df" ]; then
    violation "file not found: $df"
    continue
  fi

  # Space-delimited set of lowercased stage aliases declared earlier in this
  # file (`... AS <name>`). A later instruction that names one of these must not
  # be treated as a pull.
  stages=" "

  check_form "$df" || continue

  # Fold line-continuations into a single logical instruction, then lint it. A
  # comment is never folded, so a backslash at its end cannot merge a
  # following instruction out of sight. `|| [ -n "$rawline" ]` processes a final
  # line that lacks a trailing newline.
  pending=""
  while IFS= read -r rawline || [ -n "$rawline" ]; do
    trim "$rawline"
    case "$trimmed" in
      "" | "#"*) continue ;;
    esac
    if continues "$rawline"; then
      pending="$pending$folded"
      continue
    fi
    lint_instruction "$pending$rawline"
    pending=""
  done <"$df"
  # An instruction left dangling on a trailing continuation (malformed, but still
  # lint what we have rather than skip it silently).
  lint_instruction "$pending"
done

# A grant nothing uses any more is dead weight that would let the image creep back in unseen
# (whole-repository run only; a fixture run names its own files and cannot judge it).
if [ "$#" -eq 0 ]; then
  while IFS= read -r key; do
    [ -n "$key" ] || continue
    case "$exception_used" in
      *"$nl$key$nl"*) : ;;
      *) violation "$exceptions_file: exception '${key%%|*} ${key#*|}' is used by no Dockerfile; remove it" ;;
    esac
  done <<EOF
$exception_keys
EOF
fi

if [ "$status" -ne 0 ]; then
  printf '\nDockerfile registry/digest policy failed. See scripts/ci/lint-dockerfile-policy.sh for the rules.\n' >&2
fi
exit "$status"
