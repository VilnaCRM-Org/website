#!/usr/bin/env bats
#
# Coverage for scripts/ci/lint-dockerfile-policy.sh — the registry + digest-pin
# policy gate (issue #370). Exercises the parser's edge cases directly against
# throwaway Dockerfile fixtures so a regression in the policy logic is caught
# without a container build.
#
# Scenario-class coverage (AGENTS.md Step 2/3):
#   - Positive / happy path: compliant explicit-registry + digest-pinned,
#     multi-line, scratch, --platform, and port-registry FROMs pass.
#   - Negative / error: Docker Hub (implicit, explicit, uppercase-host),
#     unpinned, and empty/variable/short/wrong-length/uppercase digests fail.
#   - Boundary / edge (empty, null, missing data): a no-FROM file passes; a
#     missing file path is reported and fails.
#   Not applicable: Loading, retry, timeout, and error (async) states — the
#   linter is a synchronous local-file CLI with no async boundary.

load './test_helper.bash'

setup() {
  LINTER="$PROJECT_ROOT/scripts/ci/lint-dockerfile-policy.sh"
  FIXTURE="$BATS_TEST_TMPDIR/Dockerfile.fixture"
  # A concrete 64-char lowercase hex digest for the compliant fixtures.
  HEX64="deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef"
}

# Write $2.. as the fixture body (each arg is one line).
write_fixture() {
  printf '%s\n' "$@" > "$FIXTURE"
}

lint_fixture() {
  run bash "$LINTER" "$FIXTURE"
}

# --- the real repository must satisfy its own policy -----------------------

@test "every tracked Dockerfile in the repo passes the policy" {
  run bash "$LINTER"
  [ "$status" -eq 0 ]
}

# --- compliant references pass ---------------------------------------------

@test "an explicit-registry, digest-pinned image passes" {
  write_fixture "FROM ghcr.io/example/node:24.18.0-alpine3.23@sha256:$HEX64"
  lint_fixture
  [ "$status" -eq 0 ]
}

@test "scratch, --platform flags, and lowercase from/as are accepted" {
  write_fixture \
    "FROM --platform=linux/amd64 ghcr.io/example/golang:1.24@sha256:$HEX64 AS build" \
    "from build as final" \
    "FROM scratch"
  lint_fixture
  [ "$status" -eq 0 ]
}

@test "a single-label registry host with a port is treated as an explicit registry" {
  write_fixture "FROM registry.internal:5000/app@sha256:$HEX64"
  lint_fixture
  [ "$status" -eq 0 ]
  write_fixture "FROM myregistry:5000/team/app@sha256:$HEX64"
  lint_fixture
  [ "$status" -eq 0 ]
}

# --- multi-line FROM continuations -----------------------------------------

@test "a compliant multi-line FROM is folded and accepted" {
  write_fixture \
    "FROM \\" \
    "  ghcr.io/example/node:24@sha256:$HEX64 \\" \
    "  AS base" \
    "FROM base"
  lint_fixture
  [ "$status" -eq 0 ]
}

@test "a non-compliant multi-line FROM is still rejected" {
  write_fixture \
    "FROM \\" \
    "  node:23-alpine"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"Docker Hub is forbidden"* ]]
}

@test "a trailing-backslash comment does not swallow a following FROM" {
  write_fixture \
    "# a comment ending in a backslash \\" \
    "FROM node:23"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"Docker Hub is forbidden"* ]]
}

# --- Docker Hub is forbidden (explicit and implicit) -----------------------

@test "an implicit Docker Hub library image is rejected" {
  write_fixture "FROM node:23-alpine"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"Docker Hub is forbidden"* ]]
}

@test "an explicit docker.io reference is rejected even when digest-pinned" {
  write_fixture "FROM docker.io/library/node:24@sha256:$HEX64"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"Docker Hub is forbidden"* ]]
}

@test "a single-label user/image reference is rejected as implicit Docker Hub" {
  write_fixture "FROM library/node@sha256:$HEX64"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"Docker Hub is forbidden"* ]]
}

@test "an uppercase-host Docker Hub reference is rejected (hosts are case-insensitive)" {
  write_fixture "FROM DOCKER.IO/library/node@sha256:$HEX64"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"Docker Hub is forbidden"* ]]
}

# --- digest pinning must be a concrete 64-char hex value -------------------

