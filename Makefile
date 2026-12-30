# Captured BEFORE the dotenv chain below, so a shell `export RUNTIME_*=...` is still
# distinguishable from a dotenv-file assignment once the chain has run (issue #571 pass
# 19 item 1). A command-line `make RUNTIME_*=...` already wins over every plain `=`
# assignment a Makefile (or an included fragment) makes for that name -- that precedence
# is GNU Make's own and needs no help here -- but a shell-exported value has no such
# protection: `.env.production`'s own `RUNTIME_GRAPHQL_API_URL=...` is a plain
# assignment too, and a plain assignment silently wins over an environment-origin value
# of the same name. $(origin) and $(value) are captured here, before `include .env` ever
# runs, and used below to restore the RUNTIME_* variables when (and only when) the
# caller's shell -- not a dotenv file -- is where the value came from.
RUNTIME_GRAPHQL_API_URL_ORIGIN           := $(origin RUNTIME_GRAPHQL_API_URL)
RUNTIME_GRAPHQL_API_URL_EXPORTED_VALUE   := $(value RUNTIME_GRAPHQL_API_URL)
RUNTIME_SENTRY_DSN_ORIGIN                := $(origin RUNTIME_SENTRY_DSN)
RUNTIME_SENTRY_DSN_EXPORTED_VALUE        := $(value RUNTIME_SENTRY_DSN)
RUNTIME_SENTRY_TRACES_SAMPLE_RATE_ORIGIN         := $(origin RUNTIME_SENTRY_TRACES_SAMPLE_RATE)
RUNTIME_SENTRY_TRACES_SAMPLE_RATE_EXPORTED_VALUE := $(value RUNTIME_SENTRY_TRACES_SAMPLE_RATE)
RUNTIME_ANALYTICS_ID_ORIGIN              := $(origin RUNTIME_ANALYTICS_ID)
RUNTIME_ANALYTICS_ID_EXPORTED_VALUE      := $(value RUNTIME_ANALYTICS_ID)
RUNTIME_TRACE_PROPAGATION_TARGETS_ORIGIN         := $(origin RUNTIME_TRACE_PROPAGATION_TARGETS)
RUNTIME_TRACE_PROPAGATION_TARGETS_EXPORTED_VALUE := $(value RUNTIME_TRACE_PROPAGATION_TARGETS)
RUNTIME_SIGN_UP_ENABLED_ORIGIN           := $(origin RUNTIME_SIGN_UP_ENABLED)
RUNTIME_SIGN_UP_ENABLED_EXPORTED_VALUE   := $(value RUNTIME_SIGN_UP_ENABLED)
RUNTIME_SWAGGER_REQUESTS_ENABLED_ORIGIN := $(origin RUNTIME_SWAGGER_REQUESTS_ENABLED)
RUNTIME_SWAGGER_REQUESTS_ENABLED_EXPORTED_VALUE := $(value RUNTIME_SWAGGER_REQUESTS_ENABLED)
RUNTIME_FLAGS_URL_ORIGIN                 := $(origin RUNTIME_FLAGS_URL)
RUNTIME_FLAGS_URL_EXPORTED_VALUE         := $(value RUNTIME_FLAGS_URL)
RUNTIME_ENVIRONMENT_ORIGIN               := $(origin RUNTIME_ENVIRONMENT)
RUNTIME_ENVIRONMENT_EXPORTED_VALUE       := $(value RUNTIME_ENVIRONMENT)

include .env
-include .env.local
-include .env.production
-include .env.production.local
-include .env.development
-include .env.development.local
-include .env.ci

export

# Restore an exported RUNTIME_* value the dotenv chain above just overwrote with a plain
# `=` assignment. `environment%` matches both `environment` and the two-word
# `environment override` origin GNU Make reports for `make -e` (same pattern the
# lint-runtime-config/render-runtime-config forwarding below already uses for the same
# reason). A `command line` origin is untouched here: Make itself already refuses to let
# a plain-assignment dotenv line override a command-line variable, so there is nothing to
# restore and doing so would be a no-op at best.
ifneq (,$(filter environment%,$(RUNTIME_GRAPHQL_API_URL_ORIGIN)))
RUNTIME_GRAPHQL_API_URL := $(RUNTIME_GRAPHQL_API_URL_EXPORTED_VALUE)
endif
ifneq (,$(filter environment%,$(RUNTIME_SENTRY_DSN_ORIGIN)))
RUNTIME_SENTRY_DSN := $(RUNTIME_SENTRY_DSN_EXPORTED_VALUE)
endif
ifneq (,$(filter environment%,$(RUNTIME_SENTRY_TRACES_SAMPLE_RATE_ORIGIN)))
RUNTIME_SENTRY_TRACES_SAMPLE_RATE := $(RUNTIME_SENTRY_TRACES_SAMPLE_RATE_EXPORTED_VALUE)
endif
ifneq (,$(filter environment%,$(RUNTIME_ANALYTICS_ID_ORIGIN)))
RUNTIME_ANALYTICS_ID := $(RUNTIME_ANALYTICS_ID_EXPORTED_VALUE)
endif
ifneq (,$(filter environment%,$(RUNTIME_TRACE_PROPAGATION_TARGETS_ORIGIN)))
RUNTIME_TRACE_PROPAGATION_TARGETS := $(RUNTIME_TRACE_PROPAGATION_TARGETS_EXPORTED_VALUE)
endif
ifneq (,$(filter environment%,$(RUNTIME_SIGN_UP_ENABLED_ORIGIN)))
RUNTIME_SIGN_UP_ENABLED := $(RUNTIME_SIGN_UP_ENABLED_EXPORTED_VALUE)
endif
ifneq (,$(filter environment%,$(RUNTIME_SWAGGER_REQUESTS_ENABLED_ORIGIN)))
RUNTIME_SWAGGER_REQUESTS_ENABLED := $(RUNTIME_SWAGGER_REQUESTS_ENABLED_EXPORTED_VALUE)
endif
ifneq (,$(filter environment%,$(RUNTIME_FLAGS_URL_ORIGIN)))
RUNTIME_FLAGS_URL := $(RUNTIME_FLAGS_URL_EXPORTED_VALUE)
endif
ifneq (,$(filter environment%,$(RUNTIME_ENVIRONMENT_ORIGIN)))
RUNTIME_ENVIRONMENT := $(RUNTIME_ENVIRONMENT_EXPORTED_VALUE)
endif

WEBSITE_DOMAIN              ?= localhost
NEXT_PUBLIC_PROD_PORT       ?= 3001

DOCKER_COMPOSE              = docker compose

BIN_DIR                     = ./node_modules/.bin
NEXT_BIN                    = $(BIN_DIR)/next
ESLINT_BIN                  = $(BIN_DIR)/eslint
IMG_OPTIMIZE                = $(BIN_DIR)/next-export-optimize-images
TS_BIN                      = $(BIN_DIR)/tsc
STORYBOOK_BIN               = $(BIN_DIR)/storybook
JEST_BIN                    = $(BIN_DIR)/jest
SERVE_BIN                   = $(BIN_DIR)/serve
PLAYWRIGHT_BIN              = $(BIN_DIR)/playwright
BATS_BIN                    = bun x bats
DEPCRUISE_BIN               = $(BIN_DIR)/depcruise

