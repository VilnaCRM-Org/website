# Incident response runbook

What to do when the production website is down or wrong (issue #336). The trigger is
usually an issue on the `uptime-alert` label titled
`Uptime: the production site is failing its synthetic check`, filed by
[`uptime-check.yml`](../../.github/workflows/uptime-check.yml); it can also be a human
report. The procedure is the same either way: confirm, classify, mitigate, verify, record.

There is no status page and no pager. The incident issue is the single record of the
incident and the only place to communicate about it — keep every finding and every
action there, as comments, as you go.

## 1. Confirm from a second vantage point

The uptime check runs on one GitHub-hosted runner. Before touching anything, reproduce
from a network that is not GitHub's — a laptop on a different connection, or a phone on
mobile data:

```bash
curl -sSI --max-time 15 https://vilnacrm.com/ | head -n 5
curl -sSI --max-time 15 https://vilnacrm.com/swagger | head -n 5
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://vilnacrm.com/no-such-path
```

Then run the same scripts the workflow runs, with the retry collapsed, so the failure line
you read is the one the issue was filed on:

```bash
UPTIME_ATTEMPTS=1 ./scripts/ci/uptime-check.sh https://vilnacrm.com
SMOKE_ATTEMPTS=1 ./scripts/ci/smoke-response-shape.sh https://vilnacrm.com \
  --require-branded --strict --expect-indexable
```

If both pass from the second network and the workflow is still red, suspect the runner's
egress, the bot protection of Cloudflare or one of its regions rather than the site. Re-run the
workflow from the Actions tab (`uptime check` → _Run workflow_); a green run closes the issue by
itself.

## 2. Classify by the failure line

Each script reports every gap in one line. Read all of it — the combination is the
diagnosis.

- **`expected 200, got 000` on every path** — no HTTP answer at all: DNS, TLS, or Cloudflare itself.
  Check that the domain resolves and the certificate is valid (`curl -vI` shows both).
- **`expected 200, got 5xx`** — the gateway or Cloudflare reached no healthy pod. The site cannot
  cause it with a wrong page.
- **`expected 200, got 403`** — read `answered by:` below the line
  ([monitoring](monitoring.md#how-our-checks-name-themselves)). `cf-mitigated: challenge` is the bot
  protection, and visitors may see the site well.
- **`expected 200, got 404` on `/` or `/swagger`** — the website does not have the host, because its
  route is gone or was never accepted; or the release lacks the page. The build refuses an image
  without a page of `config/routes.json`, so look at the route first.
- **`expected a non-empty page`** — an answer lost its body (#249).
- **`body: expected a match for /…/i`** — the path answered `200` HTML that is not its
  own document. For `/swagger` that can be the home page or the holding page. The marker of the home
  page (`__next` or `<title`) is loose: a parked or placeholder page that carries a `<title>` still
  passes it, so a green home page line does not rule one out.
- **Only the unknown path, a header or a cache class fails** — the site is up, but its contract is
  broken. Read
  [Diagnosing a red negative-path probe](../deployment-runbook.md#diagnosing-a-red-negative-path-probe).

## 3. Check what changed

- **The running commit.** `curl -s https://vilnacrm.com/version.json` names it. If the site broke at
  the time of a release, suspect the release. `git log -- deploy/chart/release.yaml` lists the
  releases.
- **The ledger.** The `Release and bot-push audit log` issue (label `release-audit`,
  #451 — closed on purpose, so search closed issues too) records every push to `main`
  with its commit, author and actor — the fastest way to see whether anything landed
  since the site was last known good, and whether it was a human or the release bot.
- **The platform.** The promotion, the canary, the pods, the gateway and the Cloudflare zones are in
  `bootstrap-infrastructure`. Look there for a run of `promote.yml`, an apply or an alert at the time
  of the fault.

## 4. Mitigate

Pick the smallest action that restores service; diagnosis can continue afterwards.

- **A bad release** — start **Service rollback** in `bootstrap-infrastructure`, then revert the
  commit on `main`. The steps are in the [rollback
  procedure](../deployment-runbook.md#rollback-procedure).
- **A release that did not go out** (nothing changed on the site) — read the failed run of `publish.yml`
  or of the platform workflow, repair the cause and run it again. The old release goes on serving.
- **A fault of the platform** — escalate to its maintainers with the exact failure lines, and link
  the incident issue.

Do not "fix" an outage by widening the allow-list in `config/serving-policy.json`, loosening a smoke
assertion, or lengthening a retry budget. Every assertion of the unknown path stands for a past
incident, and a check that has been taught to accept the failure detects nothing next time.

## 5. Verify

Re-run the two scripts from step 1, then trigger the workflow by hand
(`uptime check` → _Run workflow_). The workflow closes the incident issue itself on the
first run where both probes pass, with a `Recovered` comment linking the run. Do not
close it by hand while the check is still red: the workflow only ever looks at **open**
issues, so the next red run would file a second one and the history would split.

`make smoke-prod SITE_URL=…` runs the same checks by hand. They read the names of the security headers,
not their values; [the security-headers guide](../security-headers.md#verifying-by-hand) has the
commands for the values.

## 6. Record and follow up

Before the issue closes, add a final comment with: when it started and ended (the first
red run and the recovery run), what the cause was, what action restored service, and
what would have detected it sooner. Then:

- If the cause was a **new failure shape** the scripts did not distinguish, add it: the
  incident list at the top of `scripts/ci/smoke-response-shape.sh` and the cases in
  `tests/bats/smoke_response_shape.bats` and `tests/bats/uptime_check.bats` are where past
  incidents are kept from recurring unseen.
- If the cause was in the **infrastructure**, file the follow-up in that repository and
  link it from the incident issue.
- If the cause was a **deploy this repository made**, the reverted commit is the fix; open
  the pull request that re-lands it correctly and reference the incident issue.

## Escalation

There is no on-call rota. The maintainers named in
[`.github/CODEOWNERS`](../../.github/CODEOWNERS) own the workflows and the serving rules; the
maintainers of `bootstrap-infrastructure` hold the access to the clusters and to Cloudflare.
Security-relevant findings follow [`SECURITY.md`](../../SECURITY.md) rather than the public incident
issue.
