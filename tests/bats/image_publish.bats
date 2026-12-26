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

workflow_json() {
  PROJECT_ROOT="$PROJECT_ROOT" node -e '
    const yaml = require(process.env.PROJECT_ROOT + "/node_modules/js-yaml");
    const fs = require("fs");
    const doc = yaml.load(fs.readFileSync(process.argv[1], "utf8")) || {};
    doc.triggers = doc.on !== undefined ? doc.on : doc.true;
    process.stdout.write(JSON.stringify(doc));
  ' "$1"
}

setup() {
  PUBLISH="$PROJECT_ROOT/.github/workflows/publish.yml"
  IMAGE_TESTING="$PROJECT_ROOT/.github/workflows/image-testing.yml"
  PUBLISH_DOC="$BATS_TEST_TMPDIR/publish.json"
  IMAGE_TESTING_DOC="$BATS_TEST_TMPDIR/image-testing.json"
  workflow_json "$PUBLISH" > "$PUBLISH_DOC"
  workflow_json "$IMAGE_TESTING" > "$IMAGE_TESTING_DOC"
}

@test "publish.yml calls the org service-publish workflow pinned by a full commit SHA" {
  run jq -r '.jobs.publish.uses' "$PUBLISH_DOC"
  [[ "$output" =~ ^VilnaCRM-Org/bootstrap-infrastructure/\.github/workflows/service-publish\.yml@[0-9a-f]{40}$ ]]
}

# An action of this repository has no SHA to pin: it runs at the commit of the workflow. So the
# actions that it uses itself must be pinned instead.
@test "every reusable workflow and action either workflow uses is pinned to a 40-character lowercase SHA" {
  local doc refs ref
  for doc in "$PUBLISH_DOC" "$IMAGE_TESTING_DOC"; do
    refs="$(jq -r '[.jobs[] | (.uses // empty), (.steps[]? | .uses // empty)] | .[]' "$doc")"
    [ -n "$refs" ]
    for ref in $(grep '^\./\.github/actions/' <<<"$refs" | sort -u); do
      refs="$(grep -vxF "$ref" <<<"$refs")
$(sed -nE 's/^[ -]*uses: *([^ ]+).*/\1/p' "$PROJECT_ROOT/$ref/action.yml")"
    done
    while IFS= read -r ref; do
      [[ "$ref" =~ @[0-9a-f]{40}$ ]] || { echo "not SHA-pinned: $ref"; return 1; }
    done <<<"$refs"
  done
}

@test "publish.yml runs on pushes to main only and ignores exactly the release file and the flag files" {
  [ "$(jq -c '.triggers | keys' "$PUBLISH_DOC")" = '["push"]' ]
  [ "$(jq -c '.triggers.push.branches' "$PUBLISH_DOC")" = '["main"]' ]
  [ "$(jq -c '.triggers.push["paths-ignore"]' "$PUBLISH_DOC")" = '["deploy/chart/release.yaml","deploy/flags/**"]' ]
  [ "$(jq -r '.triggers.push | has("paths")' "$PUBLISH_DOC")" = "false" ]
}

@test "publish.yml grants nothing at workflow level and exactly what each job needs" {
  [ "$(jq -c '.permissions' "$PUBLISH_DOC")" = '{}' ]
  [ "$(jq -cS '.jobs.publish.permissions' "$PUBLISH_DOC")" = '{"contents":"read","id-token":"write","packages":"write"}' ]
  [ "$(jq -cS '.jobs.predecessor.permissions' "$PUBLISH_DOC")" = '{"contents":"read"}' ]
  [ "$(jq -cS '.jobs.smoke.permissions' "$PUBLISH_DOC")" = '{"contents":"read","packages":"read"}' ]
  [ "$(jq -r '.jobs | keys | join(",")' "$PUBLISH_DOC")" = "predecessor,publish,quality,smoke" ]
  [ "$(jq -cS '.jobs.quality.permissions' "$PUBLISH_DOC")" = '{"contents":"read"}' ]
}

@test "a quality check that hangs is stopped by its step, before the limit of the job" {
  # Two minutes stay for the checkout and Node.
  run jq -e '.jobs.quality | ["Start the dev container", "Run the check"] as $names |
    [.steps[] | select(.name | IN($names[])) | .["timeout-minutes"]] as $limits |
    ($limits | length == 2 and all(type == "number" and . > 0)) and
    ($limits | add) + 2 <= .["timeout-minutes"]' "$PUBLISH_DOC"
  [ "$status" -eq 0 ]
}

@test "publish.yml uses no static or AWS credential" {
  run grep -Ei 'aws[-_]?access[-_]?key|aws[-_]?secret|aws[-_]?session[-_]?token|role-to-assume|configure-aws-credentials' "$PUBLISH"
  [ "$status" -eq 1 ]
  run jq -r '.jobs.publish.secrets | keys | join(",")' "$PUBLISH_DOC"
  [ "$output" = "COSIGN_PASSWORD,COSIGN_PRIVATE_KEY" ]
}

