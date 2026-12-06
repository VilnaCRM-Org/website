---
workflowType: run-summary
status: Final
---

# Run summary - website#546 (E19 plus E28 and E20 slices)

**Bundle directory:** `specs/546-k8s-static-web-server/planning-artifacts/`
**Source:** org plan `specs/issue-307-k8s-native-platform/` in VilnaCRM-Org/bootstrap-infrastructure#311
(strategy 5.6, epic E19, FR-22, FR-54, FR-61, FR-74, FR-75; E28 and E20 slices).
**Mode:** forward planning, no production code changed. Plugin: react-frontend-sdlc, profile
`.claude/react-sdlc.yml` (validated by reading; no quality value changed).

## Task framing

Re-express the CloudFront edge (routing allow-list, 404 shape, security headers, cache classes)
as static-web-server configuration, plan the deploy, sandbox and guardrail migration, the
runtime-config seam, the flags slice and the ui-toolkit verification, in a bundle that follows
this repository's `specs/README.md` naming (`<type>-<spec-name>-<date>.md` under
`planning-artifacts/`), which wins over the plugin's flat names.

> Assumption: the repo layout rule of `specs/README.md` is followed instead of the plugin's
> flat `research.md` names; the readiness file keeps the 458 bundle's name `readiness-`.

> Assumption: this run had no Agent tool, so the BMAD stage commands (`analyst`, `create-brief`,
> `create-prd`, `create-architecture`, `create-epics-stories`) were applied by the main worker
> directly. `_bmad/` is gitignored and absent in this checkout, so no BMAD workflow files were
> read. The independent readiness review was run as a separate headless process with
> read-only tools, which did not write the bundle.

## Subagent execution log

| Phase | BMAD command | Artifact | Executor | Validation rounds |
| --- | --- | --- | --- | --- |
| Research | analyst (applied directly) | research | main worker | reviewed in 4 readiness rounds |
| Brief | create-brief (applied directly) | brief | main worker | same |
| PRD | create-prd (applied directly) | prd | main worker | same |
| Architecture | create-architecture (applied directly) | architecture | main worker | same |
| Epics and stories | create-epics-stories (applied directly) | epics | main worker | same |
| Readiness 1 | implementation-readiness | readiness | independent review process | FAIL: 2 blocking, 9 major, 9 minor |
| Correction pass 1 | - | all five | main worker | 40 edits |
| Readiness 2 | implementation-readiness | readiness | independent review process | FAIL: 4 major, 9 minor |
| Correction pass 2 | - | prd, architecture, epics, research | main worker | |
| Readiness 3 | implementation-readiness | readiness | independent review process | FAIL: 1 major, 5 minor |
| Correction pass 3 | - | epics, research, brief | main worker | |
| Readiness 4 | implementation-readiness | readiness | independent review process | **PASS**: 0 blocking, 0 major, 2 minor (accepted) |
| Review round 1 | - | all seven | main worker | 16 findings from the automated reviewer, all valid and corrected (see Review round 1) |
| Review round 2 | - | readiness, run-summary | main worker | 2 findings from the automated reviewer, corrected (commit 8b2dc32; see Review round 2 note) |
| Review round 3 | - | all seven | main worker | 9 findings from the third automated review, all valid and corrected (see Review round 3) |
| Review round 4 | - | prd, epics, architecture, readiness | main worker | 4 findings from the fourth automated review, all valid and corrected (see Review round 4) |
| Review round 5 | - | prd, epics, architecture, readiness, run-summary | main worker | 6 findings from the fifth automated review, all valid and corrected (see Review round 5) |
| Review round 6 | - | epics, architecture, readiness, run-summary | main worker | 1 finding from the sixth automated review, valid and corrected (see Review round 6) |
| Review round 7 | - | prd, architecture, epics, readiness, run-summary | main worker | 5 findings in 4 comments from the seventh automated review, all valid and corrected, plus the independent reviewer's W-4 correction (see Review round 7) |
| Review round 8 | - | prd, architecture, epics, run-summary | main worker | 2 findings from the eighth automated review, corrected (see Review round 8) |

Bounded loop: 4 of `MAX_ITERATIONS=5` used.

## Counts

