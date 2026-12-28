# Helm chart

`deploy/chart` runs the website image of [`serving.md`](serving.md) on the platform clusters
(S19.5, org issue `bootstrap-infrastructure#584`). It is a thin chart: every object comes from the
library chart `vilna-service` of bootstrap-infrastructure, documented there in
`docs/vilna-service-chart.md`.

- `values.yaml`: what both environments share: port 8080, `/health` probes, no server metrics,
  resources, the route to Gateway `edge` and its security headers.
- `values-prod.yaml`: 2 replicas, `vilnacrm.com` and `www.vilnacrm.com`.
- `values-test.yaml`: 1 replica, `vilnacrmtest.com` and `www.vilnacrmtest.com`, `noindex`.
- `values.schema.json`: rules of this chart on top of the library's schema.
- `release.yaml`: the release record. Only the org GitHub App writes it.

The chart renders only with the values of an environment and the image digest of a release
(`vilna-service.image.digest`). Prod also needs the Cloudflare rule under [Missing scripts](#missing-scripts).

Changes under `/deploy/` need a review by the code owner. The org App must later be able to merge a
change to `release.yaml` alone; that exception belongs to bootstrap-infrastructure S6.3.

## Runtime config

The pages read their settings (API address, Sentry, analytics) from one JSON block in the HTML
([`runtime-config.md`](runtime-config.md)). The image carries a neutral block, and the page loads
the script `/layout/runtime-config.js` before its own. The image holds no file at that path.

A template writes the script from the `runtimeConfig` values and puts it into the ConfigMap under
`RUNTIME_CONFIG_JS`. The library mounts that key as the missing file (`configFiles`), and the script
writes the settings into the block. So test and prod run the same image digest and no init container
is needed. ADR
[0018](adr/0018-runtime-config-mounted-script.md) compares the alternatives.

Every visitor's browser runs this script, so nobody writes it by hand:

- Five settings are required. `flagsUrl` and `signUpEnabled` are optional. The chart refuses any
  other key, `swaggerRequestsEnabled` too, and a script in `vilna-service.config`.
- `graphqlApiUrl` and `tracePropagationTargets` must be `https` addresses in the zone of the
  environment, `sentryDsn` an address at `sentry.io`, and `analyticsId` a Google Analytics id.
- The template encodes the values as JSON inside one JavaScript string.

`flagsUrl` is the address of the feature-flag service ([`feature-flags.md`](feature-flags.md)). It
must be empty or exactly `https://flags.vilnacrm.com` in prod and `https://flags.vilnacrmtest.com` in
test. No environment sets it, so flags are off.

`signUpEnabled` shows the sign-up form when it is `true`. It is `true` in both environments, so the
API at `graphqlApiUrl` must be public before a release with it is served. To close sign-up, set it to
`false` and release ([`runtime-config.md`](runtime-config.md#sign-up-switch)).

To change a setting, edit `runtimeConfig` in `values-<environment>.yaml`. The values are public. The
pods restart by themselves on a change.

The readiness probe requests the script. Without the mount it gets a 404, so a pod with a broken
mount never receives visitors. The startup probe requests the home page.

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
`cf-cache-status` must not be `HIT`. An existing script must still answer with `immutable`. Only
then may `missingChunksNotCached: true` be in `values-prod.yaml`. Without it the chart refuses
the prod hosts.

## Pages after a rollback

The server knows one way to tell a browser that its copy is still good: `Last-Modified`, the time
the file was written into the image. It answers 304 whenever the browser's time is the same or
later. After a rollback the image is older, so the browser would keep the page of the bad release.
Measured with the real configuration: the older release answered 304 to the time of the newer one.

The route therefore removes `Last-Modified` from every response. A browser can then only ask for the
whole file. `sw.js` and the runtime config are `no-store`, so no cache keeps them at all. The
cost is small: a page is about 11 KB, and only pages, icons and the API description keep their name
between releases. Scripts, fonts and photos have a hash in their name and stay cached for a year.

- `no-store` on the pages would also work, but it switches off the instant back button.
- File times cannot help. A rollback starts an old image, and its times are always older.

## Rollout

A release never drops below the wanted number of pods. The gateway sends a share of the requests to
the new version, and an analysis step then compares it with the old one: prod at 25 % and at 50 %,
test at 50 %. A step takes about 10 minutes.

- More errors or slower answers than the old version, or a restart, end the rollout, and the old
  version serves everything again.
- Slower means a p95 of more than 1.5 times the old version, and more than 0.25 seconds
  (`latencyFloorSeconds` 0.1666 times 1.5). Traefik counts in steps and has none between 0.1 and 0.25
  seconds, so a smaller difference is mostly an estimate. On 2026-12-24 it stopped a release
  that passed every other check. A p95 above 1 second always fails (`latencyCapSeconds`).
- Too few requests prove nothing, so the rollout pauses until a person ends it. `minRequestRate` says
  how many requests per second each version needs: 0.5. **This value is calculated and not yet
  measured on a cluster.** The canary test of bootstrap-infrastructure must confirm it.
- The site has too few visitors for that, so `syntheticLoad` requests `/`: 4 requests per second in
  prod and 2 in test, twice what the smallest share needs. They come in
  through the Gateway `edge-load`, which visitors cannot reach, and are judged apart from visitors.
- In prod this load runs only while a rollout runs. In test it runs all the time as well
  (`syntheticLoad.continuous`, a CronJob that starts every hour), which the platform allows since
  bootstrap-infrastructure#898. A rollout there adds its own load on top.
- The first release has no old version, so nothing is compared. Watch it by hand.

`promote.yml` of bootstrap-infrastructure takes a release to prod only if the chart, in test and in
prod, keeps the analysis on, gives the new version at most 80 % and stays below 40 minutes. A unit
test holds the values to that.

This needs, in bootstrap-infrastructure:

- `vilna-service` 0.8.0, which is published;
- the Gateway `edge-load` with its entry point, and `syntheticLoad` for the tenant `website` in both
  environments. Without them the load does not run and every rollout pauses;
- the add-on `observability` with an entry for the website, which provides the request counts. The
  server's own metrics would be public and stay off;
- an Argo CD Application that ignores the weights of the HTTPRoute. Otherwise a sync in the middle of
  a rollout sends everybody back to the old version.

A change of the runtime config updates the ConfigMap at once. A pod of the old release that restarts
during the rollout therefore starts with the new config.

## Check the chart

```bash
export VILNA_SERVICE_CHART_DIR=../bootstrap-infrastructure/charts/vilna-service
export CHART_ADMISSION_CHECKER=../bootstrap-infrastructure/scripts/platform_chart_admission.py
make test-chart
```

This needs Helm and the helm-unittest plugin. It lints the chart, runs `deploy/chart/tests`, renders
both environments and checks each render against the platform's admission rules.

In CI (`chart-testing.yml`) the library must come from GHCR and have the digest in
`deploy/chart/vilna-service.digest`, signed by the publish workflow of bootstrap-infrastructure. The
job has no fallback and no skip.

For a newer version:

1. Set the version in `Chart.yaml` and run `helm dependency update deploy/chart` for `Chart.lock`.
   Delete the `charts/` directory that this creates.
2. Copy the digest from the summary of the publish run into `vilna-service.digest`, and move the
   admission rules in `chart-testing.yml` to the commit that published it.
3. Run `make test-chart` without `VILNA_SERVICE_CHART_DIR`.

## The rendered diff in a pull request

`service-diff.yml` calls the workflow of the same name of bootstrap-infrastructure when a pull
request changes `deploy/chart` (S36.28). It renders the chart for test and prod before and after the
change and keeps one comment with the difference. A release pull request compares the two published
charts. A pull request from a fork gets the diff in the summary of the run, not as a comment.

`service-rules.yml` calls the rules of the platform for every service when a dependency file or a file
of the release changes: no SDK of AWS, and no template sync that overwrites the values, the release
or the sealed Secrets (S7.13, S23.5).

The pinned commit fixes the called workflows, but not all they run: both take their scripts from `main`
of bootstrap-infrastructure. Their jobs hold no secret, and the one that may comment checks out
nothing.

Neither is a required check, and neither can become one while it has a path filter: GitHub waits
forever for a required check that does not start.

## What is missing from S19.5

Done here: the chart, its values for test and prod, the routes, `noindex` in test, the probes, the
measured rollout (its request rate waits for a cluster test), the admission check and the proof that
a failing uptime check files an alert.

- **Values for a local cluster** (T19.5.1): with S19.2, because the site does not run on
  `*.localhost` yet and the local cluster (S10.1) does not exist.
- **Preview values** (T19.5.7, T19.5.11): not planned. The [design of the previews](previews.md)
  recommends a static host, which needs no chart.
- **`deploy/flags`** (T19.5.5): done, as files that no service reads yet
  ([feature flags](feature-flags.md)).
- **Metrics** (T19.5.4): the server's own metrics would be public. The gateway series come with
  S36.6, the rules and templates with S7.4.
- **Verify, shadow canary, Slack and dashboards** (T19.5.9): with S19.10, S36.17 and S36.19.
- **Edge protection checks** (T19.5.10): `make check-edge-protection EDGE_HOST=vilnacrm.com`
  checks from outside the redirect to HTTPS, that the edge refuses TLS 1.1 and accepts TLS 1.2,
  and HTTP/2. All passed on both hosts on 2026-12-26. The firewall and the limit of requests come
  with S36.7 and S36.8.
- **Raw-path refusal** (T19.5.12): a Cloudflare rule, together with S36.9.
- **Rollout test and hostile requests through the gateway** (T19.5.2, T19.5.13): in S19.6 on the
  test cluster, before the first serve. They need the running edge.
- **Requiring the check of the release pull request**: `service-ci.yml` runs it
  ([`serving.md`](serving.md), "Who may change `release.yaml`"). The owner makes it a required check
  in the rules of `main`.

### Scripts of the previous release

A visitor with an open page needs the scripts of the release it came from. The image keeps them when
the build gets the previous image (`predecessor`, [`serving.md`](serving.md)).

- **The first release needs none.** Before it the holding page serves the hosts, and that page loads
  no script.
- **The second release does.** `publish.yml` passes the released image to the build
  ([`serving.md`](serving.md), "The predecessor of a published image"). Do not release an image that
  was published before that change, or one with a stale predecessor.