@test "publish.yml passes the signing key by name, because GitHub gives the environment's value only then" {
  [ "$(jq -r '.jobs.publish.secrets.COSIGN_PRIVATE_KEY' "$PUBLISH_DOC")" = '${{ secrets.COSIGN_PRIVATE_KEY }}' ]
  [ "$(jq -r '.jobs.publish.secrets.COSIGN_PASSWORD' "$PUBLISH_DOC")" = '${{ secrets.COSIGN_PASSWORD }}' ]
  [ "$(jq -r '.jobs.publish.with["build-args"]' "$PUBLISH_DOC")" = $'COMMIT_SHA=${{ github.sha }}\n${{ needs.predecessor.outputs.digest-arg }}\n${{ needs.predecessor.outputs.serving-arg }}' ]
  [ "$(jq -r '.jobs.publish.with.chart' "$PUBLISH_DOC")" = 'deploy/chart' ]
  # No other workflow may read the key: it would have to exist outside the environment.
  run grep -rlE 'COSIGN_(PRIVATE_KEY|PASSWORD)' "$PROJECT_ROOT/.github"
  [ "$output" = "$PUBLISH" ]
}

@test "the website carries no promote or release-PR workflow (org-owned)" {
  [ ! -e "$PROJECT_ROOT/.github/workflows/promote.yml" ]
  [ ! -e "$PROJECT_ROOT/.github/workflows/release-pr.yml" ]
}

@test "the smoke job verifies the keyless signature of the reusable workflow after logging in to GHCR" {
  verify="$(jq -r '.jobs.smoke.steps[] | select(.name == "Verify the keyless signature of the digest") | .run' "$PUBLISH_DOC")"
  [ "$(grep -c 'cosign verify' <<<"$verify")" = "1" ]
  grep -qF -- '--certificate-oidc-issuer https://token.actions.githubusercontent.com' <<<"$verify"
  grep -qF -- '--certificate-identity "https://github.com/VilnaCRM-Org/bootstrap-infrastructure/.github/workflows/service-publish.yml@${SIGNER_REF}"' <<<"$verify"
  grep -qF -- '--certificate-github-workflow-repository "$GITHUB_REPOSITORY"' <<<"$verify"
  grep -qF -- '--certificate-github-workflow-ref refs/heads/main' <<<"$verify"
  grep -qF -- '--certificate-github-workflow-trigger push' <<<"$verify"
  grep -qF -- '"${IMAGE}@${DIGEST}"' <<<"$verify"
  # The signer ref is the pinned reusable workflow's SHA, and login precedes verification.
  [ "$(jq -r '.jobs.smoke.env.SIGNER_REF' "$PUBLISH_DOC")" = "$(jq -r '.jobs.publish.uses | split("@")[1]' "$PUBLISH_DOC")" ]
  [ "$(jq -r '[.jobs.smoke.steps[].name] | index("Log in to GHCR") < index("Verify the keyless signature of the digest")' "$PUBLISH_DOC")" = "true" ]
  run grep -F 'scripts/ci/test-image.sh "${IMAGE}@${DIGEST}"' "$PUBLISH"
  [ "$status" -eq 0 ]
}

@test "the image-testing workflow runs on every pull request to main, with read-only contents and no path filter" {
  [ "$(jq -c '.triggers | keys' "$IMAGE_TESTING_DOC")" = '["pull_request"]' ]
  [ "$(jq -c '.triggers.pull_request.branches' "$IMAGE_TESTING_DOC")" = '["main"]' ]
  [ "$(jq -r '.triggers.pull_request | has("paths") or has("paths-ignore")' "$IMAGE_TESTING_DOC")" = "false" ]
  [ "$(jq -cS '.permissions' "$IMAGE_TESTING_DOC")" = '{}' ]
  [ "$(jq -cS '[.jobs[].permissions]' "$IMAGE_TESTING_DOC")" = '[{"contents":"read"}]' ]
  run jq -r '[.jobs.image.steps[].run // empty | select(test("^make (build-image( SERVING_PREDECESSOR=)?|test-image)$"))] | length' "$IMAGE_TESTING_DOC"
  [ "$output" = "2" ]
}

@test "the Dockerfile's last stage is the non-root GHCR server with the baked root and manifest" {
  last_stage="$(awk '/^FROM /{buf=""} {buf=buf $0 "\n"} END{printf "%s", buf}' "$PROJECT_ROOT/Dockerfile")"
  [[ "$last_stage" == *"FROM ghcr.io/static-web-server/static-web-server:"* ]]
  [[ "$last_stage" == *"USER 65532:65532"* ]]
  [[ "$last_stage" == *"EXPOSE 8080"* ]]
  [[ "$last_stage" == *"COPY --from=served-root /srv/website /srv/website"* ]]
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

@test "make build-image reads the release file once, so the context and the digest cannot differ" {
  # A sed that answers with another digest on every call stands in for a file that changes.
  setup_stub_dir
  cat > "$STUB_BIN_DIR/sed" <<'EOF'
#!/usr/bin/env bash
echo call >> "$BATS_TEST_TMPDIR/sed-calls"
printf 'sha256:%064d\n' "$(wc -l < "$BATS_TEST_TMPDIR/sed-calls")"
EOF
  chmod +x "$STUB_BIN_DIR/sed"
  run make -s -n -C "$PROJECT_ROOT" build-image
  [ "$status" -eq 0 ]
  context="$(grep -oE 'docker-image://[^"]+' <<<"$output" | grep -oE 'sha256:[0-9]{64}')"
  digest="$(grep -oE 'PREDECESSOR_DIGEST=sha256:[0-9]{64}' <<<"$output" | cut -d= -f2)"
  [ -n "$context" ]
  [ "$context" = "$digest" ]
}

