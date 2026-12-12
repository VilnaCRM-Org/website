---
verdict: PASS
iteration: 5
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
amendedOn: 2026-12-08
---

# Implementation readiness - website#546 (E19 plus E28 and E20 slices)

**Assessor:** independent reviewer, a separate headless process with read-only
tools, that did not write the bundle. Its raw reports are kept with the run record; this file
summarises them.

**Final verdict: PASS** (iteration 5: 0 blocking, 0 major, 3 minor accepted, 8 open items for the
org plan, 11 after round 14, 19 after round 15, 22 after round 16). The parity amendment of 2026-12-07 (iteration 5, below) was checked again by its author
with mechanical checks and passes; an independent reviewer who did not write it blocked the first
version, the fixes were applied, and the re-review approved iteration 5.

## Iteration log

| Iteration      | Verdict                                                            | Findings                                                                                                                                                    | Outcome                                                                       |
| -------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1              | FAIL                                                               | 2 blocking, 9 major, 9 minor                                                                                                                                | All corrected                                                                 |
| 2              | FAIL                                                               | 0 blocking, 4 major (N1 to N4), 9 minor                                                                                                                     | All corrected                                                                 |
| 3              | FAIL                                                               | 0 blocking, 1 major (P1), 5 minor                                                                                                                           | All corrected                                                                 |
| 4              | PASS                                                               | 0 blocking, 0 major, 2 minor                                                                                                                                | n1 and n2 accepted, not fixed (see Accepted minor findings)                   |
| Post-verdict   | Automated review round 1                                           | 16 findings, all verified valid                                                                                                                             | All corrected; see the run summary, Review round 1                            |
| Post-verdict   | Automated review round 2                                           | 2 findings, corrected in commit 8b2dc32                                                                                                                     | See the run summary, Review round 2                                           |
| Post-verdict   | Automated review, third round                                      | 9 findings, all verified valid                                                                                                                              | All corrected; see the run summary, Review round 3                            |
| Post-verdict   | Automated review, fourth round                                     | 4 findings, all verified valid                                                                                                                              | All corrected; see the run summary, Review round 4                            |
| Post-verdict   | Automated review, fifth round                                      | 6 findings, all verified valid                                                                                                                              | All corrected; see the run summary, Review round 5                            |
| Post-verdict   | Automated review, sixth round                                      | 1 finding, verified valid                                                                                                                                   | Corrected; see the run summary, Review round 6                                |
| Post-verdict   | Automated review, seventh round                                    | 5 findings in 4 comments, all verified valid                                                                                                                | All corrected; see the run summary, Review round 7                            |
| Post-verdict   | Automated review, eighth round                                     | 2 findings, both verified valid                                                                                                                             | Corrected; see the run summary, Review round 8                                |
| Post-verdict   | Automated review, ninth round                                      | 7 findings, all verified valid                                                                                                                              | All corrected; see the run summary, Review round 9                            |
| Post-verdict   | Automated review, tenth round                                      | 5 findings, all verified valid                                                                                                                              | All corrected; see the run summary, Review round 10                           |
| Post-verdict   | Automated review, eleventh round                                   | 3 findings, all verified valid                                                                                                                              | All corrected; see the run summary, Review round 11                           |
| Post-verdict   | Automated review, twelfth round                                    | 1 finding, verified valid                                                                                                                                   | Corrected; see the run summary, Review round 12                               |
| Post-verdict   | Automated review, thirteenth round                                 | 1 finding, verified valid                                                                                                                                   | Corrected; see the run summary, Review round 13                               |
| 5 (2026-12-07) | Re-run after the parity amendment, by its author                   | 0 blocking, 0 major, 3 minor, 8 open items for the org plan; re-run after the independent review (BLOCK) with its fixes; independent re-review approved     | Section "Iteration 5" below                                                   |
| Post-verdict   | Parity audit against website-infrastructure (round 14, 2026-12-08) | 7 groups of gaps and 10 evidence corrections, scripted checks re-run; the independent review of the first commit blocked it with 11 findings, all corrected | All corrected; see the run summary, Round 14 and the section "Round 14" below |

## Iteration 5: re-run after the parity amendment (2026-12-07)

Scope: the amendment for same-or-better capability (org NFR-33, decisions P-D1 to P-D10, ADR-27 to
ADR-36, org epics E19 S19.1 to S19.13 and E36). Method: the author of the amendment re-ran steps 01 to 03, 05
and 06 with scripted checks over the seven files and the org epics. It is not the independent
reviewer of iterations 1 to 4. Step 04 (UX alignment) is unchanged: no UI or copy changes were added.

