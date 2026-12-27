# ADR 0021: Verify the signature of the ui-toolkit release in CI

- **Status:** Proposed
- **Date:** 2026-12-27
- **Deciders:** open, the maintainer decides with the merge (the digest rule below is the question of
  T20.2.3)
- **Related:** issue #568 (S20.2; the plan calls this record "ADR W-8"),
  [ADR 0012](0012-ui-toolkit-primitives.md), [`docs/ui-toolkit.md`](../ui-toolkit.md),
  `VilnaCRM-Org/ui-toolkit` pull requests 221 and 222

## Context

The site installs `@vilnacrm/ui-toolkit` from the tarball of a GitHub release. Anyone who can
write to that repository can replace the file behind the URL. `make lint-ui-toolkit` compares the
installed files with committed digests, so a replaced file is found. But the digests come from
whatever was installed when somebody refreshed them. Nothing proved that this was the file that
the release workflow of ui-toolkit had built.

Since ui-toolkit#221 every new release has a signature with the key of the organisation, a keyless
signature with the identity of the release workflow, and a SLSA provenance. The options were:

- a script of our own that repeats the verification, here and in `crm`;
- a check inside `make lint`, which is hermetic and runs without a network;
- the action `verify-release` of ui-toolkit, which changes together with the way it signs.

## Decision

We run the action `verify-release`, pinned to a full commit, as a step of the `static` job.

- The public key is a file here, `config/ui-toolkit-cosign.pub`, which the code owner reviews. So a
  change in ui-toolkit alone cannot bring its own key.
- `scripts/ci/ui-toolkit-release-signed.sh` skips releases up to v0.8.0, which were never signed.
  A pin that it cannot read exactly fails.
- For a bump, the author runs `make update-ui-toolkit` and commits the digests. The action proves that
  they are those of the signed tarball, so no second person has to compute them again.

Out of scope: automated bump pull requests (S20.3), which need an App of the owner.

## Consequences

### What this buys

- A release that was not built and signed by ui-toolkit cannot pass the `static` check.
- `bun.lock` and the digests are tied to the same signed file, so every later install is too.
- No additional job, and no secret.

### What this costs

- **It proves nothing yet.** The pin is v0.5.0, which has no signature. The digests stay the only
  evidence until the pin moves above v0.8.0.
- A pull request could go back to an unsigned release and so skip the check. The change of the pin is
  visible in `package.json`, and the digests of `config/` need the code owner.
- The check needs GitHub and Sigstore. When one of them is down, `static` is red for a pin that is
  signed, until a new run.
- No release of ui-toolkit holds the action yet, so the pin is a commit of its `main` and Dependabot
  cannot name a version for it. Move it to the first release that has it.

### What would reverse it

A registry for the package with its own signatures and provenance, for example npm, or a ui-toolkit
that moves into this repository.