@test "make test-image passes on only the ports that the caller set" {
  run make -s -n -C "$PROJECT_ROOT" test-image SERVING_DIRECT_PORT=19082 SERVING_EDGE_PORT=19083
  [ "$status" -eq 0 ]
  [[ "$output" == *'SERVING_DIRECT_PORT="19082"'*'SERVING_EDGE_PORT="19083"'*'bash scripts/ci/test-image.sh'* ]]
  SERVING_EDGE_PORT=19084 run make -s -n -C "$PROJECT_ROOT" test-image
  [ "$status" -eq 0 ]
  [[ "$output" == *'SERVING_EDGE_PORT="19084"'* ]]
  [[ "$output" != *"SERVING_DIRECT_PORT"* ]]
  # Without an override the script keeps its own defaults, which do not collide with start-serving.
  run env -u SERVING_DIRECT_PORT -u SERVING_EDGE_PORT make -s -n -C "$PROJECT_ROOT" test-image
  [ "$status" -eq 0 ]
  [[ "$output" != *"_PORT="* ]]
}

@test "a make port override reaches the container that test-image.sh starts" {
  setup_stub_dir
  cat > "$STUB_BIN_DIR/docker" <<'EOF'
#!/usr/bin/env bash
printf 'docker %s\n' "$*" >> "${COMMAND_LOG:?}"
case "$*" in
  *Config.User*) echo 65532:65532 ;;
  *ExposedPorts*) echo '8080/tcp ' ;;
  *Architecture*) echo linux/amd64 ;;
esac
EOF
  chmod +x "$STUB_BIN_DIR/docker"
  run make -s -C "$PROJECT_ROOT" test-image SERVING_DIRECT_PORT=19082 SERVING_EDGE_PORT=19083
  grep -F -- '-p 127.0.0.1:19082:8080 -p 127.0.0.1:19083:8081' "$COMMAND_LOG"
}

@test "the container test runs the image read-only as 65532 on the default bridge" {
  run grep -E -- '--read-only --user 65532:65532 --cap-drop ALL' "$PROJECT_ROOT/scripts/ci/test-image.sh"
  [ "$status" -eq 0 ]
  run grep -E -- '--network bridge' "$PROJECT_ROOT/scripts/ci/test-image.sh"
  [ "$status" -eq 0 ]
}

@test "test-image.sh pulls the Traefik edge from the digest-identical mirror when ECR_MIRROR=always" {
  setup_stub_dir
  create_docker_stub
  ECR_MIRROR=always run bash "$PROJECT_ROOT/scripts/ci/test-image.sh" website-sws:local
  digest="$(awk '/image:.*traefik/ {sub(/.*@/, "", $2); print $2; exit}' "$PROJECT_ROOT/docker-compose.serving.yml")"
  grep -qxF "docker pull mirror.gcr.io/library/traefik@$digest" "$COMMAND_LOG"
  run grep -F 'public.ecr.aws' "$COMMAND_LOG"
  [ "$status" -eq 1 ]
}

@test "test-image.sh with ECR_MIRROR=probe falls back to the mirror only when ECR refuses the edge" {
  setup_stub_dir
  cat > "$STUB_BIN_DIR/docker" <<'EOF'
#!/usr/bin/env bash
printf 'docker %s\n' "$*" >> "${COMMAND_LOG:?}"
[[ "$*" == "pull public.ecr.aws/"* ]] && exit 1
exit 0
EOF
  chmod +x "$STUB_BIN_DIR/docker"
  ECR_MIRROR=probe run bash "$PROJECT_ROOT/scripts/ci/test-image.sh" website-sws:local
  grep -q '^docker pull public\.ecr\.aws/docker/library/traefik' "$COMMAND_LOG"
  grep -q '^docker pull mirror\.gcr\.io/library/traefik@sha256:' "$COMMAND_LOG"
}

@test "test-image.sh with SERVING_IMAGE_SPEC=0 pulls no edge image, whatever ECR_MIRROR says" {
  setup_stub_dir
  create_docker_stub
  local mode
  for mode in probe always; do
    SERVING_IMAGE_SPEC=0 ECR_MIRROR="$mode" run bash "$PROJECT_ROOT/scripts/ci/test-image.sh" website-sws:local
  done
  # The script did start; it only skipped the edge.
  grep -q '^docker image inspect ' "$COMMAND_LOG"
  run grep -E '^docker pull ' "$COMMAND_LOG"
  [ "$status" -eq 1 ]
}

@test "test-image.sh pulls nothing for the edge when ECR_MIRROR is off" {
  setup_stub_dir
  create_docker_stub
  ECR_MIRROR=off run bash "$PROJECT_ROOT/scripts/ci/test-image.sh" website-sws:local
  run grep -E '^docker pull ' "$COMMAND_LOG"
  [ "$status" -eq 1 ]
}

