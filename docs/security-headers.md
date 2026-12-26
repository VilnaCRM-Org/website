# Edge security headers

How the production site emits its security headers, where the policy lives, and how
the CI gate keeps the two in sync. Introduced by issue #377 (OWASP A05:2021 Security
Misconfiguration, OWASP Secure Headers Project, ASVS V14.4).

## Who sets the headers

The site is a static export (`output: 'export'` in `next.config.js`), so the `headers()` API of
Next.js does nothing: it needs a running Next server. Do **not** bring it back.

Two layers set the headers, and both take the values from the one policy file:

- **The static server.** `make generate-serving-config` copies the six values into the `**` rule of
  `config/serving/static-web-server.toml`. The server adds them to every file and to its own 404.
  It adds none to its 405.
- **The edge in front of it.** It sets them on every answer, also on the ones that the server never
  sees, such as a refused method. For the local stack the generator writes them into
  `config/serving/edge-dynamic.yml`. On the clusters the gateway takes them from
  `deploy/chart/values.yaml`; a unit test compares that list with the policy file.

Both layers set the value and do not add a second one, so a weaker header cannot stay beside it.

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

The enforced CSP has no `script-src` and no `connect-src`. A policy with both exists, but it blocks
nothing yet:

### The stricter policy on test

`vilnacrmtest.com` sends a second CSP as `Content-Security-Policy-Report-Only`. The browser blocks
nothing; it writes to its console what the policy would block. Nothing collects these messages: there
is no report address, so open the developer tools to read them.

- [`config/csp-candidate.json`](../config/csp-candidate.json) holds the policy. The environment adds
  the origin of its API to `connect-src`. A unit test compares the result with
  `deploy/chart/values-test.yaml`.
- `style-src` needs `'unsafe-inline'`: Emotion writes its styles into the page while it runs.
- `script-src` needs no `'unsafe-eval'`: `src/config/env.ts` and `src/config/runtime/schema.ts`
  stop zod from building code from strings.
- With an analytics id the policy needs the sources under `analytics` and the hash of the inline
  script of `@next/third-parties`, which changes with the id. With a Sentry address it needs that host
  in `connect-src` and `blob:` in `worker-src`; with a flags address, that host in `connect-src`.
  No environment has any of the three today.
- `src/test/e2e/csp.spec.ts` **enforces** the policy in a real browser: every kind of page opens
  and the sign-up works with nothing blocked. The same suite proves that a policy without the API
  host or without the sources of analytics breaks them.

**What stops us from enforcing it in prod.** Cloudflare adds an inline script to the HTML of prod, with
a random id in each answer (seen on 2026-12-26; test has none). No hash can match it, so
`script-src 'self'` would block it. First the owner decides in the Cloudflare zone whether that script
goes away. Then the policy moves into `config/security-headers.json`, into the baseline of the gate
and into `deploy/chart/values.yaml`.

## The gates

`make lint-headers` (part of `make lint`, so it runs on every pull request) reads the policy and the
two generated files. It fails when:

1. The policy is weaker than the baseline in `scripts/ci/lint-headers.mjs`: `frame-ancestors 'none'`
   and `X-Frame-Options: DENY` exactly (`'self'` and `SAMEORIGIN` would still allow framing by the
   same origin), `nosniff`, a `Referrer-Policy` that leaks no full address, HSTS with a `max-age` of
   at least one year, `includeSubDomains` and `preload`, and a `Permissions-Policy` that denies
   `camera`, `display-capture`, `geolocation`, `microphone`, `payment` and `usb` with an **empty**
   allow-list (`camera=(self)` and `camera=*` still permit the feature). To weaken the policy you
   must change that baseline in the same reviewed diff.
2. The server rules do not give every header with its exact value on a page, a hashed asset, a file
   that no cache may store, or one of the two 404 documents; or a rule for a single path sets one of
   the headers itself.
3. The edge middleware holds another value, or one of the edge's routers does not use it.