| Check                                                                                                          | Result                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every WEB-FR (55) and WEB-NFR (18) has a story or a task                                                       | Pass: coverage table of the epics file lists WEB-FR-1 to 55 and WEB-NFR-1 to 18; no id is missing (updated in round 14)                                                                        |
| Every WEB-FR and WEB-NFR names an org requirement and appears in the PRD traceability                          | Pass: FR-24, 81 to 86, 89 to 91 and NFR-33, 34 added to the table; round 14 adds FR-47, and WEB-FR-55 sits under FR-47 and FR-81 (updated in round 14)                                         |
| Every story id used in the epics file exists in the org epics, except the local additive slice S28.3-W         | Pass: all S-ids resolve against the org headings (checked by script); S28.3-W is the one id with no org story, a website-only slice of org S28.3 that the epics file marks as local            |
| Every task id referenced exists                                                                                | Pass: 89 tasks (86 at iteration 5, T19.5.11, T19.7.9 and T19.13.5 added in round 14); the only external ids are org tasks T0.13.2, T0.13.3, T36.2.3, T36.5.1 and T36.5.3 (updated in round 14) |
| The 61 audited capabilities (WEB-P-1 to 61) are traced                                                         | Pass: parity trace table at the end of the PRD, grouped, every row has an org story or a repo requirement                                                                                      |
| Org stories S19.1 to S19.13 are mirrored with their ids, acceptance criteria and dependencies                  | Pass, with the differences listed below                                                                                                                                                        |
| S19.6 states the origin switch, the rollback, the gate on the parity stories and the 14-day stack              | Pass                                                                                                                                                                                           |
| No statement says a plain DNS switch in prod, sandboxes removed without a replacement, or WAF and CDN not used | Pass: checked by grep; remaining "DNS switch" mentions are the CloudFront-off case                                                                                                             |
| Existing ids and file names kept                                                                               | Pass                                                                                                                                                                                           |
| Production code, workflows and gates changed                                                                   | None: planning files only                                                                                                                                                                      |

Legacy test lane check (added after the independent review): every lane of today's pipeline has a
binding equivalent, and a lane that leaves the deployed-verify run is held by the strict required-checks lane
of the pull request (`config/main-ruleset.json`, `strict_required_status_checks_policy`).

| Legacy lane (evidence)                               | Binding equivalent                                                                                                                                                      |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit, lint, mutation (`batch_unit_mutation_lint.sh`) | `ci-quality` on the exact commit (WEB-FR-38); the same checks in the pull-request lane                                                                                  |
| Playwright e2e (`batch_pw_load.sh`)                  | The `deployed-verify` run on GitHub, specs tagged `@deployed`; mock-dependent specs in the pull-request lane (OQ-6)                                                     |
| Playwright visual                                    | The `deployed-verify` run on the same workflow image and baselines                                                                                                      |
| Lighthouse desktop and mobile (`batch_lhci_leak.sh`) | The `deployed-verify` run                                                                                                                                               |
| memlab (skipped in CodeBuild)                        | The `deployed-verify` run, now really run (better)                                                                                                                      |
| k6 smoke, average, stress, spike                     | Smoke in the `deployed-verify` run; all four in the pull-request lane; average through the edge and stress and spike as an in-cluster Job in the nightly run (ADR W-17) |
| Route healthcheck (`route_healthcheck.py`)           | Content check in the `deployed-verify` run, the shadow canary and the probes                                                                                            |
| Certificate check                                    | Expiry alert 14 days ahead and the probes                                                                                                                               |
| Post-deploy smoke (`deploy.yml`, off by default)     | The shadow canary (token-guarded header route, `@deployed` suite) before any user weight; a red result aborts and the stable ReplicaSet serves                          |
| Accessibility route scans                            | Pull-request lane and the nightly run                                                                                                                                   |

Differences from the org plan, none of which blocks the bundle:

