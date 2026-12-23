#!/usr/bin/env bash
#
# Lint, unit-test and render deploy/chart, then check each render against the admission rules of
# bootstrap-infrastructure (S19.5, docs/helm-chart.md). Nothing is written to the repository.
#
# The library chart comes from GHCR at the version in Chart.yaml and must have the digest in
# deploy/chart/vilna-service.digest. While that file says `unpublished` the run FAILS: it never
# skips, so a green run always means the published library was used.
#
# Environment:
#   VILNA_SERVICE_CHART_DIR   use this unpacked library instead of GHCR (local work only; refused in CI)
#   CHART_ADMISSION_CHECKER   path of platform_chart_admission.py from bootstrap-infrastructure;
#                             required in CI, otherwise its absence is reported and the check is skipped
#   CHART_OUTPUT_DIR          keep the renders here
#   HELM                      helm binary (default: helm), with the helm-unittest plugin installed
set -euo pipefail

helm="${HELM:-helm}"
root_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source_chart="$root_dir/deploy/chart"
registry="oci://ghcr.io/vilnacrm-org/charts"
workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT

fail() {
  echo "test-chart: $*" >&2
  exit 1
}

# The `version:` of the library: the dependency in Chart.yaml, or a chart's own.
dependency_version() {
  awk '$1 == "-" && $2 == "name:" { found = ($3 == "vilna-service") }
       found && $1 == "version:" { print $2; exit }' "$source_chart/Chart.yaml"
}

version="$(dependency_version)"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "Chart.yaml must pin an exact vilna-service version, got '$version'"
[ ! -e "$source_chart/charts" ] || fail "deploy/chart/charts must not exist: the library is resolved in a temporary copy"

chart="$workdir/website"
cp -R "$source_chart" "$chart"

if [ -n "${VILNA_SERVICE_CHART_DIR:-}" ]; then
  [ "${CI:-}" != true ] || fail "VILNA_SERVICE_CHART_DIR is for local work; CI must use the published library"
  local_version="$(awk '$1 == "version:" { print $2; exit }' "$VILNA_SERVICE_CHART_DIR/Chart.yaml")"
  [ "$local_version" = "$version" ] || fail "the local library is $local_version, Chart.yaml pins $version"
  mkdir -p "$chart/charts"
  cp -R "$VILNA_SERVICE_CHART_DIR" "$chart/charts/vilna-service"
  echo "NOT the published library: vilna-service $version from $VILNA_SERVICE_CHART_DIR"
else
  digest="$(cat "$source_chart/vilna-service.digest")"
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] ||
    fail "vilna-service $version has no recorded digest ('$digest'). It is not published yet, or deploy/chart/vilna-service.digest was not updated after the publish (docs/helm-chart.md)"
  "$helm" pull "$registry/vilna-service" --version "$version" --destination "$workdir" > "$workdir/pull.log" 2>&1 ||
    { cat "$workdir/pull.log" >&2; fail "cannot pull vilna-service $version from $registry"; }
  grep -qx "Digest: $digest" "$workdir/pull.log" ||
    { cat "$workdir/pull.log" >&2; fail "the registry serves another digest than the recorded $digest"; }
  # Checks Chart.lock against Chart.yaml; the package must be the one with the recorded digest.
  "$helm" dependency build "$chart"
  cmp "$workdir/vilna-service-$version.tgz" "$chart/charts/vilna-service-$version.tgz" ||
    fail "helm dependency build fetched another package than the recorded digest"
fi

if [ -z "${CHART_ADMISSION_CHECKER:-}" ]; then
  [ "${CI:-}" != true ] || fail "CHART_ADMISSION_CHECKER is required in CI"
  echo "SKIPPED: the admission check, CHART_ADMISSION_CHECKER is not set"
fi

output="${CHART_OUTPUT_DIR:-$workdir/render}"
mkdir -p "$output"
# Stands in for the digest that a release provides.
image=(--set "vilna-service.image.digest=sha256:$(printf 'ab%.0s' $(seq 32))")

# helm-unittest reads the tests from the chart; the packaged chart leaves them out.
"$helm" unittest "$chart"

# The schema refuses one prod host alone before the cache guard runs. Without the schema, the guard
# must refuse each of them by itself while the switch is off, as it is without values-prod.yaml.
for host in vilnacrm.com www.vilnacrm.com; do
  if refusal="$("$helm" template website "$chart" --namespace website --skip-schema-validation \
    -f "$chart/values-prod.yaml" "${image[@]}" --set missingChunksNotCached=false \
    --set "vilna-service.httpRoute.hostnames={$host}" 2>&1)"; then
    fail "the cache guard lets $host render"
  fi
  grep -q 'prod stays off' <<< "$refusal" || fail "$host is refused, but not by the cache guard: $refusal"
done

for environment in test prod; do
  namespace=website
  [ "$environment" = prod ] || namespace="website-$environment"
  # Only the committed values and the digest: prod renders because values-prod.yaml says it may.
  values=(-f "$chart/values-$environment.yaml" "${image[@]}")
  "$helm" lint --strict "$chart" --namespace "$namespace" "${values[@]}"
  "$helm" template website "$chart" --namespace "$namespace" "${values[@]}" > "$output/$environment.yaml"
  if [ -n "${CHART_ADMISSION_CHECKER:-}" ]; then
    python3 "$CHART_ADMISSION_CHECKER" check "$output/$environment.yaml" --namespace "$namespace"
    echo "ok  $environment passes the admission rules"
  fi
done

echo "test-chart: passed"