| Item | Count |
| --- | --- |
| Repo functional requirements | 37 (WEB-FR-1 to 37) |
| Repo non-functional requirements | 14 (WEB-NFR-1 to 14) |
| Stories | 12 (org S19.1 to S19.6, S20.2, S28.3-W; proposed S19.7, S19.8a, S19.8b, S19.9) |
| Tasks | 59 |
| ADRs | 9 (W-1 to W-9) |
| Open questions | OQ-1 to OQ-5 |

## Commands run and results

| Command | Result |
| --- | --- |
| `git checkout -b claude/vilnacrm-sdlc-orchestrator-xcu1qj` from `main` (92a5ac5) | created |
| read-only greps and reads of the repository and the org specs | done |
| independent readiness review x4 (separate headless process, read-only tools) | FAIL, FAIL, FAIL, PASS |
| `markdownlint-cli@0.45.0` with `.markdownlint.yaml` on the bundle | only MD013 (line length in tables and long lines) remains; MD028 and MD032 fixed. The repository excludes `specs/**` from `make lint-md` and from Prettier, so neither gate scans this folder |
| `prettier --check` through the repo ignore file | passes by exclusion (`/specs/` is ignored by design) |
| `make lint-md`, `make lint-placeholders` | not run: Docker is not available here; the placeholder tokens of `scripts/ci/check-placeholders.sh` do not appear in the bundle (grep) and `specs/` is outside its scan roots |

## Skill-triage verdicts

Repository skills (`.claude/skills`) and every skill of the react-frontend-sdlc plugin.
Verdicts come from frontmatter and the decision guide; EXECUTE means the skill's guidance was
applied while planning, with the evidence named.