| Item                                | Org plan                                                                          | This bundle                                                                                                                                                                                                                     | Why                                                                                                                                                                                                                                    |
| ----------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S19.5 size                          | 2 days                                                                            | 4 days                                                                                                                                                                                                                          | Previews values, the origin host route, the chart wiring of the smoke metric, notices, dashboard and analysis, and the edge protection checks are website work that the org story text does not size                                   |
| S19.6 size                          | 1 day                                                                             | 2 days                                                                                                                                                                                                                          | Origin outage drill, TTFB record and egress estimate need a human with AWS read access                                                                                                                                                 |
| E19 total                           | 32 days                                                                           | 35 days                                                                                                                                                                                                                         | Sum of the two lines above (32 + 2 + 1 = 35); plus S28.3-W (1) and S20.2 (2) the bundle totals 38                                                                                                                                      |
| S19.9 T19.9.1 dependency            | Story depends on S30.6, S19.6, S19.3                                              | Task T19.9.1 also needs S36.20                                                                                                                                                                                                  | Decision D3 is now (b); removing the sandboxes before a preview works loses the per-pull-request URL                                                                                                                                   |
| S19.7 acceptance                    | A maintainer exception may be recorded for a test-only image on ECR or Docker Hub | No exception: all six Dockerfiles and the workflow images pass `lint-docker-policy`                                                                                                                                             | Stricter than the org text and consistent with WEB-FR-37                                                                                                                                                                               |
| S19.8b scope                        | Flags endpoint only                                                               | Flags endpoint and the optional legacy GraphQL endpoint                                                                                                                                                                         | Carried over from earlier review rounds (A1-false)                                                                                                                                                                                     |
| S19.3 task list                     | Org tasks only                                                                    | Adds the website-only task T19.3.9 (S3 release inventory, moved from T19.6.1)                                                                                                                                                   | The first-image test needs it before S19.6                                                                                                                                                                                             |
| S19.9 task list                     | Org tasks only                                                                    | Adds the website-only task T19.9.7 (close the post-switch parity rows, hand-off)                                                                                                                                                | Closes the parity trace without a cycle with S19.6                                                                                                                                                                                     |
| S19.7 task list                     | Org tasks only                                                                    | Adds the website-only tasks T19.7.9 (the check of the 10 minute bound and the runbook entry of the org `service-rollback.yml` dispatch; no website caller) and T19.7.11 (the frozen-bucket upload job and its scoped OIDC role) | Today's origin swap restores the previous build in minutes; the org rollback resets the ref within one Argo sync but may walk the canary steps again (OQ-13), and a roll-forward through the deployed-verify run is slower (WEB-FR-55) |
| S36.7 scope                         | Coraza with the Core Rule Set                                                     | Also an IP-reputation feed (OQ-12) and an explicit method rule for the website hosts (WEB-FR-11)                                                                                                                                | The managed IP reputation list of today's WAF has no counterpart in the Core Rule Set (WEB-FR-47), and the Core Rule Set default allows POST and OPTIONS                                                                               |
| S19.5 and S19.13 task lists         | Org tasks only                                                                    | Add the website-only tasks T19.5.11 (preview cap measurement) and T19.13.5 (rollback drill)                                                                                                                                     | The cap is a measured value and the 10 minute bound needs a timed record (WEB-FR-44, 55)                                                                                                                                               |
| S36.20 / ADR-28                     | 72 h, cap 3 shared by crm and website                                             | 7 days from last push, measured cap per repo (WEB-FR-44)                                                                                                                                                                        | Today's sandbox lives 7 days from its last push and has no cap; the TTL, a shared or per-repository cap and the node budget are an org decision (open item 11)                                                                         |
| S0.13 dependency                    | S0.12, S36.44                                                                     | Also S19.9 (T19.9.7): the hand-off happens after every row is closed                                                                                                                                                            | Org-side edge; no website story depends on S0.13                                                                                                                                                                                       |
| S19.10, S19.11, S19.12 dependencies | Story level only                                                                  | Per-task additions (S19.5, S19.7, S19.3, S19.4)                                                                                                                                                                                 | Ordering inside the bundle; no cycle with the org list, and none at task level (T19.5.1, then T19.10.1, then T19.5.9)                                                                                                                  |
| S19.10 scope                        | In-cluster verify Job with the suites                                             | A minimal in-cluster smoke metric and the content check; the suites run in the GitHub `deployed-verify.yml` run that the Rollout analysis dispatches                                                                            | Owner principle P1 (GitHub-first); `values-test.yaml` carries no test-only digest and the one in-cluster test image is the k6 image of T19.10.8 (WEB-FR-39, 41)                                                                        |
| S19.14, S19.15, S19.16              | Not in the org plan                                                               | Shadow canary and mirroring, experiments and QA-agent hooks, speed (one routing source, pre-compression, HTTP/3, TTFB, Web Vitals); 9 days more: E19 44 days, bundle 47                                                         | Owner principles P2 to P5 (round 15); proposed to the org plan under S19.14 to S19.16                                                                                                                                                  |
| Platform pieces of P1 to P4         | Not in the org plan before round 16 (the bundle used provisional ids in round 15) | Org dependencies under the final ids of the approved org epic E37 (S37.1 to S37.22, FR-93 to FR-103, ADR-37 to ADR-40)                                                                                                          | The website describes its consumer side only (PRD A-9); the ids were renumbered in round 16 against bootstrap-infrastructure commit 708a20c                                                                                            |
| Stress and spike k6                 | Not stated                                                                        | Only the k6 smoke runs on GitHub; the average, stress and spike profiles run as an in-cluster k6 Job in test only (nightly)                                                                                                     | They exceed the per-IP edge limit and the GitHub runner address; recorded in ADR W-17 (OQ-18)                                                                                                                                          |
| Inconclusive analysis               | Aborts or passes by metric                                                        | Pauses the Rollout (WEB-FR-43); the org `inconclusive-reaper` (S37.4) alerts at 15 minutes and aborts at 60                                                                                                                     | Owner rule: no data never passes and never rolls back by itself                                                                                                                                                                        |