# rust-code-analysis is a host-installed Rust binary (release tarball / cargo),
# NOT an npm dep under $(BIN_DIR); pin the version for reproducibility and install
# it to the gitignored ./bin so local and CI share one provisioning path.
# RCA_BIN is intentionally NOT a $(BIN_DIR)/... entry.
RCA_VERSION                 = 0.0.25
RCA_BIN                     = ./bin/rust-code-analysis-cli
RCA_SCOPE                   = src
RCA_INCLUDES                = *.ts *.tsx
RCA_EXCLUDES                = */test/* *.d.ts */assets/* */config/*
METRICS_POLICY_PATH         = config/metrics-policy.json
RCA_SHA256_LINUX            = 9ec2a217b8ff191e02dab5d5f2eee6158b63fd975c532b2c5d67c2e6c7249894

# Dependency-CVE gate (#356). osv-scanner is a host-installed Go binary provisioned exactly
# like RCA above: pinned, SHA256-verified, installed into the gitignored ./bin. Unlike RCA,
# the version and its four platform digests are ONE fact and live together in
# scripts/ci/ensure-osv.sh, deliberately not overridable from here — a version set apart
# from its digests could only ever fail verification.
# OSV_MODE=diff fails only on advisories a change ADDS versus OSV_BASE_REF; OSV_MODE=census
# reports the whole backlog and stays green. See scripts/ci/osv-report.ts for the rationale.
OSV_BIN                     = ./bin/osv-scanner
OSV_MODE                    ?= diff
OSV_BASE_REF                ?= origin/main
OSV_LOCKFILE                = bun.lock
OSV_CONFIG                  = config/osv-scanner.toml
OSV_REPORT_DIR              = reports/osv

# oasdiff is a host-installed Go binary provisioned exactly like RCA above: pinned
# version + pinned digest, installed to the gitignored ./bin. Never resolve it as
# "latest" at install time — that would silently defeat the checksum pin. The
# digest is the one oasdiff publishes in the release's checksums.txt for
# oasdiff_$(OASDIFF_VERSION)_linux_amd64.tar.gz (note: the asset name carries no
# leading "v"; only the tag does).
OASDIFF_VERSION             = 1.27.0
OASDIFF_BIN                 = ./bin/oasdiff
OASDIFF_SHA256_LINUX        = 335de79be8df706735f7ab3edc35186e853c8add93d489d67e4e7fd70a07d08a
# The upstream repo whose newest release the nightly leg compares the committed
# baseline against. The pin the repo actually consumes stays USER_SERVICE_VERSION
# in .env — this is only the moving target the drift report is written about.
USER_SERVICE_REPO           = VilnaCRM-Org/user-service
USER_SERVICE_SPEC_PATH      = .github/openapi-spec/spec.yaml
OPENAPI_BASELINE            = contracts/user-service/openapi.json

# zizmor is the GitHub Actions security linter (issue #360). Like gitleaks and
# lychee it ships as a CLI container pinned BY DIGEST, so a repointed tag can
# never change what the security gate enforces. Digest is zizmor 1.28.0.
# The gate blocks on medium-and-above findings that zizmor reports with high
# confidence; see scripts/ci/lint-workflows.sh and the workflow-security.yml
# job comment for what that deliberately leaves out and why.
# gitleaks is the committed-secrets scanner (issue #353). The gitleaks GitHub
# Action requires a paid licence for organizations, so the CLI container is run
# directly and pinned BY DIGEST, like zizmor above. Digest is gitleaks 8.30.1;
# .github/workflows/secrets-scanning.yml consumes the same value through this
# variable, so the pin has exactly one home.
GITLEAKS_IMAGE              = ghcr.io/gitleaks/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f

ZIZMOR_IMAGE                = ghcr.io/zizmorcore/zizmor@sha256:8e6b3e4fb74d1aa5d23e83ea369f386c66eced0d1fb944d32cd8b2aac100b00d
ZIZMOR_MIN_SEVERITY         = medium
ZIZMOR_MIN_CONFIDENCE       = high

# actionlint checks workflow syntax, expressions and every `run:` body (through
# shellcheck) -- the defects zizmor does not look for (issue #322). Both binaries
# are provisioned like osv-scanner above: pinned, SHA256-verified, installed into
# the gitignored ./bin by scripts/ci/ensure-actionlint.sh, where the versions and
# their digests live together and are deliberately not overridable from here.
ACTIONLINT_BIN              = ./bin/actionlint
SHELLCHECK_BIN              = ./bin/shellcheck

NEXT_BUILD                  = $(NEXT_BIN) build --webpack
NEXT_BUILD_CMD              = $(NEXT_BUILD) && $(IMG_OPTIMIZE)
STORYBOOK_OUT_DIR           = storybook-static-ci
STORYBOOK_BUILD_CMD         = $(STORYBOOK_BIN) build --output-dir $(STORYBOOK_OUT_DIR)

TEST_DIR_BASE               = ./src/test
TEST_DIR_APOLLO             = $(TEST_DIR_BASE)/apollo-server
TEST_DIR_EDGE               = $(TEST_DIR_BASE)/edge
TEST_DIR_E2E                = $(TEST_DIR_BASE)/e2e
TEST_DIR_VISUAL             = $(TEST_DIR_BASE)/visual
# Route-level accessibility scans (issue #317). A peer of e2e/visual rather than
# a subfolder of e2e, so `make test-e2e` does not run the axe suite a second
# time on every browser and shard.
TEST_DIR_A11Y               = $(TEST_DIR_BASE)/a11y
# Live-server spec of the static server and its edge (S19.3); its own Playwright project.
TEST_DIR_SERVING            = $(TEST_DIR_BASE)/serving
# The component-level half of the gate lives in the client Jest suite, so it
# already runs under test-unit-client; this pattern lets `make test-a11y` run
# just that spec.
TEST_A11Y_COMPONENT_SPEC    = $(TEST_DIR_BASE)/testing-library/A11yComponents.test.tsx

STRYKER_SHARD_CONFIG        = stryker.shard.config.mjs
MUTATION_SHARD_TOTAL        ?= 1
MUTATION_SHARD_INDEX        ?= 0
# Which slice of the tree a mutation run covers (#345): curated (the fixed list
# in stryker.config.mjs), changed (only the mutable files a PR touches), or full
# (every mutable file — the nightly census). See config/mutation-policy.json.
MUTATION_SCOPE              ?= curated
MUTATION_BASE_REF           ?= origin/main
# The candidate list the scope resolver filters. Git lives on the host and not in
# the dev image (issue #399), so the Makefile produces this file with git and the
# containerised resolver reads it instead of shelling out to git itself.
MUTATION_CANDIDATES_FILE    = reports/mutation/candidates.txt
# Bun executes .ts directly (issue #397); no tsx/ts-node transpiler runner.
MERGE_MUTATION_REPORTS_CMD  = bun scripts/ci/merge-mutation-reports.ts
MUTATION_FILE_LIST_CMD      = bun scripts/ci/mutation-file-list.ts

# E2E flake detection (#359). The burn-in re-runs the specs a PR changed with retries off, so
# nondeterminism shows up as some-but-not-all failures instead of being absorbed by the
# blanket `retries: 2` the CI Playwright config sets.
E2E_BURNIN_SPECS            ?= $(TEST_DIR_E2E)
E2E_BURNIN_REPEATS          ?= 5
# The burn-in report deliberately sits OUTSIDE test-results: the grader walks its report
# directory recursively, so nesting it would make a local `make check-e2e-flakes` parse the
# shard report and the burn-in report together as one cohort under a single FLAKE_MODE.
E2E_BURNIN_REPORT_DIR       ?= burn-in-results
FLAKE_MODE                  ?= retry-pass
FLAKE_REPORT_DIR            ?= test-results
FLAKE_CHANGED_SPECS         ?=
FLAKE_THRESHOLD             ?= 2
# Census only: where to record the clean | findings | unmeasured verdict the tracker step
# reads (#445). Empty writes nothing.
FLAKE_CENSUS_VERDICT_FILE   ?=
# Bun executes .ts directly (issue #397); no tsx/ts-node transpiler runner.
CHECK_FLAKY_REPORT_CMD      = bun scripts/ci/check-flaky-report.ts

SERVE_CMD                   = --collect.startServerCommand="$(SERVE_BIN) -l $(NEXT_PUBLIC_PROD_PORT) out" \
                              --collect.startServerReadyPattern="Accepting connections"
LHCI                        = bun x lhci autorun
LHCI_CONFIG_DESKTOP         = --config=lighthouserc.desktop.js
LHCI_CONFIG_MOBILE          = --config=lighthouserc.mobile.js
LHCI_DESKTOP_SERVE          = $(LHCI_CONFIG_DESKTOP) $(SERVE_CMD)
LHCI_MOBILE_SERVE           = $(LHCI_CONFIG_MOBILE) $(SERVE_CMD)
# Under HOST_STACK=1 Lighthouse builds its own export: that path emits the gitignored swagger
# schema itself and refuses an export that lacks it (issue 498); see LHCI_RUN below for why.
LHCI_SWAGGER_SCHEMA         = out/swagger-schema.json
LHCI_PATCH_SWAGGER          = env NEXT_PUBLIC_API_BASE_URL=$(SWAGGER_SERVER_URL) node scripts/patchSwaggerServer.mjs
LHCI_REQUIRE_SCHEMA         = { test -s $(LHCI_SWAGGER_SCHEMA) || { \
                              echo "❌ lighthouse: $(LHCI_SWAGGER_SCHEMA) is missing or empty; /swagger would be audited in its failed state" >&2; \
                              exit 1; }; }

# ===== DRY helpers (macros/vars) =====
# Chrome/LHCI DIND common pieces
CHROMIUM_BIN_PATH           = /usr/bin/chromium-browser
LHCI_DIND_CHROME_FLAGS      = --no-sandbox --disable-dev-shm-usage --disable-extensions --disable-gpu --headless --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-software-rasterizer --disable-setuid-sandbox --single-process --no-zygote --js-flags=--max-old-space-size=4096
LHCI_DIND_BIN               = $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) exec -T -w /app prod lhci autorun
LHCI_DIND_COMMON            = --collect.url="http://localhost:$(NEXT_PUBLIC_PROD_PORT)" \
                              --collect.chromePath=$(CHROMIUM_BIN_PATH) \
                              --collect.chromeFlags="$(LHCI_DIND_CHROME_FLAGS)"

# Exec helpers
EXEC_PROD_TTYLESS           = $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) exec -T prod

# Macro: require env var with example usage value
define REQUIRE_ENV_VAR
	@if [ -z "$($(1))" ]; then \
		echo "Error: $(1) is required. Usage: make $(MAKECMDGOALS) $(1)=$(2)"; \
		exit 1; \
	fi
endef

# Macro: exec a command inside named container env var (e.g., TEMP_CONTAINER_NAME)
define EXEC_IN_CONTAINER
	docker exec "$($(1))" sh -lc "$(2)"
endef

# Must match `image:` on the dev service in docker-compose.yml and the tag the
# .github/actions/dev-container step builds.
DEV_IMAGE                   = website-dev:latest

# ===== ECR Public mirror fallback (ADR 0014; issues #509, #506) =====
# Every external base image is pinned by digest on ECR Public, whose anonymous
# pull quota is per source IP and is exhausted by GitHub's shared runners
# (`429 toomanyrequests: Data limit exceeded`, a quota that waiting does not
# clear). ECR_MIRROR lets a CI job fetch the same digests from mirror.gcr.io
# through BuildKit named contexts, without editing a Dockerfile:
#
#   off (default) — nothing changes; every command line is exactly as before.
#   probe         — ask ECR Public once per distinct ref; redirect only the refs
#                   it refuses.
#   always        — redirect every ref (a retry after a build ECR refused mid-way).
#
# ecr-mirror-overrides writes the Compose overrides and the `docker build`
# contexts into ECR_MIRROR_DIR; it is a prerequisite of every target that BUILDS
# the prod, test, k6 or memory-leak images, so each make invocation re-probes.
# Its three script calls share one verdict file, so a ref is asked once and all
# three artifacts agree on it; ECR_MIRROR_KEEP_VERDICTS=1 keeps that file, which
# is how test-memory-leak's recursive make reuses the verdicts start-prod just
# took instead of probing again (passed only when the mode is on). A compose call that only execs, stops or reads
# logs picks up whatever override already exists and never needs one. Set per
# job by the workflows; never derived from CI.
ECR_MIRROR                  ?= off
ECR_MIRROR_DIR              ?= $(or $(RUNNER_TEMP),/tmp)/website-ecr-mirror
ECR_MIRROR_SCRIPT           = bash ./scripts/ci/ecr-mirror.sh
ECR_MIRROR_TEST_OVERRIDE    = $(ECR_MIRROR_DIR)/test.compose.json
ECR_MIRROR_MEMLEAK_OVERRIDE = $(ECR_MIRROR_DIR)/memory-leak.compose.json
ECR_MIRROR_BUILD_CONTEXTS   = $(ECR_MIRROR_DIR)/Dockerfile.contexts
ECR_MIRROR_VERDICTS         = $(ECR_MIRROR_DIR)/verdicts.tsv
ECR_MIRROR_KEEP_VERDICTS    ?= 0
ifeq ($(ECR_MIRROR),off)
    ECR_MIRROR_PREREQ       =
    ECR_MIRROR_PROBE_FLAG   =
else ifeq ($(ECR_MIRROR),probe)
    ECR_MIRROR_PREREQ       = ecr-mirror-overrides
    ECR_MIRROR_PROBE_FLAG   = --probe
else ifeq ($(ECR_MIRROR),always)
    ECR_MIRROR_PREREQ       = ecr-mirror-overrides
    ECR_MIRROR_PROBE_FLAG   =
else
    $(error ECR_MIRROR must be 'off', 'probe' or 'always' (got '$(ECR_MIRROR)'))
endif
# `-f <override>` only when the mode is on AND the file exists. Recipes expand
# after their prerequisites ran, so a building target always sees the fresh one.
ecr_mirror_file              = $(if $(ECR_MIRROR_PREREQ),$(if $(wildcard $(1)), -f $(1)))
ECR_MIRROR_BUILD_FLAGS      = $(if $(ECR_MIRROR_PREREQ),$(if $(wildcard $(ECR_MIRROR_BUILD_CONTEXTS)), $(addprefix --build-context=,$(shell cat $(ECR_MIRROR_BUILD_CONTEXTS)))))

DOCKER_COMPOSE_TEST_FILE    = -f docker-compose.test.yml$(call ecr_mirror_file,$(ECR_MIRROR_TEST_OVERRIDE))
DOCKER_COMPOSE_DEV_FILE     = -f docker-compose.yml
# The dev compose file plus the CI overlay that runs the container idle. Only
# ci-setup uses it; every exec still resolves the service by project + name, so
# no other recipe needs to know the overlay exists.
DOCKER_COMPOSE_CI_DEV_FILE  = -f docker-compose.yml -f docker-compose.ci.yml
COMMON_HEALTHCHECKS_FILE    = -f common-healthchecks.yml
EXEC_DEV_TTYLESS            = $(DOCKER_COMPOSE) exec -T dev
# Bracketed by check-dev-container-bind.sh on both sides of `up`, exactly as
# ensure-dev, ci-setup and test-mutation are (#399): `make start` is the one
# remaining path that creates or adopts the dev container, so leaving it
# unguarded would let a second checkout serve, or replace, the first one's
# website-dev. Host mode overrides NEXT_DEV_CMD below with a bare `next dev`,
# which touches no container and therefore needs no guard.
NEXT_DEV_CMD                = bash ./scripts/ci/check-dev-container-bind.sh && \
                              $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_DEV_FILE) up -d dev && \
                              bash ./scripts/ci/check-dev-container-bind.sh && \
                              $(MAKE) wait-for-dev
PLAYWRIGHT_DOCKER_CMD       = $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) exec playwright
# Single seam for how Playwright is invoked: `docker compose exec` by default, a
# plain host `env` prefix under HOST_STACK=1. Both the `sh -c` form here and the
# direct `playwright-test` macro below route through it, so host mode overrides
# one variable instead of every call site.
PLAYWRIGHT_EXEC             = $(PLAYWRIGHT_DOCKER_CMD)
PLAYWRIGHT_TEST             = $(PLAYWRIGHT_EXEC) sh -c
# Every Playwright suite opens the image that is published (`web`, start-suite-image). SITE_SERVER
# tells the specs which server answers, because only the image answers an unknown path with the
# generated 404.
SUITE_IMAGE_URL             = http://web:8080
SUITE_IMAGE_HOST_URLS       = http://127.0.0.1:3002 http://127.0.0.1:3003
SUITE_IMAGE_DIR             = .suite-image
# The published image with the settings that prod starts with (`web-launch`). Lighthouse audits it
# from the Chrome of the host; `localhost` makes the page a secure context, as https does in prod.
LAUNCH_IMAGE_URL            = http://localhost:3003
SUITE_IMAGE_WAIT_TRIES      ?= 60
PLAYWRIGHT_SUITE_EXEC       = $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) exec \
                              -e NEXT_PUBLIC_API_BASE_URL=$(SUITE_IMAGE_URL) -e SITE_SERVER=image playwright
PLAYWRIGHT_SUITE_TEST       = $(PLAYWRIGHT_SUITE_EXEC) sh -c

MEMLEAK_SERVICE             = memory-leak
DOCKER_COMPOSE_MEMLEAK_FILE = -f docker-compose.memory-leak.yml$(call ecr_mirror_file,$(ECR_MIRROR_MEMLEAK_OVERRIDE))
MEMLEAK_BASE_PATH           = ./src/test/memory-leak
MEMLEAK_RESULTS_DIR         = $(MEMLEAK_BASE_PATH)/results
MEMLEAK_TEST_SCRIPT         = $(MEMLEAK_BASE_PATH)/runMemlabTests.js

K6_TEST_SCRIPT              ?= /loadTests/homepage.js
K6_RESULTS_FILE             ?= /loadTests/results/homepage.html
K6_SWAGGER_TEST_SCRIPT      ?= /loadTests/swagger.js
K6_SWAGGER_RESULTS_FILE     ?= /loadTests/results/swagger.html
K6                          = $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) --profile load run --rm k6
LOAD_TESTS_RUN              = $(K6) run --summary-trend-stats="avg,min,med,max,p(95),p(99)" --out "web-dashboard=period=1s&export=$(K6_RESULTS_FILE)" $(K6_TEST_SCRIPT)
LOAD_TESTS_RUN_SWAGGER      = $(K6) run --summary-trend-stats="avg,min,med,max,p(95),p(99)" --out "web-dashboard=period=1s&export=$(K6_SWAGGER_RESULTS_FILE)" $(K6_SWAGGER_TEST_SCRIPT)

UI_FLAGS                    = --ui-port=$(PLAYWRIGHT_TEST_PORT) --ui-host=$(UI_HOST)
UI_MODE_URL                 = http://$(WEBSITE_DOMAIN):$(PLAYWRIGHT_TEST_PORT)

MD_LINT_ARGS                = -i CHANGELOG.md -i "test-results/**/*.md" -i "playwright-report/data/**/*.md" -i "node_modules/**/*.md" -i "specs/**" -i "_bmad/**" -i "_bmad-output/**" -i "bmalph/**" -i "CLAUDE.md"

JEST_FLAGS                  = --verbose
BATS_FORMATTER              ?= pretty
# The Bats files that guard a security rule of this repository. They run on every pull request;
# the whole suite runs at night (docs/ci.md).
SECURITY_BATS               = workflow_action_pins security_workflows osv_scanner_check_name \
                              apply_branch_ruleset secrets_scanning code_scanning_gate \
                              agent_docs_codeowners pr_comments_untrusted_input fast_pr_checks \
                              autorelease_workflow check_release_version release_push image_publish \
                              release_audit lint_workflows ui_toolkit_signature platform_callers

NETWORK_NAME                = website-network

# ===== CI orchestration (issue #305 — CRM command-surface parity) =====
# Dev-side lint and test phases are grouped so local developers and agents can
# run the same CI stages as the pipeline. The parallel runners execute each
# target concurrently, group their output, and aggregate exit codes.
CI_LINT_TARGETS             = lint-next lint-tsc lint-md lint-api-versions lint-ui-toolkit lint-headers lint-serving-config lint-prod-guardrails lint-pins lint-workflow-pins lint-placeholders lint-env-domains
CI_TEST_TARGETS             = ci-test-unit-client ci-test-unit-server ci-test-integration ci-test-contract
CI_LINT_RUNNER              = ./scripts/ci/run-parallel.sh ci-lint
CI_TEST_RUNNER              = ./scripts/ci/run-parallel.sh ci-test

# Arguments for the pr-comments helper (PR=<num> FORMAT=<text|json|markdown>).
PR                          ?=
FORMAT                      ?=

# Arguments for the release-audit dry run (AUDIT_EVENT=release|push|sweep, AUDIT_REF=<tag|sha>).
AUDIT_REF                   ?=

# ===== Executor selection (issue #399 — CRM container-always model) =====
# Every npm-tool gate runs INSIDE the dev container by default, laptop or CI
# runner alike, against the image as the single source of truth for the runtime.
#
# NOT derived from $(CI): GitHub Actions sets CI=true on every step, so the old
# `ifeq ($(CI),1)` switch silently routed 100% of CI to the host path — the bug
# this issue fixes. No workflow may set EXEC_MODE for a migrated gate.
#
#   container (default) — run the tool through `docker compose exec -T dev`.
#   host                — run it straight from $(BIN_DIR). Used where there is no
#                         compose to exec into: .husky hooks (no Docker daemon),
#                         the run-*-dind targets (already inside a container), and
#                         the Lighthouse targets (need real Chrome; see lighthouse-*).
#
# An enum, not a boolean, with an unknown value a hard error: a mistypeable escape
# hatch is the same defect class as CI=true silently selecting the host path.
EXEC_MODE                   ?= container

ifeq ($(EXEC_MODE),container)
    PM_EXEC                 = $(EXEC_DEV_TTYLESS)
    # `env` rather than `docker compose exec -e`, so a recipe that injects
    # variables is spelled identically in both modes (`env VAR=v cmd` is valid
    # on the host too). A `VAR=v $(PM_EXEC) cmd` prefix would instead bind the
    # variable to the host docker CLI and never reach the container.
    PM_EXEC_ENV             = $(EXEC_DEV_TTYLESS) env
    # Prefix for targets a developer may invoke cold, before any `make start`.
    DEV_READY               = $(MAKE) ensure-dev &&
    # Prerequisite form of the above, for targets that reconcile before their
    # recipe rather than inside it. Empty in host mode so `EXEC_MODE=host` really
    # does bypass Docker — otherwise the escape hatch would still need a daemon.
    DEV_PREREQ              = ensure-dev
    STORYBOOK_START         = $(STORYBOOK_BIN) dev -p $(STORYBOOK_PORT) --host 0.0.0.0
else ifeq ($(EXEC_MODE),host)
    PM_EXEC                 =
    PM_EXEC_ENV             = env
    DEV_READY               =
    DEV_PREREQ              =
    NEXT_DEV_CMD            = $(NEXT_BIN) dev
    STORYBOOK_START         = $(STORYBOOK_BIN) dev -p $(STORYBOOK_PORT)
else
    $(error EXEC_MODE must be 'container' or 'host' (got '$(EXEC_MODE)'))
endif

# Dev-side suites. UNIT_TESTS reconciles the dev container first because a
# developer may call it cold; the ci-test-* entrypoints assume `make ci-setup`
# already did (that is what the dev-container action runs), so the parallel
# runner does not re-probe compose once per target.
UNIT_TESTS                  = $(DEV_READY) $(PM_EXEC_ENV)
CI_TESTS                    = $(PM_EXEC_ENV)

PRETTIER_BIN                = $(PM_EXEC) $(BIN_DIR)/prettier
MARKDOWNLINT_BIN            = $(PM_EXEC) $(BIN_DIR)/markdownlint

# No `--build`, and nothing here keyed on the ambient CI variable: the Makefile
# is now completely independent of it, so there is no value GitHub Actions can
# export that changes what a target does. Image freshness is owned by whoever
# builds the image — the .github/actions/dev-container step on a runner (through
# the BuildKit layer cache), `make build` on a laptop. Forcing a rebuild here
# would throw that cached image away and pay a cold build in every job.
CI_SETUP_UP_FLAGS           = -d --no-recreate

# ===== Host mode (issue #338) =====
# HOST_STACK=1 runs the Playwright e2e/visual suites and Memlab against a
# host-served static export instead of the Docker prod stack, so a machine with
# no Docker daemon can still run them. It is deliberately a switch of its own,
# distinct from EXEC_MODE above: EXEC_MODE picks the executor for the npm-tool
# gates that exec into the dev image, while the prod-stack suites this flag
# covers are scoped out of that migration (issue #399) and still drive compose.
# It is equally deliberately NOT keyed on the ambient CI variable — GitHub
# Actions exports CI=true into every step, and browser-suites.yml /
# memory-leak-testing.yml run the Docker stack on purpose,
# so deriving host mode from CI would move all three off Docker without anyone
# asking. That is the same defect EXEC_MODE was introduced to fix.
HOST_STACK                  ?= 0

# Accept the common truthy spellings, so `HOST_STACK=true` from a shell or a
# workflow behaves as 1 rather than silently selecting the Docker path.
ifneq (,$(filter 1 true TRUE,$(HOST_STACK)))
    HOST_STACK := 1
endif

HOST_STACK_SCRIPT           = ./scripts/ci/host-stack.sh
HOST_SITE_URL               = http://$(WEBSITE_DOMAIN):$(NEXT_PUBLIC_PROD_PORT)
# `.env.production` no longer carries NEXT_PUBLIC_API_BASE_URL at all (S19.1,
# docs/runtime-config.md) — it would otherwise fall back to `.env`'s own
# NEXT_PUBLIC_API_BASE_URL=http://${MOCKOON_HOST}:${MOCKOON_PORT}, the same literal
# the container build bakes into servers[0].url. Two swagger e2e specs assert that
# exact baked value, so this pin exists defensively, to keep the host build's patch
# step from drifting off that literal even if a future `.env`/`.env.production`
# change moves the variable again; it does not override a "real production API"
# value today, because there is none left to override.
SWAGGER_SERVER_URL          = http://$(MOCKOON_HOST):$(MOCKOON_PORT)
# Same reasoning as SWAGGER_SERVER_URL above, for the runtime-config GraphQL endpoint
# host-stack.sh now renders instead of the build-time swagger one (issue #571 pass 19
# item 3): `.env.production`'s own `RUNTIME_GRAPHQL_API_URL` assignment -- the production
# default, docs/runtime-config.md -- wins Make's last-assignment-wins resolution of that
# name by default, so the bare `$(RUNTIME_GRAPHQL_API_URL)` Make variable would hand the
# host-served export the real API, which this sandboxed host has no network path to.
# Spelled out from the same `WEBSITE_DOMAIN`/`GRAPHQL_PORT`/`GRAPHQL_API_PATH` variables
# `.env`'s own (unclobbered) assignment resolves to -- byte-for-byte what
# `docker-compose.test.yml`'s "prod" service deliberately hardcodes for the same reason.
HOST_STACK_GRAPHQL_URL      = http://$(WEBSITE_DOMAIN):$(GRAPHQL_PORT)/$(GRAPHQL_API_PATH)
HOST_STACK_CMD              = env PORT=$(NEXT_PUBLIC_PROD_PORT) \
                              WEBSITE_DOMAIN=$(WEBSITE_DOMAIN) \
                              SWAGGER_SERVER_URL=$(SWAGGER_SERVER_URL) \
                              RUNTIME_GRAPHQL_API_URL=$(HOST_STACK_GRAPHQL_URL) \
                              BIN_DIR=$(BIN_DIR) \
                              $(HOST_STACK_SCRIPT)

# SUITE_PREBUILT=1 (CI shards) runs the stack from images that `build-suite-images` built once
# and `load-suite-images` restored: nothing is built, and a missing image fails instead of being
# rebuilt behind the caller's back. The default keeps every local run building its own checkout.
SUITE_PREBUILT              ?= 0
SUITE_UP_NO_BUILD           = $(if $(filter 1,$(SUITE_PREBUILT)), --no-build)
SUITE_WEB_BUILD             = $(if $(filter 1,$(SUITE_PREBUILT)), --no-build, --build)
# SUITE_UP_SERVICES narrows `start-prod` to the named services (the nightly load run needs prod and
# its mocks, not the Playwright image, whose apt layer once took 22 minutes on a slow mirror).
SUITE_UP_SERVICES           = $(if $(strip $(START_PROD_SERVICES)), $(strip $(START_PROD_SERVICES)))
SUITE_IMAGES_ARCHIVE        ?= $(or $(RUNNER_TEMP),/tmp)/suite-images.tar.zst

# Docker stays the default in every mode; only HOST_STACK=1 swaps these out.
START_PROD_DEPS             = create-network $(ECR_MIRROR_PREREQ)
define START_PROD_CMD
node scripts/generateLocalization.mjs
$(DOCKER_COMPOSE) $(COMMON_HEALTHCHECKS_FILE) $(DOCKER_COMPOSE_TEST_FILE) up -d$(SUITE_UP_NO_BUILD)$(SUITE_UP_SERVICES) && make wait-for-prod-health
endef
# `--build` keeps the image at the checkout under test: `up` alone would reuse an older one. The
# build shares its stages with `prod`, so it adds only the last two.
define START_SUITE_IMAGE_CMD
bash scripts/ci/write-suite-image-mounts.sh "$(HOST_SITE_URL)" "$(SUITE_IMAGE_DIR)"
$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) up -d$(SUITE_WEB_BUILD) --force-recreate web
$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) up -d --no-build --force-recreate web-launch
@$(MAKE) --no-print-directory wait-for-suite-image
endef
# Lighthouse runs on the host's Chrome in either EXEC_MODE, and audits the published image.
LHCI_RUN                    = $(MAKE) start-launch-image && \
                              env NEXT_PUBLIC_PROD_HOST_API_URL=$(LAUNCH_IMAGE_URL) $(LHCI)
LHCI_DESKTOP                = $(LHCI_RUN) $(LHCI_CONFIG_DESKTOP)
LHCI_MOBILE                 = $(LHCI_RUN) $(LHCI_CONFIG_MOBILE)
STOP_PROD_CMD               = $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) --profile suite-image down
# The leading `+` is load-bearing: make only auto-detects a recursive invocation
# from a literal `$(MAKE)` in the recipe text, and this one arrives through a
# variable. Without it the sub-make loses the jobserver under -j and is skipped
# under -n. Host mode keeps no `+`, so a dry run there stays a dry run. The
# verdict hand-off is appended only when ECR_MIRROR is on, so the off-mode line
# is exactly what it was before ADR 0014.
MEMLEAK_RUN                 = +$(MAKE) ci-test-memory-leak$(if $(ECR_MIRROR_PREREQ), ECR_MIRROR_KEEP_VERDICTS=1)
VISUAL_UPDATE_DEPS          = start-suite-image
VISUAL_UPDATE_CMD           = $(playwright-test) $(TEST_DIR_VISUAL) --update-snapshots
PLAYWRIGHT_INSTALL_CMD      = @echo "ℹ️  Browsers ship inside the Playwright image (Playwright.Dockerfile) — nothing to install. Re-run with HOST_STACK=1 to install them on the host."

ifeq ($(HOST_STACK), 1)
    # playwright.config.ts derives baseURL from NEXT_PUBLIC_API_BASE_URL (the
    # compose file forces it to http://prod:3001), and src/test/e2e/nav-links.spec.ts
    # reads the same var for its expected hrefs — one override covers both.
    # NODE_ENV is deliberately left alone: a production value would un-skip
    # src/test/e2e/swagger/mocked-production, which is skipped in Docker today.
    PLAYWRIGHT_EXEC         = env NEXT_PUBLIC_API_BASE_URL=$(HOST_SITE_URL)
    # The image needs Docker, so a host run stays on the host-served export.
    PLAYWRIGHT_SUITE_EXEC   = $(PLAYWRIGHT_EXEC)
    START_SUITE_IMAGE_CMD   = @:
    START_PROD_DEPS         =
    START_PROD_CMD          = $(HOST_STACK_CMD) start
    STOP_PROD_CMD           = $(HOST_STACK_CMD) stop
    MEMLEAK_RUN             = $(HOST_STACK_CMD) memlab
    # public/swagger-schema.json is gitignored, so a bare host export ships none and /swagger was
    # audited in its failed-to-load state (issue 498). Patch before the build, with the server URL
    # the container build bakes, and refuse to start LHCI on an export that still has no schema.
    LHCI_RUN                = $(LHCI_PATCH_SWAGGER) && $(NEXT_BUILD_CMD) && $(LHCI_REQUIRE_SCHEMA) && $(LHCI)
    LHCI_DESKTOP            = $(LHCI_RUN) $(LHCI_DESKTOP_SERVE)
    LHCI_MOBILE             = $(LHCI_RUN) $(LHCI_MOBILE_SERVE)
    PLAYWRIGHT_INSTALL_CMD  = $(HOST_STACK_CMD) browsers
    # Baselines are produced in mcr.microsoft.com/playwright:v1.63.0-jammy and
    # Playwright runs with no maxDiffPixels, so host font rasterization would
    # rewrite every snapshot and immediately red the container-run visual gate.
    # Fail before the prerequisite so no build is wasted on a refused run.
    VISUAL_UPDATE_DEPS      =
    VISUAL_UPDATE_CMD       = @echo "❌ test-visual-update is Docker-only: baselines come from the pinned Playwright image, so host-generated snapshots would red the visual gate." && exit 1
endif

.DEFAULT_GOAL               = help
.RECIPEPREFIX               +=
.PHONY: $(filter-out node_modules,$(MAKECMDGOALS))

run-visual                  = $(PLAYWRIGHT_SUITE_TEST) "$(PLAYWRIGHT_BIN) test $(TEST_DIR_VISUAL)"
run-e2e                     = $(PLAYWRIGHT_SUITE_TEST) "$(PLAYWRIGHT_BIN) test $(TEST_DIR_E2E)"
# E2E sharding: the e2e workflow matrix runs one shard per runner via Playwright
# --shard=<index>/<total>. Defaults to 1/1 (the whole suite), so a bare
# `make test-e2e-shard` behaves exactly like `make test-e2e`.
E2E_SHARD_INDEX             ?= 1
E2E_SHARD_TOTAL             ?= 1
run-e2e-shard               = $(PLAYWRIGHT_SUITE_TEST) "$(PLAYWRIGHT_BIN) test $(TEST_DIR_E2E) --shard=$(E2E_SHARD_INDEX)/$(E2E_SHARD_TOTAL)"
# Visual sharding (issue #505): the same shape for the visual workflow matrix.
# Playwright splits the 156 screenshot tests across the shards; each shard keeps
# the config's CI `workers: 1`, the same waits and the same pinned image, so the
# pixels are unchanged and only the wall clock moves. Defaults to 1/1, so a bare
# `make test-visual-shard` behaves exactly like `make test-visual`.
VISUAL_SHARD_INDEX          ?= 1
VISUAL_SHARD_TOTAL          ?= 1
run-visual-shard            = $(PLAYWRIGHT_SUITE_TEST) "$(PLAYWRIGHT_BIN) test $(TEST_DIR_VISUAL) --shard=$(VISUAL_SHARD_INDEX)/$(VISUAL_SHARD_TOTAL)"
run-a11y                    = $(PLAYWRIGHT_SUITE_TEST) "$(PLAYWRIGHT_BIN) test $(TEST_DIR_A11Y)"
# Burn-in: repeat each spec with retries off so a flake surfaces as a partial failure. The
# JSON report goes to its own top-level directory so it neither overwrites the shard run's
# report nor gets swept up by a recursive walk of test-results.
run-e2e-burnin              = $(PLAYWRIGHT_SUITE_TEST) "PLAYWRIGHT_JSON_REPORT=$(E2E_BURNIN_REPORT_DIR)/results.json \
                              $(PLAYWRIGHT_BIN) test $(E2E_BURNIN_SPECS) --repeat-each=$(E2E_BURNIN_REPEATS) --retries=0"
playwright-test             = $(PLAYWRIGHT_SUITE_EXEC) $(PLAYWRIGHT_BIN) test

help:
	@printf "\033[33mUsage:\033[0m make [target] [arg=\"val\"...]\n"
	@printf "\033[33mTargets:\033[0m\n"
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' Makefile | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[32m%-20s\033[0m %s\n", $$1, $$2}'

start: ## Start the application
	$(NEXT_DEV_CMD)

# Reconciles the CONTAINER, not the dev server: a gate only needs something to
# exec into, so `make start` here would block on wait-for-dev for Next's first
# compile before a single lint rule ran — use `make start` for the dev server.
# Builds explicitly rather than trusting Compose's `pull_policy: never` fallback,
# which has varied across Compose versions before. `--no-recreate` is
# load-bearing: this target runs against the BASE compose file while `ci-setup`
# creates the container from base + docker-compose.ci.yml (a different config
# hash), so without it the first CI gate would tear down ci-setup's idle
# container and replace it with a dev server under `restart: unless-stopped`.
#
# check-dev-container-bind.sh runs on both sides of `up` (#399): the pre-`up`
# call blocks a foreign checkout from starting a container at all, and the
# post-`up` call is the one that actually holds — the pre-`up` check passes in
# two concurrent checkouts alike when neither has created the container yet.
ensure-dev: ## Reconcile the dev container (builds the image if absent; does not wait for the dev server)
	@bash ./scripts/ci/check-dev-container-bind.sh
	@docker image inspect $(DEV_IMAGE) >/dev/null 2>&1 || \
		$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_DEV_FILE) build dev
	@$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_DEV_FILE) up -d --no-recreate dev
	@bash ./scripts/ci/check-dev-container-bind.sh

# Bounded on purpose. Every migrated workflow calls `make start` first, so an
# unbounded wait here would turn any dev-service boot failure into a job that
# prints dots until it hits its `timeout-minutes` — with the container's own
# logs, the actual cause, never shown. Fail fast and dump them instead.
WAIT_FOR_DEV_MAX_TRIES      ?= 150
WAIT_FOR_DEV_SLEEP          ?= 2

wait-for-dev: ## Wait for the dev service to be ready on port $(DEV_PORT).
	@echo "Waiting for dev service to be ready on port $(DEV_PORT)..."
	@i=0; \
	while [ $$i -lt $(WAIT_FOR_DEV_MAX_TRIES) ]; do \
		if curl -fsS http://$(WEBSITE_DOMAIN):$(DEV_PORT) >/dev/null 2>&1; then \
			printf '\n✅ Dev service is up and running!\n'; \
			exit 0; \
		fi; \
		printf "."; \
		sleep $(WAIT_FOR_DEV_SLEEP); \
		i=$$((i+1)); \
	done; \
	printf '\n❌ Timed out waiting for the dev service after %s seconds\n' \
		"$$(($(WAIT_FOR_DEV_MAX_TRIES) * $(WAIT_FOR_DEV_SLEEP)))"; \
	$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_DEV_FILE) logs --tail=50 dev || true; \
	exit 1

create-temp-dev-container-dind: ## Create a temporary dev container for DIND testing (TEMP_CONTAINER_NAME required)
	$(call REQUIRE_ENV_VAR,TEMP_CONTAINER_NAME,my-container)
	@echo "🧹 Cleaning old temp container $(TEMP_CONTAINER_NAME)..."
	@docker rm -f "$(TEMP_CONTAINER_NAME)" 2>/dev/null || true
	@echo "🚀 Starting temp dev container $(TEMP_CONTAINER_NAME)..."
	$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_DEV_FILE) run -d --name "$(TEMP_CONTAINER_NAME)" --entrypoint sh dev -lc 'sleep infinity'

copy-source-to-container-dind: ## Copy source code to container for DIND testing (TEMP_CONTAINER_NAME required)
	$(call REQUIRE_ENV_VAR,TEMP_CONTAINER_NAME,my-container)
	@echo "📂 Copying source into temp container $(TEMP_CONTAINER_NAME)..."
	# Use tar streaming with excludes to avoid docker cp EOF/tar issues on macOS
	$(call EXEC_IN_CONTAINER,TEMP_CONTAINER_NAME,mkdir -p /app)
	@echo "   ↪️  Creating archive stream (excluding heavy/transient dirs)..."
	@tar -cf - \
		--exclude="./.git" \
		--exclude="./node_modules" \
		--exclude="./.next" \
		--exclude="./out" \
		--exclude="./coverage" \
		--exclude="./playwright-report" \
		--exclude="./test-results" \
		./ \
		| docker exec -i "$(TEMP_CONTAINER_NAME)" sh -lc 'tar -xf - -C /app'

install-deps-in-container-dind: ## Install dependencies in container for DIND testing (TEMP_CONTAINER_NAME required)
	$(call REQUIRE_ENV_VAR,TEMP_CONTAINER_NAME,my-container)
	@echo "📦 Installing deps in container $(TEMP_CONTAINER_NAME)..."
	$(call EXEC_IN_CONTAINER,TEMP_CONTAINER_NAME,cd /app && npm install -g bun@1.4.4 && bun install --frozen-lockfile)

run-unit-tests-dind: ## Run unit tests in DIND container (TEMP_CONTAINER_NAME required)
	$(call REQUIRE_ENV_VAR,TEMP_CONTAINER_NAME,my-container)
	@echo "🧪 Running client-side tests in container $(TEMP_CONTAINER_NAME)..."
	$(call EXEC_IN_CONTAINER,TEMP_CONTAINER_NAME,cd /app && make test-unit-client EXEC_MODE=host)
	@echo "🧪 Running server-side tests in container $(TEMP_CONTAINER_NAME)..."
	$(call EXEC_IN_CONTAINER,TEMP_CONTAINER_NAME,cd /app && make test-unit-server EXEC_MODE=host)

run-mutation-tests-dind: ## Run mutation tests in DIND container (TEMP_CONTAINER_NAME required)
	$(call REQUIRE_ENV_VAR,TEMP_CONTAINER_NAME,my-container)
	@echo "🧬 Running Stryker mutation tests in container $(TEMP_CONTAINER_NAME)..."
	$(call EXEC_IN_CONTAINER,TEMP_CONTAINER_NAME,cd /app && bun x stryker run)

run-eslint-tests-dind: ## Run ESLint tests in DIND container (TEMP_CONTAINER_NAME required)
	$(call REQUIRE_ENV_VAR,TEMP_CONTAINER_NAME,my-container)
	@echo "🔍 Running ESLint in container $(TEMP_CONTAINER_NAME)..."
	$(call EXEC_IN_CONTAINER,TEMP_CONTAINER_NAME,cd /app && make lint-next EXEC_MODE=host)

run-typescript-tests-dind: ## Run TypeScript tests in DIND container (TEMP_CONTAINER_NAME required)
	$(call REQUIRE_ENV_VAR,TEMP_CONTAINER_NAME,my-container)
	@echo "🔍 Running TypeScript check in container $(TEMP_CONTAINER_NAME)..."
	$(call EXEC_IN_CONTAINER,TEMP_CONTAINER_NAME,cd /app && make lint-tsc EXEC_MODE=host)

run-markdown-lint-tests-dind: ## Run Markdown linting tests in DIND container (TEMP_CONTAINER_NAME required)
	$(call REQUIRE_ENV_VAR,TEMP_CONTAINER_NAME,my-container)
	@echo "🔍 Running Markdown linting in container $(TEMP_CONTAINER_NAME)..."
	$(call EXEC_IN_CONTAINER,TEMP_CONTAINER_NAME,cd /app && make lint-md EXEC_MODE=host)

run-deps-lint-tests-dind: ## Run dependency-cruiser tests in DIND container (TEMP_CONTAINER_NAME required)
	$(call REQUIRE_ENV_VAR,TEMP_CONTAINER_NAME,my-container)
	@echo "🔍 Running dependency-cruiser in container $(TEMP_CONTAINER_NAME)..."
	$(call EXEC_IN_CONTAINER,TEMP_CONTAINER_NAME,cd /app && make lint-deps EXEC_MODE=host)

create-k6-helper-container-dind: ## Create a detached K6 helper container for DIND testing (K6_HELPER_NAME required)
	$(call REQUIRE_ENV_VAR,K6_HELPER_NAME,my-k6-helper)
	@echo "🧹 Cleaning old K6 helper container $(K6_HELPER_NAME)..."
	@docker rm -f "$(K6_HELPER_NAME)" 2>/dev/null || true
	@echo "🚀 Starting K6 helper container $(K6_HELPER_NAME)..."
	$(DOCKER_COMPOSE) $(COMMON_HEALTHCHECKS_FILE) $(DOCKER_COMPOSE_TEST_FILE) --profile load run -d \
		--name "$(K6_HELPER_NAME)" --entrypoint sh k6 -lc 'tail -f /dev/null'

build-k6: $(ECR_MIRROR_PREREQ) ## Build K6 load testing container
	@echo "🔨 Building K6 container image..."
	$(DOCKER_COMPOSE) $(COMMON_HEALTHCHECKS_FILE) $(DOCKER_COMPOSE_TEST_FILE) --profile load build k6

run-load-tests-dind: ## Run K6 load tests in DIND container without starting services (K6_HELPER_NAME required)
	$(call REQUIRE_ENV_VAR,K6_HELPER_NAME,my-k6-helper)
	@echo "⚡ Running K6 load tests in container $(K6_HELPER_NAME)..."
	docker exec -w /loadTests "$(K6_HELPER_NAME)" k6 run \
		--summary-trend-stats="avg,min,med,max,p(95),p(99)" \
		--out "web-dashboard=period=1s&export=/loadTests/results/homepage.html" /loadTests/homepage.js


build: ## A tool build the project
	$(DOCKER_COMPOSE) build

# Wrapped in `sh -c` because NEXT_BUILD_CMD is a compound `a && b`: without it the
# executor would take only the first command and run the second on the host.
build-analyze: ## Build production bundle and launch bundle-analyzer report (ANALYZE=true)
	$(DEV_READY) $(PM_EXEC) sh -c 'ANALYZE=true $(NEXT_BUILD_CMD)'

# `--build-arg COMMIT_SHA` threads the commit into the image build (see the Dockerfile
# comment); `out/version.json` is written separately, on the host, from the same
# git-derived value, because the Docker build stage has no `.git` to compute it from
# (issue #325, docs/adr/0010-build-and-release-provenance.md). `mkdir -p ./out` runs
# before the redirect rather than relying on `docker cp` to have created the directory,
# so this step is real even when `docker` is stubbed out (tests/bats/makefile_targets.bats).
build-out: $(ECR_MIRROR_PREREQ) ## Build production artifacts to ./out directory
	@echo "🏗️ Building production Docker image..."
	docker build -t next-build -f Dockerfile --target production$(ECR_MIRROR_BUILD_FLAGS) \
		--build-arg COMMIT_SHA=$$(git rev-parse HEAD 2>/dev/null || echo unknown) .
	@container_id=$$(docker create next-build) && \
	rm -rf ./out && \
	docker cp $$container_id:/app/out ./ && \
	docker rm $$container_id && \
	mkdir -p ./out && \
	command -v jq >/dev/null 2>&1 || { echo "build-out: jq is required to write out/version.json" >&2; exit 1; } && \
	commit="$$(git rev-parse HEAD 2>/dev/null || echo unknown)" && \
	built_at="$$(date -u +%Y-%m-%dT%H:%M:%SZ)" && \
	jq -cn --arg version "$$(jq -r '.version' package.json)" --arg commit "$$commit" --arg builtAt "$$built_at" \
		'{version: $$version, commit: $$commit, builtAt: $$builtAt}' > ./out/version.json && \
	echo "✅ Build artifacts extracted to ./out directory"

# ===== The static-web-server image (S19.7, docs/serving.md "The image") =====
# `build-image` builds the Dockerfile's LAST stage (the GHCR static-web-server image) for
# linux/amd64 and loads it into the local daemon. The predecessor is the lineage head recorded
# in the release file (the digest `release-pr.yml` last merged), pulled as the `predecessor`
# build context so the image also carries the hashed chunks of the previous two builds; with no
# release file, or SERVING_PREDECESSOR= (empty), the image holds only its own chunks. A
# predecessor is the default locally and opt-in for pull-request builds: image-testing.yml
# builds with SERVING_PREDECESSOR= because a PR image is never released. Set
# SERVING_PREDECESSOR to a `<ref>@sha256:<digest>` to build against another predecessor.
# Add SERVING_PREDECESSOR_ABORTED=1 when the predecessor never took user traffic (builder flag
# `--predecessor-aborted`).
# Host-only: it needs the host Docker and buildx.
SERVING_IMAGE                ?= website-sws:local
SERVING_IMAGE_REPOSITORY     ?= ghcr.io/vilnacrm-org/website
SERVING_RELEASE_FILE         ?= deploy/chart/release.yaml
# Read on first use and then fixed for the whole run, so the build context and the recorded
# digest always come from the same read of the release file.
SERVING_PREDECESSOR_DIGEST    = $(eval SERVING_PREDECESSOR_DIGEST := $(shell sed -n 's/^[[:space:]]*digest:[[:space:]]*\(sha256:[0-9a-f]\{64\}\)[[:space:]]*$$/\1/p' "$(SERVING_RELEASE_FILE)" 2>/dev/null | head -n 1))$(SERVING_PREDECESSOR_DIGEST)
SERVING_PREDECESSOR          ?= $(if $(SERVING_PREDECESSOR_DIGEST),$(SERVING_IMAGE_REPOSITORY)@$(SERVING_PREDECESSOR_DIGEST))
SERVING_PREDECESSOR_ABORTED  ?=
unexport SERVING_IMAGE SERVING_PREDECESSOR SERVING_PREDECESSOR_ABORTED

build-image: $(ECR_MIRROR_PREREQ) ## Build the linux/amd64 static-web-server image $(SERVING_IMAGE) with the retained chunks of the previous builds (S19.7) — host-only
	docker buildx build --platform linux/amd64 --load -t "$(SERVING_IMAGE)" -f Dockerfile$(ECR_MIRROR_BUILD_FLAGS) \
		--build-arg COMMIT_SHA=$$(git rev-parse HEAD 2>/dev/null || echo unknown) \
		--build-arg SOURCE_DATE=$$(TZ=UTC git show -s --date=format-local:%Y-%m-%dT%H:%M:%SZ --format=%cd HEAD 2>/dev/null) \
		$(if $(SERVING_PREDECESSOR),--build-context "predecessor=docker-image://$(SERVING_PREDECESSOR)" --build-arg "PREDECESSOR_DIGEST=$(lastword $(subst @, ,$(SERVING_PREDECESSOR)))" $(if $(SERVING_PREDECESSOR_ABORTED),--build-arg "PREDECESSOR_ABORTED=1")) \
		.

# Runs the image read-only as 65532 and probes it (scripts/ci/test-image.sh): declared user and
# port, /health, the routes, then the serving spec against the container and a Traefik edge.
# The script has port defaults of its own (18082/18083, beside a running `make start-serving`),
# so only a port that the caller set, on the command line or in the environment, is passed on.
SERVING_TEST_PORTS = $(foreach port,SERVING_DIRECT_PORT SERVING_EDGE_PORT,$(if $(filter environment command,$(origin $(port))),$(port)="$($(port))"))
test-image: ## Run the container test against $(SERVING_IMAGE): read-only root, uid 65532, route probes, the serving spec (S19.7) — host-only
	env $(SERVING_TEST_PORTS) bash scripts/ci/test-image.sh "$(SERVING_IMAGE)"

# The website's Helm chart (S19.5, docs/helm-chart.md). It fails while the library chart has no
# published digest; VILNA_SERVICE_CHART_DIR=<bootstrap-infrastructure>/charts/vilna-service tests
# against a local copy instead (never in CI). Host-only: it needs helm and helm-unittest.
test-chart: ## Lint, unit-test and render deploy/chart and check it against the platform admission rules (S19.5) — host-only
	bash scripts/ci/test-chart.sh

# Host-only, CI-only (ECR_MIRROR=probe|always; see the ECR_MIRROR block above and
# ADR 0014). Rewrites all three artifacts on every call and, unless
# ECR_MIRROR_KEEP_VERDICTS=1, forgets the previous verdicts so a retry re-probes.
ecr-mirror-overrides: ## Probe ECR Public and write the digest-pinned mirror overrides the CI image builds read (ECR_MIRROR=probe|always)
	@[ -n "$(ECR_MIRROR_PREREQ)" ] || { echo "ecr-mirror-overrides: set ECR_MIRROR=probe or ECR_MIRROR=always" >&2; exit 1; }
	@mkdir -p "$(ECR_MIRROR_DIR)"
	@[ "$(ECR_MIRROR_KEEP_VERDICTS)" = 1 ] || rm -f "$(ECR_MIRROR_VERDICTS)"
	ECR_MIRROR_VERDICTS="$(ECR_MIRROR_VERDICTS)" $(ECR_MIRROR_SCRIPT) compose-override $(ECR_MIRROR_PROBE_FLAG) "$(ECR_MIRROR_TEST_OVERRIDE)" docker-compose.test.yml
	ECR_MIRROR_VERDICTS="$(ECR_MIRROR_VERDICTS)" $(ECR_MIRROR_SCRIPT) compose-override $(ECR_MIRROR_PROBE_FLAG) "$(ECR_MIRROR_MEMLEAK_OVERRIDE)" docker-compose.memory-leak.yml
	ECR_MIRROR_VERDICTS="$(ECR_MIRROR_VERDICTS)" $(ECR_MIRROR_SCRIPT) contexts $(ECR_MIRROR_PROBE_FLAG) Dockerfile > "$(ECR_MIRROR_BUILD_CONTEXTS).tmp"
	@mv "$(ECR_MIRROR_BUILD_CONTEXTS).tmp" "$(ECR_MIRROR_BUILD_CONTEXTS)"

# `mjs` is in the glob deliberately: the Node CLI helpers under scripts/ are
# excluded from qlty (see .qlty/qlty.toml — they sit outside eslint.config.mjs's
# scope), so without this nothing would check their formatting and they would
# have to be hand-run through Prettier. Every tracked .mjs is already clean, so
# this adds coverage without churn.
format: ## This command executes Prettier formatting
	$(DEV_READY) $(PRETTIER_BIN) "**/*.{js,jsx,mjs,ts,tsx,json,css,scss,md}" --write --ignore-path .prettierignore

