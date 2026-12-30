#!/usr/bin/env bats
#
# Coverage for scripts/ci/validate-build-artifact.sh (issue #361) -- the gate
# that inspects the production static export in ./out on every PR. It fires only
# at deploy time otherwise, so a regression here is felt in production; pin the
# happy path, every failure path, and the file-count / JS-payload boundaries.

load './test_helper.bash'

SCRIPT_REL='scripts/ci/validate-build-artifact.sh'

# Build a minimal-but-valid static export under $1 that satisfies every shape,
# route-layout, file-count-floor and JS-payload assertion the validator makes.
# $2 overrides the number of non-JS filler files used to clear the 200-file
# floor (default 210), so the total file count is 11 + $2.
# Base files are 11 (index.html, en.html, 404.html, swagger.html, en/docs/api.html, the four legal pages,
# one .js, and .well-known/security.txt), so a caller pinning an exact total must
# pass filler = total - 11. Every base path is deliberately allow-list-compatible for
# the fail-closed serving policy (issue #383): `_next` is an allowed directory and
# css/js/html are allowed extensions, so the completeness gate the validator runs
# last stays green for a well-formed fixture.
make_valid_artifact() {
  local dir="$1"
  local filler="${2:-210}"

  mkdir -p "$dir/_next/static/chunks" "$dir/.well-known"
  printf '<!doctype html><title>Home</title>' >"$dir/index.html"
  printf '<!doctype html><title>404</title>' >"$dir/404.html"
  printf '<!doctype html><title>Swagger UI</title>' >"$dir/swagger.html"
  printf 'console.log(1);' >"$dir/_next/static/chunks/main.js"
  # Every rewrite target must exist in the export (issue #333), so a valid fixture
  # ships the object each curated route rewrites to — /en/docs/api.html and the flat
  # /en.html of the English landing (issue #340) as well as the index and swagger
  # documents above.
  mkdir -p "$dir/en/docs"
  printf '<!doctype html><title>API</title>' >"$dir/en/docs/api.html"
  printf '<!doctype html><title>Home (en)</title>' >"$dir/en.html"
  local page
  for page in privacy terms en/privacy en/terms; do
    printf '<!doctype html><title>Legal</title>' >"$dir/$page.html"
  done
  # The REAL committed policy, because the validator now also asserts the exported
  # copy is byte-identical to it — a synthetic fixture would not exercise that.
  cp "$PROJECT_ROOT/public/.well-known/security.txt" "$dir/.well-known/security.txt"

  local i
  for ((i = 1; i <= filler; i++)); do
    : >"$dir/_next/static/asset-$i.css"
  done
}

run_validator() {
  run bash "$PROJECT_ROOT/$SCRIPT_REL" "$1"
}

setup() {
  ARTIFACT="$BATS_TEST_TMPDIR/out"
}

@test "passes a well-formed static export" {
  make_valid_artifact "$ARTIFACT"

  run_validator "$ARTIFACT"
  [ "$status" -eq 0 ]
  assert_output_contains 'build-artifact: OK'
}

@test "fails when index.html is missing" {
  make_valid_artifact "$ARTIFACT"
  rm "$ARTIFACT/index.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'missing or empty'
  assert_output_contains 'index.html'
}

@test "fails when index.html is empty" {
  make_valid_artifact "$ARTIFACT"
  : >"$ARTIFACT/index.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'missing or empty'
}

@test "fails when _next/static is missing" {
  make_valid_artifact "$ARTIFACT"
  rm -rf "$ARTIFACT/_next"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains '_next/static'
}

@test "fails when 404.html is missing" {
  make_valid_artifact "$ARTIFACT"
  rm "$ARTIFACT/404.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains '404.html'
}

@test "fails when the flat swagger.html is missing (edge route contract)" {
  make_valid_artifact "$ARTIFACT"
  rm "$ARTIFACT/swagger.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'missing flat'
  assert_output_contains 'swagger.html'
}

@test "fails when swagger.html rendered no Swagger content" {
  make_valid_artifact "$ARTIFACT"
  printf '<!doctype html><title>Blank</title>' >"$ARTIFACT/swagger.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains "no 'swagger' content"
}

