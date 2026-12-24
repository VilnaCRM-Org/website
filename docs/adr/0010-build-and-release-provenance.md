# ADR 0010: Build traceability via `out/version.json` and a provenance attestation

- **Status:** Accepted
- **Date:** 2026-09-22
- **Deciders:** website maintainers
- **Related:** issue #325, issue #329, issue #331, ADR 0007, ADR 0009,
  `Dockerfile`, `Makefile` (`build-out`), `.github/workflows/release-provenance.yml`,
  `scripts/cloudfront_routing.js`

**Partially retired (2026-12-11):** `deploy.yml` and the CodePipeline it triggered,
discussed throughout this record as the half of #325 this ADR explicitly deferred, were
retired when the AWS accounts they deployed through were emptied — so the
"CodePipeline-execution half" below stays open permanently rather than pending. The
`out/version.json` and `release-provenance.yml` attestation this ADR actually ships are
unaffected and remain as decided. The routing script named below is gone too: since
[ADR 0020](0020-static-server-behind-the-cluster-gateway.md) `/version.json` is served because
`config/serving-policy.json` lists it, and the published image has its own signed provenance.

## Context

Issue #325 bundles ten acceptance criteria for release/deploy traceability. ADR 0009
already shipped the Sentry half (`release`/`environment` tags sourced from
`src/config/app-version.ts`) and explicitly scoped `out/version.json`, a provenance
workflow, and CodePipeline polling out as "the other half of #325". This record covers
the remainder that is safe to ship from inside this repository:

- The static export shipped no way to tell which commit produced a deployed bundle. A
  visitor's browser, an incident responder, or a future audit had no artifact to check
  the live site against `main`.
- `.dockerignore` excludes `.git` from the Docker build context (keeps the image lean,
  avoids leaking history), so the `build` stage of `Dockerfile` cannot compute its own
  commit SHA — only the host invoking `docker build` has `.git`.
- `tests/bats/makefile_targets.bats` stubs `docker` as a complete no-op (it never
  populates `./out`), while `git`, `jq` and `date` are real binaries in that sandbox.
  Any manifest-writing step that only runs _inside_ the Docker build would be
  unobservable to that test suite and untestable without a real Docker daemon.
