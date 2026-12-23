#!/usr/bin/env bats
#
# Contract of deploy/chart and its check, `make test-chart` (S19.5, docs/helm-chart.md): the check
# must never pass without the published library chart, and the release placeholder must not look
# like a release. What the chart renders is covered by deploy/chart/tests (helm-unittest).

load './test_helper.bash'

setup() {
  setup_stub_dir
  # A checkout of just what the script reads, so a case can change the recorded digest.
  SANDBOX="$BATS_TEST_TMPDIR/checkout"
  mkdir -p "$SANDBOX/scripts/ci" "$SANDBOX/deploy"
  cp "$PROJECT_ROOT/scripts/ci/test-chart.sh" "$SANDBOX/scripts/ci/"
  cp -R "$PROJECT_ROOT/deploy/chart" "$SANDBOX/deploy/chart"
  DIGEST="sha256:$(printf 'cd%.0s' $(seq 32))"
  export HELM_LIB_DIGEST="$DIGEST"
  LIB_VERSION="$(awk '$2 == "name:" && $3 == "vilna-service" { getline; print $2 }' "$PROJECT_ROOT/deploy/chart/Chart.yaml")"
  export LIB_VERSION

  # Records its calls; `pull` and `dependency build` leave the package helm would download.
  cat > "$STUB_BIN_DIR/helm" <<'EOF'
#!/usr/bin/env bash
printf 'helm %s\n' "$*" >> "$COMMAND_LOG"
case "$1" in
  pull)
    [ "${HELM_PULL_FAILS:-0}" = 0 ] || { echo 'not found' >&2; exit 1; }
    while [ "$#" -gt 0 ]; do [ "$1" != --destination ] || destination="$2"; shift; done
    printf 'package' > "$destination/vilna-service-${LIB_VERSION}.tgz"
    printf 'Pulled: x\nDigest: %s\n' "$HELM_LIB_DIGEST"
    ;;
  dependency)
    mkdir -p "$3/charts"
    printf '%s' "${HELM_BUILD_CONTENT:-package}" > "$3/charts/vilna-service-${LIB_VERSION}.tgz"
    ;;
  template)
    # The cache guard, which only the renders without the schema are expected to meet.
    [[ "$*" != *--skip-schema-validation* || "$*" == *"{${UNGUARDED_HOST:-none}}"* ]] ||
      { echo 'website: prod stays off' >&2; exit 1; }
    ;;
esac
EOF
  chmod +x "$STUB_BIN_DIR/helm"
  CHECKER="$BATS_TEST_TMPDIR/checker.py"
  printf 'import sys\nsys.exit(0)\n' > "$CHECKER"
}

run_check() { # run_check [NAME=value ...]
  run env -u CI -u VILNA_SERVICE_CHART_DIR -u CHART_ADMISSION_CHECKER -u HELM "$@" \
    bash "$SANDBOX/scripts/ci/test-chart.sh"
}

@test "make test-chart runs the check script" {
  run make -s -n -C "$PROJECT_ROOT" test-chart
  [ "$status" -eq 0 ]
  [ "$output" = 'bash scripts/ci/test-chart.sh' ]
}

@test "the check fails while the library chart has no published digest" {
  printf 'unpublished\n' > "$SANDBOX/deploy/chart/vilna-service.digest"
  run_check CI=true CHART_ADMISSION_CHECKER="$CHECKER"
  [ "$status" -ne 0 ]
  assert_output_contains 'has no recorded digest'
  [ ! -s "$COMMAND_LOG" ]
}

@test "the check passes with the published library of the recorded digest, for both environments" {
  printf '%s\n' "$DIGEST" > "$SANDBOX/deploy/chart/vilna-service.digest"
  run_check CI=true CHART_ADMISSION_CHECKER="$CHECKER"
  [ "$status" -eq 0 ]
  grep -qF "helm pull oci://ghcr.io/vilnacrm-org/charts/vilna-service --version ${LIB_VERSION} " "$COMMAND_LOG"
  grep -q '^helm unittest ' "$COMMAND_LOG"
  grep -q '^helm template website .*--namespace website-test .*values-test.yaml' "$COMMAND_LOG"
  grep -q '^helm template website .*--namespace website .*values-prod.yaml' "$COMMAND_LOG"
  # The renders use the committed switch of the cache guard; only its refusal check turns it off.
  [ "$(grep missingChunksNotCached "$COMMAND_LOG" | grep -vc -- '--skip-schema-validation')" -eq 0 ]
  [ "$(grep -c 'missingChunksNotCached=false' "$COMMAND_LOG")" -eq 2 ]
}

