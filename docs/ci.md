# Pull request CI: where the runner minutes go

The organisation is on GitHub's free plan and shares about 20 runners across every repository, so a
pull request is slow mostly because it **queues**: on PR 584 the median wait for a runner was 8
minutes and the longest 22, behind 43 jobs and 249 runner minutes. Faster CI therefore means fewer
jobs and fewer runner minutes first, a shorter longest job second.

## What runs where

- **Mutation testing (Stryker).** Not on pull requests, not nightly. Locally: `make ci`,
  `make ci-quality`, `make test-mutation`. The publish on `main` checks lint, unit and integration
  only ([serving.md](serving.md), "The quality gate of a publish").
- **K6 load tests (homepage, Swagger).** Not on pull requests. Nightly (03:30 UTC) and
  `workflow_dispatch` through `load-testing.yml`. Locally: `make test-load`,
  `make test-load-swagger`.
- **Memlab leak suite.** Not on pull requests, see below. Nightly (03:45 UTC) and
  `workflow_dispatch` through `memory-leak-testing.yml`. Locally: `make test-memory-leak`.
- **Bats suite.** As a whole not on pull requests. Nightly (00:40 UTC) and `workflow_dispatch` through
  `bats-testing.yml`; a nightly run does nothing when the last run was green on the same commit.
  Locally: `make test-bats`, before you push a change to the Makefile, `scripts/ci/` or a workflow.
  Its files about action pins, required checks, the scans, the code owners, the release workflows
  and the scripts that `autorelease.yml` runs also run on every pull request, as
  `make test-security-contracts` in the `mock-contract-parity` job.
- **Lighthouse.** On a pull request that is ready for review. On a draft both checks fail at once,
  on purpose: `config/main-ruleset.json` lists them as required, and once an admin applies it, a
  skipped required check would count as passed.
- **Offline link check, code metrics, architecture rules.** Steps of the `static` job. The
  architecture rules had a second job that repeated a part of `make lint`. The job runs
  `make -k lint`, so one red linter does not hide the others.
