# ADR 0019: GitHub signs the release commit

- **Status:** Accepted
- **Date:** 2026-12-22
- **Deciders:** website maintainers
- **Related:** [ADR 0011](0011-atomic-release-push.md), ADR 0007, ADR 0013, issue #525,
  [`.github/AUTORELEASE.md`](../../.github/AUTORELEASE.md), `scripts/ci/push-release.sh`

## Context

No release has shipped since `v0.3.0` (2026-01-20). `main` refuses the release commit for two
reasons (run 51095167218): it does not come through a pull request, and it is not signed. The
first is a setting: the App needs a bypass. The second has no bypass, because classic branch
protection has none for signatures, and the runner creates the commit without a key.

ADR 0007 named two ways out: retire classic protection, or give the workflow a signing key. The
first removes a control that also protects `main` from everybody else. The second adds a private
key.

## Decision

We let GitHub sign the commit. `scripts/ci/push-release.sh` checks the local release commit as
before, creates it again through the Git database API (`POST git/trees`, `POST git/commits`) with
the token of the release App, fetches the result and pushes it with the tag in the atomic push of
ADR 0011.

- GitHub signs a commit that an App creates without naming an author or a committer. The script
  stops if the answer does not say `verified`.
- The new commit must have the same tree, parent and message as the checked one.
- The parent must be the current head of `main`. If `main` moved, nothing is created or pushed.
- The commit may change only `CHANGELOG.md` and the version line of `package.json`. The release
  flow of bootstrap-infrastructure accepts a commit of the App only in this form.

Creating objects moves no ref, and the push writes both refs or none. So there is no state between
"no release commit" and "commit and tag on `main`", and a re-run simply starts over.

`createCommitOnBranch` was the alternative. It signs too, but it moves the branch at once, and the
tag needs a second call: a stop between them would leave `main` bumped without a tag.

Out of scope: how the version is computed, and the bypass, which stays a step of the owner.

## Consequences

### What this buys

One setting remains between the lane and a release, and signatures stay required for everybody.
There is no new secret.

### What this costs

- The author of a release commit is now the App (`vilnacrm-app[bot]`), no longer
  `Conventional Changelog Action`.
- A run that stops before the push leaves objects in the repository that no ref names. They are
  harmless.
- The script depends on two GitHub behaviours that the tests only imitate: signing, and serving a
  commit by its hash before a ref names it. The second was checked by hand on three commits without
  a ref. Signing is checked in every run, and a missing signature stops it.

### What would reverse it

Releases without a commit on `main`, for example a tag on the merged commit itself.
