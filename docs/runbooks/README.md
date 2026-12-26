# Runbooks

Operational procedures for the VilnaCRM public website: what watches production, where an
alert lands, and what to do when one does (issue #336).

- [Monitoring](monitoring.md) — every automated check that watches production or `main`,
  the issue label each one files on, what is currently inert and what unblocks it, and the
  gaps that are not covered at all.
- [Incident response](incident-response.md) — the procedure when the uptime incident issue
  opens, or a human reports the site down: confirm, classify, mitigate, verify, record.
- [Releases and rollbacks](release.md) — how a commit reaches prod, how to stop it and how to go
  back.
- [First serve on the clusters](first-serve.md) — the checklist before `vilnacrm.com` leaves the
  holding page, the check of pages and files, and the way back.
- [Deployment and rollback](../deployment-runbook.md) — the smoke test and what its red lines
  mean. It predates this directory and stays where it is: the README already points
  at it.
- [Release and bot-push audit trail](../release-audit.md) — the ledger of every release
  and every automated push to `main`, and what it cannot prove.
- [What became of the old AWS site](../parity-trace.md) — its 61 capabilities, each with its state
  and proof.
- [Availability posture](../availability.md) — the topology, the three failure modes,
  the recovery targets each runbook has to meet, and what is owned outside this
  repository.

The site is one static server behind the gateway of the platform clusters and Cloudflare
([ADR 0020][adr-0020]). It has no database to fail over and no status page. An incident is therefore
one of: the platform does not serve the site, the release is wrong, or the release that should have
replaced it did not happen.

[adr-0020]: ../adr/0020-static-server-behind-the-cluster-gateway.md