| Skill | Source | Verdict | Evidence or reason |
| --- | --- | --- | --- |
| architecture | repo | EXECUTE | placement of src/config/runtime and src/config/flags checked against the import-boundary rules (T19.1.2, T19.8.1) |
| ci-infrastructure-failure-diagnosis | repo | EXECUTE | deploy and sandbox red checks reasoning used in research 4.1 and 10 (infrastructure-wide failures vs code) |
| ci-workflow | repo | EXECUTE | gates affected listed in architecture 5; ci/publish/promote workflows planned (T19.7.3) |
| code-organization | repo | EXECUTE | new files placed under config/, scripts/ci/, deploy/, docs/ per existing conventions |
| code-review | repo | EXECUTE | the review workflow was used: each finding of the automated review rounds was checked against the documents and the repository, then fixed or rejected with a reason (Review rounds 1 to 5) |
| complexity-management | repo | EXECUTE | generator split into importable core plus CLI (T19.3.3) to stay under metrics-policy |
| contract-testing-workflow | repo | EXECUTE | checked: no change to USER_SERVICE_VERSION or gql documents is planned |
| documentation-creation | repo | NOT APPLICABLE | documentation suite already exists; sync skill covers updates |
| documentation-sync | repo | EXECUTE | docs to update listed per story (T19.3.7, T19.9.4, T20.2.3) |
| figma-design-check | repo | NOT APPLICABLE | no UI change; 404 body text and styles are carried over unchanged |
| frontend-component-development | repo | NOT APPLICABLE | no component, form or hook is added by the plan |
| frontend-performance-accessibility | repo | EXECUTE | compression and bundle budget checks, 404 contrast (WEB-FR-15, WEB-NFR-13) |
| frontend-quality-workflow | repo | EXECUTE | new gates join make lint or the build-artifact step (T19.1.6, T19.3.3) |
| frontend-testing-workflow | repo | EXECUTE | Playwright two-config journey, flag on/off/down specs (T19.1.7, T19.8.3) |
| load-testing | repo | EXECUTE | k6 probe scenario planned (T19.6.2, WEB-FR-34) |
| observability-instrumentation | repo | EXECUTE | metrics and JSON logs requirements (WEB-FR-27, WEB-NFR-8, T19.5.4, T19.7.5) |
| quality-standards | repo | EXECUTE | floors restated as raise-only (WEB-NFR-12); no threshold change planned |
| testing-workflow | repo | EXECUTE | test layers chosen per task (Jest, Bats, Playwright, k6, helm-unittest) |
| access-control-safety-testing | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| accessibility-audit | plugin | EXECUTE | folded into T19.3.8 and T19.8.5 through make test-a11y |
| adding-ci-gates | plugin | EXECUTE | lint-runtime-config, serving-config check, lint-headers-live, B2 and D2 planned as new gates |
| api-extractor-forgotten-export-resolution | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| architectural-reconciliation | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| aria-label-split-text-rendering | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| auth-testing-with-seeded-tokens | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| barrel-export-validation-testing | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| batch-implementation-triage | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| bats-fixture-full-validation | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| bats-test-workflow | plugin | EXECUTE | Bats cases specified for gates and removals |
| bmad-autonomous-planning | plugin | EXECUTE | chain research, brief, PRD, architecture, epics, readiness, run-summary produced |
| bmad-fr-nfr-review-gate | plugin | EXECUTE | FR/NFR traceability done in PRD and readiness; the gate itself runs at implementation |
| ci-infrastructure-refactoring | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| ci-single-check-validation | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| codeql-cache-corruption | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| compliance-drift-guard | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| configuration-management | plugin | EXECUTE | runtime vs build-time classification (research 7) |
| deferred-di-reflect-metadata-optimization | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| depcruise-rule-alternative-disjointness | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| dependency-cve-gate | plugin | NOT APPLICABLE | no dependency change in this PR; S19.7 adds the server image, covered by Trivy in the org workflow |
| dependency-upgrade-troubleshooting | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| docker-dev-rebuild-after-migration | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| editorconfig-cyrillic-triage | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| eslint-config-parity-check | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| figma-design-review-before-code | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| github-actions-workflow-authoring | plugin | EXECUTE | ci/publish/promote and retirement of deploy and sandbox workflows planned |
| github-pr-merge-readiness-audit | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| github-pr-workflow-approval-gate | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| graphql-api-hardening | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| host-stack-infrastructure | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| husky-pre-commit-bypass | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| integration-singleton-isolation | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| jest-dom-aria-assertion-pattern | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| jsdom-mui-mutation-traps | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| lint-rule-pattern-verification | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| make-target-maintenance | plugin | EXECUTE | new make targets (generate-serving-config, lint-runtime-config, lint-headers-live) need Bats contract rows (T19.3.3, T19.1.6, T19.4.2) |
| mui-autocomplete-freesolo-ghost-text | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| mutation-gate-barrel-leaf-extraction | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| mutation-shard-capacity-growth | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| mutation-test-barrel-import-trap | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| mutation-testing-stryker-gotchas | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| parser-library-preference | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| performance-budget-calibration | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| playwright-mobile-device-lane | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| playwright-visual-baseline-grep-title | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| pr-batch-merge-validation | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| qlty-eslint-runtime-mismatch | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| qlty-local-check-ts-sandbox-false-positive | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| qlty-transient-build-error | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| rca-component-structuring | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| react-ref-callback-cleanup | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| retriggering-ai-reviews | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| review-thread-resolution-workflow | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| rsbuild-dev-server-containerized-ci | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| shared-module-extraction | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| shell-command-verification-robustness | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| storybook-controlled-components | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| storybook-dev-host-launch | plugin | NOT APPLICABLE | Storybook untouched |
| storybook-dev-server-visual-test-staleness | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| storybook-figma-audit | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| storybook-file-pattern-sync | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| storybook-story-authoring | plugin | NOT APPLICABLE | no UI component added |
| storybook-visual-state-nested-props | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| stryker-mutation-timeout-regression-alarm | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| test-discovery-contract | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| test-naming-and-fixture-clarity | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| two-colour-focus-ring | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |
| uri-path-validation-normalization | plugin | NOT APPLICABLE | not applicable: planning-only run and the story set adds no work of this kind |

## Review round 1 (automated reviewer, 16 findings)

An automated reviewer (a review bot acting as the pull request reviewer, not the independent
readiness reviewer) left 16 findings on the pull request. Each was checked against the
repository (`src/features/landing/api/graphql/apollo.ts`, `pages/_app.tsx`, `src/config/env.ts`,
`.env`, `scripts/cloudfront_routing.js`, `config/routes.json`, the six Dockerfiles) and the
bundle. All 16 are valid. The counts are unchanged: 37 WEB-FR, 14 WEB-NFR, 12 stories, 59 tasks
(no fix adds or removes a requirement, story or task; some fixes change review records only).

