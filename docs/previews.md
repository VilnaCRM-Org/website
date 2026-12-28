# Previews of a pull request

The old AWS site had a trial copy for each pull request (`WEB-P-20`). Story S36.20 asks for one again.
**State of 2026-12-26: a design and a build, both switched off.** No preview has an address.

## What exists

- `make build-preview` turns the export into the folder of a preview, `.serving/preview`. It needs `out/`
  from `make build-out`.
- `.github/workflows/preview.yml` does the same for a pull request and keeps the folder as a file of
  the run for three days. The job is skipped until the repository variable
  `WEBSITE_PREVIEWS_ENABLED` is `true`. It holds no secret, and a fork never gets a preview.

A preview differs from prod in this:

- **Sign-up.** Closed, because a preview has no API.
- **API.** None. The address is `preview-has-no-api.invalid`, a name that never exists.
- **Headers.** The security headers and cache rules of prod, and `noindex`, in a file named `_headers`.
- **Server.** Not ours. A preview shows pages and texts, and proves nothing about the image or the chart.
- **Older files.** None: each preview is new.

To look at one without any host, download the file of the run and serve the folder:

```bash
gh run download -R VilnaCRM-Org/website --name preview-123 --dir preview
npx serve preview
```

## Where a preview could live

- **A pod per pull request in the test cluster**, as the story asks. The test cluster runs only signed
  images, so each pull request would have to publish a signed image. It also needs a wildcard host,
  a third kind of Argo CD ApplicationSet and memory on a small server that also runs the test site.
- **A static host of its own, such as Cloudflare Pages.** _Recommended._ The site is a folder of
  files, so a preview needs no server, no signature and no cluster. The code of a pull request
  never runs next to the test site. The price: it does not test the image, but
  `build-artifact.yml` already does.

## Design for the static host

1. **Build without rights.** `preview.yml` runs the code of the pull request, so it never gets a secret.
2. **Publish with rights, without that code.** A second workflow starts by `workflow_run`, from `main`.
   It takes the folder as data, runs nothing from it, and uploads it. Only this workflow uses the token,
   from a GitHub environment that accepts only `main`. The token may do one thing: edit Pages.
3. **Host.** One address per pull request under the host's own domain, never under `vilnacrm.com` or
   `vilnacrmtest.com`. So a preview cannot read or set a cookie of the real sites.
4. **Protection.** Cloudflare Access in front, open to members of the organisation. `noindex`
   stays as a second line.
5. **At most three at once.** The publishing workflow counts the previews first. For a fourth pull
   request it writes "the queue is full" and publishes nothing.
6. **72 hours after the last push.** A job on a schedule removes a preview that is older or whose
   pull request is closed. A push starts the time again, also after the end.
7. **Comment.** One comment on the pull request holds the address, the commit, the result of the
   content check and the end of its time. It is updated, never repeated.

The two stories differ about the time: S19.5 (#554) asks for 7 days, S36.20 for 72 hours. The design
takes 72 hours, because S36.20 is the rule of the platform for all sites. The rest of S19.5 holds.

The demo login of the story (T36.20.3) is for the CRM. This site has no login.

## Before it can be switched on

These steps belong to the owner, in this order:

- [ ] Choose the static host or the test cluster. The platform must record it, because S36.20 describes
      the cluster.
- [ ] Create the Pages project, the Access rule and the token with the one right.
- [ ] Then a pull request adds the publishing workflow (points 2 and 5 to 7) with its tests.
- [ ] Set `WEBSITE_PREVIEWS_ENABLED` to `true`. Before the points above this gives only the file of
      the run.
