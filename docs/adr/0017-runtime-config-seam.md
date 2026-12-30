# ADR 0017: Runtime-config seam for the GraphQL endpoint, Sentry and analytics

- **Status:** Accepted. Operational for a plain Docker/Compose deployment as of issue
  #571 item 1: the `production` Dockerfile stage's own `CMD` runs the init step
  unconditionally. Issue #571 pass 17 (2026-12-20) additionally defaults an unset or
  empty `RUNTIME_GRAPHQL_API_URL` to the real production endpoint rather than leaving the
  init step unrun, closing the gap left by the retirement of the external AWS CodePipeline
  that used to bake the production address of that time (`/graphql`) into the static export —
  see "What this
  costs" below. The Kubernetes init-container + `emptyDir` wiring (S19.3/S7.8) this ADR
  was originally written for remains deferred.
- **Date:** 2026-12-17 (pass 17 addendum: 2026-12-20)
- **Deciders:** repository maintainer (issue #550, S19.1)
- **Related:** issue #550; org issue `VilnaCRM-Org/bootstrap-infrastructure#580`; epic #546

## Context

The static export baked the GraphQL endpoint, the Sentry DSN and trace sample rate, the
Google Analytics id, and Sentry's trace-propagation origins into the bundle at `next
build` time, through `NEXT_PUBLIC_*` variables `src/config/env.ts` validated and Next
inlined. Every environment that needed a different value therefore needed its own build —
one image per environment, not one image promoted across them, which is the opposite of
what S19 (`#546`, the k8s static-web-server epic) needs: a single built digest that a
Kubernetes init step configures per environment at container start.

## Decision

These five values move to a runtime-config seam that is resolved once per page load, not
once per build:

- `pages/_document.tsx` embeds one inline `<script type="application/json"
id="runtime-config">` data block carrying neutral, non-production placeholder values
  (`src/config/runtime/defaults.ts`) in a production export; the export itself carries no
  init step, so what a deployed container actually serves depends on whether one runs
  against it at container start — the `production` Dockerfile image's own `CMD` now
  always does (issue #571 item 1, unconditionally since pass 17, below), while the
  retired S3-and-CloudFront deploy path described in `docs/availability.md` ran no
  container at all and so never invoked it, and the Kubernetes init-container shape
  (S19.3/S7.8)
  remains a separate, deferred wiring. It renders that block
  through `next/script` (`strategy="beforeInteractive"`, the serialized string passed as
  `children`) rather than a raw `<script>` with `dangerouslySetInnerHTML`: Next's own
  `pages/_document` renderer still assigns the string to the element's `__html` directly
  (never through React's text-node escaping, so none of `serializeRuntimeConfig`'s
  escaping — `<`, `>`, `&`, U+2028, U+2029 — gets undone by an added `&quot;`), but the
  escape hatch lives inside `next/script`
  now, not in this repository's JSX, which is what satisfies the `react/no-danger` lint
  gate. The rendered element also carries a `data-nscript="beforeInteractive"` attribute
  Next adds itself; every reader/matcher of this block (`source.ts`'s
  `document.getElementById`, `render-runtime-config.mjs`'s regex) is attribute-order- and
  extra-attribute-tolerant by construction, so that attribute changes nothing downstream.
  In `next dev`
  (`NODE_ENV==='development'`) there never will be an init step, so `Document` instead
  resolves the block itself from `RUNTIME_*` via `resolveDocumentRuntimeConfig`
  (`src/config/runtime/document-runtime-config.ts`), sharing the same env-to-candidate
  mapping (`src/config/runtime/from-env.ts`) and the same schema validation the init step
  uses, falling back to the neutral placeholder on a missing or invalid value.
- `scripts/render-runtime-config.mjs`, run when the container starts, refuses an unsafe
  target directory, copies the built export into an `emptyDir`, and rewrites that one
  block in every document with the real values, read from `RUNTIME_*` environment
  variables and validated against `src/config/runtime/schema.ts` before anything is
  written. When `RUNTIME_ENVIRONMENT=production`, it additionally refuses a loopback
  `graphqlApiUrl`/`tracePropagationTargets` entry, naming the offending key.
- `src/config/runtime/source.ts` is the dependency-free reader the browser bundle calls
  (`pages/_app.tsx`, `src/features/landing/api/graphql/apollo.ts`): it reads the data
  block back out of the DOM, with no schema-validation library on that path.
- `make lint-runtime-config` scans a built `out/` for the legacy `api.vilnacrm.com` origin
  unconditionally, and for every distinct candidate value of each of the six migrated
  `NEXT_PUBLIC_*` names — `process.env` plus `.env`, `.env.local`, `.env.production` and
  `.env.production.local` under the build's cwd, each scanned independently with no
  precedence merge (issue #571 pass 13, replacing an earlier version that tried and failed
  to emulate `@next/env`'s precedence and `dotenv-expand`'s expansion) — skipping any of
  the six that resolves to no candidates at all, which is the normal case now that nothing
  sets them. It therefore detects a value actually left in the bundle, not a reintroduced
  `process.env.NEXT_PUBLIC_*` read by itself: a build that never sets one of those six
  variables gives the scan nothing to search for, even if application code were to read it
  again. A candidate containing a `$` at all — bare or backslash-escaped as `\$`, since
  `@next/env`'s `dotenv-expand` turns `\$` into a literal `$` Next would inline just the
  same (issue #571 pass 14) — fails the gate closed instead of being scanned as a literal,
  and a candidate is otherwise only checked when it is shaped like a URL/host or is at least
  8 characters long, so a short scalar such as `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE=0.1`
  is not detectable by the length/shape filter at all (`docs/runtime-config.md`, T19.1.6).

`src/config/env.ts` keeps only the values that have no per-environment reason to differ:
locale and the contact/policy links.

## Consequences

### What this buys

- One built image serves every environment; only the environment the container starts
  with changes what it serves.
- A value is checked twice, independently, but not by the same rule: the init step
  validates it against the full Zod schema (`src/config/runtime/schema.ts` — URL shape,
  the https-or-loopback transport rule, the `analyticsId` character set, the sample-rate
  range) before it writes anything, while the paint-path reader (`source.ts`) only checks
  the shape by hand — field presence and `typeof` — with no Zod on that path, falling back
  to neutral defaults on a shape it cannot trust rather than crashing. That second check is
  deliberately weaker, not a second copy of the first: pulling Zod onto the paint path would
  add it to the client bundle for a check the init step, which runs before anything ships,
  has already made redundant in the common case.
- The `</script>`-safe serialization (`src/config/runtime/serialize.ts`) is the single
  escaping routine both the build and the init step call, so there is exactly one place
  that can get this wrong, not two that can drift apart.

### What this costs

- The Apollo client and Sentry initialization now depend on `document` existing, which it
  does not during the Node prerender pass at build time; both fall back to the neutral
  config at that point. Pages ARE prerendered — this is an ordinary Next.js static export,
  not a server skipped entirely — but it stays safe because the current GraphQL consumers
  (the sign-up form calls `apollo.ts` from a user-driven submit handler, never from render;
  the header/landing sections that surround it are separately `ssr: false` dynamic imports)
  make no network request during that prerender pass regardless of the config's value. A
  consumer added later that calls the GraphQL endpoint during prerender itself would need
  to re-examine this.
- Two more scripts outside `make lint`'s documented aggregate (`lint-runtime-config`,
  `render-runtime-config`); folding the lint gate into that aggregate is left to a
  follow-up change that also updates `CLAUDE.md`'s documented composition in the same
  commit.
- The init step is operational inside the `production` Dockerfile stage's own `CMD`
  (issue #571 item 1): the stage now copies `scripts/render-runtime-config.mjs`,
  `src/config/runtime/` and the `zod` package it imports from the `base` stage's
  `node_modules`, and `CMD` runs the script against `/tmp/site` (never `out/`, which stays
  the immutable source), always. This realizes the "one image serves every environment"
  benefit for a plain Docker/Compose deployment. What remains unrealized: nothing in this
  repository's CI or deploy tooling actually sets `RUNTIME_*` on a deployed container —
  `.github/workflows/deploy.yml` and the CodePipeline it used to trigger, which this ADR
  originally named here, were retired on 2026-12-11, and no replacement exists yet — and
  the Kubernetes init-container + `emptyDir` shape S19.3/S7.8 was scoped for (a dedicated
  init container sharing an orchestrator-provided volume with a separate main container)
  is a different shape from "one container renders its own `/tmp/site` and serves it," so
  that wiring is still S19.3/S7.8's job, not this change's.
  - **Pass 17 addendum (issue #571).** The original item-1 `CMD` rendered conditionally
    — only when `RUNTIME_GRAPHQL_API_URL` was already non-empty — and fell back to
    serving `out/` unrendered, with a stderr warning, when it was not. That fallback
    turned out to be the live outage, not a safe default: the retirement above left this
    image as the one checked-in path that can still serve the site, and the retired
    CodePipeline used to guarantee a working endpoint by construction (it baked
    `NEXT_PUBLIC_GRAPHQL_API_URL=https://api.vilnacrm.com/graphql` into the static export
    directly from `.env.production` at build time), so "fall back to the neutral
    placeholder" silently broke sign-up on every deploy that forgot to set the variable.
    The `CMD` now defaults an unset or empty `RUNTIME_GRAPHQL_API_URL` to the production
    address via a shell parameter expansion before rendering, always renders, and keeps the
    stderr warning naming the default. (Since issue #546 the value is
    `https://api.vilnacrm.com/api/graphql`, the path at which the public API gateway
    accepts GraphQL.) `.env.production` carries the identical value as a
    checked-in `RUNTIME_GRAPHQL_API_URL` default for the same reason, for the
    static-export side of this story (`docs/runtime-config.md`'s "Pass 17" section). A
    test or staging deploy of this image now has to set `RUNTIME_GRAPHQL_API_URL` itself,
    or it gets production traffic by default rather than a harmless placeholder;
    `docker-compose.test.yml`'s `prod` service does, and does not rely on the bare
    `${RUNTIME_GRAPHQL_API_URL}` Make variable to do it, because this repository's own
    Makefile unconditionally loads `.env.production` and would otherwise resolve that
    variable to the production value for every local/CI invocation too — see that file's
    comment on the service.
    Measured in this sandbox against a real `bun x next build` export (#571 item 10, detail
    in `docs/runtime-config.md`'s T19.1.5 section): the export is small (6,715,083 bytes
    across 160 files) and `fs.cpSync` copies it in ~6 ms on a local filesystem, so copy time
    is very unlikely to be the pacing factor for container startup; the export ships no
    `.br`/`.gz` precompressed sibling for any file, so a future precompression step must
    keep those siblings in sync with this script's HTML rewrite itself; and whichever path
    S19.3/S7.8 picks, the orchestrator's startup/readiness probe must not mark the pod Ready
    until this step exits `0`: config validation, the production-loopback guard and the
    target-dir safety check all run before any copy or write and leave the target untouched
    on failure (so does a missing source directory, and — since #580 — any failure while
    staging or rendering, because the render happens in a staging directory inside the target
    and is swapped in only once complete), but an I/O error in the final swap exits non-zero
    and can leave the target incomplete — that is safe only because the init container's
    non-zero exit keeps the pod from becoming Ready, so the incomplete mount is never served.
- `src/config/env.ts`'s https-or-loopback transport check (#378) now has two copies in
  spirit — one on the remaining build-time locale/contact fields (none of which need it)
  and one in `src/config/runtime/schema.ts` for `graphqlApiUrl`/`tracePropagationTargets`.
  They are not literally duplicated code (the build-time schema no longer carries the
  check at all, having no field left that needs it), but a reader has to know the rule
  moved rather than vanished.
- `pages/_document.tsx` now has a second, dev-only code path (`resolveDocumentRuntimeConfig`)
  that resolves `RUNTIME_*` itself instead of leaving the block for an init step to rewrite.
  It is a narrow exception to "the document always embeds the neutral placeholder" — gated
  on `NODE_ENV==='development'`, which a static export never has — rather than a second way
  to ship a rendered production document.

### What would reverse it

A requirement to pin a value to the image again (e.g. subresource-integrity pinning the
GraphQL origin at build time) would need a new ADR; widening the runtime schema itself
(the flags endpoint, the legacy GraphQL endpoint — S19.8b/T19.8.6) is additive and does not
need one.

## Addendum (#580): config read from a mounted file

The Kubernetes serving image is static-web-server (no Node, read-only root, non-root;
S19.7), so rendering runs in an init container that reads the runtime config from a mounted
ConfigMap file (`--config-file`, e.g. `/etc/website/runtime-config.json`) and writes the
rendered site into a shared `emptyDir` (`--source` the image's pristine export, `--dest` the
volume). The file is the complete source of the rendered runtime fields when given (it
wins over `RUNTIME_*` for them; no env value is merged in) and is validated by the same
schema, failing closed. The one exception is `RUNTIME_ENVIRONMENT`, which is not rendered:
it remains a guard-only fallback for the production-loopback check when the file has no
`environment`. The seam itself
is unchanged: same data block, same reader, one image for test and production. Contract:
`docs/runtime-config.md`, "Init-container contract (#580)". Chart wiring: bootstrap S7.8 /
website S19.5.