| Id | Short name | Disposition | Where fixed |
| --- | --- | --- | --- |
| 4816058771 | Sign-up uses the GraphQL endpoint, not `NEXT_PUBLIC_API_URL` | Valid: `apollo.ts` uses `NEXT_PUBLIC_GRAPHQL_API_URL`; `NEXT_PUBLIC_API_URL` is only a Sentry trace target in `_app.tsx` | research 7 (inventory, table, intro) and 8 (optional legacy endpoint); brief assumption; PRD WEB-FR-1, 30, 31, A-4; architecture W-4, W-9; epics T19.1.3, T19.1.7, T19.8.2; readiness B1 row |
| 4816058783 | Stale readiness digest | Valid: digest did not match the file | run-summary sha256 table regenerated after all edits |
| 4816058795 | Traceability table incomplete | Valid: FR-29, 50, 55, 71, 76 and most NFRs were missing | PRD traceability table now complete (every org item of the Org column), labelled as complete; readiness coverage note |
| 4816058798 | HEAD cannot carry a body | Valid | PRD WEB-FR-12: GET full body shape; HEAD same status and headers, no body |
| 4816058803 | Parity criterion stricter than S19.4 | Valid: the fail-open catch has no live analogue | brief success measure; PRD WEB-FR-19 (generator test, live test or not-applicable reason, as T19.4.3) |
| 4816058806 | Wrong target for live headers | Valid: `lint-headers-live` probes the image, `lint-headers` is the CloudFront check | brief success measure |
| 4816058809 | T19.8.1 sequencing | Valid: S19.8a uses a build-time endpoint, runtime comes in T19.8.6 | epics T19.8.1; PRD WEB-FR-30 |
| 4816058811 | Dockerfile exception contradicts WEB-FR-37 | Valid: exception removed; `lint-docker-policy` must pass for all six Dockerfiles | epics T19.7.1 (WEB-FR-37 and the readiness M8, M9 row already required all six) |
| 4816058815 | `/offline` in rewrite source | Valid: `config/routes.json` has `/offline`; the edge ROUTE_MAP excludes it | architecture section 4; PRD WEB-FR-9; epics T19.3.4, T19.3.6 (`/offline` 404, `/offline.html` 200) |
| 4816058817 | 304 not exercised by live headers | Valid | epics T19.4.2 and S19.4 acceptance; PRD WEB-FR-17; architecture section 5 |
| 4816058822 | Inline JSON not HTML-safe | Valid | epics T19.1.5 and S19.1 acceptance (test value `</script>`); PRD WEB-FR-2; architecture W-4 |
| 4816058826 | Execution log column header | Valid: rows name the executor | run-summary execution log header renamed to Executor |
| 4816058832 | `NEXT_PUBLIC_USER_SERVICE_VERSION` does not exist | Valid: the pin is `USER_SERVICE_VERSION` in `.env`, not a client variable | research 7 table (now documents the real pin as outside runtime config) |
| 4816058837 | UX-alignment stage skipped | Valid | readiness: step-04-ux-alignment added with a UX alignment section |
| 4816058842 | Iteration-4 outcome contradicts accepted-minor | Valid: n1 and n2 were accepted, not fixed | readiness iteration table; run-summary execution log; post-verdict row added |
| 4816058847 | Four proposed stories, not three | Valid: S19.7, S19.8a, S19.8b, S19.9 | brief scope |

## Review round 2 (commit 8b2dc32, 2 findings)

Review round 2 (commit 8b2dc32) answered two findings: the visual-baselines row of the readiness
UX table now claims unchanged rendered appearance, and the round-1 count sentence was made
precise. That fix missed the same claim in architecture W-6, which round 3 (4816421943)
corrected.

## Review round 3 (automated review, 9 findings)

The third automated review round left 9 findings. Each was checked against the current
documents and the repository. All 9 are valid. The counts are unchanged: 37 WEB-FR, 14 WEB-NFR,
12 stories, 59 tasks, 9 ADRs (the fixes extend existing requirements, tasks and ADRs, and add
two design risks, R-16 and R-17, to the architecture risk table).