@test "the check fails when the registry serves another digest, another package or nothing" {
  printf 'sha256:%s\n' "$(printf 'ef%.0s' $(seq 32))" > "$SANDBOX/deploy/chart/vilna-service.digest"
  run_check
  [ "$status" -ne 0 ]
  assert_output_contains 'another digest'

  printf '%s\n' "$DIGEST" > "$SANDBOX/deploy/chart/vilna-service.digest"
  run_check HELM_BUILD_CONTENT=other
  [ "$status" -ne 0 ]
  assert_output_contains 'another package'

  run_check HELM_PULL_FAILS=1
  [ "$status" -ne 0 ]
  assert_output_contains "cannot pull vilna-service ${LIB_VERSION}"
}

@test "the check fails when the cache guard misses one of the two prod hosts" {
  printf '%s\n' "$DIGEST" > "$SANDBOX/deploy/chart/vilna-service.digest"
  local host
  for host in vilnacrm.com www.vilnacrm.com; do
    run_check UNGUARDED_HOST="$host"
    [ "$status" -ne 0 ]
    assert_output_contains "the cache guard lets $host render"
  done
}

@test "CI accepts neither a local library nor a run without the admission rules" {
  printf '%s\n' "$DIGEST" > "$SANDBOX/deploy/chart/vilna-service.digest"
  run_check CI=true VILNA_SERVICE_CHART_DIR="$BATS_TEST_TMPDIR"
  [ "$status" -ne 0 ]
  assert_output_contains 'CI must use the published library'

  run_check CI=true
  [ "$status" -ne 0 ]
  assert_output_contains 'CHART_ADMISSION_CHECKER is required in CI'
}

@test "the check fails when a render breaks an admission rule" {
  printf '%s\n' "$DIGEST" > "$SANDBOX/deploy/chart/vilna-service.digest"
  printf 'import sys\nsys.exit("AD001 denied")\n' > "$CHECKER"
  run_check CHART_ADMISSION_CHECKER="$CHECKER"
  [ "$status" -ne 0 ]
  assert_output_contains 'AD001 denied'
}

@test "a library version range is refused, because only an exact version can be pinned" {
  sed -i "s/version: ${LIB_VERSION}/version: ^${LIB_VERSION}/" "$SANDBOX/deploy/chart/Chart.yaml"
  run_check
  [ "$status" -ne 0 ]
  assert_output_contains 'must pin an exact vilna-service version'
}

@test "Chart.lock and Chart.yaml pin the same library" {
  grep -qx "  version: ${LIB_VERSION}" "$PROJECT_ROOT/deploy/chart/Chart.lock"
  grep -qx '  repository: oci://ghcr.io/vilnacrm-org/charts' "$PROJECT_ROOT/deploy/chart/Chart.lock"
  # Helm's own digest over the declared and the locked dependency; `helm dependency build` rejects another.
  run node -e '
    const dependency = [{ name: "vilna-service", version: process.argv[1], repository: "oci://ghcr.io/vilnacrm-org/charts" }];
    const digest = require("crypto").createHash("sha256").update(JSON.stringify([dependency, dependency])).digest("hex");
    process.stdout.write(`digest: sha256:${digest}`);
  ' "$LIB_VERSION"
  grep -qx "$output" "$PROJECT_ROOT/deploy/chart/Chart.lock"
}

@test "the release placeholder names no digest, so an image build finds no predecessor in it" {
  ! grep -q 'sha256:' "$PROJECT_ROOT/deploy/chart/release.yaml" || skip 'the org App has written a release'
  run make -s -n -C "$PROJECT_ROOT" build-image
  [ "$status" -eq 0 ]
  refute_output_contains 'predecessor='
}
