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

The `script-src` / `connect-src` half of the CSP (gtag, Sentry) is deliberately **not**
in this policy — it is owned by the client-side hardening issue and needs its own
rollout with report-only monitoring. Adding it here later is a value change in
`config/security-headers.json`, in the baseline of the gate and in `deploy/chart/values.yaml`.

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

## Changing the policy

1. Edit `config/security-headers.json`.
2. Run `make generate-serving-config` and commit the result.
3. Change the same value in `deploy/chart/values.yaml`; the unit test fails until both agree.
4. Run `make lint-headers`.
5. After the release, run ["Verifying by hand"](#verifying-by-hand) against the public site.

Never relax a header to make a gate pass — fix the cause instead.