@test "fails when the layout flips to a trailing-slash swagger/index.html" {
  make_valid_artifact "$ARTIFACT"
  mkdir -p "$ARTIFACT/swagger"
  printf '<!doctype html><title>Swagger UI</title>' >"$ARTIFACT/swagger/index.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'export layout flipped'
}

@test "fails when the exported security.txt is missing (issue #383)" {
  # public/.well-known/ is a dot-directory, exactly the kind of path an export or
  # tooling change drops silently.
  make_valid_artifact "$ARTIFACT"
  rm -rf "$ARTIFACT/.well-known"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'security.txt'
  assert_output_contains 'did not survive the export'
}

@test "fails when the exported security.txt has no Contact field" {
  make_valid_artifact "$ARTIFACT"
  printf 'Expires: 2027-06-30T23:59:59Z\n' >"$ARTIFACT/.well-known/security.txt"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'no Contact field'
}

@test "fails when the exported security.txt differs from the committed source" {
  # Shape checks alone would pass a policy whose contacts were altered somewhere
  # between the repository and the image, publishing a disclosure channel nobody
  # reviewed.
  make_valid_artifact "$ARTIFACT"
  printf 'Contact: mailto:attacker@example.com\nExpires: 2027-06-30T23:59:59Z\nCanonical: https://vilnacrm.com/.well-known/security.txt\n' \
    >"$ARTIFACT/.well-known/security.txt"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'byte-identical'
}

@test "fails when the committed source policy is missing" {
  # Run a copy of the script from a tree with no public/.well-known/ above it, so
  # the source it compares against does not exist. Skipping the comparison there
  # would leave only the shape checks, which the altered-policy fixture above
  # passes -- so the missing source has to be a hard failure, not a no-op.
  local sandbox="$BATS_TEST_TMPDIR/scripts/ci"
  mkdir -p "$sandbox"
  cp "$PROJECT_ROOT/scripts/ci/"*.sh "$PROJECT_ROOT/scripts/ci/"*.mjs "$sandbox/"
  make_valid_artifact "$ARTIFACT"

  run bash "$sandbox/$(basename "$SCRIPT_REL")" "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'cannot be verified against its reviewed source'
}

@test "accepts a lowercase RFC 9116 field name" {
  # RFC 9116 field names are case-insensitive; the exported file is compared to
  # the source byte-for-byte, so exercise the case rule on its own.
  make_valid_artifact "$ARTIFACT"
  sed -i 's/^Contact:/contact:/' "$ARTIFACT/.well-known/security.txt"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  # Fails on the byte-comparison, NOT on "no Contact field" -- proving the field
  # matcher accepted the lowercase spelling.
  assert_output_contains 'byte-identical'
}

@test "fails when a shipped path is blocked by the fail-closed allow-list" {
  # The acceptance criterion's own example: an exported /secret.json would be
  # missing from the image and answer 404 in production, and that must be caught
  # here rather than at deploy time.
  make_valid_artifact "$ARTIFACT"
  printf '{}' >"$ARTIFACT/secret.json"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'blocked: /secret.json'
}

@test "fails when a route rewrites to an object the export does not ship" {
  # The live pre-#333 defect: the rewrites named objects for /about and /en that no page
  # produced, so those routes served a raw error instead of a page.
  # A rewrite target is not covered by the completeness check above -- a missing file is
  # no exported path -- so removing its object must be caught here.
  make_valid_artifact "$ARTIFACT"
  rm "$ARTIFACT/en/docs/api.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'dangling: /en/docs/api -> /en/docs/api.html'
}

@test "fails when the English landing object behind /en is missing" {
  # /en is the route the pre-#333 table mapped at a nonexistent /en/index.html; its
  # real object is the FLAT /en.html, and a build that drops it must be caught before
  # the server rewrites a live route to a missing file again.
  make_valid_artifact "$ARTIFACT"
  rm "$ARTIFACT/en.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'dangling: /en -> /en.html'
}