lint-next: ## This command executes ESLint
	$(DEV_READY) $(PM_EXEC) $(ESLINT_BIN)

lint-tsc: ## This command executes Typescript linter
	$(DEV_READY) $(PM_EXEC) $(TS_BIN)

lint-md: ## This command executes Markdown linter
	$(DEV_READY) $(MARKDOWNLINT_BIN) $(MD_LINT_ARGS) "**/*.md"

# DELIBERATELY HOST-ONLY — no $(PM_EXEC), in either EXEC_MODE.
# The container runs as root, and writing this gitignored file from inside it
# creates it root-owned in the bind-mounted worktree. `start-prod` regenerates
# the same file on the host (the e2e/visual/memory-leak/load stacks have no dev
# container to reach into), and a host `node` then fails with EACCES on the
# root-owned file — breaking every prod-stack suite for that developer until
# they sudo-remove it. The generator imports nothing outside node:fs/node:path,
# so running it on the host needs no node_modules and no package manager.
generate-localization: ## Regenerate the gitignored pages/i18n/localization.json bundle (#328) — host-only
	node scripts/generateLocalization.mjs

# Host-only and dependency-free for the same reasons as lint-pins and
# generate-localization above: the generator imports nothing outside
# node:fs/node:path, so it needs no node_modules and no dev image, and it reads
# `pages/` from the worktree — a copy baked into an image would only ever be
# stale. Deliberately NOT in the `lint` aggregate: this recipe WRITES
# config/routes.json, and a gate that rewrites the artifact it checks cannot
# fail. The drift gate is the hermetic Jest spec
# src/test/unit/routes/route-manifest.test.ts, which already runs in the client
# suite; the generator's own `--check` flag (verify-only, non-zero on drift) is
# the same check for a shell caller.
# ROUTE_MANIFEST_CHECK=1 selects the generator's verify-only `--check` mode. It is
# a Make variable rather than a passed-through flag because GNU Make parses a
# trailing `--check` on the command line as its own option, never as a target
# argument, so `make generate-routes --check` fails before this recipe runs.
generate-routes: ## Regenerate config/routes.json from pages/ (issue #333) — host-only; ROUTE_MANIFEST_CHECK=1 verifies instead of writing
	@node scripts/ci/generate-route-manifest.mjs $(if $(filter 1 true TRUE,$(ROUTE_MANIFEST_CHECK)),--check)

