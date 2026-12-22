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

The chart renders only with the values of an environment, the image digest of a release
(`vilna-service.image.digest`) and a mount for the runtime config. Prod also needs the Cloudflare
rule under [Missing scripts](#missing-scripts).

Changes under `/deploy/` need a review by the code owner. The org App must later be able to merge a
change to `release.yaml` alone; that exception belongs to bootstrap-infrastructure S6.3.

## Runtime config

The pages read their settings (API address, Sentry, analytics) from one JSON block in the HTML
([`runtime-config.md`](runtime-config.md)). The image carries a neutral block and a script,
`/layout/runtime-config.js`, that does nothing. The page loads that script before its own.

A template writes the script from the `runtimeConfig` values and puts it into the ConfigMap under
`RUNTIME_CONFIG_JS`. Mounted over the baked file, it writes the settings into the block. So test and
prod run the same image digest and no init container is needed. ADR
[0018](adr/0018-runtime-config-mounted-script.md) compares the alternatives.

Every visitor's browser runs this script, so nobody writes it by hand:

- The six settings are fixed and all required (`signUpEnabled` is a boolean, see
  [`runtime-config.md`](runtime-config.md#sign-up-switch)). The chart refuses any other key and a script in
  `vilna-service.config`.
- `graphqlApiUrl` and `tracePropagationTargets` must be `https` addresses in the zone of the
  environment, `sentryDsn` an address at `sentry.io`, and `analyticsId` a Google Analytics id.
- The template encodes the values as JSON inside one JavaScript string.

To change a setting, edit `runtimeConfig` in `values-<environment>.yaml`. The values are public. The
pods restart by themselves on a change.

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

- Each entry mounts one key of the library's ConfigMap into the main container, read-only and with
  `subPath`. Without `subPath` Kubernetes mounts symbolic links, which the server refuses to follow.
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
  `/_next/static/` it is one year, `immutable`; see [Missing scripts](#missing-scripts).
- **Hiding `/health`** and **refusing `/%73w.js`**: nobody yet. The first answers `OK`, the second
  is served as `/sw.js`. Neither reveals anything that is not public.

## Missing scripts

A 404 under `/_next/static/` must not be cached. During a rollout a visitor who gets the new page
may ask a pod of the old release for a new script. The server answers 404, but with the one-year
header of that path, so Cloudflare and the browser would keep the missing script. The server sets
headers by path and not by status ([`serving.md`](serving.md), Q1), and a route filter cannot see
the status either.

**Prod does not render until this is solved.** The fix is one Cloudflare Cache Response Rule per
zone, owned by bootstrap-infrastructure (S36.12). It runs before Cloudflare stores the response:

- Phase: `http_response_cache_settings`.
- Expression:

  ```text
  http.host in {"vilnacrm.com" "www.vilnacrm.com"}
  and starts_with(http.request.uri.path, "/_next/static/")
  and http.response.code ge 400
  ```

- Action `set_cache_control` with these `action_parameters`:

  ```json
  {
    "no-store": { "operation": "set" },
    "public": { "operation": "remove" },
    "immutable": { "operation": "remove" },
    "max-age": { "operation": "remove" }
  }
  ```

- The test zone gets the same rule with its two hosts.
- `cloudflare_only` stays out, because the browser must receive `no-store` as well.
- Cloudflare offers these rules on the Free plan, 10 per zone.

Create the rule in both zones and check it on the test zone:

```bash
curl -sSI https://www.vilnacrmtest.com/_next/static/chunks/nope.js
```

The answer must be a 404 with `cache-control: no-store`, also when it is asked twice, and
`cf-cache-status` must not be `HIT`. An existing script must still answer with `immutable`. Then set
`missingChunksNotCached: true` in `values-prod.yaml`.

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