@test "an unpinned explicit-registry image is rejected" {
  write_fixture "FROM ghcr.io/example/node:24"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"must be digest-pinned"* ]]
}

@test "an empty @sha256 suffix is rejected" {
  write_fixture "FROM ghcr.io/example/node:24@sha256:"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"64 lowercase hex"* ]]
}

@test "a variable-valued @sha256 suffix is rejected" {
  write_fixture 'FROM ghcr.io/example/node:24@sha256:${DIGEST}'
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"an image reference must be spelled out"* ]]
}

@test "a short/malformed @sha256 digest is rejected" {
  write_fixture "FROM ghcr.io/example/node:24@sha256:abc123"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"64 lowercase hex"* ]]
}

@test "a wrong-length all-hex @sha256 digest is rejected" {
  write_fixture "FROM ghcr.io/example/node:24@sha256:${HEX64}ab"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"64 lowercase hex"* ]]
}

@test "an uppercase-hex @sha256 digest is rejected" {
  write_fixture "FROM ghcr.io/example/node:24@sha256:DEADBEEFdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"64 lowercase hex"* ]]
}

# --- boundary / edge: empty and missing inputs -----------------------------

@test "a Dockerfile with no FROM instruction passes" {
  write_fixture "# a Dockerfile with only a comment, no FROM instruction" "RUN true"
  lint_fixture
  [ "$status" -eq 0 ]
}

@test "a missing Dockerfile path is reported and fails" {
  run bash "$LINTER" "$BATS_TEST_TMPDIR/does-not-exist.Dockerfile"
  [ "$status" -eq 1 ]
  [[ "$output" == *"file not found"* ]]
}

# --- images outside FROM: COPY --from, RUN --mount and the syntax frontend -----------------

# The finding must name the rule ($1) and the instruction ($2).
assert_violation() {
  [ "$status" -eq 1 ]
  [[ "$output" == *"$1"*"'$2"* ]]
}

GOOD="FROM ghcr.io/example/node:24@sha256:deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef AS build"

@test "stage names, stage numbers and scratch are allowed outside FROM" {
  write_fixture "$GOOD" "FROM scratch AS out" \
    "COPY --from=build /a /a" "COPY --chown=1:1 --from=BUILD /a /b" \
    "COPY --from=0 /a /d" "copy --from=scratch / /e" "COPY --chown=1:1 node:23 /f" \
    "RUN --mount=type=bind,from=build,target=/x --mount=type=cache,target=/y true" \
    "RUN echo --mount=type=bind,from=node:23" "ONBUILD COPY --from=build /a /g"
  lint_fixture
  [ "$status" -eq 0 ]
}

@test "a pinned image from an accepted registry is allowed outside FROM" {
  local image="ghcr.io/example/tool:1@sha256:$HEX64"
  write_fixture "# syntax=$image" "$GOOD" "COPY --from=$image /a /a" \
    "RUN --mount=type=bind,from=$image,target=/x true"
  lint_fixture
  [ "$status" -eq 0 ]
}

@test "COPY --from an external image follows the rules" {
  write_fixture "$GOOD" "COPY --from=node:23 /a /a"
  lint_fixture
  assert_violation "Docker Hub is forbidden" "COPY --from=node:23"
  assert_violation "must be digest-pinned" "COPY --from=node:23"

  write_fixture "$GOOD" "COPY --from=ghcr.io/example/tool:1 /a /a"
  lint_fixture
  assert_violation "must be digest-pinned" "COPY --from=ghcr.io/example/tool:1"

  write_fixture "$GOOD" "copy --link --from=public.ecr.aws/x/y@sha256:$HEX64 /a /a"
  write_exceptions "# none"
  lint_fixture
  assert_violation "Amazon ECR is forbidden" "COPY --from=public.ecr.aws/x/y"

  write_fixture "$GOOD" "ONBUILD COPY --from=node:23 /a /a"
  lint_fixture
  assert_violation "Docker Hub is forbidden" "COPY --from=node:23"
}

@test "a stage of a later line, or one held in a variable, is not taken for a stage" {
  write_fixture "$GOOD" "COPY --from=later /a /a" "FROM build AS later"
  lint_fixture
  assert_violation "Docker Hub is forbidden" "COPY --from=later"
  write_fixture "$GOOD" 'RUN --mount=type=bind,from=${TOOL},target=/x true'
  lint_fixture
  assert_violation "an image reference must be spelled out" 'RUN --mount from=${TOOL}'
}