# The served-root stage's version.json writer: the commit is `unknown` or a 40-hex SHA, and the
# document is JSON-encoded, never interpolated. The script runs on a copy whose /srv/website
# points into the test directory (and so does /predecessor); the builder it ends in records its
# arguments instead of running.
run_version_writer() {
  local work="$BATS_TEST_TMPDIR/app"
  rm -rf "$work"
  mkdir -p "$work/out" "$work/scripts/ci"
  echo '<html></html>' > "$work/out/index.html"
  echo '{"version":"1.2.3"}' > "$work/package.json"
  printf '%s\n' "import {writeFileSync} from 'node:fs'; writeFileSync('$work/builder-args.json', JSON.stringify(process.argv.slice(2)));" \
    > "$work/scripts/ci/build-served-root.mjs"
  # The export step has its own tests (src/test/unit/deploy/public-export.test.ts).
  : > "$work/scripts/ci/prepare-public-export.mjs"
  mkdir -p "$work/predecessor"
  if [ -n "${PREDECESSOR_FIXTURE:-}" ]; then
    mkdir -p "$work/predecessor/srv/website/site"
    [ "$PREDECESSOR_FIXTURE" = manifest ] && echo '{}' > "$work/predecessor/srv/website/retention-manifest.json"
    [ "$PREDECESSOR_FIXTURE" = site-only ] && echo x > "$work/predecessor/srv/website/site/index.html"
  fi
  sed -e "s#/predecessor#$work/predecessor#g" -e "s#\([^r]\)/srv/website#\1$work/srv/website#g" \
    "$PROJECT_ROOT/scripts/ci/build-served-root-image.sh" > "$work/writer.sh"
  cd "$work"
  COMMIT_SHA="$1" SOURCE_DATE='2026-12-21T00:00:00Z' bash writer.sh
}

@test "build-served-root-image.sh writes version.json with a 40-hex commit as valid JSON" {
  sha="$(printf 'ab%.0s' $(seq 20))"
  run run_version_writer "$sha"
  [ "$status" -eq 0 ]
  jq -e --arg sha "$sha" '.commit == $sha and .version == "1.2.3" and .builtAt == "2026-12-21T00:00:00Z"' \
    "$BATS_TEST_TMPDIR/app/out/version.json"
}

@test "build-served-root-image.sh records unknown for a build with no commit" {
  run run_version_writer unknown
  [ "$status" -eq 0 ]
  jq -e '.commit == "unknown"' "$BATS_TEST_TMPDIR/app/out/version.json"
}

@test "build-served-root-image.sh refuses a COMMIT_SHA that is neither unknown nor a 40-hex SHA" {
  local bad
  for bad in 'abc' 'ABCDEF0123456789ABCDEF0123456789ABCDEF01' '", "x": "y' "$(printf 'a%.0s' $(seq 41))"; do
    run run_version_writer "$bad"
    [ "$status" -eq 1 ]
    [[ "$output" == *"COMMIT_SHA must be"* ]]
    [ ! -e "$BATS_TEST_TMPDIR/app/out/version.json" ]
  done
}

# The predecessor branch of the same script: an image that was asked for must be consumed or the
# build fails, never silently built without its retained chunks.
@test "build-served-root-image.sh passes a present predecessor manifest, digest and aborted flag to the builder" {
  PREDECESSOR_FIXTURE=manifest PREDECESSOR_DIGEST="sha256:$(printf 'cd%.0s' $(seq 32))" \
    PREDECESSOR_ABORTED=1 run run_version_writer unknown
  [ "$status" -eq 0 ]
  jq -e 'index("--predecessor-digest") as $i | .[$i + 1] | startswith("sha256:cdcd")' "$BATS_TEST_TMPDIR/app/builder-args.json"
  jq -e 'index("--predecessor-aborted") != null and index("--predecessor-manifest") != null' "$BATS_TEST_TMPDIR/app/builder-args.json"
}

@test "build-served-root-image.sh refuses a supplied predecessor manifest without a digest" {
  PREDECESSOR_FIXTURE=manifest run run_version_writer unknown
  [ "$status" -eq 1 ]
  [[ "$output" == *"PREDECESSOR_DIGEST is required"* ]]
}

@test "build-served-root-image.sh fails closed when a predecessor digest is given but its manifest is missing" {
  PREDECESSOR_FIXTURE=site-only PREDECESSOR_DIGEST="sha256:$(printf 'cd%.0s' $(seq 32))" run run_version_writer unknown
  [ "$status" -eq 1 ]
  [[ "$output" == *"has no"*"retention-manifest.json"* ]]
  [ ! -e "$BATS_TEST_TMPDIR/app/builder-args.json" ]
}

@test "build-served-root-image.sh fails closed when /predecessor is non-empty but holds no manifest" {
  PREDECESSOR_FIXTURE=site-only run run_version_writer unknown
  [ "$status" -eq 1 ]
  [[ "$output" == *"refusing to build without its retained chunks"* ]]
}

@test "build-served-root-image.sh builds with no predecessor when /predecessor is empty and no digest is given" {
  run run_version_writer unknown
  [ "$status" -eq 0 ]
  jq -e 'index("--predecessor") == null and index("--predecessor-aborted") == null' "$BATS_TEST_TMPDIR/app/builder-args.json"
}

@test "build-served-root-image.sh names the release that prod serves only when it is known" {
  local sha
  sha="$(printf 'cd%.0s' $(seq 20))"
  SERVING_RELEASE="$sha" run run_version_writer unknown
  [ "$status" -eq 0 ]
  jq -e --arg sha "$sha" 'index("--serving-release") as $i | .[$i + 1] == $sha' "$BATS_TEST_TMPDIR/app/builder-args.json"
  SERVING_RELEASE='' run run_version_writer unknown
  jq -e 'index("--serving-release") == null' "$BATS_TEST_TMPDIR/app/builder-args.json"
}