# Host-only and dependency-free for the same reasons as generate-routes above, and
# deliberately NOT in the `lint` aggregate for the same reason: this recipe WRITES
# public/sitemap.xml, and a gate that rewrites the artifact it checks cannot fail. The
# drift gate is the hermetic Jest spec src/test/unit/seo/sitemap.test.ts, which already
# runs in the client suite; SITEMAP_CHECK=1 selects the generator's verify-only `--check`
# mode for a shell caller. It is a Make variable rather than a passed-through flag because
# GNU Make parses a trailing `--check` on the command line as its own option, never as a
# target argument.
generate-sitemap: ## Regenerate public/sitemap.xml from config/routes.json (issue #339) — host-only; SITEMAP_CHECK=1 verifies instead of writing
	@node scripts/ci/generate-sitemap.mjs $(if $(filter 1 true TRUE,$(SITEMAP_CHECK)),--check)

# ===== Static-server configuration and local serving stack (S19.3, docs/serving.md) =====
# generate-serving-config WRITES config/serving/* from config/serving-policy.json,
# config/routes.json and config/security-headers.json. Host-only like generate-sitemap above
# (the compose check parses YAML with js-yaml, so it needs the host's node_modules; the
# generator core itself imports nothing, which keeps build-served-root install-free), and the same Make-variable spelling of `--check` for the same
# reason. Unlike the sitemap it IS gated: lint-serving-config is the verify-only run (it
# writes nothing, so it cannot repair the artefact it checks) and belongs in `lint` and
# CI_LINT_TARGETS; the writer itself never does. lint-serving-config needs js-yaml, so like
# lint-workflow-pins it goes through the package manager and obeys EXEC_MODE.
generate-serving-config: ## Regenerate config/serving/* (server config + 404 document) from the policy — host-only; SERVING_CONFIG_CHECK=1 verifies instead of writing (S19.3)
	@node scripts/ci/generate-serving-config.mjs $(if $(filter 1 true TRUE,$(SERVING_CONFIG_CHECK)),--check)

lint-serving-config: ## Fail when the committed config/serving/* differs from what the generator emits (S19.3)
	@$(DEV_READY) $(PM_EXEC) node scripts/ci/generate-serving-config.mjs --check

# The served root is the allow-listed subset of $(OUT_DIR) plus the retained hashed chunks of
# earlier releases, with its listing verified and the retention manifest written beside it
# (T19.3.5). The CLI refuses a non-empty destination, so the recipe clears it first
# (clear-served-root.sh, which refuses a path that overlaps the export). The
# release id and its date come from HEAD, overridable for a build outside a git checkout;
# the predecessor flags of the CLI are added by the image build (S19.7), not here.
SERVING_DIR            ?= .serving
SERVING_SITE           ?= $(SERVING_DIR)/site
SERVING_MANIFEST       ?= $(SERVING_DIR)/retention-manifest.json
SERVING_RELEASE        ?= $(shell git rev-parse HEAD 2>/dev/null)
SERVING_RELEASE_DATE   ?= $(shell TZ=UTC git show -s --date=format-local:%Y-%m-%dT%H:%M:%SZ --format=%cd HEAD 2>/dev/null)
# The compose inputs travel on the command line (`env`), never through a bare `export`: an
# exported SERVING_*_PORT would leak into nested makes (bats, test-bats) and pin the recipes
# under test.
SERVING_COMPOSE         = env SERVING_SITE_ABS="$(SERVING_SITE_ABS)" SERVING_DIRECT_PORT="$(SERVING_DIRECT_PORT)" SERVING_EDGE_PORT="$(SERVING_EDGE_PORT)" $(DOCKER_COMPOSE) -f docker-compose.serving.yml$(call ecr_mirror_file,$(SERVING_EDGE_OVERRIDE))
# The edge image that answered, when ECR_MIRROR is on (scripts/ci/edge-image.sh).
SERVING_EDGE_OVERRIDE   = $(ECR_MIRROR_DIR)/serving.compose.json
# Host ports of the two layers. docker-compose.serving.yml interpolates SERVING_SITE_ABS (the
# absolute form of SERVING_SITE) and these ports, so an override reaches the stack and the readiness/spec URLs below alike. The URLs can
# still be overridden alone to aim the spec at another deployment (the k3d run of S19.5).
SERVING_DIRECT_PORT    ?= 18080
SERVING_EDGE_PORT      ?= 18081
# The URLs are plain `=` derived from the ports: the ports are the override point, and an
# inherited SERVING_*_URL from a parent make (the bare `export` above) cannot pin them.
SERVING_DIRECT_URL      = http://127.0.0.1:$(SERVING_DIRECT_PORT)
SERVING_EDGE_URL        = http://127.0.0.1:$(SERVING_EDGE_PORT)
# Compose resolves a relative bind source against its own project directory and treats a
# bare `dir/site` (no `./`) as a named volume, so it gets the absolute path.
SERVING_SITE_ABS        = $(abspath $(SERVING_SITE))
unexport SERVING_SITE_ABS SERVING_DIRECT_PORT SERVING_EDGE_PORT
# Release identity and URLs are recipe inputs only; the bare `export` must not leak them into
# nested makes (bats, test-bats) where they would pin the recipes under test.
unexport SERVING_RELEASE SERVING_RELEASE_DATE SERVING_DIRECT_URL SERVING_EDGE_URL SERVING_SITE
SERVING_WAIT_TRIES     ?= 60
# Bound each readiness probe, as wait-for-prod does: a listener that accepts and never answers
# would otherwise block the first curl and SERVING_WAIT_TRIES would never be reached.
SERVING_PROBE_CONNECT_TIMEOUT ?= 5
SERVING_PROBE_MAX_TIME ?= 10

build-served-root: ## Build the static-server root (.serving/site) and its retention manifest from ./out (S19.3) — host-only
	@test -d "$(OUT_DIR)" || { echo "build-served-root: $(OUT_DIR)/ is missing; run 'make build-out' first" >&2; exit 1; }
	@[ -n "$(SERVING_RELEASE)" ] && [ -n "$(SERVING_RELEASE_DATE)" ] || { echo "build-served-root: no git HEAD to name the release; pass SERVING_RELEASE and SERVING_RELEASE_DATE" >&2; exit 1; }
	./scripts/ci/clear-served-root.sh "$(OUT_DIR)" "$(SERVING_SITE)" "$(SERVING_MANIFEST)"
	node scripts/ci/build-served-root.mjs "$(OUT_DIR)" "$(SERVING_SITE)" --manifest "$(SERVING_MANIFEST)" --release "$(SERVING_RELEASE)" --release-date "$(SERVING_RELEASE_DATE)"

build-preview: build-served-root ## Build the folder of a preview, .serving/preview, from ./out (S36.20) — host-only; publishes nothing
	rm -rf .serving/preview
	node scripts/ci/build-preview.mjs "$(SERVING_SITE)" .serving/preview

# Host-only in either EXEC_MODE: the stack publishes on the host's loopback (compose creates
# no network; docker-compose.serving.yml explains why), which neither the dev nor the
# Playwright container can reach. /health is the server's own probe, asked of the direct layer
# only: the edge hides it behind the 404 shape, so the edge is proven by a real page.
serving-edge-image: ## Pull the Traefik edge, from its digest-identical mirror when ECR Public refuses it, and write the Compose override that start-serving reads (ECR_MIRROR=probe|always)
	@mkdir -p "$(ECR_MIRROR_DIR)"
	@image="$$(ECR_MIRROR="$(ECR_MIRROR)" bash scripts/ci/edge-image.sh)" && \
		printf '{"services":{"edge":{"image":"%s"}}}\n' "$$image" > "$(SERVING_EDGE_OVERRIDE)"

start-serving: $(if $(ECR_MIRROR_PREREQ),serving-edge-image) ## Start the local static server (127.0.0.1:18080) and its Traefik edge (127.0.0.1:18081), then wait for /health (direct) and /robots.txt (edge) (S19.3) — host-only
	@test -d "$(SERVING_SITE)" || { echo "start-serving: $(SERVING_SITE)/ is missing; run 'make build-served-root' first" >&2; exit 1; }
	$(SERVING_COMPOSE) up -d --force-recreate
	@for probe in "$(SERVING_DIRECT_URL)/health" "$(SERVING_EDGE_URL)/robots.txt"; do \
		tries=0; \
		until curl -fsS --connect-timeout $(SERVING_PROBE_CONNECT_TIMEOUT) --max-time $(SERVING_PROBE_MAX_TIME) "$$probe" >/dev/null 2>&1; do \
			tries=$$((tries + 1)); \
			if [ "$$tries" -ge "$(SERVING_WAIT_TRIES)" ]; then \
				echo "start-serving: $$probe did not answer after $(SERVING_WAIT_TRIES) tries" >&2; \
				$(SERVING_COMPOSE) logs --no-color >&2 || true; \
				exit 1; \
			fi; \
			sleep 1; \
		done; \
		echo "✅ $$probe"; \
	done
	@echo "Open http://website.localhost:$(SERVING_EDGE_PORT)/ (every *.localhost name is this machine)"

stop-serving: ## Stop the local static server and its edge (S19.3) — host-only
	$(SERVING_COMPOSE) down

# Request-only (raw node:http, no browser), so it runs with the host's Playwright runner
# whatever EXEC_MODE says, against the URLs start-serving published. The spec records what
# it observed in test-results/serving-observed.json.
test-serving: ## Run the live-server regression spec against the local static server and edge (S19.3) — host-only (needs host node_modules and Playwright)
	env SERVING_DIRECT_URL="$(SERVING_DIRECT_URL)" SERVING_EDGE_URL="$(SERVING_EDGE_URL)" SERVING_SITE_ROOT="$(SERVING_SITE)" $(PLAYWRIGHT_BIN) test $(TEST_DIR_SERVING) --project=serving

.PHONY: build-suite-images save-suite-images load-suite-images build-image test-image test-chart lint lint-api-versions lint-headers lint-headers-live lint-docker-policy lint-security-txt lint-placeholders lint-legal-facts lint-env-domains lint-prod-guardrails lint-pins lint-workflow-pins lint-runtime-config render-runtime-config lint-serving-config

