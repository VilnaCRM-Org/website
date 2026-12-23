# Pinned to the platform of the builder, and with it `build` and `served-root`: what they hand to the
# published image is the static export, which has no CPU. A build for more platforms runs them once
# and never installs under an emulator, where `tree-sitter` does not compile (docs/serving.md).
FROM --platform=$BUILDPLATFORM public.ecr.aws/docker/library/node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS base

# bash lives here, not in a devcontainer lifecycle command, so it carries the same
# version pin as everything else: `devcontainer exec` hardcodes `bash -c`, but this
# Alpine base ships only busybox ash, and hadolint's DL3018 can't see an unpinned
# apk inside devcontainer.json.
RUN apk add --no-cache \
    bash=5.3.3-r1 \
    curl=8.23.0-r0 \
    g++=15.2.0-r2 \
    make=4.4.1-r3 \
    python3=3.12.16-r0 && \
    npm install -g bun@1.3.5 serve@14.2.0


WORKDIR /app

COPY package.json bun.lock checkNodeVersion.js scripts/*.mjs ./

RUN bun install --frozen-lockfile


FROM base AS build

COPY . .

# .dockerignore excludes .git, so this stage can't compute its own commit — `make
# build-out` passes it as a build-arg (default "unknown" so a bare `docker build`
# never fails for lack of one). Unused by the build itself; `out/version.json` is
# written on the host from the same value (docs/adr/0010-build-and-release-provenance.md).
ARG COMMIT_SHA=unknown
ENV COMMIT_SHA=$COMMIT_SHA

# Reads the committed contract under contracts/ — no network. Refresh it with
# `make update-contracts`; `make lint-contracts` fails if it drifts from the pin.
RUN node scripts/patchSwaggerServer.mjs && \
    npx next build --webpack && \
    npx next-export-optimize-images


# Static export needs neither the build toolchain nor the full node_modules, only
# `serve`, `out/` and the render-runtime-config.mjs init step below — a clean base
# instead of inheriting `base` keeps the image within the docker-perf budget. `curl`
# stays for the compose prod healthcheck.
FROM public.ecr.aws/docker/library/node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS production

RUN apk add --no-cache curl=8.23.0-r0 && \
    npm install -g serve@14.2.0

WORKDIR /app

# out/ is the immutable source scripts/render-runtime-config.mjs copies FROM at
# container start (docs/runtime-config.md, T19.1.5); the render step never writes
# into it, which is what keeps the `docker cp website-prod:/app/out` extraction
# reading the unrendered build output.
COPY --from=build /app/out ./out

# Only what the render step needs to run: its single third-party import (zod) and
# the local src/config/runtime/*.ts modules it imports directly by relative path
# (scripts/render-runtime-config.mjs has no other third-party or local import).
COPY package.json ./package.json
COPY scripts/render-runtime-config.mjs ./scripts/render-runtime-config.mjs
COPY src/config/runtime/ ./src/config/runtime/
COPY --from=base /app/node_modules/zod ./node_modules/zod

EXPOSE 3001

# Defaults the render script's production loopback guard (assertNoProductionLoopback,
# scripts/render-runtime-config.mjs) ON for every container started from this image,
# without any operator action. A test or staging deploy that needs a loopback
# RUNTIME_GRAPHQL_API_URL (the Apollo mock) MUST override this to any other value —
# "test", for instance — alongside its own RUNTIME_GRAPHQL_API_URL;
# docker-compose.test.yml's "prod" service does exactly that (see that file's comment
# on the service).
ENV RUNTIME_ENVIRONMENT=production

# Always render the runtime-config data block from RUNTIME_* into /tmp/site (never
# into out/, per the comment above) and serve that — there is no "serve out/
# unrendered" fallback any more. An unset or empty RUNTIME_GRAPHQL_API_URL defaults
# to the real production endpoint, https://api.vilnacrm.com/graphql (issue #571
# pass 17): the external AWS CodePipeline that used to bake that exact value into
# the static export from .env.production's build-time NEXT_PUBLIC_GRAPHQL_API_URL
# no longer exists (the AWS accounts were emptied, docs/availability.md), so a
# Docker/Compose deploy of this image is the one live path left for a container
# that actually serves traffic — and shipping the neutral `.invalid` placeholder
# by default silently broke sign-up on every deploy that forgot to set the
# variable. A stderr warning still names the default, so an operator who forgot
# to set it notices; it is only a warning, not a failure, because the default is
# itself a working, correct production endpoint rather than a placeholder.
#
# A TEST OR STAGING DEPLOY MUST SET RUNTIME_GRAPHQL_API_URL ITSELF: this default
# is the real production user-service, so a deploy that leaves it unset sends
# that deploy's traffic to production, not to a mock. docker-compose.test.yml's
# "prod" service sets it explicitly to the Apollo mock for exactly this reason —
# see that file's comment on the service.
#
# The Kubernetes init-container + emptyDir wiring (S19.3/S7.8) remains deferred;
# this is the same render step it will eventually drive, run here as the
# container's own entrypoint.
CMD ["sh", "-c", "if [ -z \"$RUNTIME_GRAPHQL_API_URL\" ]; then echo 'RUNTIME_GRAPHQL_API_URL is unset: rendering the production default https://api.vilnacrm.com/graphql' >&2; fi; export RUNTIME_GRAPHQL_API_URL=\"${RUNTIME_GRAPHQL_API_URL:-https://api.vilnacrm.com/graphql}\"; node scripts/render-runtime-config.mjs out /tmp/site && exec serve /tmp/site -p 3001"]


# ---------------------------------------------------------------------------------------
# The static-web-server image (S19.7, ADR W-2/W-23, docs/serving.md "The image"). It MUST stay
# the LAST stage: the org `service-publish.yml` builds the Dockerfile's default (last) target
# and has no Docker build-stage input (its `target` input selects the registry), so everything
# above (`production`, the serve-based stack that the a11y, memory, load and Lighthouse suites
# still boot) is reached only through an explicit `--target production`. The e2e and visual suites
# open this image (docs/serving.md, "The e2e and visual suites").
# ---------------------------------------------------------------------------------------

# The previous release's image root, supplied by `--build-context
# predecessor=docker-image://<ghcr ref>@sha256:<digest>` (`make build-image` does this from
# the lineage head recorded in deploy/chart/release.yaml). Without a named context this is the
# empty stage, so a first build, or a publish that cannot pass a context, carries only its own
# chunks (the safe degrade; docs/serving.md). Only its files are read, so one platform of it is
# enough, and `served-root` stays one build for all platforms.
FROM --platform=$BUILDPLATFORM scratch AS predecessor

# The served root: the allow-listed subset of the export plus the hashed chunks named in the
# own retention manifests of the previous two builds (scripts/ci/served-root.mjs, T19.3.5).
FROM base AS served-root

WORKDIR /app

# `unknown` for a bare `docker build`; the CI publish passes the commit. Without a commit
# version.json reads "unknown" and the release id falls back to a digest
# of the home page so two builds never share a retention entry. `make build-image` passes the
# commit; any other value than `unknown` or a 40-hex SHA fails the build. SOURCE_DATE is an ISO-8601 UTC instant, defaulting to build time.
ARG COMMIT_SHA=unknown
ARG SOURCE_DATE=
# Digest of the predecessor image, recorded in the manifest as the compare-and-swap input of
# ADR W-2; required exactly when the predecessor stage is not empty.
ARG PREDECESSOR_DIGEST=
# When the predecessor stopped serving pages (ISO-8601). A publish passes the time of the build, a
# lower bound (docs/serving.md, "The predecessor of a published image"); the builder refuses a predecessor whose own entry is still open without it.
ARG PREDECESSOR_END_OF_SERVICE=
# `1` marks the predecessor as aborted before any user weight (`--predecessor-aborted`), which
# takes it out of the two-release minimum.
ARG PREDECESSOR_ABORTED=

COPY --from=build /app/out ./out
COPY package.json ./package.json
COPY scripts/ci/served-root.mjs scripts/ci/serving-config.mjs scripts/ci/build-served-root.mjs scripts/ci/build-served-root-image.sh scripts/ci/public-export.mjs scripts/ci/prepare-public-export.mjs ./scripts/ci/
COPY config/serving-policy.json config/routes.json ./config/
COPY contracts/user-service/openapi.json ./contracts/user-service/
COPY --from=predecessor / /predecessor/

RUN bash scripts/ci/build-served-root-image.sh

# The shipped image. static-web-server from GHCR (same pin as docker-compose.serving.yml),
# digest-pinned, no shell, no package manager, no `serve`, no `curl`. Non-root (65532) and
# runnable with a read-only root filesystem: the server writes nothing. The baked root at
# /srv/website/site is served directly; the chart mounts the runtime config over one of its files
# (docs/helm-chart.md). The only stage built per target platform: the index of the pin gives each one
# its own server binary, and without a RUN no emulator is needed.
FROM ghcr.io/static-web-server/static-web-server:2.44.4@sha256:9816c7236b4ff2b591f0866870943efd56887803bf6fd4e7d7195790933b58d9 AS serving

COPY --from=served-root /srv/website /srv/website
COPY config/serving/static-web-server.toml config/serving/404.html /etc/static-web-server/

USER 65532:65532
EXPOSE 8080
CMD ["--config-file", "/etc/static-web-server/static-web-server.toml"]