`make lint-headers-live` asks a running server and its edge and compares the answers with the same
policy, by name and value: a page, a hashed asset, their 304, two unknown paths, POST and OPTIONS.
It is blocking in `build-artifact.yml` and in `make test-image`, so every pull request proves the
headers on the built image. See [`serving.md`](serving.md#the-live-header-check).

`scripts/ci/smoke-response-shape.sh` watches the public site, every 30 minutes and by hand with
`make smoke-prod`. It requires the **names** of the six headers on the 404, not their values, and a
missing one fails the check. For the values on the public site use the commands below.

## Verifying by hand

The check of the full policy, by name **and** value, on a page and a file of the public site:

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

## The live site against the policy

Compared on 2026-12-23 and 2026-12-24 ([snapshot](header-snapshot-2026-12.md)) with `config/security-headers.json`
and `config/serving-policy.json`. The six security headers have no difference, on any path or host.
All others, with the decision:

- **An ordinary 404 has `public, max-age=0, must-revalidate`; the policy says `public, max-age=60`.**
  Accepted. The server sets the header by path and not by status, and the cluster gateway does not
  correct it ([class 4](cdn-cache-strategy.md#4-the-404)). The live value is the stricter one: nobody
  keeps the 404. The policy value still holds for the local edge. The 404 of a hashed file has
  `no-store`, as the policy says.
- **`speculation-rules` on `vilnacrm.com` and `www`.** Accepted. Cloudflare adds it (Speed Brain); it
  names a list of pages that a browser may fetch early. It is no security header and weakens none.
  Whoever wants it gone switches it off in the Cloudflare zone, which belongs to the platform.
- **`x-robots-tag: noindex` on `vilnacrmtest.com`.** Wanted: test must not be in a search engine.
  On `vilnacrm.com` the uptime check fails when it appears.
- **No `last-modified` on the pages.** Wanted: the gateway removes it
  ([who sets what](cdn-cache-strategy.md#who-sets-what)).
- **`accept-ranges: bytes` on the 404s.** Accepted: the server adds it, and it has no effect here.
- **`alt-svc: h3=":443"`.** Accepted. Cloudflare adds it: it offers HTTP/3 on the same host.
- **`nel` and `report-to`.** _A decision for the owner; nothing is changed._ Cloudflare adds both. They
  let a browser that supports them report a failed request to our site to `a.nel.cloudflare.com`, for
  7 days after a visit. `success_fraction` is 0, so successful requests are not reported. Such a
  report goes from the visitor to Cloudflare, not to us. To stop it, switch off Network Error Logging
  in the Cloudflare zone, which belongs to the platform.
- **`server`, `cf-cache-status`, `cf-ray`, `age` and `vary`.** Accepted: they come from Cloudflare or
  from the compression, and name no version of our server.

### The headers of the old AWS site

The old Terraform files had more headers. Nobody can check any more whether the old site really sent
them, because the AWS accounts were emptied on 2026-12-11. Decisions:

- **CSP with `default-src`, `img-src` and `connect-src`.** Not taken over: its `connect-src` did not
  name the API host, so it would have blocked the sign-up. A new one is on test, as report only
  ([above](#the-stricter-policy-on-test)).
- **`Cross-Origin-Embedder-Policy: require-corp`.** Not sent. It would block every resource of
  another host that does not opt in, such as Google Analytics, and the site uses no feature that
  needs it.
- **`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin`.** Not
  sent. Both would be tighter. CORP can stop other sites from showing our preview images. Add them
  only after a test of the built image.
- **`X-XSS-Protection`.** Not sent: browsers have removed the filter that it switched on.
- **`Referrer-Policy: same-origin`.** Replaced by `strict-origin-when-cross-origin`, which gives other
  sites our origin and never the full address.
- **HSTS of one year.** Replaced by two years.
- **`Cache-Control: max-age=31536000` on every answer, pages too.** Replaced by the
  [cache classes](cdn-cache-strategy.md).

## Changing the policy

1. Edit `config/security-headers.json`.
2. Run `make generate-serving-config` and commit the result.
3. Change the same value in `deploy/chart/values.yaml`; the unit test fails until both agree.
4. Run `make lint-headers`.
5. After the release, run ["Verifying by hand"](#verifying-by-hand) against the public site.

Never relax a header to make a gate pass — fix the cause instead.
