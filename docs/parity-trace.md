# What became of the old AWS site

The old site on AWS had 61 capabilities. The plan numbers them `WEB-P-1` to `WEB-P-61` and asks that
the new site does each of them at least as well, or that the owner accepts the loss (task T19.13.4,
WEB-NFR-18; [the plan][prd]). This page goes through all of them. **State of 2026-12-26.**

The AWS accounts were emptied on 2026-12-11. What the old site did is known only from its Terraform
files and scripts, so nobody can compare the two by a test.

[record]: https://github.com/VilnaCRM-Org/bootstrap-infrastructure/blob/main/docs/website-prod-record.md#drills
[prd]: ../specs/546-k8s-static-web-server/planning-artifacts/prd-546-k8s-static-web-server-2026-12-06.md

- **Done**: the new site does it at least as well, and the proof follows.
- **Partly**: a part is missing. The text names what works, what is missing and who closes it.
- **Open**: nothing takes its place yet.
- **Exception**: the new site does less on purpose. It counts only when the owner signs it.

The plan has three classes: closed, open work and exception. _Partly_ and _Open_ are both open work
and never count as closed. Such a row names a story, which is the task, and it closes with that
story. A row without a story has an _Owner task_ and a _Gate_, the proof that closes it.

Stories that start with `S19` belong to this repository, all others to
[bootstrap-infrastructure](https://github.com/VilnaCRM-Org/bootstrap-infrastructure).

## Build and release

- **1: Checks on every pull request.** _Done._ `config/main-ruleset.json`, [ci.md](ci.md).
- **2: Lint, unit and mutation tests before a release.** _Partly._ Lint, unit and integration
  tests stop a publish. Mutation runs only on a developer's machine
  ([why](serving.md#the-quality-gate-of-a-publish)). _Owner task:_ decide whether it must pass too.
  _Gate:_ the decision is in [serving.md](serving.md).
- **3, 4, 5: Browser, Lighthouse, memory and load tests of the site.** _Partly._ They run on the
  built image, and by hand on the deployed site ([how](serving.md#the-suites-on-a-deployed-site)).
  No release waits for them: S37.3.
- **6: A pipeline of its own for tests.** _Done._ Not needed: the checks are GitHub workflows.
- **7, 8, 10, 12: One release at a time, a fixed commit, a safe switch.** _Done._ One signed image
  goes to test and to prod by its digest, with a canary ([release](runbooks/release.md)).
- **9, 57: Access of the pipeline to the cloud.** _Done._ The path is gone, and no workflow here
  holds a cloud credential ([ADR 0020](adr/0020-static-server-behind-the-cluster-gateway.md)).
- **11: A trial version behind a header.** _Partly._ The canary gets a share of the visitors and
  stops on bad numbers. A trial without visitors is missing: S37.6.
- **13: Check of `/`, `/en` and `/en/` after a release.** _Partly._ `make check-deployed-content`
  checks every page, but by hand. The automatic start is missing: S37.3.
- **14, 32: Valid certificates.** _Done._ Cloudflare renews them. The [uptime
  page](https://uptime.vilnacrm.com) checks once an hour that 14 days are left.
- **15: A short test after each release.** _Partly._ The platform checks which commit prod serves,
  and `uptime-check.yml` follows on its schedule. `make smoke-prod` is by hand. A check in the
  canary itself is missing: S36.4.
- **16: Clearing the cache.** _Done._ Not needed: no cache keeps a page, and each script has a
  name of its own ([cache](cdn-cache-strategy.md)).
- **17: Quiet alarms during a release.** _Done._ Not needed: the canary compares the two versions,
  and no alarm has to be switched off.
- **18: Rollback in an emergency.** _Partly._ [Service rollback](runbooks/release.md#roll-back).
  The plan asks for 10 minutes, the platform expects 11 to 22 after a canary, and nobody has
  measured it. _Owner task:_ start the rollback drill ([drills](runbooks/release.md#drills)).
  _Gate:_ the measured time is in the [record][record].
- **19: Scripts of an open page survive a release.** _Done._ An image holds the files of two
  earlier builds; `make check-deployed-previous-assets` checks it
  ([how](serving.md#the-predecessor-of-a-published-image)). See below for rollback.
- **20: A trial site for a pull request.** _Open._ A design and a build that is switched off:
  [previews.md](previews.md), S36.20.

## What a visitor gets

- **21, 23, 24: Files near the visitor, speed, DDoS.** _Partly._ Cloudflare stands in front and
  keeps the scripts, but no pages. No target for the response time is measured: S36.12.
- **22: Cache rules.** _Done._ [Cache classes](cdn-cache-strategy.md), checked by `make
lint-headers-live` and the uptime check.
- **25, 42: Firewall rules.** _Partly._ The free managed rules of Cloudflare. Our own firewall is
  missing: S36.7.
- **26: Limit of requests for one address.** _Open._ S36.8.
- **27: Blocked countries.** _Open._ S36.8.
- **28, 39: Logs of requests and blocks, kept for a year.** _Open._ S36.10, S36.13 and S36.15.
- **29: Compression.** _Done._ [serving.md](serving.md).
- **30, 31: Redirect to HTTPS, TLS 1.2 or newer.** _Done._ Settings of the Cloudflare zone (S36.9,
  closed). `http://vilnacrm.com/` answered 301 in the [snapshot](header-snapshot-2026-12.md).
- **33, 35, 36, 38: HSTS, headers on errors, the 404, the routes.** _Done._
  [security-headers.md](security-headers.md), [edge-routing.md](edge-routing.md), and `make
lint-headers-live`.
- **34: Full CSP, COOP, COEP and CORP.** _Partly._ The live policy only forbids framing. A
  stricter CSP is sent on test as report only
  ([how](security-headers.md#the-stricter-policy-on-test)). The other three are not sent, by
  [decision](security-headers.md#the-headers-of-the-old-aws-site). _Owner task:_ decide about the
  inline script of Cloudflare. _Gate:_ prod enforces the stricter policy.
- **37: `www`.** _Done._ Both hosts answer the same, without a redirect
  (`deploy/chart/values-prod.yaml`).
- **47: IPv6.** _Done._ AAAA records of every host in the
  [snapshot](header-snapshot-2026-12.md#dns).

## Watching

- **40: Alarms for errors and slow answers.** _Partly._ The platform has rules for errors, but
  [nobody gets a message](runbooks/monitoring.md#the-alarms-of-the-old-aws-site). Only the canary
  looks at slow answers: S36.11.
- **41: Alarms for floods and odd traffic.** _Open._ S36.11.
- **43: Alarm when somebody changes files.** _Partly._ The files are inside a signed image, and
  the cluster runs only signed ones. No message tells about a refused image: S36.11.
- **44, 45: A probe from outside.** _Done._ The [uptime page](https://uptime.vilnacrm.com) asks
  once a minute, `uptime-check.yml` checks more and files an issue.
- **50, 51, 52: Messages in Slack.** _Open._ An alert is a GitHub issue. S36.17.
- **53: Dashboards.** _Open._ S36.18 and S36.19.
- **54: Errors in the browser.** _Partly._ The site can report to Sentry, but no environment has
  an address for it. The old settings were empty too. _Owner task:_ choose a Sentry project or decide
  against one. _Gate:_ prod has the address, or the decision is in
  [runtime-config.md](runtime-config.md).
- **56: Cost.** _Open._ S36.40.
- **61: Availability target.** _Done._ [99.5 % a month](availability.md#availability-target), with
  a number from the uptime page.

## Recovery and upkeep

- **46: Switch to a second place by DNS.** _Exception._ There is one prod cluster
  ([redundancy](availability.md#redundancy)). _Check:_ the monthly number of the uptime page meets
  the [target](availability.md#availability-target). Not signed yet.
- **48: A second copy of the site that answers.** _Exception._ Every image stays in the registry,
  but nothing answers while the cluster is down. _Check:_ `make test-image` serves the site from an
  image alone, without the cluster. Not signed yet.
- **49: Old versions of the files.** _Done._ Every release is an image, and no rule deletes one
  ([availability.md](availability.md#recovery-targets)).
- **55, 59, 60: Checks and drawings of the infrastructure, clean-up.** _Done._ The platform checks
  its own code. The old accounts are empty, and the AWS path left this repository (S19.9).
- **58: Runbooks.** _Partly._ [Releases and rollbacks](runbooks/release.md) and the other
  [runbooks](runbooks/README.md). No drill has followed them. _Owner task:_ start the drills
  ([drills](runbooks/release.md#drills)). _Gate:_ the [record][record] holds the result of each one.

## What is left for this repository

Everything else that is partly done or open waits for a story of the platform.

- **Drills (18, 58).** The owner has to start them. `make drill-open-page` and `make drill-check-page`
  record what a visitor with an open page gets ([drills](runbooks/release.md#drills)).
- **Scripts after a rollback (19).** An older image does not hold the files of a newer one. The plan
  accepts this as risk R-16.
- **Mutation tests before a publish (2)** and **previews (20)** wait for a decision of the owner.
- **The two exceptions (46, 48)** wait for the signature of the owner. S36.44 collects it.

`src/test/unit/deploy/parity-trace.test.ts` fails when a number is missing, named twice, or has no
state and no proof.