# The user-service inventory invariant (issue #381, F4): every consumer of the
# upstream contracts — the GraphQL schema behind the Apollo mock and the OpenAPI
# spec behind /swagger — must derive from the single USER_SERVICE_VERSION pin.
# Unlike lint-contracts this check is HERMETIC (no network, no Docker), so it
# belongs in the `lint` aggregate and in CI_LINT_TARGETS: the drift that produced
# the defect (docs on v2.6.0, GraphQL on v2.4.1) is caught on every PR.
lint-api-versions: ## Verify OpenAPI and GraphQL reference the same pinned user-service release
	$(DEV_READY) $(PM_EXEC) node scripts/contracts/check-api-versions.mjs

# `@vilnacrm/ui-toolkit` is a GitHub release tarball, and the bun.lock entry of
# the pinned v0.5.0 has NO `sha512`, so the lockfile carries no integrity evidence
# and osv-scanner cannot key the entry either. This gate is the only local proof
# that the installed bytes are the reviewed bytes. Hermetic like
# lint-api-versions above — no network, no host binary — so it belongs in the
# `lint` aggregate and in CI_LINT_TARGETS rather than on a nightly.
lint-ui-toolkit: ## Verify the installed @vilnacrm/ui-toolkit matches the committed SHA-256 digests
	$(DEV_READY) $(PM_EXEC) node scripts/verifyUiToolkit.cli.mjs

# The networked half: refreshes the digests from whatever is installed. Run it
# only after re-reviewing a new release, never to clear a red lint-ui-toolkit.
update-ui-toolkit: ## Refresh config/ui-toolkit-checksums.json from the installed package
	$(DEV_READY) $(PM_EXEC) node -e "import('./scripts/verifyUiToolkit.mjs').then(async m => { const { writeFileSync } = await import('node:fs'); writeFileSync(m.CHECKSUMS_PATH, JSON.stringify(m.buildChecksumsFile(), null, 2) + '\n'); process.stdout.write('refreshed ' + m.CHECKSUMS_PATH + '\n'); })"

lint-deps: generate-localization ## Validate architecture/import boundaries with dependency-cruiser
	$(DEV_READY) $(PM_EXEC) $(DEPCRUISE_BIN) src pages tests --config .dependency-cruiser.js

# Runs through the package manager like the other node gates, so it obeys
# EXEC_MODE: in container mode it executes inside the dev image the rest of the
# lint lane already uses, rather than needing a host node_modules.
lint-headers: ## Verify the security-header policy (config/security-headers.json) and the generated server and edge rules that carry it
	$(DEV_READY) $(PM_EXEC) node scripts/ci/lint-headers.mjs

# The live half of lint-headers (S19.4). Outside the `lint` aggregate and CI_LINT_TARGETS, because
# it asks a running stack: `make start-serving` on the host, or the image under test
# (scripts/ci/test-image.sh). Host-only like test-serving, and it needs both layers.
lint-headers-live: ## Compare the answers of the running static server and its edge with the header and cache policy (S19.4) — host-only (needs host node_modules and `make start-serving`)
	node scripts/ci/lint-headers.mjs --live "$(SERVING_DIRECT_URL)" "$(SERVING_EDGE_URL)"

# Host-only by nature, in either EXEC_MODE: it is a self-contained shell script
# that reads the Dockerfiles from the worktree, needs no node_modules, and the
# dev image it would exec into is itself one of the things it audits.
lint-docker-policy: ## Enforce the registry (no Docker Hub) + digest-pin policy on every Dockerfile
	./scripts/ci/lint-dockerfile-policy.sh

# Host-side by design, but unlike lint-metrics and lint-contracts this one DOES
# belong in the `lint` aggregate and CI_LINT_TARGETS: the script is
# dependency-free (so it also runs before `bun install`), needs no network, and
# reads repo files — the Dockerfiles — that the dev image would only ever see a
# stale copy of.
lint-pins: ## Verify the Node, Bun and Playwright pins agree across .nvmrc, package.json and the Dockerfiles
	node scripts/ci/check-version-pins.mjs

# The workflow half of the same invariant, split out by #447 because it is the
# one rule that must PARSE its input. Regex-scanning workflow YAML cost lint-pins
# seven spelling fixes in a single day and still judged ~38% of generated
# real-world-shaped inputs wrong against a parser oracle; js-yaml turns every one
# of those spellings back into the same document. Parsing needs node_modules, so
# unlike lint-pins this one runs through the package manager and obeys EXEC_MODE,
# exactly as lint-headers and lint-prod-guardrails do — the dev container binds
# this worktree, so it reads the live .github/workflows, not a baked copy.
lint-workflow-pins: ## Verify every workflow resolves Node through .nvmrc, by parsing the workflow YAML
	$(DEV_READY) $(PM_EXEC) node scripts/ci/check-workflow-pins.mjs

lint-security-txt: ## Validate the published RFC 9116 security.txt (fields + Expires runway)
	@bash scripts/ci/check-security-txt.sh

# Pure bash like lint-security-txt above, and for the same reasons in the
# `lint` aggregate: it reads only committed files (src/ minus the specs, pages/,
# public/, the env files Next inlines at build time, and README.md) for the
# template placeholders that once shipped -- the G-XYZ analytics id, the
# yourserver.io API host, the uk-deploy.vercel.app sitemap origin, the
# frontend-ssr-template links (issue #327). It joins CI_LINT_TARGETS too, like
# lint-pins: dependency-free, so the parallel ci-lint runner can fan it out
# without a package manager, and the files it reads are worktree files.
# A red run is fixed by replacing the value the hit names, never by editing the
# token list in scripts/ci/check-placeholders.sh.
lint-placeholders: ## Fail on template placeholder tokens in the shipped sources, env files and README (issue #327)
	@bash scripts/ci/check-placeholders.sh

# Not a member of `lint`: only the owner can fill a gap in the facts, and a gap must not stop the Git
# hooks of everybody. static-testing.yml runs it on every pull request.
lint-legal-facts: ## Fail while a fact about the operator is missing from the privacy policy or the terms (host-only; a step of static-testing.yml)
	@node scripts/ci/check-legal-facts.mjs

# One image serves every environment, so src/, pages/, public/ and deploy/ may name an environment's
# domain only where the reasoned list in the script says so. Host-only and dependency-free, like
# lint-pins, and a member of `lint` and CI_LINT_TARGETS.
lint-env-domains: ## Fail on a hard-coded environment domain (vilnacrm.com, vilnacrmtest.com) outside the allow-list (S19.2)
	@node scripts/ci/lint-env-domains.mjs

lint-prod-guardrails: ## Enforce the production-safety invariants (privileged-workflow alerting, generated fail-closed server configuration, no source maps, masked credentials, AWS-retirement guard)
	$(DEV_READY) $(PM_EXEC) node scripts/ci/lint-prod-guardrails.mjs

# S19.1 runtime-config seam (docs/runtime-config.md). Scans `out/` BEFORE
# render-runtime-config.mjs runs for the literal legacy API origin and for any
# migrated NEXT_PUBLIC_* value still leaking into the static export. Not yet
# folded into the `lint`/CI_LINT_TARGETS aggregates documented in CLAUDE.md —
# that is a deliberate, separately-reviewed follow-up, not an oversight.
OUT_DIR ?= out

# The leak-check vars are injected with `env` INSIDE the executor, exactly like
# MUTATION_SHARD_INDEX above: `docker compose exec` does not inherit the host's own
# environment, so in the default container EXEC_MODE a `VAR=v` prefix in front of
# $(PM_EXEC) would bind the variable to the host docker CLI process and never reach the
# script, leaving it unable to see a value this gate exists to catch.
#
# Each one is forwarded only when `$(origin NAME)` is `environment`/`environment override`
# (the caller's shell exported it) or `command line` (`make ... NAME=v`) -- never `file`.
# `scripts/lint-runtime-config.mjs` scans `.env`, `.env.local`, `.env.production` and
# `.env.production.local` under its own cwd itself (`collectLeakCheckCandidates`), each one
# independently and with no precedence merge (issue #571 pass 13), so a `file`-origin value
# -- one Make picked up through its own `include .env` / `-include .env.production` chain,
# whose ordering (`.env.development`/`.env.ci` can beat `.env.production` there, unlike a
# real `next build`) has no bearing on what the script itself reads -- would only be a
# second, redundant way to hand the script a candidate it already finds on its own. Only a
# value the caller genuinely supplied (a shell export or a `make` command line) is not
# something the script could discover by reading those four files, so only that is still
# forwarded; in host `EXEC_MODE` an inherited `export` the caller's shell set is forwarded
# the same way and the script treats it as one more candidate among the ones it reads
# itself, never as an authoritative override.
#
# Forwarded as `NAME="$$NAME"`, never `NAME="$(NAME)"` (issue #571 pass 19 item 2): the
# latter has Make itself substitute the value into the recipe's command line, so the
# recipe's own shell re-parses whatever that value contains -- a DSN carrying a literal
# `"` loses it there. `NAME="$$NAME"` instead has Make write a literal `$NAME` into the
# command line, which the recipe's shell then expands as an ordinary parameter expansion
# of a variable the blanket `export` above already placed in ITS OWN environment with the
# value untouched by any shell's parsing; a parameter expansion inside double quotes never
# re-interprets the characters it substitutes. (Make's own expansion of a literal `$` in
# an exported value is a separate, documented limit this does not touch: this trick only
# protects what Make hands to the shell, not what Make itself read out of the makefile.)
#
# The same trick protects the positional `OUT_DIR` argument below (and
# `RUNTIME_CONFIG_TARGET_DIR` on render-runtime-config, further down): both are forwarded as
# `"$$OUT_DIR"`/`"$$RUNTIME_CONFIG_TARGET_DIR"`, never `"$(OUT_DIR)"`, so a path containing a
# space or an embedded `"` (e.g. `build"archive`) still reaches the script as the one argument
# it is, rather than being torn apart by the recipe shell re-parsing a raw textual
# substitution. The bare `export` directive above the dotenv chain already puts both
# variables into the recipe's own shell environment -- `OUT_DIR` via its `?=` default below,
# `RUNTIME_CONFIG_TARGET_DIR` via whatever origin (environment or command line) supplied it --
# so no further wiring is needed for either to be visible there.
lint-runtime-config: ## Fail if a build-time env value or the legacy API origin leaked into out/ (S19.1)
	$(DEV_READY) $(PM_EXEC_ENV) \
		$(if $(filter environment% command line,$(origin NEXT_PUBLIC_GRAPHQL_API_URL)),NEXT_PUBLIC_GRAPHQL_API_URL="$$NEXT_PUBLIC_GRAPHQL_API_URL") \
		$(if $(filter environment% command line,$(origin NEXT_PUBLIC_API_URL)),NEXT_PUBLIC_API_URL="$$NEXT_PUBLIC_API_URL") \
		$(if $(filter environment% command line,$(origin NEXT_PUBLIC_DEVELOPMENT_API_URL)),NEXT_PUBLIC_DEVELOPMENT_API_URL="$$NEXT_PUBLIC_DEVELOPMENT_API_URL") \
		$(if $(filter environment% command line,$(origin NEXT_PUBLIC_SENTRY_DSN)),NEXT_PUBLIC_SENTRY_DSN="$$NEXT_PUBLIC_SENTRY_DSN") \
		$(if $(filter environment% command line,$(origin NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE)),NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE="$$NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE") \
		$(if $(filter environment% command line,$(origin NEXT_PUBLIC_GA_MEASUREMENT_ID)),NEXT_PUBLIC_GA_MEASUREMENT_ID="$$NEXT_PUBLIC_GA_MEASUREMENT_ID") \
		$(if $(filter environment% command line,$(origin NEXT_PUBLIC_FLAGS_URL)),NEXT_PUBLIC_FLAGS_URL="$$NEXT_PUBLIC_FLAGS_URL") \
		node scripts/lint-runtime-config.mjs "$$OUT_DIR"

# Container-start init step (T19.1.5): copies OUT_DIR into RUNTIME_CONFIG_TARGET_DIR
# and rewrites the runtime-config data block in every document from RUNTIME_*.
# Not part of any Docker build; this is the command the production container
# entrypoint runs, exposed here for local/dev convenience. Same $(PM_EXEC_ENV) reasoning
# as lint-runtime-config above: in container mode the RUNTIME_* values .env sets
# must be forwarded explicitly, or render-runtime-config.mjs sees them all unset. Same
# `NAME="$$NAME"` reasoning as lint-runtime-config above, too -- these are forwarded
# unconditionally (never gated on `$(origin)`) because render-runtime-config.mjs must see
# all of them, including a genuinely unset one, rather than treating "not forwarded" the same
# as "forwarded empty".
render-runtime-config: ## Render the runtime-config data block into RUNTIME_CONFIG_TARGET_DIR from RUNTIME_* (S19.1)
	$(DEV_READY) $(PM_EXEC_ENV) \
		RUNTIME_GRAPHQL_API_URL="$$RUNTIME_GRAPHQL_API_URL" \
		RUNTIME_SENTRY_DSN="$$RUNTIME_SENTRY_DSN" \
		RUNTIME_SENTRY_TRACES_SAMPLE_RATE="$$RUNTIME_SENTRY_TRACES_SAMPLE_RATE" \
		RUNTIME_ANALYTICS_ID="$$RUNTIME_ANALYTICS_ID" \
		RUNTIME_TRACE_PROPAGATION_TARGETS="$$RUNTIME_TRACE_PROPAGATION_TARGETS" \
		RUNTIME_SIGN_UP_ENABLED="$$RUNTIME_SIGN_UP_ENABLED" \
		RUNTIME_SWAGGER_REQUESTS_ENABLED="$$RUNTIME_SWAGGER_REQUESTS_ENABLED" \
		RUNTIME_FLAGS_URL="$$RUNTIME_FLAGS_URL" \
		RUNTIME_ENVIRONMENT="$$RUNTIME_ENVIRONMENT" \
		node scripts/render-runtime-config.mjs "$$OUT_DIR" "$$RUNTIME_CONFIG_TARGET_DIR"

# SEQUENTIAL, as the help string says: generate-localization must lead so eslint
# and tsc don't resolve a module that isn't written yet (it's also a lint-deps
# prerequisite, but that runs last). Parallelism comes from `make ci-lint`
# (scripts/ci/run-parallel.sh) as separate make processes, never `make -j`, whose
# prerequisite order isn't guaranteed and would race the generator's non-atomic
# write to pages/i18n/localization.json.
#
# lint-security-txt/prod-guardrails/pins/workflow-pins belong here (unlike
# lint-contracts/metrics) because all four are hermetic: committed files only, no
# network, no host binary. lint-prod-guardrails and lint-workflow-pins also join
# CI_LINT_TARGETS for the `node`+js-yaml the parallel runner provides;
# lint-security-txt is pure bash and stays out, like lint-deps. lint-pins, like
# lint-docker-policy, runs on the HOST in either EXEC_MODE — dependency-free
# `node` reading worktree Dockerfiles the dev image would only see stale — which
# is why its YAML half split into lint-workflow-pins (#447), the one that needs
# a node_modules import.
lint: generate-localization lint-next lint-tsc lint-md lint-deps lint-api-versions lint-ui-toolkit lint-docker-policy lint-headers lint-serving-config lint-security-txt lint-prod-guardrails lint-pins lint-workflow-pins lint-placeholders lint-env-domains ## Runs all linters: ESLint, TypeScript, Markdown, dependency-cruiser, the API version invariant, the Dockerfile registry/digest policy, the security-header gate, the generated server-config drift gate, the RFC 9116 security.txt gate, the production-safety guardrails, the version-pin drift gate, the workflow Node-pin gate, the placeholder-token gate and the environment-domain gate in sequence.

# Diverges from the npm-tool lint gates (lint-next/tsc/md/deps), same reason as
# lint-metrics below: not in `lint`/CI_LINT_TARGETS because the drift check
# re-fetches the pinned tag over the network, and static-testing.yml stays
# hermetic. CI surface is contract-testing.yml, on every PR. This target runs
# the full check including drift; for an offline, network-free run:
#   node scripts/contracts/lint-contracts.mjs --offline
lint-contracts: ## Validate the pinned user-service contracts: client GraphQL operations, the OpenAPI spectral baseline, and artifact drift
	$(DEV_READY) $(PM_EXEC) node scripts/contracts/lint-contracts.mjs

# Host-only (oasdiff is a Go binary absent from the dev image, so no $(PM_EXEC))
# and network (fetches the newest upstream release), so it's outside `lint` /
# CI_LINT_TARGETS the same way lint-contracts is. CI surface is
# openapi-drift.yml. Advisory by design — upstream drift isn't the PR author's
# fault, so the nightly files a tracking issue rather than reddening a check;
# `make test-contract` is the blocking gate. This is the human-facing surface:
# `make` collapses every recipe failure to exit 2, so it can't distinguish
# "breaking drift" (1) from "could not run" (2) — openapi-drift.yml calls the
# script directly for that fidelity. The script provisions its own pinned binary.
lint-openapi: ## Report breaking changes between the committed OpenAPI baseline and the newest upstream release (host-only, network; advisory)
	@OASDIFF_BIN="$(OASDIFF_BIN)" OASDIFF_VERSION="$(OASDIFF_VERSION)" \
	 OASDIFF_SHA256_LINUX="$(OASDIFF_SHA256_LINUX)" \
	 OPENAPI_BASELINE="$(OPENAPI_BASELINE)" \
	 USER_SERVICE_REPO="$(USER_SERVICE_REPO)" \
	 USER_SERVICE_SPEC_PATH="$(USER_SERVICE_SPEC_PATH)" \
	 bash scripts/ci/openapi-drift.sh

# The GraphQL half of the same pin, mirroring lint-openapi above: host-only
# (plain bash, no $(PM_EXEC)) and network (fetches the newest upstream SDL), so
# outside `lint`/CI_LINT_TARGETS; CI surface is the graphql-upstream-drift job in
# openapi-drift.yml. Advisory by design — the nightly files a tracking issue
# rather than reddening a check; `make lint-contracts` is the blocking GraphQL
# gate. Human-facing surface for the same exit-code-fidelity reason as
# lint-openapi: `make` collapses every failure to exit 2, so openapi-drift.yml
# calls the script directly to keep "breaking drift" (1) distinct from
# "could not run" (2).
lint-graphql-drift: ## Advisory: diff the committed GraphQL SDL snapshot against the newest upstream user-service release
	bash scripts/ci/graphql-drift.sh

update-contracts: $(DEV_PREREQ) ## Re-fetch the user-service contracts for the pinned USER_SERVICE_VERSION, refresh the spectral baseline and the artifact digests
	$(PM_EXEC) node scripts/fetchSwaggerSchema.mjs
	$(PM_EXEC) node scripts/fetchGraphqlSchema.mjs
	$(PM_EXEC) node scripts/contracts/lint-contracts.mjs --update-checksums
	$(PM_EXEC) node scripts/contracts/lint-contracts.mjs --update-baseline
	$(PRETTIER_BIN) "contracts/**/*.json" --write --ignore-path .prettierignore

