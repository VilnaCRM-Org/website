# shellcheck shell=bash
# Shared by our own checks of the public site. Source it, do not run it.
#
# Every check names itself, so that a reader of the access log, or a rule of the bot protection, can
# tell it from a stranger. The name is honest on purpose: never imitate a browser here
# (docs/runbooks/monitoring.md, "How our checks name themselves").
SITE_PROBE_USER_AGENT='vilna-website-check'

site_curl() {
  curl --user-agent "$SITE_PROBE_USER_AGENT" "$@"
}

# The value of one header (lower case) in the last answer of a `curl -D` file, or `<none>`. The value
# comes from outside and goes to a job log, where `::` and `##[` start a command of the runner. So
# only harmless characters stay, never `:` or `#`, and at most 80 of them.
site_header() { # site_header <headers file> <name>
  local value
  value="$(awk -v name="$2" '
    /^HTTP\// { value = "" }
    { colon = index($0, ":") }
    colon && tolower(substr($0, 1, colon - 1)) == name { value = substr($0, colon + 1) }
    END { print value }
  ' "$1" 2> /dev/null | LC_ALL=C tr -cd 'A-Za-z0-9 ._/(),;=-' | sed 's/^ *//; s/ *$//' | cut -c1-80)" || true
  printf '%s' "${value:-<none>}"
}

# Who gave an unexpected answer: Cloudflare sets `cf-mitigated` when it refused or challenged the
# request itself, and `cf-ray` on every answer that passed through it.
site_answered_by() { # site_answered_by <headers file>
  printf 'cf-mitigated: %s, server: %s, cf-ray: %s' \
    "$(site_header "$1" cf-mitigated)" "$(site_header "$1" server)" "$(site_header "$1" cf-ray)"
}
