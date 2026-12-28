#!/usr/bin/env bats

# Typed config layer (#328): guard the production env surface so no dev
# placeholder can bake into the static export, and keep .env.example in sync with
# the Zod schema in src/config/env.ts.

load './test_helper.bash'

# Dev placeholders that must never reach the production bundle.
FORBIDDEN_PATTERN='localhost:4000|yourserver\.io|G-XYZ'

@test ".env.production is free of dev placeholders (localhost:4000 / yourserver.io / G-XYZ)" {
  local env_prod="$PROJECT_ROOT/.env.production"
  [ -f "$env_prod" ]

  run grep -nE "$FORBIDDEN_PATTERN" "$env_prod"
  [ "$status" -ne 0 ]
}

@test ".env, .env.example and .env.production no longer bake the runtime-config endpoints (S19.1, docs/runtime-config.md, #550 pass 6 item 10)" {
  # The GraphQL endpoint, Sentry DSN/sample-rate and analytics id are read at
  # container start from RUNTIME_*, never baked into the static export — a
  # value for any of their former NEXT_PUBLIC_* names in ANY of these three
  # files would mean a build bakes in whatever that file happened to declare.
  # .env and .env.example feed local dev/test builds the same way
  # .env.production feeds the production build, so all three are in scope, not
  # just the one Next.js reads for `NODE_ENV=production`.
  local env_file
  for env_file in "$PROJECT_ROOT/.env" "$PROJECT_ROOT/.env.example" "$PROJECT_ROOT/.env.production"; do
    [ -f "$env_file" ]

    run grep -E '^NEXT_PUBLIC_GRAPHQL_API_URL=' "$env_file"
    [ "$status" -ne 0 ]
    run grep -E '^NEXT_PUBLIC_API_URL=' "$env_file"
    [ "$status" -ne 0 ]
    run grep -E '^NEXT_PUBLIC_DEVELOPMENT_API_URL=' "$env_file"
    [ "$status" -ne 0 ]
    run grep -E '^NEXT_PUBLIC_SENTRY_DSN=' "$env_file"
    [ "$status" -ne 0 ]
    run grep -E '^NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE=' "$env_file"
    [ "$status" -ne 0 ]
    run grep -E '^NEXT_PUBLIC_GA_MEASUREMENT_ID=' "$env_file"
    [ "$status" -ne 0 ]
    run grep -E '^NEXT_PUBLIC_FLAGS' "$env_file"
    [ "$status" -ne 0 ]
  done
}

@test ".env and .env.example declare the required RUNTIME_GRAPHQL_API_URL (S19.1, docs/runtime-config.md)" {
  local env_file
  for env_file in "$PROJECT_ROOT/.env" "$PROJECT_ROOT/.env.example"; do
    [ -f "$env_file" ]
    run grep -E '^RUNTIME_GRAPHQL_API_URL=' "$env_file"
    [ "$status" -eq 0 ]
  done
}

@test "the committed env files keep feature flags off (S19.8b, docs/feature-flags.md)" {
  run grep -xF 'RUNTIME_FLAGS_URL=' "$PROJECT_ROOT/.env"
  [ "$status" -eq 0 ]
  run grep -xF 'RUNTIME_FLAGS_URL=' "$PROJECT_ROOT/.env.example"
  [ "$status" -eq 0 ]
  run grep -E '^RUNTIME_FLAGS_URL=.' "$PROJECT_ROOT/.env.production"
  [ "$status" -ne 0 ]
}

@test ".env's RUNTIME_GRAPHQL_API_URL is a non-empty, non-whitespace value (S19.1, docs/runtime-config.md, #550 pass 6 item 10)" {
  local env_file="$PROJECT_ROOT/.env"
  [ -f "$env_file" ]

  local value
  value="$(grep -E '^RUNTIME_GRAPHQL_API_URL=' "$env_file" | head -n1 | cut -d= -f2-)"

  run grep -E '[^[:space:]]' <<<"$value"
  [ "$status" -eq 0 ]
}

