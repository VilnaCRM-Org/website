# Feature flags

A flag switches a part of the site on or off without a new release. The site has one flag today:

| Flag                        | When it is on                                                  |
| --------------------------- | -------------------------------------------------------------- |
| `user-service.k8s-exposure` | The sign-up form may send its request to the new user service. |

**Flags are switched off now.** No environment sets the address of a flag service, so the browser
loads no flag code, sends no flag request and stores nothing.

## How it works

1. The setting `flagsUrl` holds the address of the flag service
   ([`runtime-config.md`](runtime-config.md)). Empty means off.
2. With an address, the page loads the flag client after its first paint (`src/lib/flags/`). The
   client is the OpenFeature web SDK. It is a separate file that no page loads by itself.
3. When the visitor submits the sign-up form, the client sends one request to
   `<flagsUrl>/ofrep/v1/evaluate/flags`, without cookies. Every submit asks again: an earlier "on" never
   counts. After the first submit the client also asks when the visitor returns to the browser tab,
   but nothing uses that answer.
4. The form waits for the answer, for 5 seconds at most. Only when the flag is on does it send the
   sign-up. Otherwise it sends nothing and shows the known error notice with "Try again".

Every failure means "off": the service is down or slow, the flag is unknown, the value has another
type, or the flag code does not load. The page itself always works. There is no second way to sign
up: the old API is not a fallback.

Without an address, only `signUpEnabled` decides, as before. With an address, both must be on:
`signUpEnabled` shows the form, and the flag lets it send.

## The session key

The flag service needs a key, so that one visitor gets the same answer on every request. The site
makes a random key of 32 characters (`0-9`, `a-f`) and keeps it in `sessionStorage` under
`website.flags.session-key`. It ends with the browser tab.

- The key says nothing about the visitor. Never put a name, an e-mail address or an id into it.
- When the storage is blocked, or holds something that is no such key, the page uses a random key in
  memory and leaves the storage as it is.

### Test with a fixed key

A tester can see a flag before all visitors do. In both steps, replace `<your key>` with the same 32
characters (`0-9`, `a-f`), for example the output of `openssl rand -hex 16`.

1. Add a rule for the key of the tester to the flag file, above the closing default:

   ```yaml
   targeting:
     - name: testers
       query: targetingKey eq "<your key>"
       variation: 'on'
   ```

2. Open the site, then run this in the browser console and reload the page:

   ```js
   sessionStorage.setItem('website.flags.session-key', '<your key>');
   ```

The repository is public, so everyone can read the key and use it. A rule for testers hides nothing.

## The flag files

`deploy/flags/test.yaml` and `deploy/flags/prod.yaml` hold the rules of each environment. No
service reads them yet. The flag service will read them from the `main` branch, so a merged change
needs no new image, and `publish.yml` does not run for it. The service will read all files in one step,
so one broken file stops every update.

`src/test/unit/deploy/flag-files.test.ts` checks both files:

- They define the same flags as the code, and the code uses each of them.
- `codeDefault` is `false`, the values are `"on": true` and `"off": false`, and the default is
  `"off"`.
- Every date has a `T` and a time zone, and the shares of a step add up to 100.

## Switch the flags on

Keep this order. Each step is a separate, reviewed change.

1. bootstrap-infrastructure runs the flag service and gives it a public host:
   `https://flags.vilnacrmtest.com` for test, `https://flags.vilnacrm.com` for prod. The edge must
   allow only the origins of the site and only the paths that answer flag requests, because the
   service itself accepts every origin.
2. Set `runtimeConfig.flagsUrl` in `deploy/chart/values-<environment>.yaml`. The chart accepts only
   the host of its own environment ([`helm-chart.md`](helm-chart.md)). Test comes first.
3. Open sign-up with `runtimeConfig.signUpEnabled: true` in the values of the chart. Without an
   address from step 2, the form sends its request to everyone, and only a release can close it.
4. Switch the flag on in the flag file: first for testers, then for a share of the visitors, for
   example with `scheduledRollout`.

## The way back

- **Fastest:** remove every rule and every rollout step from the flag file and keep the default
  `"off"`. As soon as the flag service has read the file, no page sends a sign-up, also a page that
  is already open.
- **Close sign-up:** set `signUpEnabled` to `false`. The notice replaces the form.
- **Remove the flags:** only after sign-up is closed, remove `flagsUrl`. With sign-up open, an empty
  address means that every visitor may sign up.