@test "RUN --mount from an external image follows the rules, in every mount" {
  write_fixture "$GOOD" "RUN --mount=type=cache,target=/c --mount=target=/x,FROM=node:23 true"
  lint_fixture
  assert_violation "Docker Hub is forbidden" "RUN --mount from=node:23"

  write_fixture "$GOOD" "RUN --network=none --mount=type=bind,from=ghcr.io/example/tool:1,target=/x true"
  lint_fixture
  assert_violation "must be digest-pinned" "RUN --mount from=ghcr.io/example/tool:1"

  # Docker reads a number here as an image name.
  write_fixture "$GOOD" "RUN --mount=type=bind,from=0,target=/x true"
  lint_fixture
  assert_violation "Docker Hub is forbidden" "RUN --mount from=0"
}

@test "a wrapped COPY or RUN is folded as Docker folds it" {
  write_fixture "$GOOD" "COPY --link \\  " "  # a comment" "" "  --from=node:23 /a /a"
  lint_fixture
  assert_violation "Docker Hub is forbidden" "COPY --from=node:23"

  write_fixture "$GOOD" "RUN --mount=type=cache,target=/c \\" "  --mount=type=bind,from=node:23,target=/x \\" "  true"
  lint_fixture
  assert_violation "Docker Hub is forbidden" "RUN --mount from=node:23"

  # A doubled escape character ends the instruction.
  write_fixture "$GOOD" 'RUN echo a\\\\' "FROM node:23"
  lint_fixture
  assert_violation "Docker Hub is forbidden" "FROM node:23"
}

@test "the syntax frontend follows the rules" {
  write_fixture "# syntax=docker/dockerfile:1" "$GOOD"
  lint_fixture
  assert_violation "Docker Hub is forbidden" "# syntax=docker/dockerfile:1"

  write_fixture "#!/usr/bin/env docker" "#Syntax = ghcr.io/example/frontend:1" "$GOOD"
  lint_fixture
  assert_violation "must be digest-pinned" "# syntax=ghcr.io/example/frontend:1"

  # An ordinary comment is no directive.
  write_fixture "$GOOD" "# syntax=docker/dockerfile:1"
  lint_fixture
  [ "$status" -eq 0 ]
}

# --- forms that BuildKit could read differently are refused, not interpreted ---------------

# The fixture (each arg is one line, with printf escapes) must fail for the reason $1.
assert_refused() {
  local reason="$1"
  shift
  printf '%b\n' "$@" > "$FIXTURE"
  lint_fixture
  [ "$status" -eq 1 ] || { echo "accepted: $*"; return 1; }
  [[ "$output" == *"$reason"* ]] || { echo "$output"; return 1; }
}

@test "a byte order mark, carriage return, vertical tab or form feed is refused" {
  local reason="a byte order mark, carriage return, vertical tab or form feed is not allowed" blank
  assert_refused "$reason" "\xef\xbb\xbf$GOOD"
  for blank in '\r' '\v' '\f'; do
    assert_refused "$reason" "$GOOD" "COPY${blank}--from=build /a /a"
  done
}

@test "other text than printable ASCII is refused outside comments" {
  assert_refused "only printable ASCII is allowed" "$GOOD" "\xc2\xa0COPY --from=build /a /a"
  write_fixture "# a comment – with a dash" "$GOOD"
  lint_fixture
  [ "$status" -eq 0 ]
}

@test "a syntax directive in another form and an escape directive are refused" {
  local reason="the content must start with an instruction"
  assert_refused "$reason" '{"syntax": "docker/dockerfile:1"}' "$GOOD"
  assert_refused "$reason" "#!/usr/bin/env x" "// syntax=docker/dockerfile:1" "$GOOD"
  assert_refused "an escape directive is not allowed" '# Escape = `' "$GOOD"
}

@test "a quote, backslash or backtick in a leading flag is refused" {
  local reason="a flag must not hold a quote, a backslash or a backtick" flag instruction
  for flag in '--from="build"' "--from='build'" '--chown="1 --from=node:23"' '--fr\\\\om=build' '--from=`build'; do
    for instruction in COPY ADD RUN "ONBUILD COPY" "onbuild run"; do
      assert_refused "$reason" "$GOOD" "$instruction $flag /a /a"
    done
  done
  assert_refused "$reason" "FROM --platform=\"a scratch \" node:23"
  # A quote behind the flags is ordinary text.
  write_fixture "$GOOD" "RUN --network=none echo \"--from='x'\""
  lint_fixture
  [ "$status" -eq 0 ]
}

