# Headers of the live site, December 2026

What the public site sent on **2026-12-23 at 23:50 Tbilisi time (19:50 UTC)**, about an hour after
its first promotion to prod (S19.12). The differences are decided in
[security-headers.md](security-headers.md#the-live-site-against-the-policy).

Asked with GET on `vilnacrm.com`, `www.vilnacrm.com` and `vilnacrmtest.com`: `/`, `/en`,
`/swagger`, a missing page, one hashed script, a missing hashed script and `/sw.js`; and `/` with
HEAD. The values of `cf-ray`, `date` and cookies are left out.

## The same on every answer

All three hosts, every path, 200 and 404, GET and HEAD:

- `content-security-policy: frame-ancestors 'none'`
- `permissions-policy`, with the 17 features of the policy, all denied
- `referrer-policy: strict-origin-when-cross-origin`
- `strict-transport-security: max-age=63072000; includeSubDomains; preload`
- `x-content-type-options: nosniff`
- `x-frame-options: DENY`
- `vary: accept-encoding` and `server: cloudflare`

The first six are exactly the ones of
[`config/security-headers.json`](../config/security-headers.json), by name and value.

## Different per path

| Path                    | Status | `cache-control`                       | `cf-cache-status` |
| ----------------------- | ------ | ------------------------------------- | ----------------- |
| `/`, `/en`, `/swagger`  | 200    | `public, max-age=0, must-revalidate`  | `DYNAMIC`         |
| A hashed script         | 200    | `public, max-age=31536000, immutable` | `HIT`             |
| `/sw.js`                | 200    | `no-store`                            | `BYPASS`          |
| A missing page          | 404    | `public, max-age=0, must-revalidate`  | `DYNAMIC`         |
| A missing hashed script | 404    | `no-store`                            | `BYPASS`          |

- Pages and 404s are `text/html; charset=utf-8`, scripts are `text/javascript`.
- `last-modified` and `age` came only with the hashed script, `accept-ranges: bytes` with the 404s.
- HEAD on `/` gave the same headers as GET.

## Different per host

- `x-robots-tag: noindex` only on `vilnacrmtest.com`.
- `speculation-rules: "/cdn-cgi/speculation"` only on `vilnacrm.com` and `www`.
- `http://vilnacrm.com/` answers 301 to `https`. The other two hosts were not asked over http.

## Seen a day later

The record of the first snapshot has no line for the next three headers, so nobody can say whether
they were sent then. They were seen on 2026-12-24, on all three hosts, on `/` and on a missing page:

- `alt-svc: h3=":443"; ma=86400`
- `nel: {"report_to":"cf-nel","success_fraction":0.0,"max_age":604800}`
- `report-to`, with the group `cf-nel`, `max_age` 604800 and one address at `a.nel.cloudflare.com`.
  The token in that address is left out.

## Not sent

`cross-origin-opener-policy`, `cross-origin-embedder-policy`, `cross-origin-resource-policy` and
`x-xss-protection`.

## DNS

Every host has A **and** AAAA records. All addresses belong to Cloudflare.

- `vilnacrm.com` and `www.vilnacrm.com`
  - A: `104.21.33.58`, `172.67.141.181`
  - AAAA: `2606:4700:3032::6815:213a`, `2606:4700:3036::ac43:8db5`
- `vilnacrmtest.com`
  - A: `172.67.153.242`, `104.21.12.243`
  - AAAA: `2606:4700:3033::6815:cf3`, `2606:4700:3032::ac43:99f2`

## The checks on AWS are void

The story also wanted four results from the old AWS accounts: the headers policy and logging of the
distribution, the firewall rules, the state of the canary alarm, and the failover of the origin. The
accounts were emptied on 2026-12-11, before anybody took them, so nobody can. What we know of the old
headers comes from the Terraform files, not from the live site
([decisions](security-headers.md#the-headers-of-the-old-aws-site)).