@test "the specific swagger contract error wins over the generic dangling report" {
  make_valid_artifact "$ARTIFACT"
  rm "$ARTIFACT/en/docs/api.html" "$ARTIFACT/swagger.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  # /swagger -> /swagger.html is also a route rewrite, but swagger.html has its own
  # earlier, more specific contract check; the operator must get that message rather than
  # a generic dangling-target report, which would say less about what broke.
  assert_output_contains 'swagger.html'
}

@test "accepts an export whose every rewrite target is present" {
  make_valid_artifact "$ARTIFACT"

  run_validator "$ARTIFACT"
  [ "$status" -eq 0 ]
  assert_output_contains 'route rewrites resolved'
}

@test "fails when the export ships a browser source map" {
  make_valid_artifact "$ARTIFACT"
  printf '{"version":3}' >"$ARTIFACT/_next/static/chunks/main.js.map"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'source maps present'
}

@test "accepts nested paths under every allow-listed export directory" {
  make_valid_artifact "$ARTIFACT"
  mkdir -p "$ARTIFACT/images/swagger" "$ARTIFACT/layout/favicon" "$ARTIFACT/en/docs"
  : >"$ARTIFACT/images/swagger/lock.svg"
  : >"$ARTIFACT/layout/favicon/favicon.ico"
  : >"$ARTIFACT/layout/favicon/browserconfig.xml"
  : >"$ARTIFACT/en/docs/api.html"

  run_validator "$ARTIFACT"
  [ "$status" -eq 0 ]
  assert_output_contains 'build-artifact: OK'
}

@test "fails when the export is below the file-count floor" {
  make_valid_artifact "$ARTIFACT" 0

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'floor 200'
  assert_output_contains 'looks truncated'
}

@test "passes at exactly the file-count floor (200 files)" {
  # 189 filler + the 11 base files = exactly the 200-file floor.
  make_valid_artifact "$ARTIFACT" 189

  run_validator "$ARTIFACT"
  [ "$status" -eq 0 ]
  assert_output_contains 'build-artifact: OK'
}

@test "fails one file below the floor (199 files)" {
  make_valid_artifact "$ARTIFACT" 188

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'only 199 files'
}

@test "fails when _next/static has no .js files (no JS payload)" {
  make_valid_artifact "$ARTIFACT"
  # Remove only the .js, keeping the populated _next/static dir and the 200-file
  # floor intact, so this exercises the no-JS guard rather than the earlier
  # "missing _next/static" or file-count-floor checks.
  rm "$ARTIFACT/_next/static/chunks/main.js"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'no .js files'
  assert_output_contains 'shipped no JS payload'
}

@test "fails when static JS is one byte over budget" {
  make_valid_artifact "$ARTIFACT"
  truncate -s 3300001 "$ARTIFACT/_next/static/chunks/main.js"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'over budget'
}

@test "passes at exactly the JS budget (3300000 bytes)" {
  make_valid_artifact "$ARTIFACT"
  truncate -s 3300000 "$ARTIFACT/_next/static/chunks/main.js"

  run_validator "$ARTIFACT"
  [ "$status" -eq 0 ]
  assert_output_contains 'build-artifact: OK'
}

@test "sums JS bytes across every chunk, not per file" {
  make_valid_artifact "$ARTIFACT"
  # Each chunk is under budget; their sum (3,400,001) is over it.
  truncate -s 2000000 "$ARTIFACT/_next/static/chunks/main.js"
  truncate -s 1400001 "$ARTIFACT/_next/static/chunks/vendor.js"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'over budget'
}

@test "fails when the export leaks a removed continuous-deployment header name (issue #571 item 2)" {
  # scripts/lint-runtime-config.mjs runs over this same out dir; prove the
  # validator itself fails closed on that gate rather than only the separate
  # build-artifact.yml step.
  make_valid_artifact "$ARTIFACT"
  printf 'var h="aws-cf-cd-staging";' >"$ARTIFACT/_next/static/chunks/leak.js"

  run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'aws-cf-cd-'
}