# The org workflow builds linux/amd64 and linux/arm64 in one solve on an amd64 runner. Whatever is
# not pinned to the builder runs under an emulator there, where `bun install` fails.
@test "the site is built once on the builder's platform and only the server per target platform" {
  local froms
  froms="$(sed -nE 's/^FROM +(--platform=([^ ]+) +)?([^ @]+)[^ ]* +AS +(.+)$/\4 \2 \3/p' "$PROJECT_ROOT/Dockerfile")"
  [ "$(grep -cE '^FROM ' "$PROJECT_ROOT/Dockerfile")" -eq "$(printf '%s\n' "$froms" | wc -l)" ]
  grep -qE '^base \$BUILDPLATFORM public\.ecr\.aws/docker/library/node:' <<<"$froms"
  # A stage that starts from another one keeps its platform.
  grep -qxF 'build  base' <<<"$froms"
  grep -qxF 'served-root  base' <<<"$froms"
  grep -qxF 'predecessor $BUILDPLATFORM scratch' <<<"$froms"
  # `production` runs Node and `serving` the server, so both follow the target.
  grep -qE '^production  public\.ecr\.aws/docker/library/node:' <<<"$froms"
  grep -qE '^serving  ghcr\.io/static-web-server/static-web-server:' <<<"$froms"
}

# Whether the last stage of the Dockerfile $1 only copies: no RUN or ADD, and nothing from another
# stage or image but the served root. Continued lines are folded first, comments between them dropped,
# and `--from` counts wherever it stands among the flags.
shipped_stage_copies_only_the_site() {
  local stage
  stage="$(sed -E '/^[[:space:]]*#/d' "$1" | sed -E -e ':a' -e '/\\[[:space:]]*$/{N;s/\\[[:space:]]*\n/ /;ba' -e '}' |
    awk 'toupper($1) == "FROM" {buf=""} {buf=buf $0 "\n"} END{printf "%s", buf}')"
  if grep -iE '^[[:space:]]*(RUN|ADD)[[:space:]]' <<<"$stage"; then return 1; fi
  [ "$(grep -iE '^[[:space:]]*COPY[[:space:]](.*[[:space:]])?--from=' <<<"$stage")" = \
    'COPY --from=served-root /srv/website /srv/website' ]
}

@test "the shipped stage runs nothing and copies only data from the build stages" {
  shipped_stage_copies_only_the_site "$PROJECT_ROOT/Dockerfile"
}

@test "a program from another stage is refused wherever --from stands in the COPY" {
  local added copy="$BATS_TEST_TMPDIR/Dockerfile"
  for added in \
    'COPY --from=base /usr/local/bin/node /node' \
    'COPY --chown=65532:65532 --from=base /usr/local/bin/node /node' \
    'COPY --link --chmod=755 --from=base /usr/local/bin/node /node' \
    'copy --chmod=755 --FROM=base /usr/local/bin/node /node' \
    $'COPY --chmod=755 \\\n  # a comment\n  --from=base /usr/local/bin/node /node' \
    'RUN true' \
    'ADD https://example.com/tool /tool'; do
    printf '%s\n%s\n' "$(cat "$PROJECT_ROOT/Dockerfile")" "$added" > "$copy"
    run shipped_stage_copies_only_the_site "$copy"
    [ "$status" -ne 0 ] || { echo "accepted: $added" >&2; return 1; }
  done
  # A file of the repository is data, whatever its flags are.
  printf '%s\n%s\n' "$(cat "$PROJECT_ROOT/Dockerfile")" 'COPY --chown=65532:65532 package.json /package.json' > "$copy"
  shipped_stage_copies_only_the_site "$copy"
}

@test "publish.yml runs only while WEBSITE_PUBLISH_ENABLED is true, for all four jobs" {
  [ "$(jq '.jobs | length' "$PUBLISH_DOC")" = 4 ]
  [ "$(jq -r '.jobs.quality.if' "$PUBLISH_DOC")" = "\${{ vars.WEBSITE_PUBLISH_ENABLED == 'true' }}" ]
  [ "$(jq -r '.jobs.predecessor.if' "$PUBLISH_DOC")" = "\${{ vars.WEBSITE_PUBLISH_ENABLED == 'true' }}" ]
  [ "$(jq -r '.jobs.publish.if' "$PUBLISH_DOC")" = "\${{ vars.WEBSITE_PUBLISH_ENABLED == 'true' }}" ]
  [ "$(jq -r '.jobs.smoke.if' "$PUBLISH_DOC")" = "\${{ vars.WEBSITE_PUBLISH_ENABLED == 'true' }}" ]
}

# --- The quality gate (S19.11): no failing commit is published --------------------------

@test "publish waits for lint, unit and integration, and a failed or skipped check stops it" {
  [ "$(jq -c '.jobs.quality.strategy.matrix' "$PUBLISH_DOC")" = '{"check":["lint","test-unit-all","test-integration"]}' ]
  [ "$(jq -r '.jobs.publish.needs | index("quality") != null' "$PUBLISH_DOC")" = true ]
  [ "$(jq -r '.jobs.smoke.needs' "$PUBLISH_DOC")" = publish ]
  # GitHub skips a job whose need did not succeed, unless a status function or a tolerated failure
  # says otherwise. None may appear anywhere in the file.
  run jq -r '[.. | objects | to_entries[] | select(.key == "continue-on-error" or
    (.key == "if" and (.value | tostring | test("always|cancelled|failure|success"))))] | length' "$PUBLISH_DOC"
  [ "$output" = 0 ]
}