# The image $1 must be refused in every place that can name one.
assert_image_refused() {
  local reason="an image reference must be spelled out"
  write_fixture "# syntax=$1" "ARG R=docker" "ARG HUB=docker.io" "$GOOD" "FROM $1" "FROM --platform=linux/amd64 $1 AS other" \
    "COPY --from=$1 /a /a" "RUN --mount=type=bind,from=$1,target=/x true"
  lint_fixture
  assert_violation "$reason" "# syntax=$1"
  assert_violation "$reason" "FROM $1"
  assert_violation "$reason" "COPY --from=$1"
  assert_violation "$reason" "RUN --mount from=$1"
  [ "$(grep -c "$reason" <<<"$output")" -eq 5 ]
}

@test "an image with a quoted host is refused" {
  assert_image_refused "docker\".io\"/library/node@sha256:$HEX64"
  assert_image_refused "\"docker.io\"/library/node:23@sha256:$HEX64"
  assert_image_refused "'docker.io/library/node:23@sha256:$HEX64'"
}

@test "an image with an escaped host is refused" {
  assert_image_refused "docker\\.io/library/node:23@sha256:$HEX64"
}

@test "an image with a host from an ARG is refused" {
  assert_image_refused "\${R}.io/library/node@sha256:$HEX64"
  assert_image_refused "\${HUB}/library/node:23@sha256:$HEX64"
  assert_image_refused "\$HUB/library/node:23@sha256:$HEX64"
}

@test "a here-document is refused, because its body can look like instructions" {
  local reason="a here-document is not allowed"
  assert_refused "$reason" "$GOOD" "RUN <<EOF" "FROM scratch AS tool" "EOF" "COPY --from=tool /a /a"
  assert_refused "$reason" "$GOOD" "COPY <<-'EOF' /a" "x" "EOF"
  assert_refused "$reason" "$GOOD" "ONBUILD RUN cat <\\\\" "<EOF" "x" "EOF"
}

@test "a stage name that Docker does not accept is refused" {
  local name
  for name in Build 0 1tool a/b 'a:b' ''; do
    assert_refused "a stage name must be" "FROM scratch AS $name"
  done
}

# --- Amazon ECR is forbidden unless a maintainer excepts a test-only image (S19.7) --------

# Write the exceptions file $1.. (one line per arg) and point the linter at it.
write_exceptions() {
  EXCEPTIONS="$BATS_TEST_TMPDIR/exceptions.txt"
  printf '%s\n' "$@" > "$EXCEPTIONS"
  export DOCKER_POLICY_EXCEPTIONS="$EXCEPTIONS"
}

@test "a public ECR base is rejected without an exception" {
  write_fixture "FROM public.ecr.aws/docker/library/node:24@sha256:$HEX64"
  write_exceptions "# none"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"Amazon ECR is forbidden"* ]]
}

@test "a private ECR base is rejected without an exception" {
  write_fixture "FROM 123456789012.dkr.ecr.eu-central-1.amazonaws.com/node:24@sha256:$HEX64"
  write_exceptions "# none"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"Amazon ECR is forbidden"* ]]
}

@test "AWS China and FIPS private ECR bases are rejected without an exception" {
  local host
  for host in 123456789012.dkr.ecr.cn-north-1.amazonaws.com.cn \
    123456789012.dkr.ecr-fips.us-gov-west-1.amazonaws.com \
    123456789012.dkr.ecr-fips.cn-north-1.amazonaws.com.cn; do
    write_fixture "FROM $host/node:24@sha256:$HEX64"
    write_exceptions "# none"
    lint_fixture
    [ "$status" -eq 1 ]
    [[ "$output" == *"Amazon ECR is forbidden"* ]]
  done
}

@test "the second ECR Public host is rejected without an exception" {
  local host
  for host in ecr-public.aws.com ECR-Public.AWS.com ecr-public.aws.com:443; do
    write_fixture "FROM $host/docker/library/node:24@sha256:$HEX64"
    write_exceptions "# none"
    lint_fixture
    [ "$status" -eq 1 ]
    [[ "$output" == *"Amazon ECR is forbidden"* ]]
  done
}

