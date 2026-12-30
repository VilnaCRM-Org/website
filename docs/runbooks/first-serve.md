# First serve on the clusters

How `https://vilnacrm.com` goes from the holding page to the website for the first time (S19.6,
issue #555), and how to go back. Test (`https://vilnacrmtest.com`) serves since 2026-12-23.

**The one order of all steps is [Website launch][launch] in `bootstrap-infrastructure`**, with who
does each step, what must be seen and the way back. "Launch step" on this page means a step there.
This page holds only the checks that need the website. If the two disagree, the launch page wins.

[launch]: https://github.com/VilnaCRM-Org/bootstrap-infrastructure/blob/main/docs/website-launch.md

## Before the first serve

Do not start until every line is true. "Owner" is the platform owner.

- **Owner:** missing chunks are not cached. Proof: the two requests below this list, on test in
  launch step 4 and on prod in launch steps 18 and 19.
- **Website:** `missingChunksNotCached: true` in `deploy/chart/values-prod.yaml` is merged after the
  check on test (launch step 5). Without it the chart refuses to render.
- **Owner:** the Cloudflare setting "Browser Cache TTL" is "Respect Existing Headers", in both
  zones. Proof: `curl -sI <site>/robots.txt` shows `max-age=0`, not `max-age=14400`.
- **Platform:** the commit that goes to prod was healthy in test for two hours. Proof: the run of
  `promote.yml`.
- **Website:** the pages and files of that commit are complete in test. Proof:
  `make check-served-assets`, below.

- **Owner:** "Always Use HTTPS", TLS 1.2 as the lowest version and the free managed firewall rules
  are on for `vilnacrm.com` (S36.9). Off for the apex or `www` blocks the first serve.
- **Platform:** the alerts and the error budget of the website are ready to be switched on (S9.2,
  S0.12).
- **Owner:** every story of milestone M-WEB is merged, or the owner has accepted it as open. On
  2026-12-23 the owner accepted the open ones; the list is in bootstrap-infrastructure#375.

Two things can be checked on prod only, at launch step 18, before the apex moves:

- `curl -sI https://www.vilnacrm.com/` has no `x-robots-tag`, so search engines may list the site.
- `/layout/runtime-config.js` names `https://api.vilnacrm.com/api/graphql`. When it also holds
  `signUpEnabled` with `true`, the API must be public before the page is.

Missing chunks: ask twice for a script that does not exist.

```bash
curl -sI https://vilnacrmtest.com/_next/static/chunks/nope.js
curl -sI https://vilnacrmtest.com/_next/static/chunks/nope.js
```

Neither answer may have `cf-cache-status: HIT`. On 2026-12-23 the second one had, with
`max-age=31536000`: Cloudflare kept the 404 of a script for a year. During a canary a new page can
ask an old pod for its script, so this would break the site for everyone behind that data centre.

## Check the pages and files

```bash
make check-served-assets SITE_URL=https://vilnacrmtest.com COMMIT=<full commit>
```

It requests every page, and every script, style and font that the pages and the build manifest
name. One missing file fails it: **do not serve that release**. `COMMIT` also proves that
`/version.json` names the expected release. Chunks that only the script loader names are not seen.

With kube credentials for the cluster it also works before the public hosts exist, against a
`kubectl port-forward` of the Service:

```bash
make check-served-assets SITE_URL=http://127.0.0.1:8080 COMMIT=<full commit>
```

## The first serve

1. With kube credentials for prod: check the Service through `kubectl port-forward`, as above, before
   the holding page gives up its hosts. Without them, `www` in the next step is the first check.
2. The owner opens `www` first (launch step 18). Do all checks that the launch page lists for this
   step, also:

   ```bash
   make check-served-assets SITE_URL=https://www.vilnacrm.com COMMIT=<full commit>
   make smoke-prod SITE_URL=https://www.vilnacrm.com
   ```

3. The owner opens the apex (launch step 19). Do the same checks on `https://vilnacrm.com`.
4. Open `/`, `/en` and `/swagger` in a browser. The console shows no error and no blocked request.
5. Start the workflow **Uptime check** by hand (launch step 21).
   It probes the apex and `www`, and closes its open
   alert when both answer.

**The first deployment has no canary**, because there is no older version to compare with. Watch it
by hand. Every later release goes to 25 % and 50 % of the requests, and the cluster stops it when
the metrics are bad.

## Go back

- **The first release is bad.** There is no older release to go back to. Use the way back of launch
  step 18: `serve: false` and a prod apply, after which the hosts answer 404. Quicker, but not proven,
  is the Git revert of the change that took the hosts from the holding page.
- **A later release is bad during its canary.** The cluster stops it. Wait 20 minutes before the
  next release.
- **A later release is bad after its canary.** Start the workflow **Service rollback** in
  `bootstrap-infrastructure`, on `main`.

The revert works only while the holding route is older than the route of the website. Never delete
and recreate the holding route.

**Service rollback** without a tag takes the release before the current one; with a tag such as
`prod/20261222.1` it takes that one. The platform estimates 11 to 22 minutes. A newer release is
still promoted afterwards: open an issue with the label `hold-prod` in this repository first if it
must not be. Test has no rollback; revert on `main` and release again.

After any way back, run `make check-served-assets` and `make smoke-prod` again. The holding page
fails the first one, as it should.

## Open items

Copy this list into the first-serve record, and let the owner accept each line.

- **S19.7, issue #556, in the platform bootstrap-infrastructure#586:** an image carries the scripts
  of the previous two builds since `publish.yml` passes the released image. `release-pr.yml` of the
  platform refuses an image with a stale predecessor since 2026-12-23
  ([`serving.md`](../serving.md#the-predecessor-of-a-published-image)). Its input
  `allow-stale-predecessor` switches that off for an urgent fix. To check a release pull request by
  hand, compare the two digests with the command below.

  Set `PR` to the number of the release pull request. Merge it only when both lines show the same
  digest; `none` means that the image was built without a predecessor.

  ```bash
  digest_at() {
    gh api -H 'Accept: application/vnd.github.raw' \
      "repos/VilnaCRM-Org/website/contents/deploy/chart/release.yaml?ref=$1" |
      awk '/^image:/ { found = 1 } found && $1 == "digest:" { print $2; exit }'
  }
  echo "released:    $(digest_at main)"
  echo "predecessor: $(docker buildx imagetools inspect --format '{{json .Provenance}}' \
    "ghcr.io/vilnacrm-org/website@$(digest_at "refs/pull/$PR/head")" |
    jq -r '[.[].SLSA.buildDefinition.externalParameters.request.args
      | .["build-arg:PREDECESSOR_DIGEST"] // "none"] | unique | join(" ")')"
  ```

  The exact end of service from the Rollout status is still open (bootstrap-infrastructure#586).
  The owner accepted that part on 2026-12-23.

- **Canary and hashed files (platform):** the gateway splits by request, not by visitor. During a
  canary a new page can ask an old pod for a script and get a 404. The Cloudflare rule only keeps
  that 404 from being stored.
- **S19.10, S19.12 and S19.13 (website):** the parts that this repository can do are done. Open:
  automatic suites on the deployed site ([what is missing](../serving.md#the-suites-on-a-deployed-site))
  and the drills ([release runbook](release.md#drills)). They do not block the first serve.
- **Platform stories that follow the first serve and do not block it** (bootstrap-infrastructure).
  Write the owner of each into the record:
  - S36.7: edge WAF with Coraza and the OWASP rules.
  - S36.8: edge rate limit and GeoIP country block.
  - S36.10: edge request, WAF and block logs and metrics.
  - S36.11: alert parity for edge, traffic and availability.
  - S36.12: Cloudflare cache values for the frontends. A human runs the apply.
  - S36.44: availability and recovery record. The owner signs it.

## Afterwards

- Watch the alerts of the first day, and the error budget for seven days.
- Write down when the first request was served, in `docs/time-to-first-serve.md` of
  `bootstrap-infrastructure`.
- Close issue #555 only after the seven days.