# Issue #571 pass 17: nothing bakes the production endpoint into the static export any
# more, so .env.production carries it as a checked-in RUNTIME_GRAPHQL_API_URL default — the production
# Dockerfile CMD's own fallback for an unset/empty value (Dockerfile, docs/runtime-config.md).
@test ".env.production declares the checked-in production default RUNTIME_GRAPHQL_API_URL (issue #571 pass 17)" {
  local env_prod="$PROJECT_ROOT/.env.production"
  [ -f "$env_prod" ]

  run grep -xF 'RUNTIME_GRAPHQL_API_URL=https://api.vilnacrm.com/api/graphql' "$env_prod"
  [ "$status" -eq 0 ]
}

# lint-runtime-config.mjs's leak scan (T19.1.6, docs/runtime-config.md) only ever reads
# .env.production for the six NEXT_PUBLIC_* names it migrated off the static export;
# RUNTIME_GRAPHQL_API_URL is a seventh, unrelated name it must never pick up, or a
# perfectly legitimate checked-in runtime default would start failing that gate.
@test "lint-runtime-config.mjs's leak-check var list never names RUNTIME_GRAPHQL_API_URL (issue #571 pass 17)" {
  run grep -F 'RUNTIME_GRAPHQL_API_URL' "$PROJECT_ROOT/scripts/lint-runtime-config.mjs"
  [ "$status" -ne 0 ]
}

# Confirms the production default above is not just a string this repository asserts is
# right, but a value the real render script's own schema accepts end to end -- a fixture
# `out/` tree, no loopback, RUNTIME_ENVIRONMENT unset (never 'production' here), exit 0.
@test ".env.production's RUNTIME_GRAPHQL_API_URL renders cleanly through the real render script (issue #571 pass 17)" {
  local value
  value="$(grep -E '^RUNTIME_GRAPHQL_API_URL=' "$PROJECT_ROOT/.env.production" | head -n1 | cut -d= -f2-)"
  [ -n "$value" ]

  local fixture_out="$BATS_TEST_TMPDIR/out"
  local target_dir="$BATS_TEST_TMPDIR/rendered"
  mkdir -p "$fixture_out"
  cat > "$fixture_out/index.html" <<'HTML'
<!doctype html><html><body><script type="application/json" id="runtime-config">{"graphqlApiUrl":"http://runtime-config-not-rendered.invalid/graphql","sentryDsn":"","sentryTracesSampleRate":"","analyticsId":"","tracePropagationTargets":[]}</script></body></html>
HTML

  run env -u RUNTIME_SENTRY_DSN -u RUNTIME_SENTRY_TRACES_SAMPLE_RATE -u RUNTIME_ANALYTICS_ID \
    -u RUNTIME_TRACE_PROPAGATION_TARGETS -u RUNTIME_ENVIRONMENT \
    RUNTIME_GRAPHQL_API_URL="$value" \
    node "$PROJECT_ROOT/scripts/render-runtime-config.mjs" "$fixture_out" "$target_dir"
  [ "$status" -eq 0 ]

  run cat "$target_dir/index.html"
  [[ "$output" == *"\"graphqlApiUrl\":\"$value\""* ]]
}

@test ".env.example documents every NEXT_PUBLIC_ variable validated by the env schema" {
  local example="$PROJECT_ROOT/.env.example"
  local schema="$PROJECT_ROOT/src/config/env.ts"
  [ -f "$example" ]
  [ -f "$schema" ]

  local missing=0
  local key
  # Schema keys are the `NEXT_PUBLIC_*:` object properties (the trailing colon
  # excludes the `process.env.NEXT_PUBLIC_X` reference in the doc comment).
  while IFS= read -r key; do
    if ! grep -qE "^${key}=" "$example"; then
      echo "Missing from .env.example: $key" >&2
      missing=1
    fi
  done < <(grep -oE 'NEXT_PUBLIC_[A-Z0-9_]+:' "$schema" | tr -d ':' | sort -u)

  [ "$missing" -eq 0 ]
}

@test "the production export (out/) contains no dev placeholders when present" {
  local out_dir="$PROJECT_ROOT/out"
  if [ ! -d "$out_dir" ]; then
    skip "out/ is not built in this environment; run 'make build-out' to produce it"
  fi

  run grep -rE "$FORBIDDEN_PATTERN" "$out_dir"
  [ "$status" -ne 0 ]
}
