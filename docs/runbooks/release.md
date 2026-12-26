# Releases and rollbacks

How a commit reaches prod, how to stop it, and how to go back (S19.13). The release tools belong to
`bootstrap-infrastructure`; its [Service releases][releases] is the full reference and wins if the
two disagree.

[releases]: https://github.com/VilnaCRM-Org/bootstrap-infrastructure/blob/main/docs/service-release.md
[drills]: https://github.com/VilnaCRM-Org/bootstrap-infrastructure/blob/main/docs/release-drills.md
[automatic]: https://github.com/VilnaCRM-Org/bootstrap-infrastructure/blob/main/docs/automatic-releases.md

## Release

1. **Merge to `main`.** `publish.yml` checks the commit, then builds, signs, pushes and tests the
   image.
2. **Merge the release pull request.** The App `vilna-release` opens it. It changes only
   `deploy/chart/release.yaml`, and merging it deploys to `https://vilnacrmtest.com`. A person merges
   it today; the [automatic merge][automatic] is not switched on yet. The pull request can come
   hours late; a maintainer can start **Release PR** by hand in `bootstrap-infrastructure`, with
   `gh workflow run release-pr.yml -R VilnaCRM-Org/bootstrap-infrastructure -f service=website`.
3. **Wait.** `promote.yml` takes the release to prod when test has served it alone and healthy for
   two hours. Only the release that `main` names now can go, so a new release in that time starts
   the two hours again. After a merge by a person, start **Promote** by hand in
   `bootstrap-infrastructure` to save time.
4. **Watch prod.** The canary gets 25 % and then 50 % of the requests, about 20 to 25 minutes in
   all. The platform then checks from outside which commit prod serves.
5. **Check.** `make smoke-prod SITE_URL=https://vilnacrm.com`, and `/version.json` names the commit.

Every promotion is one commit on the branch `deploy/prod` with a tag `prod/<YYYYMMDD>.<number>` (the
date is UTC). The first one was `prod/20261223.1`. The very first serve has its own page,
[First serve](first-serve.md).

### What the quality gate checks

A commit that fails `make lint`, `make test-unit-all` or `make test-integration` publishes nothing
([details](../serving.md#the-quality-gate-of-a-publish)). **Mutation testing is not part of it** and
runs on no GitHub runner. Before a risky change run `make ci-quality` yourself: it adds mutation.

The browser, visual, accessibility, performance and image checks run on the pull request, not again
on `main`. No suite runs by itself against the deployed test site; the workflow
[deployed site suites](../serving.md#the-suites-on-a-deployed-site) is started by hand.

## Stop promotions

Open an issue with the label `hold-prod` in this repository. It works at once, also for a promotion
that is about to write. Anybody who may label issues can set it. **Only `@Kravalg` can lift it**, by
closing the issue. It does not stop a rollback, and it does not stop releases to test.

The platform opens such an issue itself when a deployment to prod failed or did not finish. It then
also puts the release before back.

## Roll back

**During its canary** the cluster stops a release whose metrics are bad. Nobody has to act.

**In every other case:**

1. If a newer release must not follow, open a `hold-prod` issue **first**. The release that you
   replace never comes back, but a newer one does.
2. In `bootstrap-infrastructure` start the workflow **Service rollback** on `main`, with
   `service: website`. Without a `tag` it takes the newest older release; with one, for example
   `prod/20261223.1`, exactly that one. Only the people on its list may start it.
3. Start the workflow **Promote** there too. It watches the rollback; otherwise the next scheduled run
   does.
4. Run `make check-served-assets` and `make smoke-prod`, and compare `/version.json`.
5. Revert the bad commit on `main` in a pull request. Never edit `deploy/chart/release.yaml` by hand.
6. Wait 20 minutes before the next release: the errors of the bad one still count.

The platform expects under 3 minutes during a canary, and 11 to 22 minutes after it, because the old
release then walks the canary steps again. **Nobody has measured either.** The plan asked for at most
10 minutes, so the second number would miss it.

**Test has no rollback.** Revert on `main` and release again.

### Missing scripts after a rollback

An image holds the hashed files of its own build and of the two builds before it, never those of a
newer one. After a rollback, a visitor who still has a page of the newer release open can therefore
get a 404 for a script that the page loads later. A reload repairs it. This is accepted (risk R-16).
Those 404s are not cached ([why](../helm-chart.md#missing-scripts)).

## Drills

**None has run.** The owner has to start or approve them ([release drills][drills]):

- [ ] a bad version in test, stopped by the cluster;
- [ ] a newer release during a canary in test;
- [ ] a rollback in prod with the time taken, and the 404s of an open page of the newer release;
- [ ] each step of this page followed from a clean state, and every missing step added.

**What a visitor with an open page gets.** Two commands of this repository write that part of the
record. They only read the site:

1. While prod serves the newer release: `make drill-open-page SITE_URL=https://vilnacrm.com`. It
   saves the files that this release names in `drill-open-page.txt`.
2. After the rollback, when `/version.json` names the older commit: `make drill-check-page
SITE_URL=https://vilnacrm.com`. It prints a table with the time, the commit, the files that
   still answer and those that are gone. Files that are gone are accepted (above). It fails when a
   cache may keep such a 404, or when something refuses the request.
3. Copy the table into the [website prod record][record].

The platform measures the time of the rollback itself, with `make measure-site` in
`bootstrap-infrastructure` ([release drills][drills]).

[record]: https://github.com/VilnaCRM-Org/bootstrap-infrastructure/blob/main/docs/website-prod-record.md#drills

## Not possible yet

These parts of the plan need tools that the platform does not have. There is no procedure for them:
automatic suites on the deployed site and what to do when one is red, a shadow canary, experiments,
a [preview per pull request](../previews.md), and our own web firewall with its false positives.