@test "the quality checks run on the pushed commit, with no secret and no way to swallow a failure" {
  # No `ref`: on a push the checkout takes github.sha, the commit that the build arguments name.
  [ "$(jq -c '.jobs.quality.steps[0].with' "$PUBLISH_DOC")" = '{"persist-credentials":false}' ]
  [[ "$(jq -r '.jobs.publish.with["build-args"]' "$PUBLISH_DOC")" == 'COMMIT_SHA=${{ github.sha }}'* ]]
  run jq -r '.jobs.quality | tostring | test("secrets\\.|github\\.token|inherit")' "$PUBLISH_DOC"
  [ "$output" = false ]
  [ "$(jq -c '[.jobs.quality.steps[] | select(.run) | {env, run}]' "$PUBLISH_DOC")" = \
    '[{"env":{"CHECK":"${{ matrix.check }}"},"run":"make \"$CHECK\""}]' ]
}

@test "the check step passes the verdict of make on, and fails for a target that does not exist" {
  local body check
  body="$(jq -er '.jobs.quality.steps[] | select(.name == "Run the check") | .run' "$PUBLISH_DOC")"
  while IFS= read -r check; do
    grep -qE "^${check}:" "$PROJECT_ROOT/Makefile"
  done < <(jq -r '.jobs.quality.strategy.matrix.check[]' "$PUBLISH_DOC")

  printf 'lint:\n\t@true\ntest-unit-all:\n\t@false\n' > "$BATS_TEST_TMPDIR/Makefile"
  run env -C "$BATS_TEST_TMPDIR" CHECK=lint bash -e -c "$body"
  [ "$status" -eq 0 ]
  run env -C "$BATS_TEST_TMPDIR" CHECK=test-unit-all bash -e -c "$body"
  [ "$status" -ne 0 ]
  run env -C "$BATS_TEST_TMPDIR" CHECK=test-integration bash -e -c "$body"
  [ "$status" -ne 0 ]
  [[ "$output" == *'test-integration'* ]]
}

@test "the quality checks are the commands of the pull request checks" {
  local pair doc="$BATS_TEST_TMPDIR/pr.json"
  for pair in static-testing:lint unit-testing:test-unit-all integration-testing:test-integration; do
    workflow_json "$PROJECT_ROOT/.github/workflows/${pair%%:*}.yml" > "$doc"
    # `make -k` runs the same linters and only reports every failure instead of the first one.
    [ "$(jq -r '[.jobs[].steps[].run // empty] | last | sub("^make -k "; "make ")' "$doc")" = "make ${pair#*:}" ]
  done
}

@test "ci-health-alerts watches publish by its workflow name" {
  local name
  name="$(jq -r '.name' "$PUBLISH_DOC")"
  run jq -e --arg name "$name" '.triggers.workflow_run.workflows | index($name)' \
    <(workflow_json "$PROJECT_ROOT/.github/workflows/ci-health-alerts.yml")
  [ "$status" -eq 0 ]
}

# The check judges the pull request, so it must come from main and hold nothing worth stealing.
@test "service-ci.yml only calls the pinned org check, with read rights and no secret" {
  local doc="$BATS_TEST_TMPDIR/service-ci.json"
  workflow_json "$PROJECT_ROOT/.github/workflows/service-ci.yml" > "$doc"
  [ "$(jq -c '.triggers | keys' "$doc")" = '["pull_request_target"]' ]
  [ "$(jq -c '.triggers.pull_request_target' "$doc")" = \
    '{"branches":["main"],"types":["opened","synchronize","reopened","edited"]}' ]
  [ "$(jq -c '.permissions' "$doc")" = '{}' ]
  # The job id is half of the required check name `release / Release shape`; a display name would
  # replace it, and any other key could carry a secret, an input or a condition.
  [ "$(jq -c '.jobs | map_values(keys)' "$doc")" = '{"release":["permissions","uses"]}' ]
  [ "$(jq -c '.jobs.release.permissions' "$doc")" = '{"contents":"read","pull-requests":"read"}' ]
  [[ "$(jq -r '.jobs.release.uses' "$doc")" =~ \
    ^VilnaCRM-Org/bootstrap-infrastructure/\.github/workflows/service-ci\.yml@[0-9a-f]{40}$ ]]
}

@test "image-testing builds without a predecessor, on a pinned runner image" {
  run jq -r '.jobs.image.steps[].run // empty | select(test("^make build-image"))' "$IMAGE_TESTING_DOC"
  [ "$output" = "make build-image SERVING_PREDECESSOR=" ]
  [ "$(jq -r '.jobs.image."runs-on"' "$IMAGE_TESTING_DOC")" = "ubuntu-24.04" ]
}

@test "make build-image passes the aborted flag to the build" {
  run make -s -n -C "$PROJECT_ROOT" build-image \
    SERVING_PREDECESSOR="ghcr.io/vilnacrm-org/website@sha256:$(printf 'ab%.0s' $(seq 32))" \
    SERVING_PREDECESSOR_ABORTED=1
  [ "$status" -eq 0 ]
  [[ "$output" == *'--build-arg "PREDECESSOR_ABORTED=1"'* ]]
}

