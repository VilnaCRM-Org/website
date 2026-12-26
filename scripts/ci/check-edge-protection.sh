#!/usr/bin/env bash
#
# Check from outside what the edge in front of the site promises (S19.5, docs/helm-chart.md): plain
# HTTP leads to the same address over TLS, an old TLS version is refused by the edge itself, TLS 1.2
# works, and pages come over HTTP/2. It sends only HEAD and changes nothing.
#
# Usage: check-edge-protection.sh <https-host>, for example vilnacrm.com
set -euo pipefail

if [ "$#" -ne 1 ] || ! [[ "$1" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
  echo "usage: $0 <host>, for example vilnacrm.com" >&2
  exit 2
fi
host="$1"
# shellcheck source=scripts/ci/site-probe.sh
. "$(dirname "${BASH_SOURCE[0]}")/site-probe.sh"

failed=0
report() { # report <what> <expected> <actual>
  if [ "$2" = "$3" ]; then
    echo "✓ $1: $3"
  else
    echo "::error::$1: expected $2, got ${3:-nothing}"
    failed=1
  fi
}

redirect="$(site_curl -sI --max-time 20 -o /dev/null -w '%{http_code} %{redirect_url}' \
  "http://${host}/" 2> /dev/null || true)"
case "$redirect" in
  '301 '* | '308 '*) report 'plain HTTP redirects to' "https://${host}/" "${redirect#* }" ;;
  *) report 'plain HTTP answers' '301 or 308' "$redirect" ;;
esac

report 'HTTP version of a page' 2 \
  "$(site_curl -sI --max-time 20 --http2 -o /dev/null -w '%{http_version}' "https://${host}/" 2> /dev/null || true)"

# The refusal must come from the edge: many clients refuse TLS 1.1 themselves, and that proves nothing.
handshake() { # handshake <flag> [<option>...]: prints what openssl says
  timeout 20 openssl s_client -connect "${host}:443" -servername "$host" "$@" < /dev/null 2>&1 || true
}
tls_1_1="$(handshake -tls1_1 -cipher 'DEFAULT:@SECLEVEL=0')"
if grep -qiE 'alert (protocol version|handshake failure)|alert number (70|40)' <<< "$tls_1_1"; then
  echo '✓ TLS 1.1: refused by the edge'
else
  report 'TLS 1.1' 'an alert of the edge' "$(grep -m 1 -iE 'error|Protocol *:' <<< "$tls_1_1" || true)"
fi
# openssl prints `Protocol: TLSv1.2` for a refused handshake too; only a cipher proves the connection.
report 'TLS 1.2' TLSv1.2 \
  "$(handshake -tls1_2 | sed -nE 's/^New, (TLSv[0-9.]+), Cipher is [A-Z0-9][A-Z0-9_-]+$/\1/p' | head -n 1)"

[ "$failed" -eq 0 ]
