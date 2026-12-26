#!/usr/bin/env bats
#
# The check of the edge from outside (S19.5), with a stubbed curl and openssl.

load './test_helper.bash'

SCRIPT="$PROJECT_ROOT/scripts/ci/check-edge-protection.sh"

setup() {
  BIN="$BATS_TEST_TMPDIR/bin"
  export CALLS="$BATS_TEST_TMPDIR/calls"
  mkdir -p "$BIN"
  export REDIRECT='301 https://site.test/' VERSION=2
  export OLD_TLS='error:tlsv1 alert protocol version:SSL alert number 70' NEW_TLS='New, TLSv1.2, Cipher is ECDHE-ECDSA-AES128-GCM-SHA256'
  cat > "$BIN/curl" << 'STUB'
#!/usr/bin/env bash
echo "curl $*" >> "$CALLS"
case "${*: -1}" in http://*) printf '%s' "$REDIRECT" ;; *) printf '%s' "$VERSION" ;; esac
STUB
  cat > "$BIN/openssl" << 'STUB'
#!/usr/bin/env bash
case "$*" in *-tls1_1*) echo "$OLD_TLS" ;; *) echo "$NEW_TLS" ;; esac
STUB
  chmod +x "$BIN/curl" "$BIN/openssl"
}

check() {
  PATH="$BIN:$PATH" run bash "$SCRIPT" site.test
}

@test "green when the edge keeps every promise, and only HEAD is sent" {
  check
  [ "$status" -eq 0 ]
  run grep -vE '^curl --user-agent vilna-website-check -sI ' "$CALLS"
  [ "$status" -eq 1 ]
}

@test "red when plain HTTP is served or leads elsewhere" {
  local answer
  for answer in '200 ' '302 https://site.test/' '301 http://site.test/' '301 https://other.test/' '000 '; do
    REDIRECT="$answer" check
    [ "$status" -eq 1 ]
    assert_output_contains '::error::plain HTTP'
  done
}

@test "red without HTTP/2" {
  VERSION=1.1 check
  [ "$status" -eq 1 ]
  assert_output_contains '::error::HTTP version of a page: expected 2, got 1.1'
}

@test "red when the edge accepts TLS 1.1, and when only the client refused it" {
  local answer
  for answer in '    Protocol  : TLSv1.1' 'error:no protocols available' ''; do
    OLD_TLS="$answer" check
    [ "$status" -eq 1 ]
    assert_output_contains '::error::TLS 1.1: expected an alert of the edge'
  done
}

@test "red without TLS 1.2" {
  local answer
  # The second one is what openssl prints when the edge refuses the handshake.
  for answer in 'connect:errno=111' \
    $'alert number 70\nNew, (NONE), Cipher is (NONE)\n    Protocol  : TLSv1.2\n    Cipher    : 0000'; do
    NEW_TLS="$answer" check
    [ "$status" -eq 1 ]
    assert_output_contains '::error::TLS 1.2: expected TLSv1.2, got nothing'
  done
}

@test "refuses anything but one host name" {
  local argument
  for argument in '' 'https://site.test' 'site.test/path' '-x' 'a b'; do
    run bash "$SCRIPT" "$argument"
    [ "$status" -eq 2 ]
  done
  run make -C "$PROJECT_ROOT" --no-print-directory -n check-edge-protection EDGE_HOST=site.test
  assert_output_contains './scripts/ci/check-edge-protection.sh "site.test"'
}