@test "make build-image with an empty SERVING_PREDECESSOR builds with no predecessor even when a release file exists" {
  printf 'image:\n  digest: sha256:%s\n' "$(printf 'ab%.0s' $(seq 32))" > "$BATS_TEST_TMPDIR/release.yaml"
  run make -s -n -C "$PROJECT_ROOT" build-image SERVING_RELEASE_FILE="$BATS_TEST_TMPDIR/release.yaml" SERVING_PREDECESSOR=
  [ "$status" -eq 0 ]
  [[ "$output" != *"--build-context"* ]]
}

# The `predecessor` job: its own run body against a release file, and the two inputs checked with
# the rules of the org workflow's "Resolve and validate inputs" step.
RELEASED="sha256:$(printf 'e1%.0s' $(seq 32))"

find_predecessor() { # find_predecessor <release.yaml body>
  mkdir -p "$BATS_TEST_TMPDIR/checkout/deploy/chart"
  ln -sfn "$PROJECT_ROOT/scripts" "$BATS_TEST_TMPDIR/checkout/scripts"
  printf '%s\n' "$1" > "$BATS_TEST_TMPDIR/checkout/deploy/chart/release.yaml"
  export GITHUB_OUTPUT="$BATS_TEST_TMPDIR/github-output"
  : > "$GITHUB_OUTPUT"
  local body
  body="$(jq -er '.jobs.predecessor.steps[] | select(.id == "inputs") | .run' "$PUBLISH_DOC")"
  run env -C "$BATS_TEST_TMPDIR/checkout" bash -e -c "$body"
}

@test "publish.yml builds on the image that release.yaml names, in the format the org workflow accepts" {
  find_predecessor "$(printf 'image:\n  digest: %s\nchart:\n  digest: sha256:%064d' "$RELEASED" 0)"
  [ "$status" -eq 0 ]
  [ "$(sed -n 1p "$GITHUB_OUTPUT")" = "build-contexts=predecessor=docker-image://ghcr.io/vilnacrm-org/website@${RELEASED}" ]
  grep -qE '^build-contexts=([a-z][a-z0-9_-]*)=docker-image://[a-z0-9.-]+(:[0-9]+)?(/[a-z0-9._-]+)+@sha256:[0-9a-f]{64}$' "$GITHUB_OUTPUT"
  [ "$(sed -n 2p "$GITHUB_OUTPUT")" = "digest-arg=PREDECESSOR_DIGEST=${RELEASED}" ]
  [ "$(wc -l < "$GITHUB_OUTPUT")" -eq 2 ]
  [ "$(jq -c '.jobs.publish.needs' "$PUBLISH_DOC")" = '["predecessor","quality"]' ]
  [ "$(jq -r '.jobs.publish.with["build-contexts"]' "$PUBLISH_DOC")" = '${{ needs.predecessor.outputs.build-contexts }}' ]
}

@test "publish.yml builds without a predecessor while no release is recorded" {
  local body
  for body in $'schemaVersion: 1\nservice: website' $'image:\n  digest: ""' $'image:\n  digest:'; do
    find_predecessor "$body"
    [ "$status" -eq 0 ]
    [ ! -s "$GITHUB_OUTPUT" ]
  done
}

@test "publish.yml stops when release.yaml names something that is no digest" {
  local body
  for body in $'image:\n  digest: latest' "image: {digest: ${RELEASED}}" $'image:\n  digest: sha256:abc' \
    "$(printf 'chart:\n  digest: %s' "$RELEASED")"; do
    find_predecessor "$body"
    [ "$status" -ne 0 ]
    [[ "$output" == *'::error::'* ]]
    [ ! -s "$GITHUB_OUTPUT" ]
  done
  run "$PROJECT_ROOT/scripts/ci/released-image.sh" "$BATS_TEST_TMPDIR/absent.yaml"
  [ "$status" -ne 0 ]
  [[ "$output" == *'cannot read'* ]]
}

# T19.7.3: prod can hold an older release than the repository says, so the public site is asked.
serving_step() { # serving_step <body of /version.json> [<curl exit code>]
  setup_stub_dir
  printf '%s' "$1" > "$BATS_TEST_TMPDIR/version.json"
  printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> "$COMMAND_LOG"\ncat "%s"\nexit %s\n' \
    "$BATS_TEST_TMPDIR/version.json" "${2:-0}" > "$STUB_BIN_DIR/curl"
  chmod +x "$STUB_BIN_DIR/curl"
  export GITHUB_OUTPUT="$BATS_TEST_TMPDIR/github-output"
  : > "$GITHUB_OUTPUT"
  run env -C "$PROJECT_ROOT" bash -e -c \
    "$(jq -er '.jobs.predecessor.steps[] | select(.id == "serving") | .run' "$PUBLISH_DOC")"
}

