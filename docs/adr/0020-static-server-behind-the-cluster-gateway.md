# ADR 0020: Serve the static export from our own image behind the cluster gateway

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** website maintainers
- **Related:** supersedes [ADR 0001](0001-static-export-s3-cloudfront.md); amends the delivery half
  of [ADR 0010](0010-build-and-release-provenance.md); [ADR
  0018](0018-runtime-config-mounted-script.md); issues #546, #552, #555 and #556;
  `specs/546-k8s-static-web-server/`

## Context

ADR 0001 put the export into a storage bucket behind a CDN. Two small functions at the CDN chose the
file and set the headers, and a pipeline outside GitHub built and published. The accounts behind it
were emptied on 2026-12-11 and are not coming back.

What ADR 0001 says about the site still holds: public pages, no login, the same HTML for everyone.
So it stays a static export (`output: 'export'` in `next.config.js`). Only the delivery needed a new
decision.

The old delivery also had faults that a new one should not repeat:

- The functions reached the CDN through another repository. A merged route was not live until
  somebody applied it there, and `/en` answered 404 for that reason.
- On an error they let the request through, without the rules.
- The deploy job was green when the pipeline had started, not when the site was live.

The options were another storage and CDN pair, a Node server, or a static file server in a container
on the clusters that the organisation runs for its other services.

## Decision

We ship the export inside an image with static-web-server and run it on the platform clusters behind
their gateway and Cloudflare.

- **The image** holds the allow-listed files of `out/`, the hashed files of earlier releases, the
  server and its configuration. It runs without root, without a shell and on a read-only root.
- **The rules are data.** `make generate-serving-config` writes the server configuration, the 404
  document and the local edge from `config/routes.json`, `config/serving-policy.json` and
  `config/security-headers.json`. `make lint-serving-config` and assertions B2 and D2 of
  `make lint-prod-guardrails` refuse a hand edit or a weakened input.
- **The path to production** is `publish.yml` (build, signature, provenance, smoke test), then the
  release pull request and the promotion of `bootstrap-infrastructure`, with a canary. A rollback is
  that repository's workflow **Service rollback**. This repository holds no cluster credentials.
- **The old path is gone** from the code: the two functions, their tests and the scripts that only
  the old build used.

Out of scope: the clusters, the gateway, the Cloudflare zones and the promotion. They belong to
`bootstrap-infrastructure`.

## Consequences

### What this buys

- One pull request changes a page, its route, its headers and its cache time, and one release makes
  them live together.
- The real server, behind a local edge, answers the tests of every pull request. Before, only the
  functions could be run, never what the CDN did with them.
- Fail-closed without exception: a file that is not on the list is not in the image.
- The digest that was tested is the digest that runs. A release that has a bad canary is stopped by
  its metrics.

### What this costs

- **There is an origin to run.** Pods, memory, server versions and the clusters can fail, and the
  platform must watch them. The bucket needed none of that. Prod runs two replicas on one platform;
  what the CDN held at many places is now a cache in front of it.
- **The server knows little.** It cannot give a 404 its own cache time, sends no `ETag` and decodes
  escapes before it looks for the file. The gateway and Cloudflare must fill these gaps, in another
  repository ([`serving.md`](../serving.md), [`helm-chart.md`](../helm-chart.md)).
- **The six headers are written twice**, in the policy file and in `deploy/chart/values.yaml`. A
  unit test compares them.
- **A release takes longer** than an upload: checks, build, signature, two hours in test and a
  canary.
- **Two repositories** are still needed for one release, and a fault can lie in either.
- Still true from ADR 0001: `headers()` in `next.config.js` does nothing, there is no logic per
  request, and the parts that load with `ssr: false` hold the mobile Lighthouse score down.

### What would reverse it

Pages that differ per visitor or need rendering on the server. The platform clusters going away, or
costing more to run than a hosted static site would.