| Id | Short name | Disposition | Where fixed |
| --- | --- | --- | --- |
| 4816421938 | Prior release assets are not retained across rollouts | Valid: the image holds only the current export, so a page of an earlier release gets 404 for its chunks, and the asset check of WEB-FR-33 runs only before the switch | architecture W-2 (retention for 14 days and at least two releases, copied from the previously promoted image; shared store rejected) and R-16; PRD WEB-FR-10, WEB-NFR-1; epics T19.3.5, T19.5.2, S19.3 and S19.5 acceptance |
| 4816421941 | Runtime-config change can break the live S3 site before cutover | Valid: S19.1 does not run before S19.6 by dependency and the S3 path never runs the pod init step, so neutral defaults could ship. Ordering S19.1 after S19.6 is impossible (S19.6 depends on S19.5, which depends on S19.1 transitively, via S19.3 and S19.7), so the init script gets a build mode | architecture W-4 and R-17; PRD WEB-FR-1; epics T19.1.5, T19.1.7, S19.1 acceptance |
| 4816421943 | HTML parity claim | Valid: W-4 changes every HTML document | architecture W-6 now claims unchanged rendered appearance and keeps the visual regression check |
| 4816421945 | Edge not tested when it supplies error headers | Valid: T19.4.2 probed only the server, while W-7 allows the HTTPRoute layer | epics T19.4.2 (same checks through the edge in k3d when the fallback is selected; the gate fails if only the server was probed) |
| 4816421946 | Noindex via init render | Valid: an init render changes HTML only and cannot set a response header or cover non-HTML | epics T19.5.3 (chart filter or server header rule, no init render); PRD WEB-FR-26 |
| 4816421951 | Legacy endpoint before the runtime seam exists | Valid: S19.8a lands in P3, before S19.1 | epics T19.8.2 and T19.8.6 (build-time variable in S19.8a, moved to runtime config in S19.8b); PRD WEB-FR-31 and A-4; architecture W-9 |
| 4816421955 | UX check attributed to the independent review | Valid: the section was written after the verdict | readiness front matter (`postVerdictSteps`) and the section heading and note; the independent steps list no longer names step 04 |
| 4816421959 | Image listing as Q3 fallback | Valid: a listing cannot reject `/%73w.js` while keeping `/sw.js` | research Q3 (reject before decoding, edge fallback); PRD WEB-FR-11; epics T19.3.6 (encoded allow-listed name in the hostile table) |
| 4816421961 | Code-review triage row | Valid: the row said no review comments exist while review rounds are recorded | run-summary skill-triage row changed to EXECUTE with the evidence |

Follow-up to round 3, after an independent check of the fixes: the asset retention now states
its limits (forward window during the canary accepted as residual risk R-16 with WEB-NFR-1
narrowed, first image, roll-forward rollback, retained sets gated by the listing test); the
build mode reads `.env.production`, runs after `lint-runtime-config`, and its test covers every
value of the runtime schema; S19.8b and its scheduling note name the legacy endpoint; T19.1.5
names website-infrastructure as the owner of the build that calls the mode. Counts unchanged.

## Review round 4 (automated review, 4 findings)

The fourth automated review round left four findings after the round-3 fixes. Each was checked
against the documents. All four are valid. Counts unchanged: 37 WEB-FR, 14 WEB-NFR, 12 stories,
59 tasks.

| Short name | Disposition | Where fixed |
| --- | --- | --- |
| Build mode conflicts with the unconditional WEB-FR-4 gate | Valid: WEB-FR-4 forbids runtime values in `out/`, and the build mode writes them | PRD WEB-FR-1 and WEB-FR-4: the gate checks the neutral `out/` before the build mode; the post-gate render for the S3 artifact is the sole transitional exception until S19.9 |
| WEB-NFR-1 residual omits the revert case | Valid: W-2 and R-16 also accept a revert to an older digest | PRD WEB-NFR-1: revert case added, a release rollback is a roll-forward, the forward and revert cases are recorded, not gated |
| Negative fixture could contradict the two-release minimum | Valid: a second-previous release older than 14 days must stay | epics T19.3.5 and T19.5.2: the absent set is both older than 14 days and beyond the two most recent previous releases; a positive fixture keeps the second-previous release |
| Rollout test through the Service can miss a failing pod | Valid: a Service spreads requests | epics T19.5.2 and S19.5 acceptance: earlier-release assets are also requested from every pod directly |

Related earlier follow-ups: round 2 has its own heading above; architecture W-2 cites the canary
of the platform rollout (section 1) and not WEB-NFR-1; in T19.5.2 the forward case is expected
and recorded, while 200 for every asset of the new release from every pod after completion is
gated.

## Review round 5 (automated review, 6 findings)

The fifth automated review round left six findings after the round-4 fixes. Each was checked
against the documents. All six are valid. Counts unchanged: 37 WEB-FR, 14 WEB-NFR, 12 stories,
59 tasks (the fixes extend WEB-FR-1, WEB-FR-10, WEB-FR-11, WEB-FR-33, WEB-NFR-14 and existing
tasks, and add one design risk, R-18, to the architecture risk table).

