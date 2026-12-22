# Helm chart

`deploy/chart` runs the website image of [`serving.md`](serving.md) on the platform clusters
(S19.5, org issue `bootstrap-infrastructure#584`). It is a thin chart: every object comes from the
library chart `vilna-service` of bootstrap-infrastructure, documented there in
`docs/vilna-service-chart.md`.

- `values.yaml`: what both environments share: port 8080, `/health` probes, no server metrics,
  resources, the route to Gateway `edge` and its security headers.
- `values-prod.yaml`: 2 replicas, `vilnacrm.com` and `www.vilnacrm.com`.
- `values-test.yaml`: 1 replica, `vilnacrmtest.com` and `www.vilnacrmtest.com`, `noindex`.
- `values-analysis.yaml`: the metric checks of the rollout, not used yet (see Rollout).
- `values.schema.json`: rules of this chart on top of the library's schema.
- `release.yaml`: the release record. Only the org GitHub App writes it.

The chart renders only when three things are given: the values of an environment, the image digest
of a release (`vilna-service.image.digest`), and a mount for the runtime config.

## Runtime config

The pages read their settings (API address, Sentry, analytics) from one JSON block in the HTML
([`runtime-config.md`](runtime-config.md)). The image carries a neutral block and a script,
`/layout/runtime-config.js`, that does nothing. The page loads that script before its own.

The chart keeps the script of each environment in its ConfigMap under `RUNTIME_CONFIG_JS`. Mounted
over the baked file, it writes the settings into the block. So test and prod run the same image
digest and no init container is needed. All values are public. ADR
[0018](adr/0018-runtime-config-mounted-script.md) compares the alternatives.

To change a setting, edit `RUNTIME_CONFIG_JS` in `values-<environment>.yaml`. All five fields must
be present, because the page ignores an incomplete config. A unit test runs the script and checks
the result against the site's own schema. The pods restart by themselves on a change.

**The mount is missing today.** `vilna-service` 0.4.0 cannot mount a ConfigMap key as a file. The
chart therefore refuses to render, because without the mount sign-up would call a host that does
not exist. `allowUnmountedRuntimeConfig` lifts that for render tests only. The library needs one
new list:

```yaml
vilna-service:
  configFiles:
    - key: RUNTIME_CONFIG_JS
      mountPath: /srv/website/site/layout/runtime-config.js
```

- Each entry mounts one key of `config` into the main container, read-only and with `subPath`.
  Without `subPath` Kubernetes mounts symbolic links, which the server refuses to follow.
- `key` must exist in `config`, and `mountPath` must be unique.

When a library version has it: raise the version, add the block above to `values.yaml`, and remove
`allowUnmountedRuntimeConfig` from the values, the schema, the tests and `test-chart.sh`.

## Routes

- The apex and `www` serve the same content. There is no redirect (WEB-FR-50).
- The route has exactly one match, `PathPrefix /`. The holding page keeps a host while it lists it
  only against a route that is not more specific (bootstrap-infrastructure `docs/holding-page.md`),
  so the schema refuses any other match.
- `sectionName` stays out, so the route attaches to the `apex` and the `www` listener.
- Test adds `X-Robots-Tag: noindex` to every response.

## Who answers what

- **The branded 404** (status, page, security headers): the server.
- **Other methods than GET and HEAD**: the server. It answers 405, and 204 to `OPTIONS`. The route
  adds the security headers, which the server leaves out of a 405.
- **`Cache-Control` of a 404**: nobody yet. The server sends the value of the path. For an ordinary
  path that is `max-age=0, must-revalidate`, which is safe. For a missing file under
  `/_next/static/` it is one year, `immutable`.
- **Hiding `/health`** and **refusing `/%73w.js`**: nobody yet. The first answers `OK`, the second
  is served as `/sw.js`. Neither reveals anything that is not public.

The one-year 404 matters during a rollout. A visitor who gets the new page may ask a pod of the old
release for a new script and receive a 404 that the browser and Cloudflare may keep. An HTTPRoute
filter cannot act on the status, so this must be solved in front of the website before the first
rollout that real visitors see. Either way works:

- Cloudflare sends `no-store` for a 404 under `/_next/static/` and does not cache it.
- The gateway applies the `errors` middleware of `config/serving/edge-dynamic.yml`. That needs the
  Traefik CRD provider in the edge add-on and an `ExtensionRef` filter in the library.

## Rollout

A release replaces the pods step by step and never drops below the wanted number. Prod pauses for
5 minutes at 25 % and again at 50 %; with 2 replicas both steps mean one new pod. Test pauses once,
for 60 seconds.

Today only time and the probes decide. `values-analysis.yaml` adds the AnalysisTemplates
`error-rate`, `latency-p95` and `restarts`, which then abort a bad release. It must not be used
before all of this exists:

- the templates in the website namespaces (bootstrap-infrastructure S7.4), with those names;
- request metrics from the gateway, because the server's own metrics would be public and stay off.

A change of the runtime config updates the ConfigMap at once. A pod of the old release that restarts
during the pauses therefore starts with the new config.

## Check the chart

```bash
export VILNA_SERVICE_CHART_DIR=../bootstrap-infrastructure/charts/vilna-service
export CHART_ADMISSION_CHECKER=../bootstrap-infrastructure/scripts/platform_chart_admission.py
make test-chart
```

This needs Helm and the helm-unittest plugin. It lints the chart, runs `deploy/chart/tests`, renders
both environments and checks each render against the platform's admission rules.

In CI (`chart-testing.yml`) the library must come from GHCR and have the digest in
`deploy/chart/vilna-service.digest`. The library is not published yet, so **this job is red until
then**. It has no fallback and no skip.

After the library is published, or for a newer version:

1. Set the version in `Chart.yaml` and run `helm dependency update deploy/chart` for `Chart.lock`.
   Delete the `charts/` directory that this creates.
2. Copy the digest from the summary of the publish run into `vilna-service.digest`.
3. Run `make test-chart` without `VILNA_SERVICE_CHART_DIR`.

## Not done here

- Publishing the chart. `publish.yml` passes no `chart`, because the org workflow packages a chart
  without fetching its dependencies, which fails for this one.
- Values for local clusters (WEB-FR-24) and for previews (T19.5.7), and `deploy/flags` (T19.5.5).
- Anything that needs a cluster: assets during a rollout (T19.5.2), metric series (T19.5.4), and the
  hostile requests through the gateway (T19.5.13).
