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

@test ".env.production no longer bakes the runtime-config endpoints (S19.1, docs/runtime-config.md)" {
  local env_prod="$PROJECT_ROOT/.env.production"
  [ -f "$env_prod" ]

  # The GraphQL endpoint, Sentry DSN/sample-rate and analytics id are read at
  # container start from RUNTIME_*, never baked into the static export — a
  # value for any of their former NEXT_PUBLIC_* names here would mean the
  # production artifact bakes in whatever this file happened to declare.
  run grep -E '^NEXT_PUBLIC_GRAPHQL_API_URL=' "$env_prod"
  [ "$status" -ne 0 ]
  run grep -E '^NEXT_PUBLIC_API_URL=' "$env_prod"
  [ "$status" -ne 0 ]
  run grep -E '^NEXT_PUBLIC_DEVELOPMENT_API_URL=' "$env_prod"
  [ "$status" -ne 0 ]
  run grep -E '^NEXT_PUBLIC_SENTRY_DSN=' "$env_prod"
  [ "$status" -ne 0 ]
  run grep -E '^NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE=' "$env_prod"
  [ "$status" -ne 0 ]
  run grep -E '^NEXT_PUBLIC_GA_MEASUREMENT_ID=' "$env_prod"
  [ "$status" -ne 0 ]
}

@test ".env and .env.example declare the required RUNTIME_GRAPHQL_API_URL (S19.1, docs/runtime-config.md)" {
  local env_file
  for env_file in "$PROJECT_ROOT/.env" "$PROJECT_ROOT/.env.example"; do
    [ -f "$env_file" ]
    run grep -E '^RUNTIME_GRAPHQL_API_URL=' "$env_file"
    [ "$status" -eq 0 ]
  done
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