| Comment id | Short name | Disposition | Where fixed |
| --- | --- | --- | --- |
| 4816629421 | Two builds from one predecessor can drop chunks | Valid: two builds that copy from the same promoted image each omit the chunks the other added | architecture W-2 (promotion is a compare-and-swap on the recorded predecessor digest, in one serialised concurrency group); PRD WEB-FR-10; epics T19.7.3, S19.7 acceptance (positive and stale-predecessor negative case), T19.3.5 |
| 4816629424 | Retention counted from the release date | Valid: a release keeps serving pages until its successor is promoted | architecture W-2 (14 days from the end of service recorded in the manifest, two-release minimum kept); PRD WEB-FR-10; epics T19.3.5, T19.5.2 and S19.3 acceptance (negative case: stopped serving more than 14 days ago and beyond the two most recent previous releases) |
| 4816629425 | First image starts empty | Valid: the first image has no predecessor, so chunks of recent S3 releases would be missing | architecture W-2 limit (2): seeded with the S3 sets inside the window, one manifest entry each; PRD WEB-FR-33; epics T19.3.5, T19.6.1 and S19.6 acceptance (seeded assets answer 200 through the new path, besides the CloudFront `index.html` check; the expected list comes from the S3 deploy history and bucket listing, outside the image, and is compared with the manifest and the served assets; an in-window release missing from the image blocks the switch); also in architecture W-2 limit (2) and PRD WEB-FR-33; follow-ups: PRD WEB-NFR-14 acceptance names the S19.7 upload acceptance, epics S19.7 Verification names the fake-registry test, architecture W-2 states that the next build writes each end-of-service moment from the promotion time of the current promoted image |
| 4816629427 | DNS rollback lacks new chunks | Valid: after a rollback to S3 a page opened on a new release asks for chunks the frozen bucket does not hold | architecture W-2 limit (3), section 6 cutover and R-18 (additive `_next/static` upload per promoted release during the rollback window); PRD WEB-NFR-14; epics T19.7.3 and S19.7 acceptance, T19.6.3 runbook check, T19.9.6 removal |
| 4816629429 | S19.1 requires endpoints that move later | Valid: S19.1 asserted the flags and legacy endpoints in every document, but T19.8.6 moves them later | epics T19.1.6, T19.1.7 and S19.1 acceptance (S19.1 schema without those endpoints); T19.8.6 and a new S19.8b acceptance carry the assertion; PRD WEB-FR-1 |
| 4816629432 | Hostile URI table not run through the edge | Valid: the edge run happened only when the Q3 fallback was chosen | epics T19.3.6 and S19.3 acceptance (edge run in every case); PRD WEB-FR-11. Second half of the same comment: the direct-server table must not require the 404 when the edge fallback is selected, because a server that decodes `/%73w.js` may legitimately return `/sw.js` with 200. Fixed as: fallback not selected, every direct-server row is the 404 shape; fallback selected, direct-server rows are recorded but not required and the edge run must give the 404 shape |


## Review round 6 (automated review, 1 finding)

| Comment | Finding | Disposition |
| --- | --- | --- |
| 4816659826 | The seeded first image needs an end-of-service moment for every S3 release, but the last S3 release keeps serving through CloudFront until the DNS switch. | Valid. Architecture W-2 limit (2) and T19.3.5: an earlier S3 release ends at the S3 deployment of its successor; the last S3 release is recorded open-ended in the first image, the switch moment is recorded at cutover (T19.6.3), and the first build after the switch writes it as that release's end of service, so its 14 days start at the switch. Counts unchanged. |

## Review round 7 (automated review, 5 findings in 4 comments)