Open items that need an org decision (listed in the run summary):

1. How the in-cluster edge learns the visitor address behind CloudFront (rate limit, GeoIP block and WAF logs act on CloudFront addresses otherwise); neither S36.8 nor S36.12 says (R-19, OQ-7).
2. CloudFront standard access logs for 365 days: S36.12 has no log delivery, and the edge archive sees cache misses only (R-24, OQ-8). The website origin switch is blocked until the decision and its retention evidence, or the owner's signed acceptance of the loss, once the org plan owners add it to the accepted exceptions of the org parity matrix (today limited to P-D7, ADR-33; OQ-8), exist (S19.6).
3. The origin host name the distribution sends, which S36.12 defines (WEB-FR-46a).
4. Whether `must-revalidate` on the website's class 2 stops stale-if-error at CloudFront (OQ-10, answered by the CloudFront drill of T19.16.3 after the first serve).
5. The availability target value and the stale-if-error window (OQ-9).
6. S36.20 mentions a demo-login seam that the website does not need; the website only needs the generator, the cap and the comment.
7. The size variance of S19.5 and S19.6.
8. Org S0.13 consumes the parity trace only after website T19.9.7 (an org-side edge from S0.13 to S19.9, acyclic), and the org S19.3 and S19.9 task lists gain the website-only tasks T19.3.9 and T19.9.7.
9. Which maintained IP-reputation feed S36.7 uses for the reputation block, its licence and refresh (OQ-12, R-28).
10. Whether `service-rollback.yml` skips the canary steps (for example `promote --full` or the Rollout `rollbackWindow`) and triggers an Argo CD refresh, so that a rollback of prod completes within one Argo sync plus the rollout, at most 10 minutes (OQ-13, R-27). If no fast path holds, WEB-P-18 stays weaker and is an accepted exception for the owner; in that case S19.6 waits for the owner's signature and the org matrix admission of the WEB-P-18 row, as for the logging row.
11. The preview lifetime, the cap and the node budget: org ADR-28 and S36.20 say 72 hours and a cap of 3 shared by crm and website, while WEB-FR-44 asks for 7 days from the last push and a cap per repository measured by T19.5.11. The org decides the TTL, a shared or per-repository cap and the node budget (WEB-FR-44, ADR W-11).
12. The contracts of the platform pieces of the owner principles, now carried by the approved org epic E37: the shadow route plugin and token (S37.1, S37.5), `deployed-verify.yml` and its thin caller (S37.3), `flag-kill.yml` (S37.13), `qa-finding.yml` (S37.19), the `qa-agents` environment and the six GitHub identities (S37.2), GET mirroring (S37.9) and the experiment exporter (S37.11). The ids are final since round 16 (PRD A-9); the item stays open until each org story is built and its contract is confirmed against the website text.
13. Whether the Gateway API traffic-router plugin supports `setHeaderRoute` with a presence match, `setMirrorRoute` and a cookie header match on the chosen gateway, and whether the ext-auth guard (Traefik ForwardAuth plus a Headers middleware) attaches to the plugin-created route; this is the S37.1 capability check, which also decides pre-route validation and the mirror step or its omission (OQ-14, R-30).
14. The CloudFront treatment of shadow requests: origin-direct shadow hostnames or a non-caching behaviour keyed on the header, with `Cache-Control: no-store` on shadow responses, and the forwarding of `vilna_ab_bucket` with HTML cached on it or not cached (S37.6, S37.21; OQ-15, R-30).
15. The retention of a version-level A/B: the new image already holds the stable chunks through the lineage head, the stable variant does not hold the new chunks (safe because the sticky `vilna_ab_bucket` cookie keeps a variant's pages and chunks on one ReplicaSet), a loser ends by the roll-forward whose image holds both, and the only exposure is the guardrail-breach end (OQ-16, R-34; org S37.14).
16. The sink of real-user Web Vitals and the owner-signed targets; the bundle proposes LCP 2.0 s and INP 150 ms at p75 (OQ-17, WEB-NFR-20).
17. Confirmation that only the k6 smoke runs on GitHub and that the average, stress and spike profiles stay an in-cluster k6 Job in test only (OQ-18, ADR W-17).
18. The contract of `deployed-verify.yml` (inputs, the correlation id in `run-name`, the run URL as the measurement, polling, dispatch through `vilna-dispatch`), the rule that an unreachable GitHub pauses the Rollout and never passes it, and the `inconclusive-reaper` limits of S37.4 (WEB-FR-56, WEB-FR-68; R-29).
19. How a token-validated `x-vilna-variant` reaches the flag evaluation: the gateway in front of the relay validates the token and strips the header otherwise, and a relay extension or a targeting rule maps the validated header into the context, an org dependency on S37.10 and S37.18 (OQ-19); fallback: per-variant targeting on a `qa-agents` session key in test only.
20. Org follow-up for S6.3 (website contract input, not yet in the org bundle): `release-pr.yml` enforces the lineage-head compare-and-swap. Before opening the PR, and again at merge, it compares the attested predecessor digest with the digest in `release.yaml` on `main`; the merge uses the expected head SHA, in one serialised concurrency group; on a mismatch it refuses and the build re-runs from the new head. `release.yaml` is written only by that PR (S6.3, S8.3), and `promote.yml` only moves `deploy/prod` (WEB-FR-10, T19.7.3, ADR W-2).
21. Org follow-up for S37.14, S37.6 and S37.21 (website contract inputs): CloudFront forwards `vilna_ab_bucket` to the origin on every behaviour, `/_next/static/*` included, through an origin request policy, and keys HTML on it only; a 404 under `/_next/static/**` and every guard 403 (shadow and synthetic) carry `Cache-Control: no-store` with a distribution-wide `ErrorCachingMinTTL` of 0 for 403 and 404 (CustomErrorResponses); the apex distribution never forwards `x-vilna-shadow` or `x-vilna-variant`; shadow and synthetic traffic use origin-direct hostnames, and the synthetic hostname is a new org deliverable (DNS record, certificate, route and rate-limit allowlist); a non-caching behaviour disables caching for all traffic on its paths, so the origin-direct hostname is the recommended option (WEB-FR-57, 61, 62; OQ-15).
22. Org follow-up for S37.5 and S37.15 (website contract input): precedence for a request that carries both `x-vilna-shadow` and `x-vilna-synthetic`: shadow and synthetic traffic use separate origin-direct hostnames and never share a route (under Gateway API each rule has one header match, so neither rule is more specific, and ties break by route age and name or by rule order); a request with both headers on the shadow hostname has `x-vilna-synthetic` removed by a RequestHeaderModifier on that route (the same holds the other way on the synthetic hostname), which is a case of the S37.1 capability check, and each guard removes its own token header before forwarding (WEB-FR-62, T19.14.3).

Minor findings of this iteration, accepted: (m1) the epics file lists S19.7 before S19.5 in the
overview, as before; (m2) the PRD requirement tables keep WEB-FR-37 before WEB-FR-36 as before;
(m3) the readiness UX table was not re-reviewed by an independent process.

## Round 14: parity audit against website-infrastructure (2026-12-08)

Scope: the amendment of round 14 (WEB-FR-55, the extensions of WEB-FR-11, 17, 40, 44, 47, 53 and 54 and
WEB-NFR-1, ADR W-16, R-27, R-28, OQ-12, OQ-13, T19.5.11, T19.7.9, T19.13.5, and the evidence
corrections of research section 11.6). Method: the author re-ran the scripted checks of iteration 5
over the seven files; it is not the independent reviewer of iterations 1 to 4. Step 04 is unchanged.

| Check                                                   | Result                                                                                                                                                                                                                                   |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Counts re-derived by grep from the files                | 55 WEB-FR, 18 WEB-NFR, 16 stories, 89 tasks, 16 ADRs, R-1 to R-28, OQ-1 to OQ-13, 61 parity rows                                                                                                                                         |
| Every new or extended requirement has a story or a task | WEB-FR-55: T19.7.9, T19.13.1, T19.13.5; WEB-FR-44: T19.5.7, T19.5.11; WEB-FR-47: T19.5.10; WEB-FR-11 and 17: T19.3.6, T19.4.2; WEB-FR-53: T19.5.9, T19.13.1                                                                              |
| Live checks 1 to 6 each have an owner                   | 1 to 4 and 6: T19.12.1; 5: T19.6.5                                                                                                                                                                                                       |
| Every old alarm has a successor or a recorded reason    | The successor table of architecture section 4 lists the CloudFront, WAF, S3, canary, staging and Lambda alarms                                                                                                                           |
| Estimate                                                | Unchanged: the three new tasks sit inside the days of S19.5, S19.7 and S19.13; the owners may raise them on review                                                                                                                       |
| Independent review of the first round-14 commit         | BLOCK with 11 findings (2 blocking, 5 major, 4 minor); all corrected in the amended commit and listed in the run summary, Round 14                                                                                                       |
| Stale text                                              | A grep for the old preview lifetime and cap wording and for the old rollback wording finds only the history of earlier rounds in the run summary and the statements that the old values were rejected (architecture W-11, research 11.6) |

## Round 15: owner principles (2026-12-08)

Scope: the shadow canary, experiments, QA-agent hooks and speed principles P1 to P5 and the shared design D1 to D5: WEB-FR-56 to 67, WEB-NFR-19 to 21, ADR W-17 to W-22, R-29 to R-36, OQ-14 to OQ-19, the rewrite of S19.10, the new stories S19.14 to S19.16, and the re-score of WEB-P-11 and WEB-P-29. Method: the author re-ran the scripted checks over the seven files, and an independent review checked the first commit of this round. Step 04 is unchanged.

| Check                                                   | Result                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Counts re-derived by grep from the files                | 67 WEB-FR, 21 WEB-NFR, 19 stories, 111 tasks, 22 ADRs, R-1 to R-36, OQ-1 to OQ-19, 61 parity rows                                                                                                                                                                                                                  |
| Every new or extended requirement has a story or a task | WEB-FR-39, 41, 43: T19.10.1 to T19.10.8; WEB-FR-56: T19.10.1, T19.10.5, T19.10.8; WEB-FR-57, 58: T19.14.1 to T19.14.7; WEB-FR-59 to 62: T19.15.1 to T19.15.7; WEB-FR-63 to 67: T19.16.1 to T19.16.7                                                                                                                |
| Parity re-score                                         | WEB-P-11 and WEB-P-29 move to better; totals 19 better, 12 at parity, 20 weaker, 10 missing                                                                                                                                                                                                                        |
| Estimate                                                | E19 44 days (17 stories), bundle 47 days: S19.14, S19.15 and S19.16 add 9 days; S19.10 is rewritten inside its days                                                                                                                                                                                                |
| Org workflows                                           | `promote.yml` and `service-rollback.yml` run in bootstrap-infrastructure with `triggering_actor` guards (S37.2, S0.2, FR-47); the website has no caller of either (WEB-FR-23, T19.7.3, T19.7.9)                                                                                                                    |
| Independent review of the first round-15 commit         | BLOCK with 19 findings (5 blocking, 7 major, 7 minor), all fixed in the amended commit and listed in the run summary, Round 15                                                                                                                                                                                     |
| Stale text                                              | A grep for "verify Job" finds only the history of earlier rounds in the run summary, the statements that the in-cluster verify Job was rejected or replaced (architecture W-10 and W-17, the S19.10 row of the differences table above, the run summary round 15 table) and the research quotation of the org text |

## Blocking and major findings and how they were fixed

| Finding        | Substance                                                                                                                                                  | Fix                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| B1             | Flag off was modelled as no sign-up, which is wrong under A1-false                                                                                         | Off means route disabled: unavailable state under A1-true, optional legacy GraphQL endpoint under A1-false (A-4, OQ-5) |
| B2             | `deploy.yml` deleted while the rollback re-enables the old deploy action                                                                                   | Kept, unmodified, until the frozen stack is destroyed (W-5, WEB-FR-35, WEB-NFR-14)                                     |
| M1             | S19.9 dependencies and guardrail additions in the wrong story                                                                                              | Per-task dependencies; B2 and D2 moved to T19.3.8                                                                      |
| M2, N1, N2, P1 | Removal tasks left other gates red (`job-log-secrets-scan.yml`, ruleset exclusions, `rollback-info.sh`, `security_workflows.bats`, `prod_guardrails.bats`) | Each removal task now names every dependent file and the proving Bats suite                                            |
| M3             | Readers of the function file not listed                                                                                                                    | Full reader list, re-point before delete                                                                               |
| M4             | Probe set included the deliberately unmapped `/offline`                                                                                                    | Probe `/offline.html`                                                                                                  |
| M5             | Org rehearsal criterion of S19.6 dropped                                                                                                                   | Restored word for word                                                                                                 |
| M6             | Build-dependent check inside hermetic `make lint`                                                                                                          | Moved to the build-artifact validation                                                                                 |
| M7, N4         | S19.8 scheduled after the org ladder rehearsal                                                                                                             | Split into S19.8a (P3, build-time endpoint) and S19.8b (P4)                                                            |
| M8, M9         | NFRs without tasks; ECR bases beyond the main Dockerfile                                                                                                   | Per-task NFR line; WEB-FR-37 covering all six Dockerfiles                                                              |
| N3             | Blocking smoke checks would break the scheduled uptime workflow before the switch                                                                          | Blocking for in-cluster hosts first, production origin after T19.9.3                                                   |

## UX alignment (step 04, added after the verdict)

The independent review skipped this step. The section below was written by the bundle author
after the iteration 4 verdict and has not been independently assessed.

No UX specification exists for this work and none is required: the brief puts any UI or copy
change out of scope. The user-visible and accessibility behaviour that the plan does touch was
checked against the requirements:

| Behaviour                                                 | Where planned                         | Alignment                                                                                                |
| --------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Branded 404 page text, noindex meta, contrast 16.8:1      | WEB-FR-12, WEB-NFR-13, T19.3.8        | Same text and styles as today; `make test-a11y` runs on the generated page                               |
| Sign-up unavailable state when the flag is off            | WEB-FR-31, T19.8.2, T19.8.5           | Existing state reused, announced as today; no new UI                                                     |
| Page weight and first paint with the inline runtime block | WEB-FR-2, WEB-FR-15, S19.1 acceptance | Lighthouse floors unchanged; no extra request                                                            |
| Visual baselines                                          | WEB-FR-22, T19.7.2                    | Rendered appearance unchanged (the runtime-config block changes the HTML by design), baselines unchanged |

## Coverage check (verified by the reviewer against the org epics)

| Org item                                  | Story                              | Id kept  | Acceptance criteria kept                                                                                                          |
| ----------------------------------------- | ---------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| S19.1 to S19.5                            | same ids                           | yes      | yes, plus repo additions                                                                                                          |
| S19.6                                     | S19.6                              | yes      | yes, 5 of 5 of the amended org story including the test-zone rehearsal, the rollback functions and the gate on the parity stories |
| S20.2                                     | S20.2                              | yes      | yes                                                                                                                               |
| S28.3                                     | S28.3-W (additive; crm owns S28.3) | additive | web half                                                                                                                          |
| FR-22, 54, 61, 74, 75, 52, 62             | WEB-FR mapped in the PRD           |          |                                                                                                                                   |
| S19.7 to S19.9 (added from this bundle)   | same ids                           | yes      | yes                                                                                                                               |
| S19.10 to S19.13 (parity)                 | same ids                           | yes      | yes, plus task detail                                                                                                             |
| FR-24, 47, 81 to 86, 89 to 91, NFR-33, 34 | WEB-FR-38 to 55, WEB-NFR-15 to 18  |          |                                                                                                                                   |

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

## Residual risks and questions for the org plan owners

1. Static-web-server behaviour Q1 to Q10 is assumed, not proven; T19.3.1 proves it first and
   each question has a fallback.
2. OQ-1 (library chart filters and probe path overrides) and OQ-2 (shared asset-check helper)
   depend on E7 and E18.
3. S19.8a must be added as a dependency of org S14.12.
4. The A1 outcome decides the meaning of exposure off.
5. Org E19 is sized 32 days across 14 stories; the repo breakdown is 35 days for the same stories
   (S19.5 and S19.6 are larger), 38 with S28.3-W and S20.2; round 15 adds S19.14 to S19.16 (9 days): 44 and 47.
6. The parity items of iteration 5 that need an org decision (client address behind CloudFront,
   CloudFront access logs, origin host name), and the three of round 14 (the IP-reputation feed, the rollback path of the org workflow and the preview lifetime and cap, OQ-12, OQ-13 and open item 11).
7. The org plan of epic E37 is approved (commit 708a20c) but not built: until its stories land, the platform pieces (open items 12 to 22) are assumptions checked against its contracts, and the switch-gate list (S19.10 to S19.13) is unchanged.

## Round 16: alignment with the approved org plan (2026-12-08)

Scope: the renumbering of the provisional org ids to the final ones of epic E37 (S37.1 to S37.22, FR-93 to FR-103, ADR-37 to ADR-40, bootstrap-infrastructure commit 708a20c), the shadow route (presence match, ext-auth guard, stable-rule header strip, S37.1 capability check), tokens per holder and per class, the six GitHub identities and the dispatch paths (new WEB-FR-68, T19.7.10, T19.10.9), the Inconclusive reaper, the cookie-keyed version-level A/B without an Experiment step, the kill workflow in bootstrap-infrastructure, the CloudFront rules for shadow traffic and the `@prod-safe` scope. Method: the author re-ran the scripted checks over the seven files, and an independent review checked the first commit of this round. Step 04 is unchanged.

| Check                                                  | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Counts re-derived by grep from the files               | 68 WEB-FR, 21 WEB-NFR, 19 stories, 114 tasks, 22 ADRs, R-1 to R-36, OQ-1 to OQ-19, 61 parity rows (19 better, 12 at parity, 20 weaker, 10 missing), 22 open items                                                                                                                                                                                                                                                                                                                                                                                                     |
| Every new or changed requirement has a story or a task | WEB-FR-68: T19.7.10, T19.10.9; WEB-NFR-14 upload: T19.7.11; WEB-FR-56: T19.10.1, T19.10.5, T19.10.8; WEB-FR-57: T19.14.1 to T19.14.7; WEB-FR-61: T19.15.5 to T19.15.7; WEB-FR-62: T19.15.1 to T19.15.4                                                                                                                                                                                                                                                                                                                                                                |
| Stale text                                             | A grep for the provisional ids and the old dispatch token wording finds only the history of earlier rounds in the run summary; "Experiment step" appears only in statements that no such step is used                                                                                                                                                                                                                                                                                                                                                                 |
| Estimate                                               | Unchanged in days: the three new tasks and the added work sit inside S19.7, S19.10, S19.14 and S19.15 (T19.7.10 and T19.7.11 are about half a day each inside the 3 days of S19.7); E19 44 days, bundle 47                                                                                                                                                                                                                                                                                                                                                            |
| Independent review of the first round-16 commit        | BLOCK; the findings are fixed in the amended commit and listed in the run summary, Round 16: the compare-and-swap moved to `release-pr.yml` (open item 20), the scoped upload role (T19.7.11), the CloudFront and guard-response rules (open item 21), the shadow and synthetic precedence (open item 22), id corrections, skill-triage rows; non-blocking points applied: separate hostnames for the precedence, `ErrorCachingMinTTL` with the branded 404, the `frozen-upload` environment and `s3:if-none-match`, the synthetic hostname deliverable, the estimate |

## Round 17: website first (2026-12-12)

Scope: the product owner decided that the website is the first service on the new k3s cluster,
on test and on prod (org decision WF-1, ADR-51, milestone M-WEB). This is a self-check by the
author of the amendment, not an independent review, and the verdict above is unchanged: PASS.

Checks:

- Phase and dependency lines match the org: S19.1, S19.3, S19.5, S19.6 and S19.7 are P2; S19.1 has
  no dependency; S19.6 depends on M-WEB.
- WEB-FR and WEB-NFR traces: no trace removed; WEB-FR-33 and WEB-FR-45 are rewritten for a first
  serve; ids are unchanged.
- Hardening stories follow the first serve: S19.4, S19.8a, S19.8b, S19.10 to S19.13 and S20.2
  keep their ids and are marked as such.

Findings:

1. Risk: the website is public before its hardening (org R71). Mitigation: the Cloudflare Free
   protections of S36.9 are in M-WEB and are checked by T19.6.3 before the first serve. Severity:
   major, mitigated; the owner accepts the window.
2. Risk: the website proves the chart and the promotion path before the pilots (org R72). The
   pilots stay in P2 and cover the API and stateful paths. Severity: minor, accepted.
3. S19.14 to S19.16 exist only in this bundle (they are not in the org epics); they follow the
   first serve and have no org id. Severity: minor, accepted.
4. T19.3.9 (S3 release inventory), T19.7.11 (frozen-bucket upload job) and the frozen-stack steps
   of S19.9 have no old origin to serve in the greenfield build and are void. Severity: minor,
   marked void in each place of the epics file (task text, acceptance, traces and NFR coverage);
   the text of the earlier rounds stays as history.
5. The CloudFront and S3 text of ADR W-2, W-5 and W-12, the delivery contract, R-18 and R-24 is
   marked superseded by ADR W-23 and applies only to a later CloudFront origin switch; the PRD
   rows WEB-FR-26, 33, 46, 49, 52 and WEB-NFR-14 are scoped the same way. Severity: minor; the
   parity rows of section 4 stay as history and do not change the first serve.
