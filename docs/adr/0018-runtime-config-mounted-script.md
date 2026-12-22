# ADR 0018: The runtime config reaches the pages as a mounted script

- **Status:** Proposed (org issue `bootstrap-infrastructure#584`, S19.5)
- **Date:** 2026-12-22
- **Amends:** [ADR 0017](0017-runtime-config-seam.md), for Kubernetes only

## Context

ADR 0017 keeps the settings in one JSON block in every HTML document, and a Node script rewrites
that block when the container starts. The Kubernetes image has no Node and no shell, and its root is
read-only. The init container of the platform's library chart runs the main image, so it cannot
render anything.

## Decision

`pages/_document.tsx` loads `/layout/runtime-config.js` right after the block, as a deferred script
that runs before the site's own ones. The image holds no such file. In a cluster the chart
mounts the environment's file there, and that file writes the settings into the block. A template
generates the file from structured values with a fixed schema; nobody writes the script by hand.

The block, its reader and its schema stay as they are. Docker Compose and the tests keep rendering
the block with the Node script.

## Alternatives

- **A second image with Node as init container** (issue #580). It needs an init image in the library
  chart, a second published and signed image, and a writable copy of the site in every pod. It also
  has to keep compressed copies of the HTML in step.
- **A renderer without Node in the serving image.** The library chart could run it as it is, but the
  schema and the escaping would exist twice, and the writable copy stays.
- **One rendered site per environment in the image.** One digest, but every change of a setting
  needs a new image.
- **Settings in a response header or cookie of the route.** No mount is needed, but the site would
  depend on the gateway for its settings.

## Consequences

- Test and prod run the same bytes and differ in one mounted file.
- Every page load asks for one more small file, which the browser revalidates each time.
- When that request fails, the neutral block stays and sign-up fails, as with any failed script.
- The site's schema no longer runs at pod start. The chart has its own, stricter one, and a unit test
  runs the site's schema on the values.
- The library chart mounts a key of its ConfigMap as a file from version 0.5.0 (`configFiles`).
- Without the mount the script is a 404, which the readiness probe detects.
- The `--config-file` mode of issue #580 has no user in the cluster.