# Host-only: rust-code-analysis is a Rust binary absent from the dev image, so
# this skips $(PM_EXEC) and runs on the host in both modes, outside `lint` /
# CI_LINT_TARGETS (neither can run the binary) — CI surface is its
# own step of static-testing.yml, and there is no run-*-dind wrapper (installing
# Rust into the temp container would defeat the point). The CLI only emits
# metrics; scripts/ci/lint-metrics.sh parses them against
# config/metrics-policy.json and owns the collect-all-then-fail exit.
# ensure-rca.sh provisions the pinned, verified binary if missing.
lint-metrics: ## Run rust-code-analysis complexity gate on src (host-only; auto-installs the pinned CLI to ./bin)
	@scripts/ci/ensure-rca.sh
	@RCA_BIN="$(RCA_BIN)" RCA_VERSION="$(RCA_VERSION)" RCA_SCOPE="$(RCA_SCOPE)" \
	 RCA_INCLUDES="$(RCA_INCLUDES)" RCA_EXCLUDES="$(RCA_EXCLUDES)" \
	 RCA_SHA256_LINUX="$(RCA_SHA256_LINUX)" \
	 METRICS_POLICY="$(METRICS_POLICY_PATH)" \
	 sh scripts/ci/lint-metrics.sh

# Same two reasons as lint-metrics above: host-only (osv-scanner is a Go binary,
# no $(PM_EXEC)) and network (queries the OSV database), so outside `lint` /
# CI_LINT_TARGETS to keep static-testing.yml hermetic — CI surface is
# osv-scanner.yml, every PR and nightly. ensure-osv.sh provisions the pinned,
# verified binary; scan-vulns.sh only produces JSON, and
# scripts/ci/check-osv-report.ts owns the pass/fail decision.
lint-vulns: ## Fail on dependency CVEs this branch adds versus $(OSV_BASE_REF) (host-only; auto-installs the pinned osv-scanner to ./bin)
	@scripts/ci/ensure-osv.sh
	@OSV_BIN="$(OSV_BIN)" OSV_MODE="$(OSV_MODE)" \
	 OSV_BASE_REF="$(OSV_BASE_REF)" OSV_LOCKFILE="$(OSV_LOCKFILE)" \
	 OSV_CONFIG="$(OSV_CONFIG)" \
	 OSV_REPORT_DIR="$(OSV_REPORT_DIR)" \
	 sh scripts/ci/scan-vulns.sh

scan-vulns-census: ## Report every known dependency CVE in bun.lock without failing (advisory; feeds the nightly tracking issue)
	@$(MAKE) lint-vulns OSV_MODE=census

# Host-only, and deliberately OUTSIDE `lint` and CI_LINT_TARGETS for the same
# reason as lint-metrics above: it drives `gh` against the live GitHub API, so it
# is neither hermetic nor offline-safe. AUDIT_DRY_RUN is forced to 1 here — this
# target exists to exercise the audit pipeline end to end against a real past
# release or commit, and must never write a ledger comment from a developer's
# machine. Override the target with AUDIT_EVENT=release|push|sweep and AUDIT_REF.
release-audit-dry-run: ## Dry-run the release audit against the live repo (host-only, writes nothing)
	@if [ "$${AUDIT_EVENT:-sweep}" != "sweep" ] && [ -z "$(AUDIT_REF)" ]; then \
		echo "Error: AUDIT_REF is required. Usage: make release-audit-dry-run AUDIT_EVENT=$${AUDIT_EVENT} AUDIT_REF=<tag|sha>"; \
		exit 1; \
	fi
	@AUDIT_EVENT="$${AUDIT_EVENT:-sweep}" \
	 AUDIT_RELEASE_TAG="$(AUDIT_REF)" \
	 AUDIT_AFTER="$(AUDIT_REF)" \
	 AUDIT_DRY_RUN=1 \
	 bash scripts/ci/release-audit.sh

# Host-only and OUTSIDE `lint` for the same reason as release-audit-dry-run:
# it reads the GitHub Deployments API through `gh`, which the `production`
# environment on deploy.yml used to populate on every push to main until that
# workflow was retired on 2026-12-11, so it now reports only deployments
# recorded before that date. Read-only by construction; see
# docs/deployment-runbook.md, "Rollback procedure" (issue #329). The script
# exits non-zero, with a distinct message, when gh is missing, unauthenticated,
# or no successful production deployment exists.
rollback-info: ## Print the last successful production deployment (commit, ref, time, run URL) from the GitHub Deployments API (host-only, needs gh)
	@bash scripts/ci/rollback-info.sh

# Host-only, exactly like lint-docker-policy and rollback-info above: both
# scripts are self-contained bash+curl+jq probes against a live origin (issues
# #336, #363), need no node_modules, and the dev image they would exec into is
# not where a production site lives. This used to be wrapped here so
# deploy.yml's post-deploy smoke step routed through the Makefile like every
# other command surface (issue #331); that workflow was retired on 2026-12-11,
# so this is now the manual entry point.
#
# Issue #329: the target fails when the homepage, /swagger OR the 404 misbehaves.
# The positive half reuses the scheduled uptime check's script with a
# deploy-sized retry budget (24 x 15s, overridable as SMOKE_PROD_ATTEMPTS and
# SMOKE_PROD_DELAY); the negative half blocks on the generated branded 404 as
# well as its shape, on the security headers and the cache classes (S19.9), and on
# a `noindex` of the homepage, which the public site must never send.
# Both always run and either one failing fails the target, so a down homepage
# still reports the 404 verdict beside it. The 404 runs FIRST: its budget is the
# shorter one (12 attempts) and it is where every production incident has been,
# so a homepage that hangs until the job timeout cannot keep that verdict from
# printing. SITE_URL is required; each script's own usage
# check is what fails a missing one (exit 2).
smoke-prod: ## Probe SITE_URL's branded 404 with its headers and cache classes, homepage and /swagger by hand (host-only; issues #329, #331)
	rc=0; \
	./scripts/ci/smoke-response-shape.sh "$(SITE_URL)" --require-branded --strict --expect-indexable || rc=$$?; \
	UPTIME_ATTEMPTS="$${SMOKE_PROD_ATTEMPTS:-24}" UPTIME_DELAY="$${SMOKE_PROD_DELAY:-15}" \
		./scripts/ci/uptime-check.sh "$(SITE_URL)" || rc=$$?; \
	exit $$rc

check-served-assets: ## Check that every page and hashed asset of SITE_URL answers, optionally of COMMIT (host-only; S19.6)
	./scripts/ci/check-served-assets.sh "$(SITE_URL)" $(COMMIT)

# The site whose release SITE_URL must still hold the files of. Test is built on the release that prod
# serves, so a page of prod stands for a page of the previous release (S19.10).
PREVIOUS_SITE_URL           = https://vilnacrm.com
check-deployed-previous-assets: ## Check that SITE_URL still has every hashed asset of the release that PREVIOUS_SITE_URL serves (host-only; S19.10)
	PAGES_URL="$(PREVIOUS_SITE_URL)" ./scripts/ci/check-served-assets.sh "$(SITE_URL)"

check-edge-protection: ## Check the redirect to HTTPS, the TLS versions and HTTP/2 of EDGE_HOST from outside (host-only; S19.5)
	./scripts/ci/check-edge-protection.sh "$(EDGE_HOST)"

# A rollback drill (S19.13; docs/runbooks/release.md, "Drills"). Both only read the site.
DRILL_ASSETS                = drill-open-page.txt
drill-open-page: ## Save the hashed assets that an open page of SITE_URL names now, before a rollback drill (host-only; S19.13)
	ASSETS_OUT="$(DRILL_ASSETS)" ./scripts/ci/check-served-assets.sh "$(SITE_URL)"

drill-check-page: ## Record how many of the saved assets SITE_URL still has, after a rollback drill (host-only; S19.13)
	./scripts/ci/drill-check-page.sh "$(SITE_URL)" "$(DRILL_ASSETS)"

check-deployed-content: ## Check that every page of SITE_URL has its language, its route and the settings of an environment (host-only; S19.10)
	node scripts/ci/check-deployed-content.mjs "$(SITE_URL)"

# ===== The suites on a deployed site (S19.10; docs/serving.md, "The suites on a deployed site") =====
# They read SITE_URL and send only GET and HEAD. SITE_CHECK_NAME, the name of our checks, tells a
# suite that the site is a deployed one: it then names itself, verifies TLS and leaves out what
# only works on the local stack. No target builds or starts the site.
DEPLOYED_URL                = $(SITE_URL:%/=%)
DEPLOYED_CHECK              = case "$(DEPLOYED_URL)" in https://?*) ;; *) echo "❌ set SITE_URL to the https address of the site" >&2; exit 2 ;; esac; \
                              . ./scripts/ci/site-probe.sh;
# Memlab scenarios that only click; fillForm needs the sign-up form, swaggerInteractions calls the API.
DEPLOYED_TAG                = @deployed
DEPLOYED_MEMLAB_SCENARIOS   = horizontalSlider,logoNavigation,navbarNavigation,servicesTooltip,toggleMobileMenu,tryItNowButton

test-deployed-e2e: create-network $(ECR_MIRROR_PREREQ) ## Run the @deployed Playwright specs and accessibility scans against SITE_URL (S19.10)
	node scripts/generateLocalization.mjs
	@$(DEPLOYED_CHECK) $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) run --rm --no-deps -T \
		-e NEXT_PUBLIC_API_BASE_URL="$(DEPLOYED_URL)" -e SITE_SERVER=image -e SITE_CHECK_NAME="$$SITE_PROBE_USER_AGENT" \
		playwright $(PLAYWRIGHT_BIN) test $(TEST_DIR_E2E) $(TEST_DIR_A11Y) --grep $(DEPLOYED_TAG) --project=chromium --project=mobile-chrome

test-deployed-lighthouse-desktop: ## Run the Lighthouse desktop audit against SITE_URL (S19.10)
	@$(DEPLOYED_CHECK) env NEXT_PUBLIC_PROD_HOST_API_URL="$(DEPLOYED_URL)" SITE_CHECK_NAME="$$SITE_PROBE_USER_AGENT" $(LHCI) $(LHCI_CONFIG_DESKTOP)

test-deployed-lighthouse-mobile: ## Run the Lighthouse mobile audit against SITE_URL (S19.10)
	@$(DEPLOYED_CHECK) env NEXT_PUBLIC_PROD_HOST_API_URL="$(DEPLOYED_URL)" SITE_CHECK_NAME="$$SITE_PROBE_USER_AGENT" $(LHCI) $(LHCI_CONFIG_MOBILE)

test-deployed-memory-leak: create-network ## Run the read-only Memlab scenarios against SITE_URL (S19.10)
	@$(DEPLOYED_CHECK) $(MAKE) ci-test-memory-leak \
		MEMLEAK_EXEC_ENV="-e NEXT_PUBLIC_API_BASE_URL=$(DEPLOYED_URL) -e SITE_CHECK_NAME=$$SITE_PROBE_USER_AGENT -e MEMLAB_SCENARIOS=$(DEPLOYED_MEMLAB_SCENARIOS)"

# A K6 variable run_<scenario> with a value leaves that scenario out, so only the smoke runs.
test-deployed-load: create-network $(ECR_MIRROR_PREREQ) ## Run the K6 homepage smoke against SITE_URL (S19.10)
	@mkdir -p src/test/load/results
	@$(DEPLOYED_CHECK) $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) --profile load run --rm --no-deps -T k6 run \
		--user-agent "$$SITE_PROBE_USER_AGENT" -e SITE_URL="$(DEPLOYED_URL)" -e run_average=true -e run_stress=true -e run_spike=true \
		--summary-trend-stats="avg,min,med,max,p(95),p(99)" --out "web-dashboard=period=1s&export=$(K6_RESULTS_FILE)" $(K6_TEST_SCRIPT)

# The same suites for prod. The org workflow deployed-verify.yml adds `-prod-safe` to every name when it
# checks prod, so a target without that name can never run there. Only Playwright differs: it runs the
# smaller set with the tag @prod-safe. The other suites only read, and K6 stays at its smoke. On prod
# itself the page and the files belong to one release, so the last one checks that release.
test-deployed-e2e-prod-safe: ## Run the @prod-safe Playwright specs against SITE_URL (S19.10)
	@$(MAKE) --no-print-directory test-deployed-e2e DEPLOYED_TAG=@prod-safe SITE_URL="$(SITE_URL)"
check-deployed-content-prod-safe: check-deployed-content ## check-deployed-content for prod (S19.10)
test-deployed-lighthouse-desktop-prod-safe: test-deployed-lighthouse-desktop ## test-deployed-lighthouse-desktop for prod (S19.10)
test-deployed-lighthouse-mobile-prod-safe: test-deployed-lighthouse-mobile ## test-deployed-lighthouse-mobile for prod (S19.10)
test-deployed-memory-leak-prod-safe: test-deployed-memory-leak ## test-deployed-memory-leak for prod (S19.10)
test-deployed-load-prod-safe: test-deployed-load ## test-deployed-load for prod (S19.10)
check-deployed-previous-assets-prod-safe: check-deployed-previous-assets ## check-deployed-previous-assets for prod (S19.10)

# DELIBERATE DIVERGENCE FROM THE npm-tool LINT GATES (lint-next/tsc/md/deps),
# for the same reasons as lint-contracts and lint-metrics above:
#   * Host-only: zizmor is a Rust CLI shipped as a container image, absent from
#     the dev image, so this target does NOT use $(PM_EXEC) and runs docker on
#     the host in both modes.
#   * NOT in the `lint` aggregate and NOT in CI_LINT_TARGETS (both route through
#     the dev container / run-parallel.sh, which cannot run docker).
#   * Its online audits reach the GitHub API to resolve tags, so a GitHub
#     outage must not turn the whole static lane red.
#   * Its CI surface is .github/workflows/workflow-security.yml, which runs it
#     on every PR to main -- deliberately NOT path-filtered, because a skipped
#     check cannot be a meaningful required status check (#343).
# The script degrades to --offline when no GitHub token is available, so a
# local run without `gh auth login` still works (offline is a strict subset).
lint-workflows: ## Audit the GitHub Actions workflows for security defects with zizmor (host-only, Docker)
	@ZIZMOR_IMAGE="$(ZIZMOR_IMAGE)" \
	 ZIZMOR_MIN_SEVERITY="$(ZIZMOR_MIN_SEVERITY)" \
	 ZIZMOR_MIN_CONFIDENCE="$(ZIZMOR_MIN_CONFIDENCE)" \
	 bash scripts/ci/lint-workflows.sh

# Host-only for the same reasons as lint-workflows and lint-vulns: actionlint and
# shellcheck are standalone binaries absent from the dev image, so no $(PM_EXEC),
# and provisioning them needs the network, so the target stays OUTSIDE `lint` and
# CI_LINT_TARGETS. Its CI surface is the `actionlint` job in workflow-security.yml,
# every PR -- not path-filtered, like zizmor, so it can be a required check (#343).
# SHELLCHECK_BIN is passed explicitly so a shellcheck on PATH never decides the
# verdict in place of the pinned one, and -pyflakes= (empty) disables the pyflakes
# integration, which actionlint would otherwise pick up from PATH unpinned.
lint-actionlint: ## Lint the GitHub Actions workflows with actionlint + shellcheck (host-only; auto-installs both pinned binaries to ./bin)
	@ACTIONLINT_BIN="$(ACTIONLINT_BIN)" SHELLCHECK_BIN="$(SHELLCHECK_BIN)" \
	 scripts/ci/ensure-actionlint.sh
	@$(ACTIONLINT_BIN) -shellcheck="$(SHELLCHECK_BIN)" -pyflakes= -color

# Host-only and Docker-driven, so like lint-workflows and lint-vulns it stays
# OUTSIDE the `lint` aggregate: `make lint` must run inside the dev container,
# which cannot run docker. Its CI surface is .github/workflows/secrets-scanning.yml.
#
# The two modes answer different questions and fail in different places.
# `lint-secrets` scans the checked-out files and is what gates every PR.
# `scan-secrets-history` walks every reachable commit -- the mode that catches a
# credential committed and then "removed" later, where the tree is clean but the
# object store is not. History runs weekly, not per-PR: a finding in a 2024
# commit is not the current author's regression, and blocking on it would only
# teach reviewers to click past a red check.
lint-secrets: ## Scan the working tree for committed secrets with gitleaks (host-only, Docker)
	@GITLEAKS_IMAGE="$(GITLEAKS_IMAGE)" SECRETS_MODE=tree \
	 bash scripts/ci/scan-secrets.sh

scan-secrets-history: ## Scan every reachable commit for secrets (host-only, Docker; needs a full clone)
	@GITLEAKS_IMAGE="$(GITLEAKS_IMAGE)" SECRETS_MODE=history \
	 bash scripts/ci/scan-secrets.sh

# The third mode (#375 F4): downloaded CI job logs, where a token fetched at run
# time -- never a registered secret, so never masked -- would surface if a step
# printed it. .github/workflows/job-log-secrets-scan.yml fetches a privileged
# run's logs with scripts/ci/fetch-run-logs.sh and runs this target over them.
# LOG_DIR is required; an unset, missing or empty directory is refused rather
# than reported clean.
scan-secrets-logs: ## Scan downloaded CI job logs for leaked secrets (host-only, Docker; LOG_DIR=<dir>)
	@GITLEAKS_IMAGE="$(GITLEAKS_IMAGE)" SECRETS_MODE=logs LOG_DIR="$(LOG_DIR)" \
	 bash scripts/ci/scan-secrets.sh

husky: ## One-time Husky setup to enable Git hooks (deprecated if already set)
	bun x husky install

storybook-start: ## Start Storybook UI and open in browser
	$(DEV_READY) $(PM_EXEC) $(STORYBOOK_START)

# The stories import the i18n stack, which requires the generated bundle, so the
# target produces it itself rather than relying on a caller to remember.
storybook-build: generate-localization ## Build Storybook UI.
	$(DEV_READY) $(PM_EXEC) $(STORYBOOK_BUILD_CMD)

# GitHub Pages serves the build under /website/ (issue #523), where a root-absolute
# reference 404s. Dependency-free, so it runs on the host in either EXEC_MODE.
check-storybook-pages: ## Verify the Storybook build resolves every asset under the GitHub Pages sub-path (host-only)
	node scripts/ci/check-storybook-pages.mjs $(STORYBOOK_OUT_DIR)

test-e2e: start-suite-image  ## Start production and run E2E tests (Playwright)
	$(run-e2e)

