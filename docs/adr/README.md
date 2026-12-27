# Architecture Decision Records

This directory is the durable record of the load-bearing decisions this repository has
made. Before ADRs existed, the reasoning behind the static export, the container-always
execution model, and the CI layout lived only in PR threads — invisible to a new
maintainer and to any agent acting on documented state (issue #341).

An ADR captures the decision **and its cost**. A record that lists only benefits is
useless: the value of the log is that the next person can tell whether the trade-off that
justified a decision still holds.

## Index

- [ADR 0001](0001-static-export-s3-cloudfront.md) — ship a static export to S3 +
  CloudFront, deployed by CodePipeline. _Superseded by ADR 0020; retired 2026-12-11._
- [ADR 0002](0002-container-always-execution.md) — run every gate in the dev container,
  with `EXEC_MODE=host` as the escape hatch. _Accepted._
- [ADR 0003](0003-parallel-per-check-pipeline.md) — one workflow per PR check, running in
  parallel. _Accepted._
- [ADR 0004](0004-complexity-gate.md) — gate code complexity with rust-code-analysis, and
  never lower a threshold. _Accepted._
- [ADR 0005](0005-no-comments-no-inline-styles.md) — production source carries no
  comments and no inline styles; rationale lives in docs. _Accepted._
- [ADR 0006](0006-route-scoped-locale.md) — the locale is a function of the route, and
  the English landing lives under a static `/en` prefix. _Accepted._
- [ADR 0007](0007-release-automation-and-tag-invariant.md) — the release lane keeps its
  orphan tags and enforces a version invariant before it writes. _Accepted; push
  atomicity amended by ADR 0011, remedy order by ADR 0013._
- [ADR 0008](0008-light-only-theme.md) — the site ships one light colour scheme and does
  not follow `prefers-color-scheme`. _Accepted._
- [ADR 0009](0009-consolidated-error-boundary-and-observability.md) — one error
  boundary, one ErrorLink-only Apollo reporting path, and Sentry release/environment
  tags, replacing three competing proposals. _Accepted._
- [ADR 0010](0010-build-and-release-provenance.md) — `out/version.json` ties a deployed
  bundle to its commit, and a same-commit GitHub Actions attestation records what was
  built; CodePipeline execution polling stays open permanently now that the deploy
  workflow is retired. _Accepted._
- [ADR 0011](0011-atomic-release-push.md) — the release lane pushes its commit and tag in
  one atomic push, after checking the release commit changes only the version files.
  _Accepted; remedy order amended by ADR 0013, signing by ADR 0019._
- [ADR 0012](0012-ui-toolkit-primitives.md) — nine shared primitives render from the
  pinned `@vilnacrm/ui-toolkit` release behind local import seams; defects are fixed
  upstream, never re-forked. _Accepted._
- [ADR 0013](0013-reconcile-stranded-v1-7-0-before-the-bypass.md) — `main` takes the
  stranded `v1.7.0` release commit's version and changelog before the release App's bypass
  lands, and a refused release push names the missing bypass. _Accepted._
- [ADR 0014](0014-digest-pinned-base-image-mirror.md) — when ECR Public refuses a base
  image in CI, the build fetches the same digest from `mirror.gcr.io`; the Dockerfiles
  stay on ECR. _Accepted._
- [ADR 0015](0015-swagger-highlighter-engine-shim.md) — `/swagger` keeps its syntax
  highlighting on highlight.js 11 through a lowlight 3 shim aliased in place of the
  lowlight 1 entry point `react-syntax-highlighter` imports. _Accepted._
- [ADR 0016](0016-drop-text-html-contract-samples.md) — `normalizeSpec` drops the
  `example`/`examples` of a `text/html` media type before the contract markup scan,
  which keeps no exemptions. _Accepted._
- [ADR 0017](0017-runtime-config-seam.md) — the GraphQL endpoint, Sentry and analytics
  config move from a build-time `NEXT_PUBLIC_*` bake to a runtime seam rewritten when the
  container starts, so one built image serves every environment; an unset
  `RUNTIME_GRAPHQL_API_URL` defaults to the real production endpoint rather than a
  neutral placeholder (issue #571 pass 17), closing the gap left by the retired
  CodePipeline that used to guarantee one by baking it into the export at build time.
  _Accepted (operational for the `production` Dockerfile image's own `CMD` since issue
  #571 item 1; the Kubernetes init-container + `emptyDir` wiring, S19.3/S7.8, remains
  deferred)._
- [ADR 0018](0018-runtime-config-mounted-script.md) — in Kubernetes the runtime config is a
  script mounted over one file of the image; no init container. _Proposed._
- [ADR 0019](0019-github-signs-the-release-commit.md) — the release lane creates its commit
  through the GitHub API, so GitHub signs it, and still pushes it with the tag in one atomic
  push. _Accepted._
- [ADR 0020](0020-static-server-behind-the-cluster-gateway.md) — the static export ships in our own
  image with static-web-server and runs on the platform clusters behind their gateway and
  Cloudflare. _Accepted; supersedes ADR 0001._
- [ADR 0021](0021-verify-the-ui-toolkit-signature-in-ci.md) — the `static` check verifies the
  signature, the provenance and the hash of the pinned ui-toolkit release with an action of
  ui-toolkit; releases up to v0.8.0 are unsigned and skipped. _Accepted._

The template for a new record is [`0000-template.md`](0000-template.md).

## When an ADR is required

Write one when a change would be expensive to reverse, or when a future reader would
otherwise have to reconstruct the reasoning from a diff. Concretely:

- A deployment, hosting, or delivery-model change (what serves the site, how it is
  published).
- A change to where code executes — the container/host boundary, the CI topology.
- Adding, removing, or restructuring a quality gate, or changing what a gate is allowed
  to block on.
- Adopting or dropping a framework, a data layer, or a cross-cutting library.
- Deliberately accepting a divergence a gate would otherwise flag (for example two
  runtime versions kept alive on purpose), together with the trigger that ends it.

Routine work does not need one: a component, a bug fix, a dependency bump, a test, or a
copy change.

## Statuses

- **Proposed** — written, not yet agreed. Merging a Proposed ADR is fine; it records that
  the option is on the table.
- **Accepted** — in force. The repository behaves this way today.
- **Superseded by ADR-NNNN** — replaced. The old record stays, with a forward link; never
  delete or rewrite history.
- **Deprecated** — no longer in force and not replaced by anything.

## Numbering and file names

Four digits, allocated in order, never reused: `NNNN-kebab-case-title.md`. `0000` is
reserved for the template. If two open PRs claim the same number, the second one to merge
renumbers — the number is an identifier, not a priority.

Keep each record short. It states one decision, in the tense it was made, and is not
edited afterwards except to change its status.

## Related documents

- [Deployment and rollback runbook](../deployment-runbook.md) — the operational detail
  behind ADR 0020.
- [Availability posture](../availability.md) — the topology, failure modes and recovery
  targets ADR 0020 implies.
- [Security headers](../security-headers.md) — which layer sets them under a static export, and
  the gates.
- [CDN cache strategy](../cdn-cache-strategy.md) — the cache classes of the export and who sends
  them.
- The image, font, and transfer-size sustainability policy lives in the
  [frontend performance and accessibility skill][perf-skill], which cites ADR 0001 as
  the delivery model its budgets exist inside. ADR 0001 itself does not reference the
  policy — the cross-reference runs one way, from the skill to the ADR.

[perf-skill]: ../../.claude/skills/frontend-performance-accessibility/SKILL.md
