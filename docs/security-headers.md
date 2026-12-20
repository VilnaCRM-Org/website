# Edge security headers

How the production site emits its security headers, where the policy lives, and how
the CI gate keeps the two in sync. Introduced by issue #377 (OWASP A05:2021 Security
Misconfiguration, OWASP Secure Headers Project, ASVS V14.4).

## Owner in the container build (S19.3)

From S19.3 the generator owns the headers for a container that serves the export:
`scripts/ci/generate-serving-config.mjs` copies the six values of
`config/security-headers.json` into a `**` header rule of
`config/serving/static-web-server.toml`, so static-web-server adds them to every answer it
generates, the 404 included (capability spike Q1). That closes, in the container, the gap
that [CloudFront cannot close](#known-gap-origin-errors-of-400-and-above). Two answers
need a second layer, because the server does not add the headers to them: its 405 for
other methods carries none, and the edge's own method deny (403) is not the server's
answer at all. So the edge adds the six headers to every answer it makes with a `headers`
middleware whose values equal the JSON
(`config/serving/edge-dynamic.yml`, generated from the JSON by
`scripts/ci/generate-serving-config.mjs`). The live spec asserts the six headers on every row it can.

`appliedBy` of `config/security-headers.json` names the generator and its rules module
(`scripts/ci/serving-config.mjs`) beside the two CloudFront
functions. The CloudFront sections below, including the association table and
`make lint-headers`, describe the current production path and **stay in force until
S19.9**. See [`serving.md`](serving.md) for the edge contract.

## Why the edge

The site is a static export (`output: 'export'` in `next.config.js`), which makes the
Next.js `headers()` API a no-op — it only applies to a running Next server. The
CloudFront distribution in front of the S3 origin is therefore the only layer that can
attach headers to a response, so the policy is enforced by CloudFront Functions kept
in this repository.

Do **not** try to reintroduce `headers()` in `next.config.js`: it silently does
nothing under `output: 'export'`.

## The policy

[`config/security-headers.json`](../config/security-headers.json) is the single source
of truth. Every other artifact is checked against it.

- `content-security-policy: frame-ancestors 'none'` — blocks framing (clickjacking)
  of the consent + password sign-up form.
- `x-frame-options: DENY` — the same protection for user agents that predate CSP
  `frame-ancestors`.
- `x-content-type-options: nosniff` — stops MIME sniffing turning a static asset into
  an executable document.
- `referrer-policy: strict-origin-when-cross-origin` — keeps full URLs (and any query
  data) from leaking to third-party origins.
- `strict-transport-security: max-age=63072000; includeSubDomains; preload` — after the
  first HTTPS response, pins the origin and its subdomains to HTTPS for two years, so a
  later downgrade attempt never carries form input. `preload` is the opt-in signal for
  the browser preload list; until `vilnacrm.com` is actually submitted to and accepted by
  <https://hstspreload.org>, the very first contact with a host is still unprotected.
- `permissions-policy` — denies every powerful browser feature with an empty allow-list
  (`feature=()`), because a static marketing landing plus the Swagger page uses none of
  them, and a denial also binds any frame the page ever embeds. `camera`, `microphone`,
  `display-capture` — no capture surface exists, and denying them removes the prompt an
  injected script could use to ask for one; `geolocation` — no location feature, and the
  denial keeps a third party from fingerprinting visitors by position; `payment` — no
  payment flow, so a Payment Request sheet on a page that already collects a password
  could only be a spoof; `usb`, `midi`, `xr-spatial-tracking` — device and sensor APIs
  with no use here and a large attack surface; `accelerometer`, `gyroscope`,
  `magnetometer` — motion sensors, denied because they are a passive side channel (input
  inference), not a feature; `autoplay`, `encrypted-media`, `picture-in-picture`,
  `fullscreen`, `screen-wake-lock` — the site ships no audio or video, so any use would
  be uninvited; `publickey-credentials-get` — no WebAuthn flow, and denying it stops a
  frame from silently invoking a credential ceremony.

The `script-src` / `connect-src` half of the CSP (gtag, Sentry) is deliberately **not**
in this policy — it is owned by the client-side hardening issue and needs its own
rollout with report-only monitoring. Adding it here later is a value change in
`config/security-headers.json` plus the matching edge functions.

## Where the policy is applied

- Every page and asset response — `scripts/cloudfront_security_headers.js`
  (viewer-response event).
- The synthetic 404 for unknown top-level paths — `scripts/cloudfront_routing.js`
  (viewer-request event).

Two functions are needed because CloudFront does **not** run the viewer-response
function when a viewer-request function short-circuits with its own response. The
synthetic 404 built in `cloudfront_routing.js` therefore carries the same header set
inline, and `make lint-headers` proves both copies match the policy file.

Values are set, not merged, so an origin response can never weaken or drop a header.

### Known gap: origin errors of 400 and above

CloudFront does **not** run a viewer-response function when the origin returns HTTP 400
or higher — "If the origin returns an HTTP error of 400 and above, the CloudFront
Function will not run"
([CloudFront Functions event structure](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/functions-event-structure.html)).

So an S3 403/404 for a path the routing function passes through to the origin (a dotted
asset path, or an unknown multi-segment path) is returned without the policy. The
synthetic 404 covers only unknown single-segment paths, which the routing function
answers itself.

That gap cannot be closed from a viewer-response function. Close it at the distribution
with a **response headers policy** (below), which CloudFront applies to error responses
too, or with custom error pages served from the same origin.

## CloudFront association (out-of-repo infrastructure)

The distribution itself is managed outside this repository. Associate both functions
with the default cache behaviour:

| Function source                          | CloudFront event type |
| ---------------------------------------- | --------------------- |
| `scripts/cloudfront_routing.js`          | Viewer request        |
| `scripts/cloudfront_security_headers.js` | Viewer response       |

The routing function is published by Terraform in the `website-infrastructure`
repository (`terraform/app/modules/aws/cloudfront/function.tf`), which fetches the source
from this repository's `main` branch and publishes it with `publish = true`. A change to
it reaches the CDN only when that stack is planned and applied against the production
account — a website deploy alone does not update it. As of September 2026 that module
declares no resource for the viewer-response function, so its association is the target
state this table describes, not one the repository has observed; only the manual `HEAD`
check in ["Verifying by hand"](#verifying-by-hand) below confirms it — there is no
automated post-deploy header probe any more, and `make smoke-prod`'s own header read never
reaches a page or asset response (see below). Both files are held under CloudFront's
non-adjustable 10 KB function quota by `make lint-prod-guardrails`; see
[`edge-routing.md`](edge-routing.md) for the incident behind that gate and the full
deployment path.

A CloudFront **response headers policy** carrying the same values is the stronger
enforcement point, because CloudFront also applies it to the 400-and-above origin
responses the viewer-response function never sees. Adopting one is recommended; keep
`config/security-headers.json` as the reviewed source and mirror it there. The functions
stay useful either way — they are the in-repo, testable, reviewable copy of the policy.

## The CI gate

`make lint-headers` (part of `make lint`, so it runs in the static testing workflow on
every PR) executes the checked-in edge functions and fails if any policy header is
missing or altered:

```bash
make lint-headers
```

It checks three things:

1. The policy in `config/security-headers.json` still meets the baseline encoded in
   `scripts/ci/lint-headers.mjs`: `frame-ancestors 'none'` and `X-Frame-Options: DENY`
   exactly (`'self'` / `SAMEORIGIN` are rejected — they would still permit same-origin
   framing), `nosniff`, a `Referrer-Policy` from the non-leaking set, and HSTS with
   `max-age` of at least one year plus `includeSubDomains` and `preload`, and a
   `Permissions-Policy` that denies `camera`, `display-capture`, `geolocation`,
   `microphone`, `payment` and `usb` with an **empty** allow-list (`camera=(self)` and
   `camera=*` are rejected — they still permit the feature). Weakening the policy
   therefore requires editing that baseline in the same reviewed diff.
2. The viewer-response function emits every policy header, with the exact value, on a
   page response, an asset response, and a redirect — the statuses CloudFront actually
   runs it for (see the known gap above).
3. The synthetic 404 from the routing function carries the same headers.

The gate reasons about the checked-in handlers, not about production: it cannot see
whether the functions are associated with the distribution. That is the smoke test's
job (below).

Behaviour is additionally pinned by the edge unit layer
(`make test-unit-edge`, 100% coverage) in `src/test/edge/`.

`make smoke-prod` (`scripts/ci/smoke-response-shape.sh` plus `scripts/ci/uptime-check.sh`)
probes the live site: a path that does not exist, to grade the synthetic 404's response
shape and branding, and `/` and `/swagger`, to grade their status, content type and
expected content. Only the negative-path leg (`smoke-response-shape.sh`) reads back
security headers, and only on that synthetic 404. That one response can carry headers
from two layers at once — the inline `SECURITY_HEADERS` table in
`scripts/cloudfront_routing.js` (see "The synthetic 404" in
[`edge-routing.md`](edge-routing.md)) and, if one is attached to the distribution, a
CloudFront response-headers policy — and the check has no way to tell which layer
supplied a given header. It only asserts that each policy header's NAME is present
somewhere in the response, as an **advisory** `::warning::`, never its value, so a
presence-only read across two possible sources proves coverage of neither layer on its
own; it is a smoke signal, not proof. It stays advisory because the response-headers
policy lives in the infra repository and a first landing that blocked risked reddening a
deploy for a cause this repository may not own; it is promoted to blocking once a green
deploy shows no warnings. `uptime-check.sh` (the `/` and `/swagger` leg) reads response
headers only for its `content-type` assertion, never for any security-policy header. What
catches a missing _routing_ function association is therefore the shape/content
assertions, not the header check.

The ["Verifying by hand"](#verifying-by-hand) section below, which checks every header's
NAME **and** value on a real page and a real asset response, is what actually proves
policy coverage — nothing in `make smoke-prod` does. Run it by hand after every
deployment and whenever the policy changes: passing `make smoke-prod`, or reading its
warnings, is not a substitute. It used to run automatically as the `post-deploy smoke
test` job in `deploy.yml`, retired on 2026-12-11 along with the AWS accounts it deployed
through, and there is no automated post-deploy trigger for it any more.

## Verifying by hand

The only check of the full policy, by name AND value, on a real page and asset response —
`make smoke-prod`'s negative-path leg only checks header names, advisory, on the synthetic
404 (see above), and the scheduled uptime check reads no security-policy headers at all:

```bash
verify_security_headers() {
  # Read and validate the policy BEFORE the loop below. A process-substitution
  # `< <(jq ...)` here would hide a `jq` failure or an empty result from the loop itself --
  # the `while read` simply never iterates, `status` stays 0, and the script prints "All
  # security headers match" having checked nothing at all.
  local policy_entries
  policy_entries="$(jq -r '.headers | to_entries[] | "\(.key)\t\(.value)"' \
    config/security-headers.json)" || {
    echo 'Could not read config/security-headers.json with jq.' >&2
    return 1 2>/dev/null || exit 1
  }
  if [ -z "$policy_entries" ]; then
    echo 'config/security-headers.json yielded no headers to check.' >&2
    return 1 2>/dev/null || exit 1
  fi

  check_headers() {
    local url="$1"
    while IFS=$'\t' read -r name value; do
      actual="$(curl -fsSI "$url" | grep -i "^${name}:" \
        | sed -E 's/^[^:]+:[[:space:]]*//' | tr -d '\r')"
      if [ "$actual" = "$value" ]; then
        printf 'OK   %-28s %s\n' "$name" "$url"
      else
        printf 'FAIL %-28s %s (want %s, got %s)\n' \
          "$name" "$url" "$value" "${actual:-<missing>}"
        status=1
      fi
    done <<< "$policy_entries"
  }

  status=0
  check_headers https://vilnacrm.com/
  check_headers https://vilnacrm.com/favicon.svg
  if [ "$status" -eq 0 ]; then
    echo 'All security headers match the policy.'
  else
    echo 'One or more security headers are missing or mismatched.'
    # `return` inside a function or a sourced script, `exit` otherwise (e.g. pasted
    # directly into an interactive shell) -- so a caller can never read this as success.
    return "$status" 2>/dev/null || exit "$status"
  fi
}

verify_security_headers
```

## Changing the policy

1. Edit `config/security-headers.json`.
2. Mirror the value in `scripts/cloudfront_security_headers.js` and in the
   `SECURITY_HEADERS` table of `scripts/cloudfront_routing.js`.
3. Run `make lint-headers` and `make test-unit-edge`.
4. Re-deploy, then run the ["Verifying by hand"](#verifying-by-hand) commands against the
   deployed site to confirm a real page response AND a real asset response both carry the
   new value — there is no automated post-deploy check. Do **not** rely on
   `make smoke-prod` for this: its header read checks header NAMES only, is advisory, and
   only ever looks at the synthetic 404 — it never reads a page or asset response and never
   compares a value, so it can pass (or stay silent) even when a real response is missing
   the header entirely or still carries a stale value. Keep `make smoke-prod` for what it
   actually verifies — content, branding and cache-control checks, plus its narrower,
   advisory synthetic-404 header-name check — not as a stand-in for this step.

Never relax a header to make a gate pass — fix the cause instead.