- The real production build did not happen in this repository at all: CodePipeline
  built and published the static export from AWS, as `docs/deployment-runbook.md`
  described at the time ("CodePipeline then builds the static export and publishes it to
  the CDN"). `website-infrastructure`, a separate repository, owned that pipeline
  definition.
- `scripts/ci/verify-edge-allowlist.mjs` proves `scripts/cloudfront_routing.js`'s
  allow-list is a superset of the real export on every PR (`build-artifact.yml`); adding
  a new root-level file to the export without adding it to `ALLOWED_FILES` fails that
  gate, since `json` is deliberately absent from `ALLOWED_EXTENSIONS`.
- Confirming the exact CodePipeline source-action name and whether the deploy role's IAM
  policy grants `codepipeline:GetPipelineExecution` (as opposed to only the documented
  `GetPipelineState`) both required access to the `website-infrastructure` repository or
  the AWS console, neither of which was reachable from here. A wrong guess would have
  silently broken the next production deploy — moot since `deploy.yml` and the
  CodePipeline it triggered were retired on 2026-12-11 (see the callout above).

## Decision

We add a build manifest to the static export and a same-commit provenance attestation in
GitHub Actions, and leave the CodePipeline-polling half of #325 open — a gap that, per the
callout above, was never closed before `deploy.yml` and its CodePipeline were retired, and
so now stays open permanently.

- **`out/version.json`.** The `build-out` Makefile target passes
  `--build-arg COMMIT_SHA=$(git rev-parse HEAD 2>/dev/null || echo unknown)` to
  `docker build` (the `Dockerfile` `build` stage declares `ARG COMMIT_SHA=unknown`, so a
  bare `docker build` with no build-arg still succeeds), then, on the host, after
  `docker cp` and `mkdir -p ./out`, writes
  `{"version": <package.json version>, "commit": <the same commit>, "builtAt": <UTC
ISO-8601 timestamp>}` with `jq -cn`. The manifest is generated on the host rather than
  baked into the image during the Docker build, specifically so
  `tests/bats/makefile_targets.bats` can assert its real content — including the
  git-absent `"unknown"` fallback — without a Docker daemon. The Docker `ARG`/`ENV`
  therefore threads the commit into the image build (available for image introspection,
  and the single place `.dockerignore`'s exclusion of `.git` is worked around) without
  being the sole place the value is recorded. `builtAt` is deliberately wall-clock, not
  derived from the commit: this repository has a live incident class where production
  keeps serving a stale build, and the timestamp is the diagnostic that catches it. The
  trade-off is that it also makes two builds of the same commit differ, so the manifest —
  and the archive built from it — are not byte-reproducible; see the attestation's scope
  below.
- **`/version.json` is servable.** It is added to `scripts/cloudfront_routing.js`'s
  `ALLOWED_FILES` as an exact match (the same pattern `/swagger-schema.json` already
  uses), so the file the edge allow-list guards is the one the export now really ships,
  and `src/test/edge/cloudfront-routing.test.ts` pins it. A deployed site therefore
  answers `GET /version.json` with the commit that produced it.
- **`.github/workflows/release-provenance.yml`.** On every push to `main`: checkout,
  `make build-out`, `tar` the resulting `out/` into one
  `website-out-<sha>.tar.gz` archive (attestation is conventionally taken against one
  release artifact, not hundreds of loose static-export files), upload it, then
  `actions/attest-build-provenance` over that archive. Every `uses:` is pinned by full
  SHA with the tag it resolves to in a trailing comment; the job's `permissions:` are
  scoped to itself (workflow-level `permissions: {}`); the commit SHA reaches the `tar`
  step through `env:`, never interpolated into the `run:` body. It is not a "privileged"
  workflow under `scripts/ci/lint-prod-guardrails.mjs` assertion A — it assumes no AWS
  role, calls no local composite action, and cuts no GitHub release — so it needs no
  entry in `ci-health-alerts.yml`.
- **Scope of the attestation.** `actions/attest-build-provenance` proves GitHub Actions
  built this specific `out/` archive from a specific commit — provenance, not
  reproducibility. `out/version.json`'s `builtAt` is read from the wall clock at build
  time, on purpose (see above), so a second rebuild of the identical commit writes a
  different `version.json` and therefore a different archive; nothing here claims the two
  would match byte for byte. Nor did the attestation say whether the archive it covered
  was what CodePipeline published, because the artifact CodePipeline built and served was
  built separately, in AWS, from the same commit. `gh attestation verify
website-out-<sha>.tar.gz --owner VilnaCRM-Org --repo website` answers "did GitHub Actions
  build this archive from this commit", not "is this what vilnacrm.com is serving right
  now" — the second question would have needed the CodePipeline-execution half this
  record deferred, which per the "What would reverse it" section below never closed
  before that pipeline was retired, plus the existing post-deploy smoke test
  (`make smoke-prod`, issue #331) that already checks the live site's negative-path
  response shape.
- **CodePipeline polling stayed out of scope here.** #325 and #329 both asked
  `deploy.yml` to wait for the CodePipeline execution result and fail the job if the
  pipeline itself failed (it only ever checked that the trigger call succeeded). Writing
  that against a wrong `--source-revisions actionName=...` value, or against an IAM
  action the deploy role did not actually hold, would have failed closed only after the
  first live production push past this change — invisibly to every gate in this
  repository. Confirming the pipeline's real source-action name and its role's granted
  `codepipeline:*` actions was `website-infrastructure` / AWS-console work this record
  deferred rather than guessed at — and now stays deferred permanently: `deploy.yml` and
  the CodePipeline it triggered were retired on 2026-12-11 before that confirmation was
  ever obtained, so the gap this bullet describes can no longer be closed, only noted.

## Consequences

### What this buys

A deployed page can now be tied back to the exact commit and package version that built
it by requesting `/version.json`, without needing AWS or GitHub access. Every push to
`main` leaves a verifiable, SHA-pinned, non-repudiable record — "GitHub Actions built
commit `<sha>` into this archive" — that an auditor or incident responder can check
independently of the deploy pipeline succeeding or failing.

### What this costs

Two build-metadata mechanisms now exist side by side for different purposes:
`src/config/app-version.ts` (ADR 0009, bundled into the client JS for Sentry tagging,
package-version only) and `out/version.json` (a static file at the export root, carrying
the commit, the version and the build time, read by nothing at runtime). A future reader
has to know they answer different questions rather than assume one supersedes the other.
`release-provenance.yml` adds a second full `make build-out` per push to `main` (neither
`deploy.yml` nor CodePipeline builds this archive; CodePipeline built its own, independent
artifact, before both it and `deploy.yml` were retired on 2026-12-11), which is 15-20
minutes of CI time and one more Docker build to keep green. The attestation was always
scoped, not comprehensive: it said nothing about whether the artifact CodePipeline
actually published matched the one GitHub Actions attested, because those were two
independent builds of the same commit, not one build attested twice. Deploy-time
traceability — "did the currently-live site come from a pipeline run that succeeded" —
was never implemented; `deploy.yml`'s `Trigger CodePipeline` step only ever checked that
the trigger call itself succeeded, not the pipeline's outcome, and no later change closed
that gap before the workflow was retired.

### What would reverse it

The path this section used to describe — confirmation from `website-infrastructure` of
the pipeline's real source-action name and the deploy role's granted `codepipeline:*`
actions, unblocking the polling step this record deferred — is no longer reachable:
`deploy.yml` and the CodePipeline it triggered were retired on 2026-12-11 (see the
callout at the top of this record), with that confirmation never obtained. There is no
longer a CodePipeline execution to poll, so that gap cannot be closed, only left as
permanently open history.

What remains live — `out/version.json` and the `release-provenance.yml` attestation —
has no outstanding reversal condition of its own: both continue to describe this
repository's own build, independent of how (or whether) a deployed site is ever served
from it.