@test "dual-stack private ECR bases are rejected without an exception" {
  local host
  for host in 123456789012.dkr-ecr.eu-central-1.on.aws \
    123456789012.dkr-ecr-fips.us-east-1.on.aws \
    123456789012.dkr-ecr.cn-north-1.on.amazonwebservices.com.cn; do
    write_fixture "FROM $host/node:24@sha256:$HEX64"
    write_exceptions "# none"
    lint_fixture
    [ "$status" -eq 1 ]
    [[ "$output" == *"Amazon ECR is forbidden"* ]]
  done
}

@test "a dual-stack ECR base needs its own exception and keeps the digest pin" {
  local image=123456789012.dkr-ecr.eu-central-1.on.aws/node:24
  write_fixture "FROM $image@sha256:$HEX64"
  write_exceptions "$FIXTURE 123456789012.dkr.ecr.eu-central-1.amazonaws.com/node:24 test-only runner"
  lint_fixture
  [ "$status" -eq 1 ]
  write_exceptions "$FIXTURE $image test-only runner"
  lint_fixture
  [ "$status" -eq 0 ]
  write_fixture "FROM $image"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"must be digest-pinned"* ]]
}

@test "a GHCR repository whose path mentions ECR is not taken for an ECR registry" {
  write_fixture "FROM ghcr.io/example/x.dkr.ecr.y/node:24@sha256:$HEX64"
  write_exceptions "# none"
  lint_fixture
  [ "$status" -eq 0 ]
}

@test "a recorded test-only exception admits the ECR base for that Dockerfile only" {
  write_fixture "FROM public.ecr.aws/docker/library/node:24@sha256:$HEX64"
  write_exceptions "$FIXTURE public.ecr.aws/docker/library/node:24 test-only mock server for the test stacks"
  lint_fixture
  [ "$status" -eq 0 ]
  # The same image under another Dockerfile name is still rejected.
  other="$BATS_TEST_TMPDIR/Other.Dockerfile"
  cp "$FIXTURE" "$other"
  run bash "$LINTER" "$other"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Amazon ECR is forbidden"* ]]
}

@test "a recorded exception admits Docker Hub too, but only the exact image" {
  write_fixture "FROM node:23-alpine@sha256:$HEX64"
  write_exceptions "$FIXTURE node:23-alpine test-only runner"
  lint_fixture
  [ "$status" -eq 0 ]
  write_exceptions "$FIXTURE node:22-alpine test-only runner"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"Docker Hub is forbidden"* ]]
}

@test "an exception never relaxes the digest pin" {
  write_fixture "FROM public.ecr.aws/docker/library/node:24"
  write_exceptions "$FIXTURE public.ecr.aws/docker/library/node:24 test-only runner"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"must be digest-pinned"* ]]
}

@test "an exception of another kind or without a reason is itself a violation" {
  write_fixture "FROM ghcr.io/example/node:24@sha256:$HEX64"
  write_exceptions "$FIXTURE public.ecr.aws/docker/library/node:24 production runner"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"only test-only images may be excepted"* ]]
  write_exceptions "$FIXTURE public.ecr.aws/docker/library/node:24 test-only"
  lint_fixture
  [ "$status" -eq 1 ]
  [[ "$output" == *"the reason is mandatory"* ]]
}

@test "the repository run fails on an exception no Dockerfile uses" {
  cp "$PROJECT_ROOT/config/docker-policy-exceptions.txt" "$BATS_TEST_TMPDIR/exceptions.txt"
  echo "Gone.Dockerfile public.ecr.aws/docker/library/node:24 test-only removed image" >> "$BATS_TEST_TMPDIR/exceptions.txt"
  DOCKER_POLICY_EXCEPTIONS="$BATS_TEST_TMPDIR/exceptions.txt" run bash "$LINTER"
  [ "$status" -eq 1 ]
  [[ "$output" == *"is used by no Dockerfile; remove it"* ]]
}

@test "the shipped Dockerfile ends on the GHCR static-web-server stage with the compose pin" {
  last_from="$(grep -E '^FROM ' "$PROJECT_ROOT/Dockerfile" | tail -1)"
  [[ "$last_from" == "FROM ghcr.io/static-web-server/static-web-server:"* ]]
  ref="$(awk '{print $2}' <<<"$last_from")"
  grep -qxF "    image: $ref" "$PROJECT_ROOT/docker-compose.serving.yml"
}
