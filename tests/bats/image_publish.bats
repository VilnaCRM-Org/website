#!/usr/bin/env bats
#
# Contract of the static-web-server image and its publish path (S19.7, issue #586): the
# publish workflow calls the org reusable workflow by commit SHA with least privilege, the
# website carries no promote workflow, the image's last stage is the GHCR server, and the
# container-test entry points exist. Behaviour of the image itself is proved by
# scripts/ci/test-image.sh (make test-image), which needs host Docker.
#
# Scenario classes: positive (the contract holds), negative (a promote workflow, a mutable
# ref, a static credential or an arm64-only assumption would fail), boundary (the release
# file is ignored by the trigger). Not applicable: loading/retry/timeout states.

load './test_helper.bash'

setup() {
  PUBLISH="$PROJECT_ROOT/.github/workflows/publish.yml"
  IMAGE_TESTING="$PROJECT_ROOT/.github/workflows/image-testing.yml"
}

@test "publish.yml calls the org service-publish workflow pinned by a full commit SHA" {
  run grep -E '^\s+uses: VilnaCRM-Org/bootstrap-infrastructure/\.github/workflows/service-publish\.yml@[0-9a-f]{40}$' "$PUBLISH"
  [ "$status" -eq 0 ]
}

@test "publish.yml never calls a reusable workflow by branch or tag" {
  run grep -E 'uses: VilnaCRM-Org/bootstrap-infrastructure/.*@(main|v[0-9])' "$PUBLISH"
  [ "$status" -eq 1 ]
}

@test "publish.yml runs on main only and ignores the release file" {
  run grep -A1 'branches:' "$PUBLISH"
  [[ "$output" == *"- main"* ]]
  run grep -E '^\s+- deploy/chart/release\.yaml$' "$PUBLISH"
  [ "$status" -eq 0 ]
}

@test "publish.yml grants nothing at workflow level and only what the call needs per job" {
  run grep -E '^permissions: \{\}$' "$PUBLISH"
  [ "$status" -eq 0 ]
  run grep -cE 'contents: write|actions: write|pull-requests: write' "$PUBLISH"
  [ "$output" = "0" ]
}

@test "publish.yml uses no static or AWS credential" {
  run grep -Ei 'aws-access-key|AWS_SECRET|role-to-assume|configure-aws-credentials' "$PUBLISH"
  [ "$status" -eq 1 ]
}

@test "the website carries no promote or release-PR workflow (org-owned)" {
  [ ! -e "$PROJECT_ROOT/.github/workflows/promote.yml" ]
  [ ! -e "$PROJECT_ROOT/.github/workflows/release-pr.yml" ]
}

@test "the smoke job verifies the keyless signature and runs the container test on the digest" {
  run grep -c 'cosign verify' "$PUBLISH"
  [ "$output" = "1" ]
  run grep -F 'scripts/ci/test-image.sh "${IMAGE}@${DIGEST}"' "$PUBLISH"
  [ "$status" -eq 0 ]
}

@test "the image-testing workflow builds and tests the image on pull requests with read-only contents" {
  run grep -E '^permissions:$' -A1 "$IMAGE_TESTING"
  [[ "$output" == *"contents: read"* ]]
  run grep -E 'run: make (build-image|test-image)$' "$IMAGE_TESTING"
  [ "${#lines[@]}" -eq 2 ]
}

@test "the Dockerfile's last stage is the non-root GHCR server with the baked root and manifest" {
  last_stage="$(awk '/^FROM /{buf=""} {buf=buf $0 "\n"} END{printf "%s", buf}' "$PROJECT_ROOT/Dockerfile")"
  [[ "$last_stage" == *"FROM ghcr.io/static-web-server/static-web-server:"* ]]
  [[ "$last_stage" == *"USER 65532:65532"* ]]
  [[ "$last_stage" == *"EXPOSE 8080"* ]]
  [[ "$last_stage" == *"COPY --from=served-root --chown=65532:65532 /srv/website /srv/website"* ]]
}

@test "the production stage is no longer the default target but stays buildable by name" {
  run grep -E '^FROM .* AS production$' "$PROJECT_ROOT/Dockerfile"
  [ "$status" -eq 0 ]
  last_from="$(grep -E '^FROM ' "$PROJECT_ROOT/Dockerfile" | tail -1)"
  [[ "$last_from" != *"AS production"* ]]
}

@test "make build-image builds linux/amd64 only and feeds the predecessor from the release file" {
  run make -s -n -C "$PROJECT_ROOT" build-image SERVING_PREDECESSOR=ghcr.io/vilnacrm-org/website@sha256:deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef
  [ "$status" -eq 0 ]
  [[ "$output" == *"--platform linux/amd64"* ]]
  [[ "$output" != *"linux/arm64"* ]]
  [[ "$output" == *"--build-context \"predecessor=docker-image://ghcr.io/vilnacrm-org/website@sha256:deadbeef"* ]]
  [[ "$output" == *"PREDECESSOR_DIGEST=sha256:deadbeef"* ]]
}

@test "make build-image without a release file builds with no predecessor context" {
  run make -s -n -C "$PROJECT_ROOT" build-image SERVING_RELEASE_FILE=/nonexistent/release.yaml
  [ "$status" -eq 0 ]
  [[ "$output" != *"--build-context"* ]]
}

@test "make build-image reads the lineage head digest from the release file" {
  printf 'image:\n  repository: ghcr.io/vilnacrm-org/website\n  digest: sha256:%s\n' \
    "$(printf 'ab%.0s' $(seq 32))" > "$BATS_TEST_TMPDIR/release.yaml"
  run make -s -n -C "$PROJECT_ROOT" build-image SERVING_RELEASE_FILE="$BATS_TEST_TMPDIR/release.yaml"
  [ "$status" -eq 0 ]
  [[ "$output" == *"docker-image://ghcr.io/vilnacrm-org/website@sha256:abab"* ]]
}

@test "the container test runs the image read-only as 65532 on the default bridge" {
  run grep -E -- '--read-only --user 65532:65532 --cap-drop ALL' "$PROJECT_ROOT/scripts/ci/test-image.sh"
  [ "$status" -eq 0 ]
  run grep -E -- '--network bridge' "$PROJECT_ROOT/scripts/ci/test-image.sh"
  [ "$status" -eq 0 ]
}
