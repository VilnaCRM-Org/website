---
verdict: PASS
iteration: 4
stepsCompleted:
  - step-01-document-discovery
  - step-02-prd-analysis
  - step-03-epic-coverage-validation
  - step-05-epic-quality-review
  - step-06-final-assessment
postVerdictSteps:
  - step-04-ux-alignment
inputDocuments:
  - ./research-546-k8s-static-web-server-2026-12-06.md
  - ./brief-546-k8s-static-web-server-2026-12-06.md
  - ./prd-546-k8s-static-web-server-2026-12-06.md
  - ./architecture-546-k8s-static-web-server-2026-12-06.md
  - ./epics-546-k8s-static-web-server-2026-12-06.md
workflowType: implementation-readiness
status: Final
---

# Implementation readiness - website#546 (E19 plus E28 and E20 slices)

**Assessor:** independent reviewer, a separate headless process with read-only
tools, that did not write the bundle. Its raw reports are kept with the run record; this file
summarises them.

**Final verdict: PASS** (iteration 4: 0 blocking, 0 major, 2 minor accepted).

## Iteration log

| Iteration | Verdict | Findings | Outcome |
| --- | --- | --- | --- |
| 1 | FAIL | 2 blocking, 9 major, 9 minor | All corrected |
| 2 | FAIL | 0 blocking, 4 major (N1 to N4), 9 minor | All corrected |
| 3 | FAIL | 0 blocking, 1 major (P1), 5 minor | All corrected |
| 4 | PASS | 0 blocking, 0 major, 2 minor | n1 and n2 accepted, not fixed (see Accepted minor findings) |
| Post-verdict | Automated review round 1 | 16 findings, all verified valid | All corrected; see the run summary, Review round 1 |
| Post-verdict | Automated review round 2 | 2 findings, corrected in commit 8b2dc32 | See the run summary, Review round 2 |
| Post-verdict | Automated review, third round | 9 findings, all verified valid | All corrected; see the run summary, Review round 3 |
| Post-verdict | Automated review, fourth round | 4 findings, all verified valid | All corrected; see the run summary, Review round 4 |
| Post-verdict | Automated review, fifth round | 6 findings, all verified valid | All corrected; see the run summary, Review round 5 |
| Post-verdict | Automated review, sixth round | 1 finding, verified valid | Corrected; see the run summary, Review round 6 |
| Post-verdict | Automated review, seventh round | 5 findings in 4 comments, all verified valid | All corrected; see the run summary, Review round 7 |

## Blocking and major findings and how they were fixed

| Finding | Substance | Fix |
| --- | --- | --- |
| B1 | Flag off was modelled as no sign-up, which is wrong under A1-false | Off means route disabled: unavailable state under A1-true, optional legacy GraphQL endpoint under A1-false (A-4, OQ-5) |
| B2 | `deploy.yml` deleted while the rollback re-enables the old deploy action | Kept, unmodified, until the frozen stack is destroyed (W-5, WEB-FR-35, WEB-NFR-14) |
| M1 | S19.9 dependencies and guardrail additions in the wrong story | Per-task dependencies; B2 and D2 moved to T19.3.8 |
| M2, N1, N2, P1 | Removal tasks left other gates red (`job-log-secrets-scan.yml`, ruleset exclusions, `rollback-info.sh`, `security_workflows.bats`, `prod_guardrails.bats`) | Each removal task now names every dependent file and the proving Bats suite |
| M3 | Readers of the function file not listed | Full reader list, re-point before delete |
| M4 | Probe set included the deliberately unmapped `/offline` | Probe `/offline.html` |
| M5 | Org rehearsal criterion of S19.6 dropped | Restored word for word |
| M6 | Build-dependent check inside hermetic `make lint` | Moved to the build-artifact validation |
| M7, N4 | S19.8 scheduled after the org ladder rehearsal | Split into S19.8a (P3, build-time endpoint) and S19.8b (P4) |
| M8, M9 | NFRs without tasks; ECR bases beyond the main Dockerfile | Per-task NFR line; WEB-FR-37 covering all six Dockerfiles |
| N3 | Blocking smoke checks would break the scheduled uptime workflow before the switch | Blocking for in-cluster hosts first, production origin after T19.9.3 |

## UX alignment (step 04, added after the verdict)

The independent review skipped this step. The section below was written by the main worker
after the iteration 4 verdict and has not been independently assessed.

No UX specification exists for this work and none is required: the brief puts any UI or copy
change out of scope. The user-visible and accessibility behaviour that the plan does touch was
checked against the requirements:

| Behaviour | Where planned | Alignment |
| --- | --- | --- |
| Branded 404 page text, noindex meta, contrast 16.8:1 | WEB-FR-12, WEB-NFR-13, T19.3.8 | Same text and styles as today; `make test-a11y` runs on the generated page |
| Sign-up unavailable state when the flag is off | WEB-FR-31, T19.8.2, T19.8.5 | Existing state reused, announced as today; no new UI |
| Page weight and first paint with the inline runtime block | WEB-FR-2, WEB-FR-15, S19.1 acceptance | Lighthouse floors unchanged; no extra request |
| Visual baselines | WEB-FR-22, T19.7.2 | Rendered appearance unchanged (the runtime-config block changes the HTML by design), baselines unchanged |

## Coverage check (verified by the reviewer against the org epics)

| Org item | Story | Id kept | Acceptance criteria kept |
| --- | --- | --- | --- |
| S19.1 to S19.5 | same ids | yes | yes, plus repo additions |
| S19.6 | S19.6 | yes | yes, 3 of 3 including the test-zone rehearsal |
| S20.2 | S20.2 | yes | yes |
| S28.3 | S28.3-W (additive; crm owns S28.3) | additive | web half |
| FR-22, 54, 61, 74, 75, 52, 62 | WEB-FR mapped in the PRD | | |

Every WEB-FR and WEB-NFR has at least one story or task. The PRD traceability table to the org now lists every org item named by a requirement.

## Accepted minor findings

- Task order inside S19.3 (T19.3.8 before T19.3.7) and S19.4 (T19.4.6 before T19.4.5) is
  cosmetic and left as is.
- Research section 4 describes assertion E as "stays armed"; T19.9.1 supplies the test-only
  fixture that keeps it covered.

## Facts the reviewer re-verified against the repository

ROUTE_MAP 7 entries; 4 allowed directories, 14 files, 11 extensions; 17 denied features;
assertions A to G with G failing closed when no sandbox workflow exists; the `website`
workflow name is `deploy.yml`; the uptime check runs every 30 minutes against the canonical
origin; all quoted line counts exact; ADR 0017 is the next free number.

## Residual risks and questions for the orchestrator

1. Static-web-server behaviour Q1 to Q10 is assumed, not proven; T19.3.1 proves it first and
   each question has a fallback.
2. OQ-1 (library chart filters and probe path overrides) and OQ-2 (shared asset-check helper)
   depend on E7 and E18.
3. S19.8a must be added as a dependency of org S14.12.
4. The A1 outcome decides the meaning of exposure off.
5. Org E19 is sized 10 days; the repo breakdown is about 25.