test-e2e-shard: start-suite-image ## Start production and run one E2E shard (E2E_SHARD_INDEX of E2E_SHARD_TOTAL; used by the e2e workflow matrix)
	$(run-e2e-shard)

test-e2e-burnin: start-suite-image ## Re-run E2E_BURNIN_SPECS E2E_BURNIN_REPEATS times with retries off to expose flaky specs (#359)
	$(run-e2e-burnin)

# Same shape as ci-test-e2e-shard (`start-prod` is a phony prerequisite, so Make would
# otherwise re-run its full recipe — regenerating localization and re-invoking `docker
# compose up`/`wait-for-prod-health` — on every burn-in invocation even though the
# browser-suites.yml burn-in job already brought the stack up itself, with its own retry
# loop, a step earlier). `ci-test-e2e-shard` already had this split; burn-in did not
# (#550 pass 7 item 5).
ci-test-e2e-burnin: ## Re-run E2E_BURNIN_SPECS E2E_BURNIN_REPEATS times with retries off, assuming the prod environment is already up
	$(run-e2e-burnin)

check-e2e-flakes: ## Grade a Playwright JSON report for flakes, host-only (FLAKE_MODE=retry-pass|burn-in|census, FLAKE_CHANGED_SPECS=<specs>, FLAKE_CENSUS_VERDICT_FILE=<path>)
	FLAKE_MODE="$(FLAKE_MODE)" FLAKE_REPORT_DIR="$(FLAKE_REPORT_DIR)" \
	FLAKE_CHANGED_SPECS="$(FLAKE_CHANGED_SPECS)" FLAKE_THRESHOLD="$(FLAKE_THRESHOLD)" \
	FLAKE_CENSUS_VERDICT_FILE="$(FLAKE_CENSUS_VERDICT_FILE)" \
	$(CHECK_FLAKY_REPORT_CMD)

test-e2e-ui: start-suite-image ## Start the production environment and run E2E tests with the UI available at $(UI_MODE_URL)
	@echo "🚀 Starting Playwright UI tests..."
	@echo "Test will be run on: $(UI_MODE_URL)"
	$(playwright-test) $(TEST_DIR_E2E) $(UI_FLAGS)

test-visual: start-suite-image  ## Start production and run visual tests (Playwright)
	$(run-visual)

test-visual-shard: start-suite-image ## Start production and run one visual shard (VISUAL_SHARD_INDEX of VISUAL_SHARD_TOTAL; used by the visual workflow matrix)
	$(run-visual-shard)

test-visual-ui: start-suite-image ## Start the production environment and run visual tests with the UI available at $(UI_MODE_URL)
	@echo "🚀 Starting Playwright UI tests..."
	@echo "Test will be run on: $(UI_MODE_URL)"
	$(playwright-test) $(TEST_DIR_VISUAL) $(UI_FLAGS)

test-visual-update: $(VISUAL_UPDATE_DEPS) ## Update Playwright visual snapshots
	$(VISUAL_UPDATE_CMD)

# K6 has no host equivalent: the runner is a container image built by xk6 with a
# compiled Go extension, and it addresses the site by its Compose service name.
# Under HOST_STACK=1 `start-suite-image` would bring up the host server instead, and
# K6 would then fail to resolve `web`. Refuse up front rather than after a build.
require-docker-stack: ## Fail fast when a Docker-only target is invoked under HOST_STACK=1
	@if [ "$(HOST_STACK)" = "1" ]; then \
		echo "❌ $(or $(firstword $(MAKECMDGOALS)),this target) is Docker-only: the K6 runner is a"; \
		echo "   container image and addresses the site by its Compose service name."; \
		echo "   Re-run without HOST_STACK=1."; \
		exit 1; \
	fi

# ===== Accessibility gate (issue #317) — see docs/accessibility/acceptance-standard.md =====
test-a11y: test-a11y-components test-a11y-routes ## Run both accessibility gates (jest-axe components + Playwright routes)

test-a11y-components: ## Run the jest-axe component accessibility scans (TEST_ENV=client)
	# --coverage=false: this target runs one spec, and the client suite carries a
	# global coverage floor that a single-spec run cannot meet. Coverage stays
	# enforced where it belongs, on the full test-unit-client run.
	$(UNIT_TESTS) TEST_ENV=client $(JEST_BIN) $(JEST_FLAGS) --coverage=false $(TEST_A11Y_COMPONENT_SPEC)

test-a11y-routes: start-suite-image ## Start production and run the axe route scans (Playwright)
	$(run-a11y)

create-network: ## Create the external Docker network if it doesn't exist
	@# This is the first target that touches Docker on every browser-suite path, so
	@# it is where an unreachable daemon can still be turned into an actionable
	@# message instead of a raw connection error — HOST_STACK=1 is the way out.
	@if ! docker info >/dev/null 2>&1; then \
		echo "❌ The Docker daemon is not reachable."; \
		echo "   Re-run with HOST_STACK=1 to build and serve the export on the host instead:"; \
		echo "     HOST_STACK=1 $(MAKE) $(or $(firstword $(MAKECMDGOALS)),start-prod)"; \
		exit 1; \
	fi
	@docker network ls | grep -q $(NETWORK_NAME) || docker network create $(NETWORK_NAME)

start-prod: $(START_PROD_DEPS) ## Build image and start container in production mode
	$(START_PROD_CMD)

start-suite-image: start-prod ## Start production, then the published image that the browser and load suites open (http://127.0.0.1:3002)
	$(START_SUITE_IMAGE_CMD)

# Lighthouse needs neither the `prod` container nor the mocks: the settings of the launch are a
# committed file, and the image's own /swagger-schema.json stays in place.
start-launch-image: create-network $(ECR_MIRROR_PREREQ) ## Build the published image and start it alone with the settings of prod, for Lighthouse (http://localhost:3003)
	bash scripts/ci/write-suite-image-mounts.sh --launch "$(SUITE_IMAGE_DIR)"
	$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) build web
	$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) up -d --no-build --force-recreate web-launch
	@$(MAKE) --no-print-directory wait-for-suite-image SUITE_IMAGE_HOST_URLS=http://127.0.0.1:3003

# The runtime config is a 404 without its mount, so this answer proves the server and the mount.
wait-for-suite-image: ## Wait until the published image serves its mounted runtime config
	@for url in $(SUITE_IMAGE_HOST_URLS); do \
		tries=0; \
		until curl -fsS --connect-timeout $(WAIT_FOR_PROD_CONNECT_TIMEOUT) --max-time $(WAIT_FOR_PROD_MAX_TIME) \
			"$$url/layout/runtime-config.js" >/dev/null 2>&1; do \
			tries=$$((tries + 1)); \
			if [ "$$tries" -ge "$(SUITE_IMAGE_WAIT_TRIES)" ]; then \
				echo "❌ The published image did not serve its runtime config after $(SUITE_IMAGE_WAIT_TRIES) tries ($$url)" >&2; \
				$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) logs --no-color --tail=50 web web-launch >&2 || true; \
				exit 1; \
			fi; \
			sleep 1; \
		done; \
	done
	@echo "✅ The published image is ready"

# One build per workflow run, shared by every shard: the images the e2e and visual suites open
# (prod, web, playwright, apollo, mockoon) are built here once, instead of once per shard.
build-suite-images: create-network $(ECR_MIRROR_PREREQ) ## Build every image of the e2e/visual stack once, for save-suite-images (CI)
	node scripts/generateLocalization.mjs
	$(DOCKER_COMPOSE) $(COMMON_HEALTHCHECKS_FILE) $(DOCKER_COMPOSE_TEST_FILE) --profile suite-image build$(if $(strip $(SUITE_BUILD_SERVICES)), $(strip $(SUITE_BUILD_SERVICES)))

save-suite-images: ## Write the built suite images to SUITE_IMAGES_ARCHIVE (zstd), for load-suite-images on another runner (CI)
	@# No pipe into docker save: this recipe runs under sh, which has no pipefail, so a failed
	@# `docker save` must stop the recipe itself rather than leave a truncated archive.
	images="$$($(DOCKER_COMPOSE) $(COMMON_HEALTHCHECKS_FILE) $(DOCKER_COMPOSE_TEST_FILE) --profile suite-image config --images | sort -u)" && \
	docker save -o "$(SUITE_IMAGES_ARCHIVE:.zst=)" $$images && \
	zstd -T0 -3 -q -f -o "$(SUITE_IMAGES_ARCHIVE)" "$(SUITE_IMAGES_ARCHIVE:.zst=)"

load-suite-images: ## Load the images written by save-suite-images from SUITE_IMAGES_ARCHIVE (CI shards; follow with SUITE_PREBUILT=1)
	zstd -dc "$(SUITE_IMAGES_ARCHIVE)" | docker load

stop-prod: ## Stop the production stack (the Docker test stack, or the host server under HOST_STACK=1)
	$(STOP_PROD_CMD)

playwright-install: ## Install the Playwright browsers on the host (HOST_STACK=1; the Docker image already ships them)
	$(PLAYWRIGHT_INSTALL_CMD)

start-prod-clean: create-network $(ECR_MIRROR_PREREQ) ## Force rebuild and recreate all test containers, then wait for health
	$(DOCKER_COMPOSE) $(COMMON_HEALTHCHECKS_FILE) $(DOCKER_COMPOSE_TEST_FILE) up -d --force-recreate --build && $(MAKE) wait-for-prod-health

# Bounded for the same reason as wait-for-dev (issue #331): this used to be a
# bare `while ! curl ...; do sleep 1; done` with no ceiling, so a prod service
# that never answered turned into a job printing dots until its timeout-minutes
# -- with the container's own logs, the actual cause, never shown. Fail after
# WAIT_FOR_PROD_MAX_TRIES and dump them instead. Covered by
# tests/bats/wait_for_services.bats, timeout path included.
WAIT_FOR_PROD_MAX_TRIES     ?= 120
WAIT_FOR_PROD_SLEEP         ?= 1
# Each probe is bounded on its own: a service that accepts the TCP connection
# and never answers would otherwise block curl on the first try and the
# MAX_TRIES bound above would never be reached.
WAIT_FOR_PROD_CONNECT_TIMEOUT ?= 5
WAIT_FOR_PROD_MAX_TIME      ?= 10

wait-for-prod: ## Wait for the prod service to be ready on port $(NEXT_PUBLIC_PROD_PORT).
	@echo "Waiting for prod service to be ready on port $(NEXT_PUBLIC_PROD_PORT)..."
	@i=0; \
	while [ $$i -lt $(WAIT_FOR_PROD_MAX_TRIES) ]; do \
		if curl -s -f --connect-timeout $(WAIT_FOR_PROD_CONNECT_TIMEOUT) --max-time $(WAIT_FOR_PROD_MAX_TIME) \
			http://$(WEBSITE_DOMAIN):$(NEXT_PUBLIC_PROD_PORT) >/dev/null 2>&1; then \
			printf '\nProd service is up and running!\n'; \
			exit 0; \
		fi; \
		printf "."; \
		sleep $(WAIT_FOR_PROD_SLEEP); \
		i=$$((i+1)); \
	done; \
	printf '\n❌ Timed out waiting for the prod service after %s seconds\n' \
		"$$(($(WAIT_FOR_PROD_MAX_TRIES) * $(WAIT_FOR_PROD_SLEEP)))"; \
	$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) logs --tail=50 prod || true; \
	exit 1

test-unit-all: test-unit-client test-unit-server test-unit-edge ## This command executes unit tests for the client, server, and edge environments.

test-unit-client: ## Run all client-side unit tests using Jest (Next.js env, TEST_ENV=client)
	$(UNIT_TESTS) TEST_ENV=client $(JEST_BIN) $(JEST_FLAGS)

test-unit-server: ## Run server-side unit tests for Apollo using Jest (Node.js env, TEST_ENV=server, target: $(TEST_DIR_APOLLO))
	$(UNIT_TESTS) TEST_ENV=server $(JEST_BIN) $(JEST_FLAGS) $(TEST_DIR_APOLLO)

test-unit-edge: ## Run edge-script unit tests using Jest (Node.js env, TEST_ENV=edge, target: $(TEST_DIR_EDGE))
	$(UNIT_TESTS) TEST_ENV=edge $(JEST_BIN) $(JEST_FLAGS) $(TEST_DIR_EDGE)

test-fuzz: ## Run the client unit suite with the property suites at high fast-check run counts (FC_NUM_RUNS, default 100000) — the nightly fuzz leg of #347
	# Runs the full client suite so Jest coverage and its thresholds stay
	# enforced; FC_NUM_RUNS raises only the fast-check property suites' iteration
	# count (other suites ignore it), turning this into the deep fuzz pass.
	$(UNIT_TESTS) TEST_ENV=client FC_NUM_RUNS=$${FC_NUM_RUNS:-100000} $(JEST_BIN) $(JEST_FLAGS)

test-integration: ## Run the integration layer using Jest (TEST_ENV=integration, target: tests/integration)
	$(UNIT_TESTS) TEST_ENV=integration $(JEST_BIN) $(JEST_FLAGS)

test-integration-watch: ## Run integration tests in watch mode (TEST_ENV=integration)
	$(UNIT_TESTS) TEST_ENV=integration $(JEST_BIN) --watch

ci-test-integration: ## Run integration tests assuming ci-setup already started the dev environment (CI entrypoint)
	$(CI_TESTS) TEST_ENV=integration $(JEST_BIN) $(JEST_FLAGS)

# The contract layer (#350) boots the Mockoon mock e2e runs against — in-process,
# via @mockoon/commons-server, the same libraries Mockoon.Dockerfile's CLI wraps —
# and holds every response against the committed user-service OpenAPI document.
# It is hermetic: no network, no Docker, no compose stack, so it runs identically
# on a bare CI runner and inside the dev container. Kept OUT of the integration
# layer because that layer's charter is a global 100% coverage sweep over src/**,
# which a spec about an HTTP mock's wire format contributes nothing to.
test-contract: ## Run the mock-vs-OpenAPI contract parity layer using Jest (TEST_ENV=contract, target: tests/contract)
	$(UNIT_TESTS) TEST_ENV=contract $(JEST_BIN) $(JEST_FLAGS)

# DELIBERATELY host-side -- the only CI_TEST_TARGETS entry that does not go
# through $(CI_TESTS). contract-parity-testing.yml provisions the HOST toolchain
# (setup-node + `bun install`) and never starts the dev container, because this
# layer boots Mockoon in-process from the committed OpenAPI document and needs
# no container at all. Routing it through $(CI_TESTS) would exec into a
# container that workflow never created. Convert the workflow first if this
# should move.
ci-test-contract: ## Run contract parity tests directly assuming deps are installed (CI entrypoint)
	env TEST_ENV=contract $(JEST_BIN) $(JEST_FLAGS)

# ===== CI orchestration (issue #305 — CRM command-surface parity) =====
# Grouped CI phases mirroring the pipeline, adapted to Bun + Next.js. Deliberately
# NOT ported from crm/Makefile: lint-dup/jscpd (not configured; would need new
# tooling, a dedicated issue); fmt-qlty (qlty runs as a hosted check via
# .qlty/qlty.toml, not a Makefile target — absence of a target isn't absence of
# the gate); mockoon-wait in ci-setup (no mockoon dependency in dev, only in the
# prod/test stack); ensure-chromium (Chromium+LHCI installs into the prod
# container instead, via install-chromium-lhci); test-load-signup (no signup
# load scenario; test-load-swagger is this repo's second K6 profile).
# lint-metrics WAS ported (issue #224) but adapted host-only — see that target.

.PHONY: ci ci-setup ci-lint ci-test ci-test-unit-client ci-test-unit-server \
	ci-test-mutation ci-mutation ci-quality ci-prod-setup ci-test-e2e ci-test-visual \
	ci-test-a11y ci-test-memory-leak ci-test-load ci-test-lighthouse-desktop \
	ci-test-lighthouse-mobile ci-test-prod ensure-dev start-prod-clean \
	test-a11y test-a11y-components test-a11y-routes \
	test-load test-load-swagger test-mutation-shard merge-mutation-reports \
	mutation-file-list test-mutation-changed \
	test-e2e-burnin check-e2e-flakes pr-comments lint lint-api-versions \
	lint-security-txt lint-prod-guardrails release-audit-dry-run rollback-info \
	smoke-prod check-served-assets check-deployed-content test-deployed-e2e \
	test-deployed-lighthouse-desktop test-deployed-lighthouse-mobile \
	test-deployed-memory-leak test-deployed-load check-deployed-previous-assets \
	check-edge-protection build-preview \
	drill-open-page drill-check-page check-deployed-content-prod-safe test-deployed-e2e-prod-safe \
	test-deployed-lighthouse-desktop-prod-safe test-deployed-lighthouse-mobile-prod-safe \
	test-deployed-memory-leak-prod-safe test-deployed-load-prod-safe \
	check-deployed-previous-assets-prod-safe \
	lint-vulns scan-vulns-census lint-actionlint generate-localization generate-routes \
	generate-sitemap

# Brings the dev container up IDLE (docker-compose.ci.yml overrides only the
# command), so a gate does not pay for a Next dev server it never calls. There
# is no HTTP endpoint to poll afterwards — `--wait` returns once the container
# is running — so this deliberately does not depend on wait-for-dev.
#
# check-dev-container-bind.sh brackets the `up` exactly as ensure-dev does
# (#399). `--no-recreate` adopts a foreign checkout's `website-dev` here too, and
# this is the documented precondition of every ci-test-* entrypoint — those carry
# no $(DEV_READY), so without the check a second checkout would run the whole CI
# lane against the first one's /app bind. The pre-`up` call keeps a foreign
# container from being started at all; the post-`up` call is the one that
# actually holds, because two concurrent starts both pass the pre-check.
ci-setup: create-network ## Prepare the shared dev environment for CI-oriented checks (idle container, no dev server)
	@bash ./scripts/ci/check-dev-container-bind.sh
	$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_CI_DEV_FILE) up $(CI_SETUP_UP_FLAGS) --wait dev
	@bash ./scripts/ci/check-dev-container-bind.sh

ci-lint: $(DEV_PREREQ) ## Run the CI lint phase (ESLint, TypeScript, Markdown) with grouped, aggregated output
	$(CI_LINT_RUNNER) $(CI_LINT_TARGETS)

ci-test: $(DEV_PREREQ) ## Run the CI dev-side test phase (unit client/server, integration) in parallel
	$(CI_TEST_RUNNER) $(CI_TEST_TARGETS)

ci-test-unit-client: ## Run client-side unit tests assuming ci-setup already started the dev environment (CI entrypoint)
	$(CI_TESTS) TEST_ENV=client $(JEST_BIN) $(JEST_FLAGS)