@test "fails when the export leaks a build-time NEXT_PUBLIC_* value still set in the environment (issue #571 item 2)" {
  make_valid_artifact "$ARTIFACT"
  printf 'var u="https://leaked.example.com/graphql";' >"$ARTIFACT/_next/static/chunks/leak.js"

  NEXT_PUBLIC_GRAPHQL_API_URL='https://leaked.example.com/graphql' run_validator "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'NEXT_PUBLIC_GRAPHQL_API_URL value leaked into the bundle'
}

# The real `build-artifact.yml` job never sets a NEXT_PUBLIC_* shell variable at
# all -- the value Next actually inlines at build time comes from `.env.production`
# on disk, read from the script's working directory exactly as a real `next build`
# would. A validator that only looked at `process.env` (the regression this test
# guards) would report a false-positive clean pass here.
@test "fails when the export leaks a value declared only in a fixture .env.production (issue #571)" {
  make_valid_artifact "$ARTIFACT"
  printf 'var u="https://leaked.example.com/graphql";' >"$ARTIFACT/_next/static/chunks/leak.js"
  printf 'NEXT_PUBLIC_GRAPHQL_API_URL=https://leaked.example.com/graphql\n' \
    >"$BATS_TEST_TMPDIR/.env.production"

  run env -u NEXT_PUBLIC_GRAPHQL_API_URL -C "$BATS_TEST_TMPDIR" \
    bash "$PROJECT_ROOT/$SCRIPT_REL" "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'NEXT_PUBLIC_GRAPHQL_API_URL value leaked into the bundle'
}

# #571 pass 13: the gate scans each of the four dotenv files independently, with no
# precedence merge, so a value declared only in .env.local (never process.env, and
# never .env.production) is still a candidate.
@test "fails when the export leaks a value declared only in a fixture .env.local (issue #571 pass 13)" {
  make_valid_artifact "$ARTIFACT"
  printf 'var u="https://local-leaked.example.com/api";' >"$ARTIFACT/_next/static/chunks/leak.js"
  printf 'NEXT_PUBLIC_API_URL=https://local-leaked.example.com/api\n' \
    >"$BATS_TEST_TMPDIR/.env.local"

  run env -u NEXT_PUBLIC_API_URL -C "$BATS_TEST_TMPDIR" \
    bash "$PROJECT_ROOT/$SCRIPT_REL" "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'NEXT_PUBLIC_API_URL value leaked into the bundle'
}

# #571 pass 13: the gate no longer emulates dotenv-expand's `${VAR}`/`$VAR`
# resolution -- any candidate value containing a `$` at all fails the gate closed,
# naming the variable and the file, instead of being compared to the bundle as if it
# were already the final, literal value.
@test "fails closed when a dotenv value contains an unescaped \$ reference (issue #571 pass 13)" {
  make_valid_artifact "$ARTIFACT"
  printf 'NEXT_PUBLIC_API_URL=https://${MISSING}/graphql\n' >"$BATS_TEST_TMPDIR/.env.production"

  run env -u NEXT_PUBLIC_API_URL -C "$BATS_TEST_TMPDIR" \
    bash "$PROJECT_ROOT/$SCRIPT_REL" "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'NEXT_PUBLIC_API_URL'
  assert_output_contains '.env.production'
}

# #571 pass 14: a backslash-escaped `\$` is not a safe carve-out -- `@next/env`'s
# `dotenv-expand` turns it into a literal `$` Next would inline just the same as a bare
# one, so it must fail closed too.
@test "fails closed when a dotenv value contains an escaped \\\$ reference (issue #571 pass 14)" {
  make_valid_artifact "$ARTIFACT"
  printf 'NEXT_PUBLIC_API_URL=https://example.com/\\$5\n' >"$BATS_TEST_TMPDIR/.env.production"

  run env -u NEXT_PUBLIC_API_URL -C "$BATS_TEST_TMPDIR" \
    bash "$PROJECT_ROOT/$SCRIPT_REL" "$ARTIFACT"
  [ "$status" -eq 1 ]
  assert_output_contains 'NEXT_PUBLIC_API_URL'
  assert_output_contains '.env.production'
}