@test "publish.yml hands the build the release that prod serves" {
  local sha
  sha="$(printf 'ab%.0s' $(seq 20))"
  serving_step "{\"version\":\"1.8.0\",\"commit\":\"$sha\"}"
  [ "$status" -eq 0 ]
  [ "$(cat "$GITHUB_OUTPUT")" = "serving-arg=SERVING_RELEASE=$sha" ]
  grep -qE '(^| )https://vilnacrm\.com/version\.json$' "$COMMAND_LOG"
  grep -qxF 'ARG SERVING_RELEASE=' "$PROJECT_ROOT/Dockerfile"
  [ "$(jq -r '.jobs.predecessor.outputs["serving-arg"]' "$PUBLISH_DOC")" = \
    '${{ steps.serving.outputs.serving-arg }}' ]
}

@test "publish.yml publishes, with a warning, when prod names no release" {
  local body sha
  sha="$(printf 'ab%.0s' $(seq 20))"
  for body in '' '<html>soon</html>' '{}' '{"commit":"unknown"}' '{"commit":["'"$sha"'"]}' \
    '{"commit":"'"$sha"'\nEVIL=1"}'; do
    serving_step "$body"
    [ "$status" -eq 0 ]
    [[ "$output" == '::warning::'*'by their dates only'* ]]
    [ ! -s "$GITHUB_OUTPUT" ]
  done
  # An unreachable site, whatever it sent before the transfer failed.
  serving_step "{\"commit\":\"$sha\"}" 28
  [ "$status" -eq 0 ]
  [[ "$output" == *'::warning::cannot read'* ]]
  [[ "$output" == *'(cf-mitigated: <none>, server: <none>, cf-ray: <none>)'* ]]
  [ ! -s "$GITHUB_OUTPUT" ]
}

@test "publish.yml asks prod under our own name and warns who refused" {
  serving_step '' 22
  grep -qF -- '--user-agent vilna-website-check ' "$COMMAND_LOG"
  # curl writes the headers of a refusal although --fail drops its body.
  cat > "$STUB_BIN_DIR/curl" <<'STUB'
#!/usr/bin/env bash
while [ "$1" != --dump-header ]; do shift; done
printf 'HTTP/2 403\r\nserver: cloudflare\r\ncf-mitigated: challenge\r\ncf-ray: 9b2f-IAD\r\n' > "$2"
exit 22
STUB
  run bash "$PROJECT_ROOT/scripts/ci/serving-release.sh"
  [ "$status" -eq 0 ]
  [ "$output" = '::warning::cannot read https://vilnacrm.com/version.json (cf-mitigated: challenge, server: cloudflare, cf-ray: 9b2f-IAD); the image keeps earlier scripts by their dates only' ]
}

@test "publish.yml verifies the released image with the cosign of the smoke job before it is used" {
  local step='.steps[] | select(.name == "Install the pinned cosign") | .run' condition
  [ "$(jq -r ".jobs.predecessor | $step" "$PUBLISH_DOC")" = "$(jq -r ".jobs.smoke | $step" "$PUBLISH_DOC")" ]
  [ "$(jq -c '.jobs.predecessor.env' "$PUBLISH_DOC")" = \
    "$(jq -c '.jobs.smoke.env | {COSIGN_VERSION, COSIGN_SHA256}' "$PUBLISH_DOC")" ]
  # Skipped only without a predecessor, and never allowed to fail quietly.
  condition="$(jq -r '[.jobs.predecessor.steps[] | select(.name | test("cosign|signature")) | .if] | unique[]' \
    "$PUBLISH_DOC")"
  [ "$condition" = "steps.inputs.outputs.build-contexts != ''" ]
  [ "$(grep -c 'continue-on-error' "$PUBLISH")" -eq 0 ]

  local body
  body="$(jq -er '.jobs.predecessor.steps[] | select(.name | startswith("Verify the keyless")) | .run' \
    "$PUBLISH_DOC")"
  setup_stub_dir
  cat > "$STUB_BIN_DIR/cosign" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$@" >> "$COMMAND_LOG"
exit "${COSIGN_EXIT:-0}"
EOF
  chmod +x "$STUB_BIN_DIR/cosign"
  export GITHUB_REPOSITORY=VilnaCRM-Org/website
  export BUILD_CONTEXT="predecessor=docker-image://ghcr.io/vilnacrm-org/website@${RELEASED}"
  run bash -e -c "$body"
  [ "$status" -eq 0 ]
  [ "$(tail -n 1 "$COMMAND_LOG")" = "ghcr.io/vilnacrm-org/website@${RELEASED}" ]
  grep -qxF 'https://token.actions.githubusercontent.com' "$COMMAND_LOG"
  grep -qxF 'VilnaCRM-Org/website' "$COMMAND_LOG"
  grep -qxF 'refs/heads/main' "$COMMAND_LOG"
  grep -qxF 'push' "$COMMAND_LOG"

  # The signer: this workflow at a full commit SHA, and nothing around it.
  local identity sha signer
  signer='https://github.com/VilnaCRM-Org/bootstrap-infrastructure/.github/workflows/service-publish.yml'
  sha="$(printf 'ab%.0s' $(seq 20))"
  identity="$(grep -xF -A1 -- '--certificate-identity-regexp' "$COMMAND_LOG" | tail -n 1)"
  [[ "$signer@$sha" =~ $identity ]]
  [[ ! "$signer@refs/heads/main" =~ $identity ]] || return 1
  [[ ! "https://evil.test/?$signer@$sha" =~ $identity ]] || return 1

  export COSIGN_EXIT=1
  run bash -e -c "$body"
  [ "$status" -ne 0 ]
  assert_output_contains '::error::cannot verify'
}