| Comment | Finding | Disposition |
| --- | --- | --- |
| 4816880400 | The cutover gate's expected `_next/static` list depends on the current bucket listing, so a chunk missing from the bucket and unrecorded is absent from the list and the gate passes. | Valid. Architecture W-2 limit (2), PRD WEB-FR-33 and epics T19.6.1, T19.3.5 and the S19.6 acceptance: each S3 release's `_next/static` set is recorded at deploy time (an S3 release manifest written by the last S3 deploys), a one-off reconstruction covers earlier releases from the deploy history, with the retained build artifacts as an explicit input; the switch blocks when any in-window release's chunk is missing, including a chunk the bucket no longer lists. |
| 4816880406 | Requiring the expired set to be absent conflicts with retaining a content-hashed path that an expired and a retained release share. | Valid. Architecture W-2 and epics T19.3.5 and the S19.3 acceptance: pruning removes only paths no current or retained release references; a test and an acceptance case cover an expired set that shares a path with a retained set. |
| 4816880408 | WEB-FR-1 calls the S3 render the sole gate exception, but T19.1.6 also exempts the flags endpoint and, when A1 is false, the legacy GraphQL endpoint until S19.8b. | Valid. PRD WEB-FR-1 and WEB-FR-4, and the matching sentence of architecture W-4, record the staged exemption through S19.8b besides the S3-render exception that ends at S19.9. |
| 4816880410 (a) | WEB-FR-10 does not state that the last S3 release's retention starts at the DNS switch, not at promotion. | Valid. PRD WEB-FR-10 states the exception: open-ended until the switch, matching architecture W-2 limit (2). |
| 4816880410 (b) | The retention clock starts at promotion of the successor, but the canary rollout runs afterwards and old replicas keep answering. | Valid. PRD WEB-FR-10, architecture W-2 and epics T19.3.5, T19.7.3 and the S19.3 acceptance: end of service of a Kubernetes release is the completion of its successor's rollout (all old replicas gone, Argo Rollouts status Healthy at 100%), recorded by a rollout-watching step in T19.7.3 and copied into the manifest by the next build. |

Counts unchanged: 37 WEB-FR, 14 WEB-NFR, 12 stories, 59 tasks.

## Review round 8 (automated review, 2 findings)

| Comment | Finding | Disposition |
| --- | --- | --- |
| 4816912862 | The S19.6 acceptance (and the matching text) asks for chunks missing from the image manifest, but the image retention manifest records release entries (release, release date, end-of-service moment), not chunk sets. | Valid. Architecture W-2 (the retention paragraph now states one manifest entry per retained release, with the chunks in the image listing, and limit (2)), PRD WEB-FR-33 and epics T19.6.1 and the S19.6 acceptance: the check compares the expected list with the image retention manifest for release entries, and with the image listing and the served assets for chunks; the switch is blocked when an in-window release has no manifest entry or any chunk is missing from the listing or the served assets, even a chunk the bucket no longer lists. |
| 4816912869 | The Subagent execution log has no row for review round 7. | Valid. Rows for review rounds 7 and 8 added to the log, and a Review round 8 table added after round 7. |

Counts unchanged: 37 WEB-FR, 14 WEB-NFR, 12 stories, 59 tasks.

## Open questions, warnings, next step

1. Add S19.7 to S19.9 (about 9 more days) and S19.8a as a dependency of S14.12 in the org epics.
2. Static-web-server capability checks Q1 to Q10 (research 5) are assumptions until T19.3.1.
3. OQ-1 chart filters and probe paths (E7); OQ-2 shared asset-check helper; OQ-3 `www` behaviour;
   OQ-5 A1 outcome decides the meaning of exposure off.
4. Every implementation PR touches CODEOWNERS-protected paths and needs the code owner.
5. Next step: orchestrator pushes this branch; implementation starts at S28.3-W (P0), then S19.1.

## Artifact sha256

```text
ddcc197c7da2c8343d6c4cc791adb9ec9ed7d713b89b8cb404fe4f4825188830  architecture-546-k8s-static-web-server-2026-12-06.md
a465b560d508527bf898a1f3fd870c56601b25930308cc706cbe7845b2238825  brief-546-k8s-static-web-server-2026-12-06.md
5ca9593344f9b2573fe940841c9ad5feb0bf3a8a19da500894cf0ad0deb8da10  epics-546-k8s-static-web-server-2026-12-06.md
1dce19ceb0e2bcb40c5ee4379a4812779e6de9b46e541e96e00e8d9deed21ac4  prd-546-k8s-static-web-server-2026-12-06.md
d922eb8a72c1a523a75833bd5b1ed5ba72b2d2b43a12522182ef939c39b3ae08  readiness-546-k8s-static-web-server-2026-12-06.md
458e611ca0b0946713532662d57461e0fde5d1f4953add107a42cdeec1120a18  research-546-k8s-static-web-server-2026-12-06.md
```

The sha256 of this file is not self-recorded; it appears in the commit.