- **Signature of the ui-toolkit release.** A step of the `static` job
  ([ui-toolkit.md](ui-toolkit.md#the-signature-of-the-release)).
- **Rendered diff of the chart, rules of the platform.** `service-diff.yml` and `service-rules.yml`,
  only when a file changes that they read ([helm-chart.md](helm-chart.md#the-rendered-diff-in-a-pull-request)).
- **Suites on the deployed test site.** Started by hand only, through `deployed-site-suites.yml`
  ([serving.md](serving.md#the-suites-on-a-deployed-site)).
- **e2e and visual (Playwright).** On pull requests through `browser-suites.yml`. Locally:
  `make test-e2e`, `make test-visual`.

- **Mutation** left GitHub CI completely (about 35 runner minutes per pull request: two shards of 13
  and 16 minutes, the changed-files leg and the merge gate). The Stryker setup, the Make targets, the
  census merger, `scripts/ci/mutation-census-issue.sh` and their tests are kept; run it before you
  push a change to mutable code. Nothing on GitHub watches the mutation score any more.
- **Load tests** moved to nightly rather than to a path filter. A path filter would still run them on
  nearly every pull request, because the paths they measure (`src/`, `pages/`, `public/`, the
  Dockerfile) are the paths nearly every pull request changes; and a K6 result taken on a shared
  runner is a trend, not a per-change verdict. A failing nightly run files or refreshes the shared
  `ci-alert` issue through `ci-health-alerts.yml` (both workflow names are listed there) and the next
  green run closes it.
- **Memory leak testing** with memlab is nightly, scenarios and baseline unchanged. Pull requests
  run a short check instead, `src/test/e2e/leak/`, in the Chromium project of the e2e shards. It
  opens and closes the drawer, a tooltip and a Swagger operation 15 times, and fails when DOM nodes
  or event listeners grow with every cycle. One test leaks on purpose, so the check cannot go
  blind. A leak that memlab finds by its heap clusters alone is still found one day later.

## The browser suites

`browser-suites.yml` replaces `e2e-testing.yml` and `visual-testing.yml`. Every job name that
`config/main-ruleset.json` lists (`e2e flake gate`, `burn in changed e2e specs`, `visual-test`) is
unchanged.

Measured on the previous layout (jobs of runs 51115750726 and 51127291011): bringing the stack up
(`make start-suite-image`) took **4.5 to 17 minutes per shard** — one prod `next build` (about 2.5
minutes), the Playwright image's apt and `bun install` layers (about 2.5 minutes, in parallel), the
Apollo, Mockoon and `web` images, and a 5-attempt retry loop that fired on registry 429s (a Chrome
download inside `bun install`, ECR Public, the Ubuntu mirror) — while the tests of the same shard
took **45 to 177 seconds** (16 minutes over all eight visual shards). The shard that reached its 20
minute limit spent all of it in the bring-up. Twelve shards paid that bring-up twelve times.

What changed:

1. **Images are built once per run.** The `suite images` job runs `make build-suite-images`, writes
   every image of the stack (`prod`, `web`, `playwright`, `apollo`, `mockoon`) to one zstd archive and
   uploads it. Each shard downloads and loads it (`make load-suite-images`) and starts the stack with
   `SUITE_PREBUILT=1`, which runs `docker compose up --no-build`: a missing image fails the shard
   instead of silently becoming a second build. The registry-429 retry now wraps one build instead of
   twelve.
2. **The Playwright image is the same image.** It is built from the same `Playwright.Dockerfile`
   (same MCR digest, same apt pins, same Node and Bun), so browsers, fonts and the rendering of every
   committed baseline are identical. No baseline, assertion, threshold or test changed.
3. **Fewer shards.** With the bring-up gone, a shard costs about 2 to 3 minutes of loading plus its
   tests, so eight visual shards became four and four e2e shards became three (Playwright shards the
   `fullyParallel` suite by test, so the slices stay balanced).
4. **One job where three ran.** The e2e changed-spec diff (a 16 second job that waited for a runner
   like any other) now runs inside `suite images`, next to the scope check.
5. **Documentation-only pull requests skip the browser suites.** `scripts/ci/browser-suite-scope.sh`
   prints `browser=false` only when every changed file is `docs/**/*.md`, `specs/**`, a root
   `*.md`, `LICENSE`, `.claude/**` or one of a few `.github` metadata files. Anything else, an empty
   diff, a rename out of those paths, or a git error runs the suites. The path rules are pinned in
   `tests/bats/browser_suite_scope.bats`. The required `e2e flake gate` and `visual-test` jobs still
   run and pass on purpose in that case; they fail closed on every other non-success.
6. Every workflow already cancels a superseded run of the same pull request
   (`concurrency.cancel-in-progress`); the nightly workflows deliberately do not.

### The Ubuntu mirror stall, and the layer cache

On 2026-12-22 the `[playwright 2/7] apt-get install curl g++ make python3` step of
`Playwright.Dockerfile` downloaded from `azure.archive.ubuntu.com` at as little as 20 KB/s: 22
minutes in the homepage load job (runs 51127079933 and 51088753647 were cancelled at their 30 minute
limit with k6 only four minutes in), 34 of 40 minutes in an a11y job, and visual shards 7/8 and 8/8.
Building the image once per run makes that rare; the layer cache makes one slow download not stop a
run:

- `.github/actions/playwright-image` builds `Playwright.Dockerfile` through BuildKit with
  `cache-from: type=gha,scope=playwright-image` and tags it `website-playwright`, the name the
  `playwright` service runs (`image:` in `docker-compose.test.yml`). The base stays the pinned MCR
  digest; no third-party mirror.
- `suite images`, `a11y` and the nightly `e2e flake census` call it; `make build-suite-images` then
  builds only the other four images.
- `dev-image-cache.yml` (push to `main` on the Dockerfile, `.nvmrc`, `.npmrc`, `package.json` or
  `bun.lock`, weekly, dispatch) is the only writer, so every pull request reads a warm cache. A
  cache written by a pull request would be readable by that pull request alone.
- Quota: the repository shares 10 GB between the dev image, CodeQL, lychee and this entry. The
  Playwright layers above the base (apt, Node 24, `bun install`) are an estimated 1 to 2 GB; check
  `gh cache list` after the first warm run. Until main has warmed it a pull request builds cold, as
  before.
- The nightly load run starts only `prod apollo mockoon` (`START_PROD_SERVICES`): k6 never used the
  Playwright image, and building it was what ate the 30 minute limit. The limit is right, the run was
  wrong.
- Are `g++`, `make` and `python3` still needed? Probably not: `bun` runs no install scripts for
  packages outside its trusted list (`package.json` has none), and the native packages in the lockfile
  (`sharp`, `esbuild`, `tree-sitter`) ship prebuilt binaries; `python3` is already in the base image
  and `make` is used by the Makefile inside the container. They are kept because dropping them cannot
  be proved without building the image and diffing the `bun install` result, which this change does
  not do. With the cache they are downloaded rarely.

### Options measured and not taken

- **Official Playwright image without the apt layer.** apt was about 20 s of a 5 minute
  bring-up on a good day; the build and `bun install` dominate. A different image or font set
  would need a full re-baseline proof.
- **More Playwright workers per shard.** `workers: 1` is pinned for cross-container stability
  and the 4-vCPU runner is shared with the stack; whether it changes a single pixel can only be
  proved by CI runs, not by reasoning. Revisit with a measured run.
- **Shards balanced by recorded duration.** Needs a previous run's report as input; the spread
  today (45 to 177 s) is smaller than one image load.
- **Only the affected Playwright projects on small changes.** Almost every source change reaches
  all four browsers; a wrong skip is worse than a slow run.

### Expected effect (to be confirmed by the first run)

- Jobs per pull request: 43 before, about 31 after.
- Runner minutes: 249 before, about 105 after.
- Longest single job: 19.3 min (load) before, about 8 min (`suite images`) after.
- Longest chain with no queue: about 20 min before, about 15 min (images, then a shard) after.

A documentation-only pull request keeps `suite images` for about one minute and skips the rest of the
browser suites.

## Rollback

`SUITE_PREBUILT` defaults to `0`, so `make test-e2e` and `make test-visual` still build the checkout
under test on a developer machine. To go back to a build per shard, drop the `suite-stack` action
from a shard and call `make start-suite-image` there.