ci-test-unit-server: ## Run server-side unit tests assuming ci-setup already started the dev environment (CI entrypoint)
	$(CI_TESTS) TEST_ENV=server $(JEST_BIN) $(JEST_FLAGS) $(TEST_DIR_APOLLO)

ci-test-mutation: generate-localization ## Run mutation tests assuming ci-setup already started the dev environment (CI entrypoint)
	$(PM_EXEC) bun x stryker run

ci-mutation: $(DEV_PREREQ) ## Run mutation testing in isolation after the parallel dev-side tests (heavy; not parallelized)
	$(MAKE) ci-test-mutation

# The website quality target (S19.11, issue #546): lint, tests and mutation,
# one after the other, and the first failure stops it. The
# contract leg of ci-test runs on the host, so the host needs a `bun install`. The localization
# bundle is generated first, because tsc and ESLint fail without it on a clean checkout.
# publish.yml runs lint, unit and integration as jobs of its own and not this target: mutation takes
# about half an hour of tests (docs/serving.md, "The quality gate of a publish").
ci-quality: generate-localization ## Run the website quality checks: ci-lint (all linters of the CI phase), ci-test (unit client and server, integration, contract), ci-mutation (Stryker)
	$(MAKE) ci-lint
	$(MAKE) ci-test
	$(MAKE) ci-mutation

ci-prod-setup: ## Prepare the prod + Chromium environment for prod-side CI tests
	$(MAKE) start-suite-image
	$(MAKE) install-chromium-lhci

ci-test-e2e: ## Run E2E tests assuming ci-prod-setup already started the prod environment
	$(run-e2e)

ci-test-visual: ## Run visual tests assuming ci-prod-setup already started the prod environment
	$(run-visual)

ci-test-e2e-shard: ## Run one E2E shard (E2E_SHARD_INDEX of E2E_SHARD_TOTAL) assuming the prod environment is already up
	$(run-e2e-shard)

ci-test-visual-shard: ## Run one visual shard (VISUAL_SHARD_INDEX of VISUAL_SHARD_TOTAL) assuming the prod environment is already up
	$(run-visual-shard)

ci-test-a11y: ## Run the route accessibility scans assuming ci-prod-setup already started the prod environment
	$(run-a11y)

ci-test-memory-leak: $(ECR_MIRROR_PREREQ) ## Run Memlab memory leak tests against the dedicated compose stack (assumes prod is running)
	# Isolate the Memlab stack in its own Compose project (-p memleak) so the
	# teardown never removes the shared prod stack as an "orphan" — this target
	# runs mid-sequence in ci-test-prod, before load and lighthouse. The trap
	# guarantees teardown even on failure, --wait avoids racing the exec against
	# an unready container, and the captured rc keeps a failing run non-zero.
	@set -e; \
	cleanup() { \
		rc=$$?; \
		echo "🧹 Cleaning up memory leak test containers..."; \
		$(DOCKER_COMPOSE) -p memleak $(DOCKER_COMPOSE_MEMLEAK_FILE) down --remove-orphans || true; \
		exit $$rc; \
	}; \
	trap cleanup EXIT; \
	echo "🧪 Starting memory leak test environment..."; \
	$(DOCKER_COMPOSE) -p memleak $(DOCKER_COMPOSE_MEMLEAK_FILE) up -d --wait --build $(MEMLEAK_SERVICE); \
	echo "🧹 Cleaning up previous memory leak results..."; \
	$(DOCKER_COMPOSE) -p memleak $(DOCKER_COMPOSE_MEMLEAK_FILE) exec -T $(MEMLEAK_SERVICE) rm -rf $(MEMLEAK_RESULTS_DIR); \
	echo "🚀 Running memory leak tests..."; \
	$(DOCKER_COMPOSE) -p memleak $(DOCKER_COMPOSE_MEMLEAK_FILE) exec -T $(if $(MEMLEAK_EXEC_ENV),$(MEMLEAK_EXEC_ENV) )$(MEMLEAK_SERVICE) node $(MEMLEAK_TEST_SCRIPT)

ci-test-load: ## Run K6 load tests assuming ci-prod-setup already started the prod environment
	$(LOAD_TESTS_RUN)

ci-test-lighthouse-desktop: ## Run Lighthouse desktop audit assuming ci-prod-setup prepared prod + Chromium
	$(MAKE) lighthouse-desktop-dind

ci-test-lighthouse-mobile: ## Run Lighthouse mobile audit assuming ci-prod-setup prepared prod + Chromium
	$(MAKE) lighthouse-mobile-dind

ci-test-prod: ## Run the CI prod-side test phase (e2e, visual, a11y, memory-leak, load, lighthouse) sequentially
	$(MAKE) ci-test-e2e
	$(MAKE) ci-test-visual
	$(MAKE) ci-test-a11y
	$(MAKE) ci-test-memory-leak
	$(MAKE) ci-test-load
	$(MAKE) ci-test-lighthouse-desktop
	$(MAKE) ci-test-lighthouse-mobile

ci: ## Run the full local CI flow: setup, lint, dev tests, mutation, prod setup, prod tests
	$(MAKE) ci-setup
	$(MAKE) ci-lint
	$(MAKE) ci-test
	$(MAKE) ci-mutation
	$(MAKE) ci-prod-setup
	$(MAKE) ci-test-prod

test-bats: ## Run Bats coverage for Makefile shell flows and CI helper scripts
	DOCKER_COMPOSE_TEST_FILE=docker-compose.test.yml \
	DOCKER_COMPOSE_DEV_FILE=docker-compose.yml \
	COMMON_HEALTHCHECKS_FILE=common-healthchecks.yml \
	DOCKER_COMPOSE_MEMLEAK_FILE=docker-compose.memory-leak.yml \
	$(BATS_BIN) --formatter $(BATS_FORMATTER) -r tests/bats

test-security-contracts: ## Run the Bats files that guard action pins, required checks, scans, code owners, the release workflows and their scripts
	$(BATS_BIN) --formatter $(BATS_FORMATTER) $(SECURITY_BATS:%=tests/bats/%.bats)

test-memory-leak: start-suite-image ## This command executes memory leaks tests using Memlab library.
	$(MEMLEAK_RUN)

memory-leak-dind: start-suite-image $(ECR_MIRROR_PREREQ) ## Run Memlab tests in isolated compose project (DIND safe)
	@echo "🧪 Starting memory leak test environment (isolated project)..."
	$(DOCKER_COMPOSE) -p memleak $(DOCKER_COMPOSE_MEMLEAK_FILE) up -d --wait --build $(MEMLEAK_SERVICE)
	@echo "🧹 Cleaning up previous memory leak results..."
	$(DOCKER_COMPOSE) -p memleak $(DOCKER_COMPOSE_MEMLEAK_FILE) exec -T $(MEMLEAK_SERVICE) rm -rf $(MEMLEAK_RESULTS_DIR)
	@echo "🚀 Running memory leak tests..."
	$(DOCKER_COMPOSE) -p memleak $(DOCKER_COMPOSE_MEMLEAK_FILE) exec -T $(MEMLEAK_SERVICE) sh -lc "unset DISPLAY; \
    export PUPPETEER_PROTOCOL_TIMEOUT=240000; \
    export PUPPETEER_ARGS='--no-sandbox --disable-dev-shm-usage --disable-gpu --single-process --no-zygote --disable-setuid-sandbox'; \
    export CHROME_ARGS='--no-sandbox --disable-dev-shm-usage --disable-gpu --single-process --no-zygote --disable-setuid-sandbox'; \
    node $(MEMLEAK_TEST_SCRIPT)"
	@echo "🧹 Cleaning up memory leak test containers..."
	$(DOCKER_COMPOSE) -p memleak $(DOCKER_COMPOSE_MEMLEAK_FILE) down

# `build` refreshes the image, so the container has to be recreated FROM it.
# ensure-dev deliberately will not do that (see its comment), so this target
# reconciles explicitly — otherwise Stryker would run against a container still
# made from the pre-build image and miss a just-added dependency.
# The recreate needs check-dev-container-bind.sh even more than the
# `--no-recreate` paths do: run from a second checkout it would DESTROY the other
# one's container and its anonymous node_modules volume rather than merely adopt
# it. Pre-`up` so it refuses before anything is torn down, post-`up` so a
# concurrent recreate cannot hand this run someone else's container.
test-mutation: build ## Run mutation tests using Stryker after building the app
	@bash ./scripts/ci/check-dev-container-bind.sh
	$(DOCKER_COMPOSE) $(DOCKER_COMPOSE_DEV_FILE) up -d --force-recreate --renew-anon-volumes dev
	@bash ./scripts/ci/check-dev-container-bind.sh
	$(PM_EXEC) bun x stryker run

# The dev image ships neither git nor bash (#399), and the scope resolver needs
# node_modules to ask Jest which specs reach a candidate file — so the two halves
# run where each tool actually lives: the host's git produces the candidate paths,
# the container filters them. A failing git aborts the recipe before the resolver
# runs, so a broken diff can never be read as "no mutable file changed".
mutation-file-list: ## Resolve the mutate list + gate decision for MUTATION_SCOPE (changed|full) into reports/mutation/
	@mkdir -p $(dir $(MUTATION_CANDIDATES_FILE))
	@# `changed` diffs against the merge base so a busy main does not pull
	@# unrelated files into a pull request's scope, and drops deletions — a
	@# removed file has nothing to mutate. The ref is verified first: git parses
	@# a leading dash as an option, so an unusable MUTATION_BASE_REF must fail
	@# here as bad input rather than downstream as a broken gate. `full` never
	@# reads the ref, so it is not required to resolve in a census checkout.
	@if [ "$(MUTATION_SCOPE)" = "changed" ]; then \
		git rev-parse --verify --quiet "$(MUTATION_BASE_REF)^{commit}" >/dev/null || { \
			echo "MUTATION_BASE_REF ($(MUTATION_BASE_REF)) does not resolve to a commit in this checkout." >&2; \
			exit 1; \
		}; \
		git diff --name-only --diff-filter=d "$(MUTATION_BASE_REF)...HEAD"; \
	else \
		git ls-files -- src; \
	fi > $(MUTATION_CANDIDATES_FILE)
	$(DEV_READY) $(PM_EXEC_ENV) MUTATION_SCOPE=$(MUTATION_SCOPE) \
		MUTATION_CANDIDATES_FILE=$(MUTATION_CANDIDATES_FILE) $(MUTATION_FILE_LIST_CMD)

# The shard variables are injected with `env` INSIDE the executor, not as a
# shell prefix in front of it. A `VAR=v $(PM_EXEC) cmd` prefix binds the variable
# to the host docker CLI process and never reaches the container, which would
# silently hand Stryker an unset MUTATION_SHARD_INDEX.
test-mutation-shard: generate-localization ## Run mutation shard MUTATION_SHARD_INDEX of MUTATION_SHARD_TOTAL for MUTATION_SCOPE — writes reports/mutation/mutation-shard-<index>.json with break disabled
	$(DEV_READY) $(PM_EXEC_ENV) MUTATION_SCOPE=$(MUTATION_SCOPE) \
		MUTATION_SHARD_INDEX=$(MUTATION_SHARD_INDEX) MUTATION_SHARD_TOTAL=$(MUTATION_SHARD_TOTAL) \
		bun x stryker run $(STRYKER_SHARD_CONFIG)

merge-mutation-reports: ## Union the per-shard mutation reports and re-enforce MUTATION_SCOPE's break gate over the whole set
	$(DEV_READY) $(PM_EXEC_ENV) MUTATION_SCOPE=$(MUTATION_SCOPE) \
		MUTATION_SHARD_TOTAL=$(MUTATION_SHARD_TOTAL) $(MERGE_MUTATION_REPORTS_CMD)

test-mutation-changed: ## Mutate only the files this branch changes against MUTATION_BASE_REF and gate on the changed-files threshold
	@# Drop shard reports from an earlier run: the merge gate counts every
	@# mutation-shard-*.json in the directory, so a leftover shard 1 from a
	@# two-shard census makes this one-shard run fail as "found 2, expected 1".
	@# CI containers start clean; this keeps repeated local runs repeatable.
	rm -f reports/mutation/mutation-shard-*.json
	$(MAKE) mutation-file-list MUTATION_SCOPE=changed MUTATION_BASE_REF=$(MUTATION_BASE_REF)
	@# An empty mutate list is the `skip` decision: no mutable file changed, so
	@# there is nothing to mutate and nothing to gate on.
	@if [ ! -s reports/mutation/mutate-list.txt ]; then \
		echo "⏭️  No mutable files changed against $(MUTATION_BASE_REF); nothing to mutate."; \
	else \
		$(MAKE) test-mutation-shard MUTATION_SCOPE=changed MUTATION_SHARD_TOTAL=1 MUTATION_SHARD_INDEX=0 && \
		$(MAKE) merge-mutation-reports MUTATION_SCOPE=changed MUTATION_SHARD_TOTAL=1; \
	fi

wait-for-prod-health: ## Wait for the prod container to reach a healthy state.
	@echo "Waiting for prod container to become healthy (timeout: 60s)..."
	@for i in $$(seq 1 30); do \
		if $(DOCKER_COMPOSE) $(DOCKER_COMPOSE_TEST_FILE) ps | grep -q "prod.*(healthy)"; then \
			echo "Prod container is healthy and ready!"; \
			break; \
		fi; \
		sleep 2; \
		if [ $$i -eq 30 ]; then \
			echo "❌ Timed out waiting for prod container to become healthy"; \
			exit 1; \
		fi; \
	done

.PHONY: visual-direct e2e-direct all clean
visual-direct: start-suite-image ## Start production and run visual tests directly (no shell wrapper)
	$(playwright-test) $(TEST_DIR_VISUAL)

e2e-direct: start-suite-image ## Start production and run E2E tests directly (no shell wrapper)
	$(playwright-test) $(TEST_DIR_E2E)

all: build ## Default aggregate target to build the project

clean: down ## Clean up running containers and artifacts

load-tests: require-docker-stack start-suite-image ## Run the K6 load tests against the published image (host and port: src/test/load/config.json.dist)
	$(LOAD_TESTS_RUN)

load-tests-swagger: require-docker-stack start-suite-image ## Execute comprehensive load tests for the Swagger page. Use environment variables to run specific scenarios:
                       ## run_smoke=true, run_average=true, run_stress=true, run_spike=true. If none set, runs all scenarios.
	$(LOAD_TESTS_RUN_SWAGGER)

test-load: load-tests ## Alias for load-tests (CRM-style naming): run K6 homepage load tests

test-load-swagger: load-tests-swagger ## Alias for load-tests-swagger (CRM-style naming): run K6 Swagger load tests

lighthouse-desktop: ## Run a Lighthouse audit of the published image using desktop viewport settings to evaluate performance and best practices
	$(LHCI_DESKTOP)

lighthouse-desktop-dind: ## Run Lighthouse desktop audit in DIND mode using prod container with explicit Chrome configuration
	@echo "🔦 Running Lighthouse desktop tests in DIND mode..."
	$(LHCI_DIND_BIN) --config=lighthouserc.desktop.js $(LHCI_DIND_COMMON)
	@echo "✅ Lighthouse desktop DIND tests completed"

lighthouse-mobile: ## Run a Lighthouse audit of the published image using mobile viewport settings to evaluate mobile UX and performance
	$(LHCI_MOBILE)

lighthouse-mobile-dind: ## Run Lighthouse mobile audit in DIND mode using prod container with explicit Chrome configuration
	@echo "📱 Running Lighthouse mobile tests in DIND mode..."
	$(LHCI_DIND_BIN) --config=lighthouserc.mobile.js $(LHCI_DIND_COMMON)
	@echo "✅ Lighthouse mobile DIND tests completed"

# Installs into BOTH trees on purpose. The dev container keeps node_modules in
# its own volume (docker-compose.yml), which is what every gate execs into; the
# host copy is what `bun x lint-staged` in .husky/pre-commit, an editor's
# TypeScript server, and any EXEC_MODE=host run resolve against. Installing only
# one of them leaves a fresh clone with a broken commit hook or broken gates.
install: check-node-version ## Install node modules with Bun into the dev container and the host (frozen lockfile)
	$(DEV_READY) $(PM_EXEC) bun install --frozen-lockfile
ifeq ($(EXEC_MODE),container)
	bun install --frozen-lockfile
endif

install-chromium-lhci: ## Install Chromium and Lighthouse CLI in the prod container for DIND testing
	@echo "📦 Installing Chromium and Lighthouse CLI in prod container..."
	$(EXEC_PROD_TTYLESS) sh -lc "apk add --no-cache chromium chromium-chromedriver && npm install -g @lhci/cli@0.14.0"
	@echo "✅ Chromium and Lighthouse CLI installation completed"

test-chromium: ## Test Chromium browser installation and version in the prod container
	@echo "🧪 Testing Chromium browser installation..."
	@if $(EXEC_PROD_TTYLESS) $(CHROMIUM_BIN_PATH) --version; then \
		echo "✅ Chromium is installed and working"; \
	else \
		echo "❌ Chromium installation test failed"; \
		exit 1; \
	fi

update: ## Update node modules to latest allowed versions — always runs locally, updates lockfile (run before committing dependency changes)
	bun update

down: ## Stop the docker containers
	$(DOCKER_COMPOSE) down --remove-orphans

sh: ## Log to the docker container
	$(DOCKER_COMPOSE) exec dev sh

ps: ## Log to the docker container
	@$(DOCKER_COMPOSE) ps

logs: ## Show all logs
	@$(DOCKER_COMPOSE) logs --follow dev

new-logs: ## Show live logs of the dev container
	@$(DOCKER_COMPOSE) logs --tail=0 --follow dev

stop: ## Stop docker
	$(DOCKER_COMPOSE) stop

# Host-only on purpose: this asserts the Node the developer's own tooling uses —
# the Husky hooks and every EXEC_MODE=host run. Pointed at the container it would
# only re-check the version the Dockerfile already pins, and could never fail.
check-node-version: ## Check that the host Node.js version matches .nvmrc
	node checkNodeVersion.js

pr-comments: ## Retrieve unresolved PR review comments (PR=<num> FORMAT=<text|json|markdown>)
	@if [ -n "$(PR)" ] && [ -n "$(FORMAT)" ]; then \
		./scripts/get-pr-comments.sh "$(PR)" "$(FORMAT)"; \
	elif [ -n "$(PR)" ]; then \
		./scripts/get-pr-comments.sh "$(PR)"; \
	elif [ -n "$(FORMAT)" ]; then \
		./scripts/get-pr-comments.sh "$(FORMAT)"; \
	else \
		./scripts/get-pr-comments.sh; \
	fi
