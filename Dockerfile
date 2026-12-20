FROM public.ecr.aws/docker/library/node:24.18.0-alpine3.23@sha256:595398b0081eacda8e1c4c5b97b76cd1020e4d58a8ebcb4843b9bca1e79e7436 AS base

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
# into it, which is what keeps docker-compose.test.yml's "prod" service (no
# RUNTIME_* set) and its `docker cp website-prod:/app/out` extraction unchanged.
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